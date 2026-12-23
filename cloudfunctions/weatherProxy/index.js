const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const CACHE_TTL_MS = 3 * 3600 * 1000; // 3 小时缓存，极大节省调用量并提速

function httpGetJson(url, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'ChinaWeatherMP/1.0' } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

async function fetchQWeatherAlerts(lon, lat) {
  const key = process.env.QWEATHER_KEY;
  const host = process.env.QWEATHER_HOST || 'devapi.qweather.com';
  if (!key) return null;
  try {
    const url = `https://${host}/v7/warning/now?location=${lon.toFixed(2)},${lat.toFixed(2)}&key=${encodeURIComponent(key)}`;
    const d = await httpGetJson(url, 6000);
    return (d && d.code === '200' && Array.isArray(d.warning)) ? d.warning.slice(0, 3) : null;
  } catch { return null; }
}

async function fetchCaiyunMinutely(lon, lat) {
  const token = process.env.CAIYUN_TOKEN;
  if (!token) return null;
  try {
    const url = `https://api.caiyunapp.com/v2.6/${encodeURIComponent(token)}/${lon.toFixed(4)},${lat.toFixed(4)}/minutely`;
    const d = await httpGetJson(url, 6000);
    return (d && d.status === 'ok' && d.result?.minutely) ? {
      description: d.result.minutely.description,
      probability: d.result.minutely.probability
    } : null;
  } catch { return null; }
}

exports.main = async (event) => {
  const action = event.action || 'point';

  // 1. 获取每日定时任务缓存的全国 206 点 22 天快照
  if (action === 'grid') {
    try {
      const doc = await db.collection('system_cache').doc('national_grid').get();
      if (doc && doc.data && doc.data.payload) {
        return { ok: true, cached: true, updatedAt: doc.data.updatedAt, data: doc.data.payload };
      }
    } catch {}
    return { ok: false, message: 'national_grid not seeded yet, fallback to local bundle' };
  }

  // 2. 获取单点 22 天 + 逐小时精细气象 + 可选国内和风预警/彩云分钟级降水
  const lon = Number(event.lon), lat = Number(event.lat);
  const dateStr = String(event.dateStr || '').slice(0, 10);
  const needHourly = Boolean(event.needHourly);
  if (!isFinite(lon) || !isFinite(lat)) return { ok: false, message: 'invalid coordinates' };

  const cacheKey = `${lat.toFixed(2)}_${lon.toFixed(2)}_${dateStr}_${needHourly ? 'h' : 'd'}`;
  try {
    const cached = await db.collection('weather_cache').doc(cacheKey).get();
    if (cached.data && (Date.now() - cached.data.ts) < CACHE_TTL_MS) {
      return { ok: true, cached: true, ...cached.data.payload };
    }
  } catch {}

  const dailyVars = 'weather_code,temperature_2m_max,temperature_2m_min,temperature_2m_mean,rain_sum,snowfall_sum,precipitation_probability_max,cloud_cover_mean,wind_speed_10m_max,relative_humidity_2m_mean';
  const hourlyVars = 'temperature_2m,apparent_temperature,precipitation_probability,rain,snowfall,snow_depth,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_gusts_10m,dew_point_2m';

  let url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&daily=${dailyVars}&past_days=8&forecast_days=15&timezone=Asia%2FShanghai`;
  if (needHourly && dateStr) {
    url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${hourlyVars}&start_date=${dateStr}&end_date=${dateStr}&timezone=Asia%2FShanghai`;
  }

  const [om, alerts, minutely] = await Promise.all([
    httpGetJson(url, 15000),
    fetchQWeatherAlerts(lon, lat),
    fetchCaiyunMinutely(lon, lat)
  ]);

  let payload = { elevation: om.elevation ?? 0, alerts, minutely };
  if (needHourly) {
    payload.hourly = om.hourly || null;
  } else if (om.daily) {
    const d = om.daily, start = 1;
    const tMean = d.temperature_2m_mean.map((v, k) => v ?? +(((d.temperature_2m_max[k] ?? 0) + (d.temperature_2m_min[k] ?? 0)) / 2).toFixed(1));
    payload.daily = {
      dates: d.time.slice(start),
      tmax: d.temperature_2m_max.slice(start).map(v => +(v ?? 0).toFixed(1)),
      tmin: d.temperature_2m_min.slice(start).map(v => +(v ?? 0).toFixed(1)),
      tmean: tMean.slice(start).map(v => +(v ?? 0).toFixed(1)),
      delta: tMean.slice(start).map((v, k) => +(v - (tMean[start + k - 1] ?? v)).toFixed(1)),
      rain: d.rain_sum.slice(start).map(v => +(v ?? 0).toFixed(1)),
      snow: d.snowfall_sum.slice(start).map(v => +(v ?? 0).toFixed(1)),
      prob: d.precipitation_probability_max.slice(start).map(v => Math.round(v ?? 0)),
      cloud: d.cloud_cover_mean.slice(start).map(v => Math.round(v ?? 0)),
      wind: d.wind_speed_10m_max.slice(start).map(v => +(v ?? 0).toFixed(1)),
      hum: d.relative_humidity_2m_mean.slice(start).map(v => Math.round(v ?? 50)),
      code: d.weather_code.slice(start).map(v => Math.round(v ?? 0))
    };
  }

  // 写入云数据库缓存（若集合尚未创建则自动建集合并重试写入）
  try {
    await db.collection('weather_cache').doc(cacheKey).set({ data: { ts: Date.now(), payload } });
  } catch (e) {
    try {
      await db.createCollection('weather_cache');
      await db.collection('weather_cache').doc(cacheKey).set({ data: { ts: Date.now(), payload } });
    } catch {}
  }

  return { ok: true, cached: false, ...payload };
};
