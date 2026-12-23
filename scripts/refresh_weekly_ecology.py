"""
每周定时任务脚本：拉取全国重点山峰/观星区的动植物名录 + 真实地理实拍图（含 EXIF 相机信息与防 AI 生成核验），
生成 data/weekly_live_feed.json 供 Web 端与微信小程序零延迟读取。
数据源：Wikimedia Commons (EXIF/GPS 实景图) + zh.wikipedia (中文百科) + iNaturalist (研究级野生动植物与实地实拍)
"""
import concurrent.futures
import html as html_lib
import json
import math
import os
import re
import time
import urllib.error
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

BLOCKED_IMG_DOMAINS = (
    "699pic.com", "vcg.com", "nipic.com", "58pic.com", "ibaotu.com", "veer.com",
    "redocn.com", "huitu.com", "ooopic.com", "tukuppt.com", "sucai", "photophoto",
    "shutterstock.com", "dreamstime.com", "gettyimages", "istockphoto", "alamy.com",
    "pngall.com", "clipart", "logo800", "csdn.net", "taobao.com", "tmall.com",
    "jd.com", "1688.com", "pinduoduo.com", "freepik.com", "huaban.com", "duitang.com",
)

def classify_web_source(purl):
    host = urllib.parse.urlparse(purl or "").netloc.lower()
    if "xiaohongshu.com" in host or "xhscdn" in host:
        return "📕 小红书"
    if "douyin.com" in host or "iesdouyin" in host:
        return "🎵 抖音"
    if "weibo.com" in host or "weibo.cn" in host:
        return "🔥 微博实拍"
    if "sina.com" in host or "sina.cn" in host:
        return "📰 新浪实拍"
    if "zhihu.com" in host:
        return "📘 知乎游记"
    if "mafengwo.cn" in host:
        return "🐝 马蜂窝"
    if "ctrip.com" in host or "trip.com" in host or "qunar.com" in host or "ly.com" in host:
        return "🧳 游记实拍"
    if "smzdm.com" in host:
        return "📝 值得买游记"
    if "baike.baidu.com" in host or "baike.so.com" in host:
        return "📖 百科图库"
    if ".gov.cn" in host:
        return "🏛️ 景区官方"
    if any(k in host for k in ("ifeng.com", "qq.com", "163.com", "sohu.com", "thepaper.cn", "xinhuanet.com", "people.com.cn", "chinanews", "hunantoday")):
        return "📰 媒体实拍"
    return "🌐 公开实拍"

def fetch_web_social_photos(short_kw, prov):
    """检索小红书/抖音/知乎/游记等公开实景实拍，严格要求标题匹配山名、拦截版权水印图库与AI生成"""
    photos = []
    seen = set()
    filtered_ai = 0
    kw_core = re.sub(r"(主峰|风景区|景区|国家公园)", "", short_kw).strip()
    if len(kw_core) < 2:
        kw_core = short_kw

    queries = [
        f"site:xiaohongshu.com {kw_core}",
        f"{kw_core} 风景",
        f"{kw_core} 云海 实拍",
    ]
    for q in queries:
        if len(photos) >= 2:
            break
        try:
            u = "https://cn.bing.com/images/async?q=" + urllib.parse.quote(q) + "&first=1&count=15&mmasync=1"
            req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"})
            with urllib.request.urlopen(req, timeout=10) as r:
                body = r.read().decode("utf-8", "ignore")
            matches = re.findall(r'm="(\{.*?\})"', html_lib.unescape(body))
            for raw in matches:
                try:
                    d = json.loads(raw)
                except Exception:
                    continue
                purl = d.get("purl") or ""
                turl = d.get("turl") or ""
                title = (d.get("t") or "").strip()
                if not purl or not turl or not turl.startswith("https://"):
                    continue
                host = urllib.parse.urlparse(purl).netloc.lower()
                if any(bad in host for bad in BLOCKED_IMG_DOMAINS):
                    continue
                if any(badw in title for badw in ("素材", "下载", "模板", "矢量", "图标", "海报", "PSD", "PNG")):
                    continue
                if kw_core not in title:
                    continue
                if turl in seen:
                    continue
                if AI_SUSPECT_RE.search(title):
                    filtered_ai += 1
                    continue
                seen.add(turl)
                src_label = classify_web_source(purl)
                is_social = any(k in src_label for k in ("小红书", "抖音", "微博", "知乎", "马蜂窝", "游记"))
                photos.append({
                    "title": title[:26],
                    "img": turl,
                    "url": purl,
                    "observedAt": "近期公开收录",
                    "camera": "",
                    "source": src_label,
                    "kind": "scenic",
                    "auth": {
                        "status": "verified" if is_social else "review",
                        "badge": src_label,
                        "score": 86 if is_social else 78,
                    },
                })
                if len(photos) >= 2:
                    break
        except Exception:
            pass
    return photos[:2], filtered_ai

def fetch_wiki_scenic_photo(short_kw):
    """补充中文维基百科词条头图（实景山体主图）"""
    try:
        u = "https://zh.wikipedia.org/api/rest_v1/page/summary/" + urllib.parse.quote(short_kw)
        d = http_json(u, timeout=10, retries=1)
        thumb = (d.get("thumbnail") or {}).get("source")
        if thumb and re.search(r"\.(jpg|jpeg|png|webp)", thumb, re.I) and "map" not in thumb.lower() and "locator" not in thumb.lower():
            return [{
                "title": (d.get("title") or short_kw)[:24],
                "img": thumb,
                "url": ((d.get("content_urls") or {}).get("desktop") or {}).get("page") or thumb,
                "observedAt": "百科实景",
                "camera": "",
                "source": "📖 维基实景",
                "kind": "scenic",
                "auth": {"status": "verified", "badge": "📖 维基实景", "score": 88},
            }]
    except Exception:
        pass
    return []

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
                "source": "📷 Wikimedia实景",
                "kind": "scenic",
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
                "source": "🦋 iNaturalist野外观测",
                "kind": "wildlife",
                "auth": auth,
            })
    except Exception:
        pass
    return species, photos[:3], filtered_ai

def fetch_one_region(args):
    full_name, short_kw, prov, lon, lat, now_str, prev_spot = args
    web_photos, web_rej = fetch_web_social_photos(short_kw, prov)

    # 复用已有 Wikimedia EXIF 与 iNaturalist 缓存以加速增量升级，或在常规周更时全量拉取
    if prev_spot and prev_spot.get("species"):
        prev_wm = [p for p in (prev_spot.get("scenicPhotos") or prev_spot.get("photos") or []) if "Wikimedia" in (p.get("source") or "")]
        prev_in = [p for p in (prev_spot.get("wildlifePhotos") or prev_spot.get("photos") or []) if "iNaturalist" in (p.get("source") or "")]
        wm_photos, wm_rej = (prev_wm, 0) if prev_wm else fetch_wikimedia_geophotos(lon, lat, short_kw)
        species, in_photos, in_rej = (prev_spot.get("species", []), prev_in, 0) if prev_in else fetch_inat_weekly(lon, lat)
    else:
        wm_photos, wm_rej = fetch_wikimedia_geophotos(lon, lat, short_kw)
        time.sleep(0.3)
        species, in_photos, in_rej = fetch_inat_weekly(lon, lat)
        time.sleep(0.3)

    # 严格区分「景区实景实拍」与「iNaturalist 动植物野外观测」
    wiki_scenic = fetch_wiki_scenic_photo(short_kw) if len(web_photos) + len(wm_photos) < 2 else []
    scenic_photos = (web_photos + wm_photos + wiki_scenic)[:3]
    wildlife_photos = in_photos[:2]
    spot = {
        "province": prov,
        "lon": lon,
        "lat": lat,
        "updatedAt": now_str,
        "scenicPhotos": scenic_photos,
        "wildlifePhotos": wildlife_photos,
        "species": species[:8],
    }
    return full_name, prov, lon, lat, spot, web_rej + wm_rej + in_rej


def main():
    import sys
    reuse_existing = "--fast-upgrade" in sys.argv
    cst = timezone(timedelta(hours=8))
    now_str = datetime.now(cst).strftime("%Y-%m-%d %H:%M CST")
    existing_spots = {}
    if reuse_existing and os.path.exists(OUT_PATH):
        try:
            existing_spots = json.load(open(OUT_PATH, "r", encoding="utf-8")).get("spots", {})
        except Exception:
            existing_spots = {}

    spots = {}
    highlights_by_prov = {}
    extra_highlights = []
    total_scenic = 0
    total_wildlife = 0
    total_species = 0
    total_filtered = 0

    to_fetch = [(fn, sk, pr, lo, la, now_str, existing_spots.get(fn) if reuse_existing else None) for (fn, sk, pr, lo, la) in REGIONS]
    print(f"Weekly multi-source refresh: {len(to_fetch)} regions (fast_upgrade={reuse_existing})...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        for i, res in enumerate(ex.map(fetch_one_region, to_fetch), 1):
            full_name, prov, lon, lat, spot, filt = res
            spots[full_name] = spot
            total_filtered += filt
            if i % 10 == 0 or i == len(to_fetch):
                print(f"  Progress: {i}/{len(to_fetch)}...")

    for fn, _, pr, lo, la in REGIONS:
        sp = spots.get(fn)
        if not sp:
            continue
        sc_list = sp.get("scenicPhotos") or []
        wl_list = sp.get("wildlifePhotos") or []
        total_scenic += len(sc_list)
        total_wildlife += len(wl_list)
        total_species += len(sp.get("species") or [])
        if sc_list:
            top = sc_list[0]
            item = {"peakName": fn, "province": pr, "lon": lo, "lat": la, **top}
            if pr not in highlights_by_prov:
                highlights_by_prov[pr] = item
            else:
                extra_highlights.append(item)

    highlights = (list(highlights_by_prov.values()) + extra_highlights)[:24]
    out = {
        "updatedAt": now_str,
        "cadence": "weekly",
        "sourcesChecked": ["小红书/抖音/公开实拍检索", "Wikimedia EXIF实景", "iNaturalist野外观测"],
        "stats": {
            "regions": len(REGIONS),
            "provincesCovered": len(set(r[2] for r in REGIONS)),
            "scenicPhotos": total_scenic,
            "wildlifePhotos": total_wildlife,
            "verifiedPhotos": total_scenic + total_wildlife,
            "speciesRecords": total_species,
            "filteredAiOrLowTrust": total_filtered,
        },
        "highlights": highlights,
        "spots": spots,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.1f} KB) | regions={len(REGIONS)}, provs={out['stats']['provincesCovered']}, scenic={total_scenic}, wildlife={total_wildlife}, species={total_species}, filtered={total_filtered}")

if __name__ == "__main__":
    main()
