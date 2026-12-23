/**
 * 微信小程序统一云函数调用封装（全量走微信云开发，免额外域名备案）
 */

function callCloud(name, data) {
  return new Promise((resolve, reject) => {
    if (!wx.cloud) {
      reject(new Error('wx.cloud 不可用，请在微信开发者工具开通云开发'));
      return;
    }
    wx.cloud.callFunction({
      name,
      data,
      success: res => resolve(res.result),
      fail: err => reject(err)
    });
  });
}

module.exports = {
  /** 获取混合气象数据（22天日度 + 逐小时 + 可选和风/彩云分钟级降水与预警） */
  fetchPointWeather(lon, lat, dateStr, needHourly = true) {
    return callCloud('weatherProxy', {
      action: 'point',
      lon,
      lat,
      dateStr,
      needHourly
    });
  },

  /** 获取全国 206 点最新 22 天缓存快照（每日定时云函数刷新，毫秒直出） */
  fetchNationalGrid() {
    return callCloud('weatherProxy', { action: 'grid' });
  },

  /** 腾讯位置服务 POI / 村庄 / 冷门山峰检索 */
  searchPlace(keyword, region = '') {
    return callCloud('poiSearch', {
      action: 'search',
      keyword,
      region
    });
  },

  /** 逆地理编码（地图点击任意点获取省市县村名） */
  reverseGeocode(lon, lat) {
    return callCloud('poiSearch', {
      action: 'reverse',
      lon,
      lat
    });
  },

  /** 山峰百科 + 周更动植物图鉴 + 防AI核验实拍图（云数据库优先，零外网延迟） */
  fetchSpotEncyclopedia(name, lon, lat, province = '') {
    return callCloud('spotEncyclopedia', {
      name,
      lon,
      lat,
      province
    });
  }
};
