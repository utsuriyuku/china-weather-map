/**
 * 小程序全局配置（填入你的微信云开发环境 ID、流量主广告位 ID 即可上线）
 */
module.exports = {
  // 1. 微信云开发环境 ID（环境名称：hoshino）
  cloudEnvId: 'hoshino-d9g41oz8lc7833bae',

  // 2. 微信流量主广告位配置（累计 UV >= 500 开通流量主后填入，留空则自动隐藏广告）
  ads: {
    enabled: false,
    bannerUnitId: '',          // 底部抽屉内嵌 Banner 广告位 ID
    rewardedVideoUnitId: '',   // 解锁深度14天预报 / 山顶逐时云海报告的激励视频广告位 ID
    interstitialUnitId: ''     // 低频插屏广告位 ID
  },

  // 3. 付费/激励解锁开关：设为 true 时查看未来第8-14天或山顶深度逐时需看一次激励视频（开通流量主后开启）
  gateLongForecastWithAd: false,

  // 4. 默认中心点（中国几何中心）
  defaultCenter: { latitude: 34.5, longitude: 105.0, scale: 4 }
};
