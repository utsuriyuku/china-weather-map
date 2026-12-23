const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

function httpGetJson(url, timeoutMs = 10000) {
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

exports.main = async (event) => {
  const key = process.env.TENCENT_MAP_KEY || '';
  const action = event.action || 'search';

  if (action === 'reverse') {
    const lon = Number(event.lon), lat = Number(event.lat);
    if (!key) return { ok: true, title: '地图选定点', province: '', address: `${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E` };
    try {
      const url = `https://apis.map.qq.com/ws/geocoder/v1/?location=${lat.toFixed(5)},${lon.toFixed(5)}&key=${encodeURIComponent(key)}&get_poi=1`;
      const d = await httpGetJson(url);
      if (d && d.status === 0 && d.result) {
        const comp = d.result.address_component || {};
        const poiTitle = d.result.pois?.[0]?.title || comp.district || comp.city || '选定点';
        return {
          ok: true,
          title: poiTitle,
          province: comp.province || '',
          address: d.result.address || ''
        };
      }
    } catch {}
    return { ok: false };
  }

  // POI / 村庄 / 冷门地点关键词检索
  const kw = String(event.keyword || '').trim();
  if (!kw) return { ok: true, items: [] };

  // 优先使用腾讯位置服务（国内自然村、野山、景区收录最全）
  if (key) {
    try {
      const region = event.region ? `&region=${encodeURIComponent(event.region)}` : '';
      const url = `https://apis.map.qq.com/ws/place/v1/suggestion/?keyword=${encodeURIComponent(kw)}${region}&key=${encodeURIComponent(key)}&page_size=10`;
      const d = await httpGetJson(url);
      if (d && d.status === 0 && Array.isArray(d.data)) {
        return {
          ok: true,
          source: 'tencent_lbs',
          items: d.data.map(x => ({
            title: x.title,
            province: x.province || '',
            address: `${x.province || ''}${x.city || ''}${x.district || ''}`,
            lat: x.location?.lat,
            lon: x.location?.lng
          })).filter(x => x.lat && x.lon)
        };
      }
    } catch {}
  }

  // 兜底：Open-Meteo 中文地理编码
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(kw)}&count=10&language=zh&format=json`;
    const d = await httpGetJson(url);
    const items = (d.results || [])
      .filter(r => ['CN', 'TW', 'HK', 'MO'].includes(r.country_code))
      .slice(0, 8)
      .map(r => ({
        title: r.name,
        province: r.admin1 || '',
        address: [r.admin1, r.admin2].filter(Boolean).join('·'),
        lat: r.latitude,
        lon: r.longitude,
        elevation: r.elevation
      }));
    return { ok: true, source: 'open_meteo_geo', items };
  } catch (e) {
    return { ok: false, message: e.message };
  }
};
