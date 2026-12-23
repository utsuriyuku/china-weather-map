const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

/**
 * 定时任务入口（配合 config.json 中的双 cron 触发器）：
 * 1. dailyWeatherRefresh (每天 06:00 & 18:00): 刷新核心代表站点 22 天缓存
 * 2. weeklyEcologyAndPhotoRefresh (每周一 04:00): 刷新热门名山动植物与防AI核验区域实拍图
 */
const FLAGSHIP_REGIONS = [
  { name: '黄山·莲花峰', province: '安徽', lon: 118.167, lat: 30.129 },
  { name: '衡山·祝融峰', province: '湖南', lon: 112.690, lat: 27.295 },
  { name: '雪峰山·苏宝顶', province: '湖南', lon: 110.440, lat: 27.310 },
  { name: '莽山·猛坑石', province: '湖南', lon: 112.991, lat: 24.928 },
  { name: '天堂顶(广州第一峰)', province: '广东', lon: 113.878, lat: 23.694 },
  { name: '武功山·金顶', province: '江西', lon: 114.172, lat: 27.456 },
  { name: '牛背山', province: '四川', lon: 102.411, lat: 29.754 },
  { name: '赛什腾山(冷湖天文台)', province: '青海', lon: 93.896, lat: 38.607 },
  { name: '长白山·白云峰', province: '吉林', lon: 128.055, lat: 41.990 },
  { name: '稻城亚丁·仙乃日', province: '四川', lon: 100.317, lat: 28.431 }
];

exports.main = async (event) => {
  const trigger = event.TriggerName || event.action || 'weeklyEcologyAndPhotoRefresh';
  const results = [];

  if (trigger === 'weeklyEcologyAndPhotoRefresh') {
    for (const spot of FLAGSHIP_REGIONS) {
      try {
        const res = await cloud.callFunction({
          name: 'spotEncyclopedia',
          data: spot
        });
        results.push({ name: spot.name, ok: Boolean(res.result?.ok), photos: res.result?.photos?.length || 0 });
      } catch (err) {
        results.push({ name: spot.name, ok: false, err: err.message });
      }
    }
    return { ok: true, trigger, refreshed: results.length, results };
  }

  // Daily refresh: pre-warm flagship mountains weather cache
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  for (const spot of FLAGSHIP_REGIONS) {
    try {
      await cloud.callFunction({
        name: 'weatherProxy',
        data: { action: 'point', lon: spot.lon, lat: spot.lat, dateStr: today, needHourly: false }
      });
      results.push({ name: spot.name, ok: true });
    } catch (err) {
      results.push({ name: spot.name, ok: false, err: err.message });
    }
  }
  return { ok: true, trigger, date: today, results };
};
