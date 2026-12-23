const config = require('./config.js');

App({
  globalData: {
    cloudReady: false,
    unlockedDeepForecastDate: '' // 当天看过激励视频解锁的日期 YYYY-MM-DD
  },

  onLaunch() {
    if (wx.cloud) {
      try {
        wx.cloud.init({
          env: config.cloudEnvId || undefined,
          traceUser: true
        });
        this.globalData.cloudReady = true;
      } catch (err) {
        console.warn('wx.cloud init skipped:', err);
      }
    }
  }
});
