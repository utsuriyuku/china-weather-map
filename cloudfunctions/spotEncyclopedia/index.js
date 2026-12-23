const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const WEEKLY_TTL_MS = 7 * 86400 * 1000; // 动植物与区域实拍图按周维度刷新
const AI_SUSPECT_RE = /(midjourney|stable[\s_-]?diffusion|dall[\s_-]?e|comfyui|novelai|jimeng|即梦|可灵|kling|sora|runway|ai生成|aigc|ai绘画|flux\.1)/i;
const GROUP_ZH = { Plantae: '🌿植物', Aves: '🐦鸟类', Mammalia: '🐒哺乳', Insecta: '🦋昆虫', Reptilia: '🦎爬行', Amphibia: '🐸两栖', Fungi: '🍄真菌' };

function httpGetJson(url, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'ChinaWeatherMP/1.0' } }, res => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function verifyRealPhoto(obs, targetLon, targetLat) {
  const title = obs.taxon?.preferred_common_name || obs.species_guess || '野外观测实拍';
  const blob = `${title} ${obs.description || ''}`;
  if (AI_SUSPECT_RE.test(blob)) return { status: 'rejected', badge: '🚫 疑似AI已过滤', score: 0 };

  let score = 50;
  if (obs.quality_grade === 'research') score += 38;
  const observedAt = obs.observed_on || (obs.created_at || '').slice(0, 10);
  if (observedAt) {
    const daysAgo = Math.max(0, Math.round((Date.now() - new Date(observedAt).getTime()) / 86400000));
    if (daysAgo <= 30) score += 12;
    else if (daysAgo <= 180) score += 6;
  }
  const coords = obs.geojson?.coordinates;
  if (coords && coords.length === 2) {
    const distKm = Math.hypot((coords[0] - targetLon) * 111 * Math.cos(targetLat * Math.PI / 180), (coords[1] - targetLat) * 111);
    if (distKm <= 20) score += 8;
    else if (distKm > 60) score -= 20;
  }
  if (score >= 80) return { status: 'verified', badge: '✅ 实拍核验', score: Math.min(100, score) };
  if (score >= 55) return { status: 'review', badge: '🟡 待复核', score };
  return { status: 'rejected', badge: '🚫 过滤', score };
}

exports.main = async (event) => {
  const name = String(event.name || '').trim();
  const lon = Number(event.lon), lat = Number(event.lat);
  const docId = `spot_${lat.toFixed(2)}_${lon.toFixed(2)}`;

  // 1. 优先命中微信云数据库 spot_guides 缓存（永久存百科 + 7天周更动植物/实拍）
  let existing = null;
  try {
    const res = await db.collection('spot_guides').doc(docId).get();
    existing = res.data;
    if (existing && (Date.now() - (existing.ecoUpdatedAt || 0)) < WEEKLY_TTL_MS) {
      return { ok: true, cached: true, ...existing };
    }
  } catch {}

  // 2. 拉取周更野生动植物图鉴 + 研究级非AI真实实拍图
  let species = existing?.species || [];
  let photos = existing?.photos || [];
  try {
    const [spRes, phRes] = await Promise.all([
      httpGetJson(`https://api.inaturalist.org/v1/observations/species_counts?lat=${lat.toFixed(4)}&lng=${lon.toFixed(4)}&radius=25&per_page=12&locale=zh-CN`).catch(() => null),
      httpGetJson(`https://api.inaturalist.org/v1/observations?lat=${lat.toFixed(4)}&lng=${lon.toFixed(4)}&radius=25&quality_grade=research&photos=true&order_by=observed_on&per_page=8&locale=zh-CN`).catch(() => null)
    ]);
    if (spRes && Array.isArray(spRes.results)) {
      species = spRes.results.map(x => ({
        name: x.taxon.preferred_common_name || x.taxon.name,
        groupLabel: GROUP_ZH[x.taxon.iconic_taxon_name] || '自然物种',
        count: x.count,
        img: x.taxon.default_photo?.square_url || ''
      }));
    }
    if (phRes && Array.isArray(phRes.results)) {
      photos = [];
      for (const obs of phRes.results) {
        const img = obs.photos?.[0]?.url?.replace('square', 'medium');
        if (!img) continue;
        const auth = verifyRealPhoto(obs, lon, lat);
        if (auth.status === 'rejected') continue;
        photos.push({
          title: obs.taxon?.preferred_common_name || obs.species_guess || '实地观测',
          observedAt: obs.observed_on || (obs.created_at || '').slice(0, 10),
          img,
          auth
        });
        if (photos.length >= 6) break;
      }
    }
  } catch {}

  const record = {
    name,
    province: event.province || '',
    lon, lat,
    featured: existing?.featured || null,
    species,
    photos,
    ecoUpdatedAt: Date.now()
  };

  // 写回云数据库永久沉淀（若集合尚未创建则自动建集合并写入）
  try {
    await db.collection('spot_guides').doc(docId).set({ data: record });
  } catch (e) {
    try {
      await db.createCollection('spot_guides');
      await db.collection('spot_guides').doc(docId).set({ data: record });
    } catch {}
  }

  return { ok: true, cached: false, ...record };
};
