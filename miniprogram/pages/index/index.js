const config = require('../../config.js');
const core = require('../../utils/core.js');
const cloudApi = require('../../utils/cloudApi.js');

// 本地打包静态数据（CommonJS .js 模块，微信小程序主包毫秒直出）
const WEATHER_DATA = require('../../data/weather_grid.js');
const PEAKS_DATA = require('../../data/peaks_china.js');
const FEATURED_SPOTS = require('../../data/featured_spots.js');
const WEEKLY_FEED = require('../../data/weekly_live_feed.js');

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MODES = [
  { id: 'all', icon: '🌤️', label: '综合' },
  { id: 'temp', icon: '🌡️', label: '气温' },
  { id: 'rain', icon: '🌧️', label: '降雨' },
  { id: 'snow', icon: '❄️', label: '降雪' },
  { id: 'cloud', icon: '☁️', label: '云量' },
  { id: 'star', icon: '✨', label: '观星' },
  { id: 'light', icon: '🌌', label: '光污染' },
  { id: 'delta', icon: '📉', label: '变温' }
];

let playTimer = null;
let rewardedAd = null;
let searchDebounce = null;

Page({
  data: {
    statusBarHeight: 24,
    capsuleRightPad: 100,
    mapLat: config.defaultCenter.latitude,
    mapLon: config.defaultCenter.longitude,
    mapScale: config.defaultCenter.scale,
    isSatellite: false,
    modes: MODES,
    mode: 'all',
    showPeaks: true,
    dayIndex: WEATHER_DATA.todayIndex || 7,
    activeDate: '',
    phaseText: '今日实况',
    moonInfo: { icon: '🌕', name: '满月', illum: 100 },
    cursorLat: '34.50',
    cursorLon: '105.00',
    cursorBortle: 3,
    playing: false,
    timelineDays: [],
    scrollDayId: 'day-7',
    mapMarkers: [],
    heatCircles: [],

    sheetOpen: false,
    sheetMode: 'detail',
    activeTab: 'trend',
    searchQuery: '',
    searchResults: [],
    selectedSpot: { type: 'nation', title: '🗺️ 全国综合概览', subtitle: '', elev: null, baseElev: null, bortle: 3, lon: 105.0, lat: 34.5 },
    mountainCalc: null,
    kpi: { tmean: 0, tmax: 0, tmin: 0, wxText: '晴朗', rain: 0, snow: 0, cloud: 0, hum: 50, wind: 0 },
    astroCard: { total: 60, grade: '良好', color: '#38bdf8', bortleText: 'Bortle 3', darkWindow: '', sunrise: '', sunset: '', astroDusk: '', astroDawn: '', moonrise: '', moonset: '', factors: [] },
    trendRows: [],

    hourlyLoading: false,
    hourlySummary: null,
    hourlyRows: [],
    adGateLocked: false,

    ecoLoading: false,
    ecoData: { featured: null, scenicPhotos: [], wildlifePhotos: [], species: [] },

    peaksTotal: PEAKS_DATA.count || 0,
    peakProvinces: ['全部'],
    peakProvIdx: 0,
    filteredPeaks: [],

    adBannerEnabled: config.ads.enabled,
    adBannerUnitId: config.ads.bannerUnitId
  },

  onLoad() {
    const winInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const menuRect = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : { width: 87, right: winInfo.windowWidth - 10 };
    const capsulePad = Math.max(96, winInfo.windowWidth - menuRect.left + 12);

    const provs = ['全部', ...Array.from(new Set(PEAKS_DATA.peaks.map(p => p[1]))).sort()];
    this._weather = WEATHER_DATA;
    this._customSeries = null;

    this.setData({
      statusBarHeight: winInfo.statusBarHeight || 24,
      capsuleRightPad: capsulePad,
      peakProvinces: provs
    });

    this.initRewardedVideoAd();
    this.buildTimeline();
    this.refreshFilteredPeaks();
    this.updateViewForDay(this.data.dayIndex);
    this.syncCloudNationalGrid();
  },

  onUnload() {
    if (playTimer) clearInterval(playTimer);
  },

  initRewardedVideoAd() {
    if (!config.ads.enabled || !config.ads.rewardedVideoUnitId || !wx.createRewardedVideoAd) return;
    rewardedAd = wx.createRewardedVideoAd({ adUnitId: config.ads.rewardedVideoUnitId });
    rewardedAd.onClose(res => {
      if (res && res.isEnded) {
        const app = getApp();
        app.globalData.unlockedDeepForecastDate = this._weather.dates[this._weather.todayIndex || 7];
        this.setData({ adGateLocked: false });
        this.loadHourlyForSelected();
        wx.showToast({ title: '已解锁今日深度预报', icon: 'success' });
      }
    });
    rewardedAd.onError(() => {});
  },

  async syncCloudNationalGrid() {
    try {
      const res = await cloudApi.fetchNationalGrid();
      if (res && res.ok && res.data && res.data.stations) {
        this._weather = res.data;
        this.buildTimeline();
        this.updateViewForDay(this.data.dayIndex);
      }
    } catch (e) {
      // 云开发未开通时静默使用本地打包的 206 点 22 天最新数据
    }
  },

  buildTimeline() {
    const dates = this._weather.dates;
    const tIdx = this._weather.todayIndex || 7;
    const timelineDays = dates.map((ds, idx) => {
      const wd = WEEKDAYS[new Date(ds + 'T12:00:00').getDay()];
      return {
        date: ds,
        shortDate: ds.slice(5),
        isToday: idx === tIdx,
        isForecast: idx > tIdx,
        tag: idx === tIdx ? '今日' : (idx > tIdx ? `${wd}·预` : wd)
      };
    });
    this.setData({ timelineDays, scrollDayId: `day-${Math.max(0, this.data.dayIndex - 1)}` });
  },

  // 根据模式与当前日期更新地图气泡/气象热力圈与面板指标
  updateViewForDay(idx) {
    const dates = this._weather.dates;
    const tIdx = this._weather.todayIndex || 7;
    const curDate = dates[idx];
    const rel = idx - tIdx;
    const phaseText = rel === 0 ? '今日实况' : (rel < 0 ? `历史(${rel}天)` : `预报(+${rel}天)`);
    const moonInfo = core.computeMoonPhase(curDate);

    this.setData({
      dayIndex: idx,
      activeDate: curDate,
      phaseText,
      moonInfo,
      scrollDayId: `day-${Math.max(0, idx - 1)}`
    });

    this.rebuildMapOverlays();
    this.refreshSelectedInspector();
  },

  // 将 206 高密气象点渲染为腾讯地图上的彩色气象热力圆 + 山峰/城市标记
  rebuildMapOverlays() {
    const d = this.data.dayIndex;
    const mode = this.data.mode;
    const moon = this.data.moonInfo;
    const sts = this._weather.stations;

    const heatCircles = [];
    const markers = [];
    const markerMeta = {};
    let mid = 1;

    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      let val = st.tmean[d];
      let fill = '#38bdf844';
      if (mode === 'rain') {
        val = st.rain[d];
        if (val < 0.2) continue;
        fill = val >= 15 ? '#a855f766' : (val >= 5 ? '#3b82f658' : '#38bdf844');
      } else if (mode === 'snow') {
        val = st.snow[d];
        if (val < 0.1) continue;
        fill = val >= 5 ? '#e0f2fe77' : '#7dd3fc52';
      } else if (mode === 'cloud') {
        val = st.cloud[d];
        fill = val >= 75 ? '#cbd5e150' : (val >= 40 ? '#64748b40' : '#0ea5e922');
      } else if (mode === 'star') {
        const sc = core.computeStargazingScore(st.cloud[d], st.hum[d], st.wind[d], st.tmin[d], 3, moon.illum).total;
        fill = sc >= 75 ? '#34d39955' : (sc >= 50 ? '#38bdf844' : '#6366f130');
      } else if (mode === 'delta') {
        val = st.delta[d];
        fill = val <= -2.5 ? '#2563eb55' : (val >= 2.5 ? '#f9731655' : '#47556922');
      } else {
        // 温度渐变圈
        if (val <= -15) fill = '#3b82f652';
        else if (val <= 0) fill = '#38bdf848';
        else if (val <= 12) fill = '#34d39945';
        else fill = '#fb923c52';
      }

      heatCircles.push({
        latitude: st.lat,
        longitude: st.lon,
        color: '#00000000',
        fillColor: fill,
        radius: st.grid ? 145000 : 115000,
        strokeWidth: 0
      });

      if (st.capital) {
        const label = mode === 'rain' ? `${st.city} ${st.rain[d]}mm`
                    : (mode === 'snow' ? `${st.city} ${st.snow[d]}cm`
                    : (mode === 'cloud' ? `${st.city} 云${st.cloud[d]}%`
                    : `${st.city} ${Math.round(st.tmean[d])}°`));
        const id = mid++;
        markerMeta[id] = { type: 'station', id: st.id };
        markers.push({
          id,
          latitude: st.lat,
          longitude: st.lon,
          iconPath: '/assets/pin_city.png',
          width: 10, height: 10,
          callout: {
            content: label,
            color: '#f8fafc',
            fontSize: 10,
            borderRadius: 6,
            bgColor: '#0a1222dd',
            padding: 4,
            display: 'ALWAYS'
          }
        });
      }
    }

    // 叠加重点山峰标记（缩放放大后可看更多山峰）
    if (this.data.showPeaks) {
      const minPrio = this.data.mapScale >= 7 ? 1 : 2;
      const flagship = PEAKS_DATA.peaks.filter(p => p[6] >= minPrio).slice(0, 65);
      for (const p of flagship) {
        const id = mid++;
        markerMeta[id] = { type: 'peak', peak: p };
        markers.push({
          id,
          latitude: p[3],
          longitude: p[2],
          iconPath: '/assets/pin_peak.png',
          width: 14, height: 14,
          callout: {
            content: `⛰️${p[0].split('·')[0]} ${p[4]}m`,
            color: '#6ee7b7',
            fontSize: 9,
            borderRadius: 6,
            bgColor: '#06151bdd',
            padding: 3,
            display: this.data.mapScale >= 6 ? 'ALWAYS' : 'BYCLICK'
          }
        });
      }
    }

    this._markerMeta = markerMeta;
    this.setData({ heatCircles, mapMarkers: markers });
  },

  getActiveSeries() {
    if (this._customSeries) return this._customSeries;
    const spot = this.data.selectedSpot;
    if (spot.type === 'station') {
      const st = this._weather.stations.find(s => s.id === spot.id);
      if (st) return st;
    }
    // 全国均值
    const named = this._weather.stations.filter(s => !s.grid);
    const days = this._weather.dates.length;
    const agg = { tmax: [], tmin: [], tmean: [], delta: [], rain: [], snow: [], cloud: [], hum: [], wind: [], code: [] };
    for (let d = 0; d < days; d++) {
      let mx = 0, mn = 0, me = 0, dl = 0, rn = 0, sn = 0, cl = 0, hu = 0, wi = 0;
      for (const s of named) {
        mx += s.tmax[d]; mn += s.tmin[d]; me += s.tmean[d]; dl += s.delta[d];
        rn += s.rain[d]; sn += s.snow[d]; cl += s.cloud[d]; hu += s.hum[d]; wi += s.wind[d];
      }
      const n = named.length;
      agg.tmax.push(+(mx / n).toFixed(1));
      agg.tmin.push(+(mn / n).toFixed(1));
      agg.tmean.push(+(me / n).toFixed(1));
      agg.delta.push(+(dl / n).toFixed(1));
      agg.rain.push(+(rn / n).toFixed(1));
      agg.snow.push(+(sn / n).toFixed(1));
      agg.cloud.push(Math.round(cl / n));
      agg.hum.push(Math.round(hu / n));
      agg.wind.push(+(wi / n).toFixed(1));
      agg.code.push(2);
    }
    return agg;
  },

  refreshSelectedInspector() {
    const d = this.data.dayIndex;
    const s = this.getActiveSeries();
    const spot = this.data.selectedSpot;
    const wx = core.wmoInfo(s.code[d], s.rain[d], s.snow[d]);
    const astro = core.computeSunMoonTimes(this.data.activeDate, spot.lon, spot.lat);
    const bortle = spot.bortle || 3;
    const star = core.computeStargazingScore(s.cloud[d], s.hum[d], s.wind[d], s.tmin[d], bortle, astro.moon.illum);

    let mountainCalc = null;
    if (spot.type === 'peak' && spot.elev != null) {
      mountainCalc = core.computeMountainTemps(
        s.tmean[d], s.tmax[d], s.tmin[d],
        spot.modelElev != null ? spot.modelElev : Math.round(spot.elev * 0.55),
        spot.elev, spot.baseElev != null ? spot.baseElev : Math.round(spot.elev * 0.3),
        s.hum[d], s.wind[d]
      );
    }

    const dates = this._weather.dates;
    const tIdx = this._weather.todayIndex || 7;
    const trendRows = dates.map((ds, i) => ({
      date: ds,
      shortDate: ds.slice(5),
      tag: i === tIdx ? '今' : (i > tIdx ? '预' : ''),
      tmax: s.tmax[i],
      tmin: s.tmin[i],
      cloud: s.cloud[i],
      rain: s.rain[i],
      snow: s.snow[i]
    }));

    const astroCard = {
      total: star.total,
      grade: star.grade,
      color: star.color,
      bortleText: `Bortle ${bortle}`,
      darkWindow: astro.darkWindow,
      sunrise: astro.sunrise,
      sunset: astro.sunset,
      astroDusk: astro.astroDusk,
      astroDawn: astro.astroDawn,
      moonrise: astro.moonrise,
      moonset: astro.moonset,
      factors: [
        { label: '夜间晴空度', pct: star.parts.cloud, val: `${100 - s.cloud[d]}%晴`, color: '#38bdf8' },
        { label: '无月暗夜度', pct: star.parts.moon, val: `月${astro.moon.illum}%`, color: '#fde047' },
        { label: '暗夜光污染', pct: star.parts.light, val: `B${bortle}`, color: '#a78bfa' },
        { label: '大气通透度', pct: star.parts.hum, val: `湿${s.hum[d]}%`, color: '#34d399' },
        { label: '风速舒适度', pct: star.parts.wind, val: `${s.wind[d]}km/h`, color: '#fb923c' }
      ]
    };

    this.setData({
      mountainCalc,
      kpi: {
        tmean: s.tmean[d],
        tmax: s.tmax[d],
        tmin: s.tmin[d],
        wxText: `${wx.icon} ${wx.text}`,
        rain: s.rain[d],
        snow: s.snow[d],
        cloud: s.cloud[d],
        hum: s.hum[d],
        wind: s.wind[d]
      },
      astroCard,
      trendRows
    });

    if (this.data.activeTab === 'hourly') this.loadHourlyForSelected();
    if (this.data.activeTab === 'eco') this.loadEcoForSelected();
  },

  async loadHourlyForSelected() {
    const app = getApp();
    const todayStr = this._weather.dates[this._weather.todayIndex || 7];
    const isDeepDay = this.data.dayIndex > (this._weather.todayIndex || 7) + 6;
    if (config.gateLongForecastWithAd && config.ads.enabled && isDeepDay && app.globalData.unlockedDeepForecastDate !== todayStr) {
      this.setData({ adGateLocked: true });
      return;
    }
    this.setData({ adGateLocked: false, hourlyLoading: true });
    const spot = this.data.selectedSpot;
    try {
      const res = await cloudApi.fetchPointWeather(spot.lon, spot.lat, this.data.activeDate, true);
      if (res && res.ok && res.hourly) {
        const h = res.hourly;
        const rows = [];
        for (let i = 0; i < 24; i += 2) {
          const r = +(h.rain[i] || 0).toFixed(1), sn = +(h.snowfall[i] || 0).toFixed(1);
          rows.push({
            hour: `${String(i).padStart(2, '0')}:00`,
            temp: +(h.temperature_2m[i] || 0).toFixed(1),
            app: +(h.apparent_temperature[i] || 0).toFixed(1),
            low: Math.round(h.cloud_cover_low[i] || 0),
            cloud: Math.round(h.cloud_cover[i] || 0),
            precText: sn > 0 ? `❄️${sn}cm` : (r > 0 ? `🌧️${r}mm` : `${Math.round(h.precipitation_probability[i] || 0)}%`)
          });
        }
        const amLow = ((h.cloud_cover_low[5] || 0) + (h.cloud_cover_low[6] || 0) + (h.cloud_cover_low[7] || 0)) / 3;
        const amHigh = ((h.cloud_cover_mid[6] || 0) + (h.cloud_cover_high[6] || 0)) / 2;
        const cloudSea = core.clamp(Math.round(amLow * 0.9 - amHigh * 0.45), 0, 100);
        this.setData({ hourlyRows: rows, hourlySummary: { cloudSea }, hourlyLoading: false });
      } else {
        this.setData({ hourlyLoading: false });
      }
    } catch (e) {
      this.setData({ hourlyLoading: false });
    }
  },

  async loadEcoForSelected() {
    const spot = this.data.selectedSpot;
    const rawName = (spot.rawName || '').trim();
    if (spot.type === 'nation') {
      this.setData({
        ecoLoading: false,
        ecoData: {
          featured: null,
          scenicPhotos: (WEEKLY_FEED.highlights || []).slice(0, 12),
          wildlifePhotos: [],
          species: []
        }
      });
      return;
    }

    const curatedEntry = Object.entries(FEATURED_SPOTS).find(([k]) => rawName && (k.includes(rawName) || rawName.includes(k.split('·')[0])));
    const curated = FEATURED_SPOTS[rawName] || (curatedEntry ? curatedEntry[1] : null);
    const featured = curated || (spot.type === 'peak' && core.buildRegionalPeakGuide
      ? core.buildRegionalPeakGuide(rawName, spot.province, spot.elev, spot.bortle)
      : null);

    // 优先命中本地打包的周更实拍与动植物缓存（严格区分景区实景 vs iNaturalist 生态观测）
    const weeklyEntry = Object.entries(WEEKLY_FEED.spots || {}).find(([k]) => rawName && (k.includes(rawName) || rawName.includes(k.split('·')[0])));
    const weeklySpot = (WEEKLY_FEED.spots && WEEKLY_FEED.spots[rawName]) || (weeklyEntry ? weeklyEntry[1] : null);

    const initScenic = (weeklySpot && weeklySpot.scenicPhotos) ? weeklySpot.scenicPhotos : [];
    const initWildlife = (weeklySpot && weeklySpot.wildlifePhotos) ? weeklySpot.wildlifePhotos : [];

    this.setData({
      ecoLoading: true,
      ecoData: {
        featured,
        scenicPhotos: initScenic,
        wildlifePhotos: initWildlife,
        species: (weeklySpot && weeklySpot.species) ? weeklySpot.species : []
      }
    });

    try {
      const res = await cloudApi.fetchSpotEncyclopedia(rawName, spot.lon, spot.lat, spot.province || '');
      if (res && res.ok) {
        const mergedWildlife = [...initWildlife, ...(res.photos || [])].slice(0, 4);
        const mergedSpecies = (res.species && res.species.length) ? res.species : ((weeklySpot && weeklySpot.species) ? weeklySpot.species : []);
        this.setData({
          ecoData: {
            featured: res.featured || featured,
            scenicPhotos: initScenic,
            wildlifePhotos: mergedWildlife,
            species: mergedSpecies
          },
          ecoLoading: false
        });
      } else {
        this.setData({ ecoLoading: false });
      }
    } catch (e) {
      this.setData({ ecoLoading: false });
    }
  },

  // 事件响应
  onSwitchMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode });
    this.rebuildMapOverlays();
  },
  onToggleSatellite() { this.setData({ isSatellite: !this.data.isSatellite }); },
  onTogglePeaks() {
    this.setData({ showPeaks: !this.data.showPeaks });
    this.rebuildMapOverlays();
  },
  onOpenSheet() { this.setData({ sheetOpen: true, sheetMode: 'detail' }); },
  onOpenRankings() { this.setData({ sheetOpen: true, sheetMode: 'rankings' }); },
  onBackToDetail() { this.setData({ sheetMode: 'detail' }); },
  onCloseSheet() { this.setData({ sheetOpen: false }); },
  onSelectDay(e) {
    if (playTimer) { clearInterval(playTimer); playTimer = null; this.setData({ playing: false }); }
    this.updateViewForDay(Number(e.currentTarget.dataset.idx));
  },
  onJumpToday() {
    if (playTimer) { clearInterval(playTimer); playTimer = null; this.setData({ playing: false }); }
    this.updateViewForDay(this._weather.todayIndex || 7);
  },
  onTogglePlay() {
    if (this.data.playing) {
      clearInterval(playTimer); playTimer = null;
      this.setData({ playing: false });
    } else {
      this.setData({ playing: true });
      playTimer = setInterval(() => {
        const next = (this.data.dayIndex + 1) % this._weather.dates.length;
        this.updateViewForDay(next);
      }, 900);
    }
  },
  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab });
    if (tab === 'hourly') this.loadHourlyForSelected();
    if (tab === 'eco') this.loadEcoForSelected();
  },
  onResetNation() {
    this._customSeries = null;
    this.setData({
      selectedSpot: { type: 'nation', title: '🗺️ 全国综合概览', subtitle: '206高密度气象点均值', elev: null, baseElev: null, bortle: 3, lon: 105.0, lat: 34.5 }
    });
    this.refreshSelectedInspector();
  },
  onUnlockWithAd() {
    if (rewardedAd) {
      rewardedAd.show().catch(() => rewardedAd.load().then(() => rewardedAd.show()));
    } else {
      this.setData({ adGateLocked: false });
      this.loadHourlyForSelected();
    }
  },
  onLocateMe() {
    wx.getLocation({
      type: 'gcj02',
      success: res => {
        this.setData({ mapLat: res.latitude, mapLon: res.longitude, mapScale: 9 });
        this.inspectArbitraryPoint(res.longitude, res.latitude, '我的当前位置');
      },
      fail: () => wx.showToast({ title: '请在设置中允许定位权限', icon: 'none' })
    });
  },
  onRegionChange(e) {
    if (e.type === 'end') {
      const mapCtx = wx.createMapContext('chinaMap', this);
      mapCtx.getCenterLocation({
        success: res => {
          this.setData({
            cursorLat: res.latitude.toFixed(2),
            cursorLon: res.longitude.toFixed(2)
          });
        }
      });
    }
  },
  onMarkerTap(e) {
    const meta = (this._markerMeta || {})[e.detail.markerId];
    if (!meta) return;
    if (meta.type === 'peak') {
      this.selectPeak(meta.peak);
    } else if (meta.type === 'station') {
      const st = this._weather.stations.find(s => s.id === meta.id);
      if (st) {
        this._customSeries = null;
        this.setData({
          sheetOpen: true,
          selectedSpot: { type: 'station', id: st.id, rawName: st.city, province: st.province, title: `📍 ${st.city}`, subtitle: `${st.province} · ${this.data.activeDate}`, elev: st.elev, bortle: 5, lon: st.lon, lat: st.lat }
        });
        this.refreshSelectedInspector();
      }
    }
  },
  onMapTap(e) {
    const { latitude, longitude } = e.detail || {};
    if (typeof latitude === 'number' && typeof longitude === 'number') {
      this.setData({ cursorLat: latitude.toFixed(2), cursorLon: longitude.toFixed(2) });
      this.inspectArbitraryPoint(longitude, latitude, '地图选定点');
    }
  },
  async inspectArbitraryPoint(lon, lat, fallbackName) {
    // 先用最近气象站即时显示，同时异步调云函数取精确坐标气象与腾讯逆地理地名
    let nearest = this._weather.stations[0], bestD = 1e9;
    for (const s of this._weather.stations) {
      const d2 = (s.lon - lon) ** 2 + (s.lat - lat) ** 2;
      if (d2 < bestD) { bestD = d2; nearest = s; }
    }
    this._customSeries = nearest;
    this.setData({
      sheetOpen: true,
      selectedSpot: { type: 'custom', rawName: fallbackName, title: `📍 ${fallbackName}`, subtitle: `${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E`, elev: nearest.elev, bortle: 3, lon, lat }
    });
    this.refreshSelectedInspector();

    try {
      const [geoRes, wxRes] = await Promise.all([
        cloudApi.reverseGeocode(lon, lat).catch(() => null),
        cloudApi.fetchPointWeather(lon, lat, this.data.activeDate, false).catch(() => null)
      ]);
      const spot = { ...this.data.selectedSpot };
      if (geoRes && geoRes.ok && geoRes.title) {
        spot.rawName = geoRes.title;
        spot.title = `📍 ${geoRes.title}`;
        spot.province = geoRes.province || '';
        spot.subtitle = `${geoRes.address || ''} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`;
      }
      if (wxRes && wxRes.ok && wxRes.daily) {
        this._customSeries = wxRes.daily;
        if (typeof wxRes.elevation === 'number') spot.elev = Math.round(wxRes.elevation);
      }
      this.setData({ selectedSpot: spot });
      this.refreshSelectedInspector();
    } catch (e) {}
  },

  selectPeak(p) {
    let nearest = this._weather.stations[0], bestD = 1e9;
    for (const s of this._weather.stations) {
      const d2 = (s.lon - p[2]) ** 2 + (s.lat - p[3]) ** 2;
      if (d2 < bestD) { bestD = d2; nearest = s; }
    }
    this._customSeries = nearest;
    this.setData({
      sheetOpen: true,
      mapLat: p[3],
      mapLon: p[2],
      mapScale: 8,
      selectedSpot: {
        type: 'peak',
        rawName: p[0],
        province: p[1],
        title: `🏔️ ${p[0]}`,
        subtitle: `${p[1]} · 海拔 ${p[4]}m (${p[3].toFixed(2)}°N, ${p[2].toFixed(2)}°E)`,
        elev: p[4],
        baseElev: p[5],
        modelElev: nearest.elev,
        bortle: 2,
        lon: p[2],
        lat: p[3]
      }
    });
    this.refreshSelectedInspector();

    // 异步拉云函数精确山峰坐标气象
    cloudApi.fetchPointWeather(p[2], p[3], this.data.activeDate, false).then(res => {
      if (res && res.ok && res.daily) {
        this._customSeries = res.daily;
        this.setData({ 'selectedSpot.modelElev': Math.round(res.elevation || nearest.elev) });
        this.refreshSelectedInspector();
      }
    }).catch(() => {});
  },

  // 三合一智能搜索（4500山峰 + 内置城市 + 腾讯位置服务冷门村庄/POI）
  onSearchInput(e) {
    const q = (e.detail.value || '').trim();
    this.setData({ searchQuery: q });
    clearTimeout(searchDebounce);
    if (!q) { this.setData({ searchResults: [] }); return; }

    const local = [];
    PEAKS_DATA.peaks.filter(p => p[0].includes(q) || (p[7] && p[7].includes(q))).slice(0, 5).forEach(p => {
      local.push({ key: `pk_${p[0]}`, kind: 'peak', icon: '🏔️', name: p[0], meta: `${p[1]} · ${p[4]}m`, payload: p });
    });
    this._weather.stations.filter(s => !s.grid && (s.city.includes(q) || s.province.includes(q))).slice(0, 4).forEach(s => {
      local.push({ key: `st_${s.id}`, kind: 'station', icon: '📍', name: s.city, meta: `${s.province} · ${s.tmean[this.data.dayIndex]}°C`, payload: s });
    });
    this.setData({ searchResults: local });

    if (q.length >= 2) {
      searchDebounce = setTimeout(async () => {
        try {
          const res = await cloudApi.searchPlace(q);
          if (res && res.ok && res.items && this.data.searchQuery === q) {
            const online = res.items.slice(0, 6).map((it, idx) => ({
              key: `poi_${idx}`, kind: 'poi', icon: '🌐', name: it.title, meta: it.address || it.province || '', payload: it
            }));
            this.setData({ searchResults: [...local, ...online] });
          }
        } catch (err) {}
      }, 300);
    }
  },
  onSearchConfirm() {},
  onClearSearch() { this.setData({ searchQuery: '', searchResults: [] }); },
  onPickSearchResult(e) {
    const item = this.data.searchResults[Number(e.currentTarget.dataset.idx)];
    this.setData({ searchQuery: '', searchResults: [] });
    if (!item) return;
    if (item.kind === 'peak') this.selectPeak(item.payload);
    else if (item.kind === 'station') {
      const s = item.payload;
      this._customSeries = null;
      this.setData({
        mapLat: s.lat, mapLon: s.lon, mapScale: 7,
        selectedSpot: { type: 'station', id: s.id, rawName: s.city, province: s.province, title: `📍 ${s.city}`, subtitle: `${s.province} · ${this.data.activeDate}`, elev: s.elev, bortle: 5, lon: s.lon, lat: s.lat }
      });
      this.refreshSelectedInspector();
    } else if (item.kind === 'poi') {
      const p = item.payload;
      this.setData({ mapLat: p.lat, mapLon: p.lon, mapScale: 9 });
      this.inspectArbitraryPoint(p.lon, p.lat, p.title);
    }
  },

  refreshFilteredPeaks() {
    const prov = this.data.peakProvinces[this.data.peakProvIdx] || '全部';
    const list = PEAKS_DATA.peaks
      .filter(p => prov === '全部' || p[1] === prov)
      .sort((a, b) => (b[6] - a[6]) || (b[4] - a[4]))
      .slice(0, 50);
    this.setData({ filteredPeaks: list });
  },
  onPickPeakProvince(e) {
    this.setData({ peakProvIdx: Number(e.detail.value) });
    this.refreshFilteredPeaks();
  },
  onSelectPeakFromList(e) {
    const p = this.data.filteredPeaks[Number(e.currentTarget.dataset.idx)];
    if (p) {
      this.setData({ sheetMode: 'detail', activeTab: 'trend' });
      this.selectPeak(p);
    }
  },
  onPreviewPhoto(e) {
    const url = e.currentTarget.dataset.url;
    const all = [...(this.data.ecoData.scenicPhotos || []), ...(this.data.ecoData.wildlifePhotos || [])].map(x => x.img);
    if (url) wx.previewImage({ current: url, urls: all.length ? all : [url] });
  }
});
