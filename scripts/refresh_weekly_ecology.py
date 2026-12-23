"""
每周定时任务脚本：拉取全国重点山峰/观星区的动植物名录 + 真实地理实拍图（含 EXIF 相机信息与防 AI 生成核验），
生成 data/weekly_live_feed.json 供 Web 端与微信小程序零延迟读取。
数据源：Wikimedia Commons (EXIF/GPS 实景图) + zh.wikipedia (中文百科) + iNaturalist (研究级野生动植物与实地实拍)
"""
import concurrent.futures
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
OUT_PATH = os.path.join(DATA_DIR, "weekly_live_feed.json")

AI_SUSPECT_RE = re.compile(
    r"(midjourney|stable[\s_-]?diffusion|dall[\s_-]?e|comfyui|novelai|jimeng|即梦|可灵|kling|sora|runway|ai[\s_-]?generated|aigc|ai生成|ai绘画|flux\.1|leonardo\.ai|generative\s+ai)",
    re.IGNORECASE,
)
GROUP_ZH = {
    "Plantae": "🌿植物",
    "Aves": "🐦鸟类",
    "Mammalia": "🐒哺乳",
    "Insecta": "🦋昆虫",
    "Reptilia": "🦎爬行",
    "Amphibia": "🐸两栖",
    "Fungi": "🍄真菌",
}

REGIONS = [
    # 华东
    ("黄山·莲花峰", "黄山", "安徽", 118.167, 30.129),
    ("九华山·十王峰", "九华山", "安徽", 117.813, 30.478),
    ("天柱山·天柱峰", "天柱山", "安徽", 116.458, 30.736),
    ("武功山·金顶", "武功山", "江西", 114.172, 27.456),
    ("庐山·汉阳峰", "庐山", "江西", 115.968, 29.553),
    ("三清山·玉京峰", "三清山", "江西", 118.067, 28.918),
    ("莫干山", "莫干山", "浙江", 119.862, 30.605),
    ("括苍山·米筛浪", "括苍山", "浙江", 120.922, 28.814),
    ("天目山·仙人顶", "天目山", "浙江", 119.423, 30.349),
    ("武夷山·黄岗山", "武夷山", "福建", 117.783, 27.861),
    ("太姥山·覆鼎峰", "太姥山", "福建", 120.203, 27.110),
    ("泰山·玉皇顶", "泰山", "山东", 117.104, 36.256),
    ("崂山·巨峰", "崂山", "山东", 120.629, 36.171),
    ("紫金山·头陀岭", "紫金山", "江苏", 118.854, 32.071),
    # 华中
    ("衡山·祝融峰", "衡山", "湖南", 112.690, 27.295),
    ("雪峰山·苏宝顶", "雪峰山", "湖南", 110.440, 27.310),
    ("莽山·猛坑石", "莽山", "湖南", 112.991, 24.928),
    ("天门山", "张家界", "湖南", 110.478, 29.051),
    ("神农架·神农顶", "神农架", "湖北", 110.308, 31.445),
    ("武当山·天柱峰", "武当山", "湖北", 111.004, 32.400),
    ("老君山·马鬃岭", "老君山", "河南", 111.644, 33.722),
    ("嵩山·峻极峰", "嵩山", "河南", 113.035, 34.484),
    ("云台山·茱萸峰", "云台山", "河南", 113.368, 35.435),
    # 华南 + 港澳台
    ("石坑崆(广东第一峰)", "石坑崆", "广东", 112.992, 24.925),
    ("天堂顶(广州第一峰)", "南昆山", "广东", 113.878, 23.694),
    ("梧桐山", "梧桐山", "广东", 114.212, 22.578),
    ("丹霞山·长老峰", "丹霞山", "广东", 113.752, 25.025),
    ("猫儿山", "猫儿山", "广西", 110.415, 25.862),
    ("大明山·龙头山", "大明山", "广西", 108.436, 23.494),
    ("五指山(海南)", "五指山", "海南", 109.708, 18.898),
    ("大帽山", "大帽山", "香港", 114.123, 22.408),
    ("合欢山主峰", "合欢山", "台湾", 121.271, 24.142),
    ("玉山主峰", "玉山", "台湾", 120.957, 23.470),
    # 西南
    ("牛背山", "牛背山", "四川", 102.411, 29.754),
    ("贡嘎雪山", "贡嘎山", "四川", 101.879, 29.596),
    ("稻城亚丁·仙乃日", "稻城亚丁", "四川", 100.317, 28.431),
    ("峨眉山·万佛顶", "峨眉山", "四川", 103.329, 29.521),
    ("四姑娘山·幺妹峰", "四姑娘山", "四川", 102.902, 31.106),
    ("青城山", "青城山", "四川", 103.562, 30.903),
    ("金佛山·风吹岭", "金佛山", "重庆", 107.185, 29.026),
    ("梵净山·凤凰山", "梵净山", "贵州", 108.698, 27.908),
    ("梅里雪山·卡瓦格博", "梅里雪山", "云南", 98.684, 28.438),
    ("玉龙雪山·扇子陡", "玉龙雪山", "云南", 100.177, 27.099),
    ("苍山·马龙峰", "苍山", "云南", 100.104, 25.676),
    ("珠穆朗玛峰", "珠穆朗玛峰", "西藏", 86.925, 27.988),
    ("南迦巴瓦峰", "南迦巴瓦", "西藏", 95.058, 29.628),
    ("冈仁波齐", "冈仁波齐", "西藏", 81.312, 31.067),
    # 西北
    ("华山·南峰", "华山", "陕西", 110.079, 34.477),
    ("太白山·拔仙台", "太白山", "陕西", 107.768, 33.955),
    ("扎尕那·光盖山", "扎尕那", "甘肃", 103.166, 34.265),
    ("贺兰山·敖包疙瘩", "贺兰山", "宁夏", 105.950, 38.842),
    ("赛什腾山(冷湖天文台)", "冷湖", "青海", 93.896, 38.607),
    ("博格达峰", "博格达峰", "新疆", 88.332, 43.801),
    ("慕士塔格峰", "慕士塔格", "新疆", 75.117, 38.276),
    # 华北 + 东北
    ("灵山(北京第一峰)", "北京灵山", "北京", 115.448, 40.025),
    ("雾灵山", "雾灵山", "河北", 117.460, 40.597),
    ("五台山·叶斗峰", "五台山", "山西", 113.575, 39.078),
    ("大兴安岭·黄岗梁", "黄岗梁", "内蒙古", 117.454, 43.524),
    ("千山·仙人台", "千山", "辽宁", 123.148, 41.008),
    ("长白山·白云峰", "长白山", "吉林", 128.055, 41.990),
    ("大秃顶子山", "雪乡", "黑龙江", 128.215, 44.482),
]

def http_json(url, timeout=14, retries=2):
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ChinaWeatherStarMap/2.0 (https://utsuriyuku.github.io/china-weather-map/)"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(2.2 * (attempt + 1))
                continue
            raise
        except Exception:
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise

def verify_authenticity(meta_text, source, has_exif_camera=False, observed_at="", dist_km=None):
    """防 AI 生成与实景真实性打分核验"""
    if AI_SUSPECT_RE.search(meta_text or ""):
        return {"status": "rejected", "badge": "🚫 疑似AI已拦截", "score": 0, "reasons": ["命中AI生成工具/标签特征"]}
    score = 50
    reasons = []
    if source == "wikimedia_exif":
        score += 30
        reasons.append("Wikimedia 实景地理图库")
    elif source == "inaturalist_research":
        score += 36
        reasons.append("iNaturalist 研究级社区复核")
    if has_exif_camera:
        score += 14
        reasons.append("含真实相机EXIF型号")
    if observed_at:
        reasons.append(f"拍摄于 {observed_at[:10]}")
        score += 5
    if dist_km is not None:
        if dist_km <= 20:
            score += 8
            reasons.append(f"GPS 距目标 {dist_km:.1f}km")
        elif dist_km > 60:
            score -= 20
    score = max(0, min(100, score))
    if score >= 80:
        return {"status": "verified", "badge": "✅ 实拍核验", "score": score, "reasons": reasons}
    if score >= 55:
        return {"status": "review", "badge": "🟡 实景待核", "score": score, "reasons": reasons}
    return {"status": "rejected", "badge": "🚫 过滤", "score": score, "reasons": reasons}

def fetch_wikimedia_geophotos(lon, lat, short_kw=""):
    """按经纬度半径 15km 拉取 Wikimedia Commons 真实地理实拍图并解析 EXIF，若 GPS 图不足则按山名补充"""
    photos = []
    seen_urls = set()
    filtered_ai = 0

    def parse_pages(pages):
        nonlocal filtered_ai
        for _, pg in (pages or {}).items():
            ii = (pg.get("imageinfo") or [{}])[0]
            thumb = ii.get("thumburl") or ii.get("url")
            if not thumb or thumb in seen_urls or not re.search(r"\.(jpg|jpeg|png|webp)$", thumb, re.I):
                continue
            seen_urls.add(thumb)
            ext = ii.get("extmetadata") or {}
            raw_meta = {m.get("name"): str(m.get("value", "")) for m in (ii.get("metadata") or []) if isinstance(m, dict)}
            camera = (raw_meta.get("Model") or raw_meta.get("Make") or "").strip()
            software = (raw_meta.get("Software") or "").strip()
            date_orig = (raw_meta.get("DateTimeOriginal") or (ext.get("DateTimeOriginal") or {}).get("value") or "")[:10].replace(":", "-")
            desc = re.sub(r"<[^>]+>", "", (ext.get("ImageDescription") or {}).get("value") or "")
            title = pg.get("title", "").replace("File:", "").rsplit(".", 1)[0]
            coords = (pg.get("coordinates") or [{}])[0]
            dist_km = None
            if "lat" in coords and "lon" in coords:
                dist_km = math.hypot((coords["lon"] - lon) * 111 * math.cos(math.radians(lat)), (coords["lat"] - lat) * 111)

            auth = verify_authenticity(f"{title} {desc} {software}", "wikimedia_exif", bool(camera), date_orig, dist_km)
            if auth["status"] == "rejected":
                filtered_ai += 1
                continue
            photos.append({
                "title": title[:28],
                "img": thumb,
                "url": ii.get("descriptionurl") or thumb,
                "observedAt": date_orig or "历史实景",
                "camera": camera[:24],
                "source": "Wikimedia实景",
                "auth": auth,
            })

    try:
        u = (
            "https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch"
            f"&ggscoord={lat:.4f}|{lon:.4f}&ggsradius=15000&ggsnamespace=6&ggslimit=6"
            "&prop=imageinfo|coordinates&iiprop=url|extmetadata|metadata&iiurlwidth=520&format=json"
        )
        d = http_json(u, timeout=12)
        parse_pages((d.get("query") or {}).get("pages"))
    except Exception:
        pass

    if len(photos) < 2 and short_kw:
        try:
            q = urllib.parse.quote(short_kw)
            u2 = (
                "https://commons.wikimedia.org/w/api.php?action=query&generator=search"
                f"&gsrsearch={q}&gsrnamespace=6&gsrlimit=5"
                "&prop=imageinfo|coordinates&iiprop=url|extmetadata|metadata&iiurlwidth=520&format=json"
            )
            d2 = http_json(u2, timeout=12)
            parse_pages((d2.get("query") or {}).get("pages"))
        except Exception:
            pass

    return photos[:3], filtered_ai

def fetch_inat_weekly(lon, lat):
    """拉取半径 25km 内的研究级野生动植物名录与近期实拍图"""
    species = []
    photos = []
    filtered_ai = 0
    try:
        sp = http_json(f"https://api.inaturalist.org/v1/observations/species_counts?lat={lat:.4f}&lng={lon:.4f}&radius=25&per_page=10&locale=zh-CN")
        for x in (sp.get("results") or []):
            t = x.get("taxon") or {}
            species.append({
                "name": t.get("preferred_common_name") or t.get("name") or "",
                "group": t.get("iconic_taxon_name") or "Other",
                "groupLabel": GROUP_ZH.get(t.get("iconic_taxon_name"), "自然物种"),
                "count": x.get("count", 1),
                "img": (t.get("default_photo") or {}).get("square_url") or "",
                "url": f"https://www.inaturalist.org/taxa/{t.get('id')}",
            })
    except Exception:
        pass

    try:
        ob = http_json(f"https://api.inaturalist.org/v1/observations?lat={lat:.4f}&lng={lon:.4f}&radius=25&quality_grade=research&photos=true&order_by=observed_on&per_page=5&locale=zh-CN")
        for obs in (ob.get("results") or []):
            p0 = (obs.get("photos") or [{}])[0].get("url", "")
            if not p0:
                continue
            img = p0.replace("square", "medium")
            title = (obs.get("taxon") or {}).get("preferred_common_name") or obs.get("species_guess") or "野外观测实拍"
            obs_date = obs.get("observed_on") or (obs.get("created_at") or "")[:10]
            coords = (obs.get("geojson") or {}).get("coordinates")
            dist_km = None
            if coords and len(coords) == 2:
                dist_km = math.hypot((coords[0] - lon) * 111 * math.cos(math.radians(lat)), (coords[1] - lat) * 111)
            auth = verify_authenticity(f"{title} {obs.get('description') or ''}", "inaturalist_research", False, obs_date, dist_km)
            if auth["status"] == "rejected":
                filtered_ai += 1
                continue
            photos.append({
                "title": title[:26],
                "img": img,
                "url": obs.get("uri") or f"https://www.inaturalist.org/observations/{obs.get('id')}",
                "observedAt": obs_date or "近期实拍",
                "camera": "",
                "source": "iNaturalist研究级",
                "auth": auth,
            })
    except Exception:
        pass
    return species, photos[:3], filtered_ai

def fetch_one_region(args):
    full_name, short_kw, prov, lon, lat, now_str = args
    wm_photos, wm_rej = fetch_wikimedia_geophotos(lon, lat, short_kw)
    time.sleep(0.35)
    species, in_photos, in_rej = fetch_inat_weekly(lon, lat)
    time.sleep(0.35)
    merged_photos = (wm_photos + in_photos)[:3]
    spot = {
        "province": prov,
        "lon": lon,
        "lat": lat,
        "updatedAt": now_str,
        "photos": merged_photos,
        "species": species[:8],
    }
    return full_name, prov, lon, lat, spot, wm_rej + in_rej


def main():
    import sys
    backfill = "--backfill" in sys.argv
    cst = timezone(timedelta(hours=8))
    now_str = datetime.now(cst).strftime("%Y-%m-%d %H:%M CST")
    existing_spots = {}
    if backfill and os.path.exists(OUT_PATH):
        try:
            existing_spots = json.load(open(OUT_PATH, "r", encoding="utf-8")).get("spots", {})
        except Exception:
            existing_spots = {}

    spots = {}
    highlights_by_prov = {}
    extra_highlights = []
    total_photos = 0
    total_species = 0
    total_filtered = 0

    to_fetch = []
    for fn, sk, pr, lo, la in REGIONS:
        ex_sp = existing_spots.get(fn)
        if backfill and ex_sp and len(ex_sp.get("photos") or []) >= 2 and len(ex_sp.get("species") or []) >= 3:
            spots[fn] = ex_sp
        else:
            to_fetch.append((fn, sk, pr, lo, la, now_str))

    print(f"Weekly refresh: fetching {len(to_fetch)}/{len(REGIONS)} regions (backfill={backfill})...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        for i, res in enumerate(ex.map(fetch_one_region, to_fetch), 1):
            full_name, prov, lon, lat, spot, filt = res
            prev = existing_spots.get(full_name)
            if prev and not spot["photos"] and prev.get("photos"):
                spot["photos"] = prev["photos"]
            if prev and not spot["species"] and prev.get("species"):
                spot["species"] = prev["species"]
            spots[full_name] = spot
            total_filtered += filt
            if i % 8 == 0 or i == len(to_fetch):
                print(f"  Fetched {i}/{len(to_fetch)}...")

    for fn, _, pr, lo, la in REGIONS:
        sp = spots.get(fn)
        if not sp:
            continue
        total_photos += len(sp["photos"])
        total_species += len(sp["species"])
        if sp["photos"]:
            top = sp["photos"][0]
            item = {"peakName": fn, "province": pr, "lon": lo, "lat": la, **top}
            if pr not in highlights_by_prov:
                highlights_by_prov[pr] = item
            else:
                extra_highlights.append(item)

    highlights = (list(highlights_by_prov.values()) + extra_highlights)[:24]
    out = {
        "updatedAt": now_str,
        "cadence": "weekly",
        "stats": {
            "regions": len(REGIONS),
            "provincesCovered": len(set(r[2] for r in REGIONS)),
            "verifiedPhotos": total_photos,
            "speciesRecords": total_species,
            "filteredAiOrLowTrust": total_filtered,
        },
        "highlights": highlights,
        "spots": spots,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.1f} KB) | regions={len(REGIONS)}, provs={out['stats']['provincesCovered']}, photos={total_photos}, species={total_species}, filtered={total_filtered}")

if __name__ == "__main__":
    main()
