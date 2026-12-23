const config = require('../../config.js');
const core = require('../../utils/core.js');
const cloudApi = require('../../utils/cloudApi.js');
const { ChinaMapRenderer, sampleLightPollution } = require('../../utils/mapRenderer.js');

// 本地打包静态数据（CommonJS .js 模块，微信小程序主包毫秒直出）
const CHINA_GEO = require('../../data/china_geo.js');
const WEATHER_DATA = require('../../data/weather_grid.js');
const PEAKS_DATA = require('../../data/peaks_china.js');
const FEATURED_SPOTS = require('../../data/featured_spots.js');
const WEEKLY_FEED = require('../../data/weekly_live_feed.js');

const LEGENDS = {
  all: { title: '日均气温 + 雨雪动效', unit: '°C', grad: 'linear-gradient(90deg,#4c1d95,#2563eb,#0ea5e9,#93e5fc,#34d399,#facc15,#f97316,#dc2626)', ticks: ['-35°', '-15°', '0°', '+15°', '+35°'] },
  temp: { title: '日均气温分布', unit: '°C', grad: 'linear-gradient(90deg,#4c1d95,#2563eb,#0ea5e9,#93e5fc,#34d399,#facc15,#f97316,#dc2626)', ticks: ['-35°', '-15°', '0°', '+15°', '+35°'] },
  rain: { title: '日累计降雨量', unit: 'mm', grad: 'linear-gradient(90deg,#0d1626,#0c4a6e,#0284c7,#38bdf8,#6366f1,#a855f7)', ticks: ['0', '2', '8', '18', '35+'] },
  snow: { title: '日累计降雪量', unit: 'cm', grad: 'linear-gradient(90deg,#0d1626,#1e3a8a,#60a5fa,#bae6fd,#f8fafc)', ticks: ['0', '1', '5', '10', '14+'] },
  cloud: { title: '全国总云量覆盖', unit: '%', grad: 'linear-gradient(90deg,#09162e,#183660,#446084,#8aa0ba,#e2ebf4)', ticks: ['0%晴', '25%', '50%', '75%', '100%'] },
  star: { title: '综合观星指数', unit: '0-100', grad: 'linear-gradient(90deg,#0f172a,#312e81,#7c3aed,#0ea5e9,#10b981,#fde047)', ticks: ['0', '30', '55', '80', '100'] },
  light: { title: 'NASA VIIRS 光污染', unit: 'Bortle', grad: 'linear-gradient(90deg,#050a16,#122454,#2563eb,#10b981,#facc15,#f97316,#fffaf0)', ticks: ['B1', 'B3', 'B5', 'B7', 'B9'] },
  delta: { title: '24小时变温幅度', unit: '°C', grad: 'linear-gradient(90deg,#1d4ed8,#38bdf8,#64748b,#1e293b,#78716c,#fb923c,#dc2626)', ticks: ['-10°', '-3°', '0°', '+3°', '+10°'] }
};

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
    useSatelliteMap: false,
    modes: MODES,
    mode: 'all',
    legend: LEGENDS.all,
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
    this._curScale = config.defaultCenter.scale || 4;
    this._curRegion = null;
    this._lastZoomBucket = 0;
    this._renderer = null;
    this._touch = { mode: null, moved: false, sx: 0, sy: 0, panX: 0, panY: 0, dist: 1, zoom: 1, mx: 0, my: 0 };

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

  onReady() {
    this.initMapCanvas();
  },

  onUnload() {
    if (playTimer) clearInterval(playTimer);
    if (this._renderer) this._renderer.stop();
  },

  initMapCanvas() {
    if (this.data.useSatelliteMap) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('#mapCanvas').fields({ node: true, size: true }).exec(res => {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node;
      const w = res[0].width || 375;
      const h = res[0].height || 700;
      const winInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const dpr = winInfo.pixelRatio || 2;
      if (this._renderer) this._renderer.stop();
      const r = new ChinaMapRenderer(canvas, w, h, dpr, CHINA_GEO, this._weather, PEAKS_DATA.peaks);
      r.state.mode = this.data.mode;
      r.state.dayIndex = this.data.dayIndex;
      r.state.showPeaks = this.data.showPeaks;
      r.setLayoutPads((this.data.statusBarHeight || 24) + 122, 118);
      r.state.gridDirty = true;
      r.state.mapDirty = true;
      r.start();
      this._renderer = r;
    });
  },

  // 原生 60FPS 单指拖拽 + 双指丝滑缩放（最高 80 倍）+ 点击选山峰/城市/任意点
  onCanvasTouchStart(e) {
    const r = this._renderer;
    if (!r) return;
    const ts = e.touches || [];
    const getXY = t => [t.x != null ? t.x : (t.clientX || 0), t.y != null ? t.y : (t.clientY || 0)];
    if (ts.length === 1) {
      const [x0, y0] = getXY(ts[0]);
      this._touch = {
        mode: 'pan', moved: false,
        sx: x0, sy: y0,
        panX: r.state.panX, panY: r.state.panY
      };
    } else if (ts.length >= 2) {
      const [x0, y0] = getXY(ts[0]), [x1, y1] = getXY(ts[1]);
      this._touch = {
        mode: 'pinch', moved: true,
        dist: Math.hypot(x1 - x0, y1 - y0) || 1,
        zoom: r.state.zoom,
        mx: (x0 + x1) * 0.5 - r.viewW * 0.5,
        my: (y0 + y1) * 0.5 - r.viewH * 0.5,
        panX: r.state.panX, panY: r.state.panY
      };
    }
  },

  onCanvasTouchMove(e) {
    const r = this._renderer;
    if (!r) return;
    const ts = e.touches || [];
    const getXY = t => [t.x != null ? t.x : (t.clientX || 0), t.y != null ? t.y : (t.clientY || 0)];
    if (this._touch.mode === 'pan' && ts.length === 1) {
      const [x0, y0] = getXY(ts[0]);
      const dx = x0 - this._touch.sx, dy = y0 - this._touch.sy;
      if (Math.hypot(dx, dy) > 5) this._touch.moved = true;
      r.state.panX = this._touch.panX + dx;
      r.state.panY = this._touch.panY + dy;
      r.state.mapDirty = true;
    } else if (this._touch.mode === 'pinch' && ts.length >= 2) {
      const [x0, y0] = getXY(ts[0]), [x1, y1] = getXY(ts[1]);
      const dist = Math.hypot(x1 - x0, y1 - y0) || 1;
      const newZoom = core.clamp(this._touch.zoom * (dist / this._touch.dist), 0.85, 80.0);
      const ratio = newZoom / this._touch.zoom;
      r.state.panX = this._touch.mx - (this._touch.mx - this._touch.panX) * ratio;
      r.state.panY = this._touch.my - (this._touch.my - this._touch.panY) * ratio;
      r.state.zoom = newZoom;
      r.state.mapDirty = true;
    }
  },

  onCanvasTouchEnd(e) {
    const r = this._renderer;
    if (!r) return;
    const changed = e.changedTouches || [];
    if (this._touch.mode === 'pan' && !this._touch.moved && changed.length === 1) {
      const t = changed[0];
      const sx = t.x != null ? t.x : (t.clientX || 0);
      const sy = t.y != null ? t.y : (t.clientY || 0);
      const [lon, lat] = r.screenToLonLat(sx, sy);
      if (isFinite(lon) && isFinite(lat)) {
        const lp = sampleLightPollution(lon, lat);
        this.setData({ cursorLat: lat.toFixed(2), cursorLon: lon.toFixed(2), cursorBortle: lp.bortle });
      }
      const hit = r.hitTest(sx, sy);
      if (hit) {
        if (hit.type === 'peak') {
          this.selectPeak(hit.payload);
        } else if (hit.type === 'station') {
          const st = hit.payload;
          this._customSeries = null;
          r.state.selectedType = 'station';
          r.state.selectedId = st.id;
          r.state.customSpot = null;
          r.state.mapDirty = true;
          const lp = sampleLightPollution(st.lon, st.lat);
          this.setData({
            sheetOpen: true, sheetMode: 'detail',
            selectedSpot: { type: 'station', id: st.id, rawName: st.city, province: st.province, title: `📍 ${st.city}`, subtitle: `${st.province} · ${this.data.activeDate}`, elev: st.elev, bortle: lp.bortle, lon: st.lon, lat: st.lat }
          });
          this.refreshSelectedInspector();
        } else if (hit.type === 'point') {
          this.inspectArbitraryPoint(hit.lon, hit.lat, `${hit.short}·选定点`, hit.province);
        }
      }
    } else if (!e.touches || e.touches.length === 0) {
      // 更新屏幕中心坐标与 Bortle
      const [lon, lat] = r.screenToLonLat(r.viewW * 0.5, r.viewH * 0.5);
      if (isFinite(lon) && isFinite(lat) && lat > 5 && lat < 60 && lon > 65 && lon < 145) {
        const lp = sampleLightPollution(lon, lat);
        this.setData({ cursorLat: lat.toFixed(2), cursorLon: lon.toFixed(2), cursorBortle: lp.bortle });
      }
      this._touch.mode = null;
    }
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
    if (this._renderer) {
      this._renderer.state.dayIndex = idx;
      this._renderer.state.gridDirty = true;
      this._renderer.state.mapDirty = true;
    }
    this.refreshSelectedInspector();
  },

  // 极致流畅渲染：只绘制约 36 个无重叠区域气象圈 + 视口裁剪山峰标注，双指缩放丝滑 60FPS
  rebuildMapOverlays() {
    const d = this.data.dayIndex;
    const mode = this.data.mode;
    const moon = this.data.moonInfo;
    const sts = this._weather.stations;
    const curScale = this._curScale || this.data.mapScale || 4;
    const reg = this._curRegion;

    const heatCircles = [];
    const markers = [];
    const markerMeta = {};
    let mid = 1;

    // 只选主要省会/核心城市（全国视角 ~34 个圈，彻底消除 206 圈多层重叠导致的缩放掉帧！）
    // 放大到 scale >= 7 时，仅渲染当前屏幕视口内的站点圈
    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      const inView = !reg || (
        st.lat >= reg.southwest.latitude - 2.5 && st.lat <= reg.northeast.latitude + 2.5 &&
        st.lon >= reg.southwest.longitude - 2.5 && st.lon <= reg.northeast.longitude + 2.5
      );
      if (curScale >= 7) {
        if (!inView || (st.grid && curScale >= 10)) continue;
      } else {
        if (!st.capital) continue;
      }

      let val = st.tmean[d];
      let fill = '#38bdf844';
      let skipCircle = false;
      if (mode === 'rain') {
        val = st.rain[d];
        if (val < 0.2) skipCircle = true;
        fill = val >= 15 ? '#a855f758' : (val >= 5 ? '#3b82f64c' : '#38bdf838');
      } else if (mode === 'snow') {
        val = st.snow[d];
        if (val < 0.1) skipCircle = true;
        fill = val >= 5 ? '#e0f2fe66' : '#7dd3fc44';
      } else if (mode === 'cloud') {
        val = st.cloud[d];
        fill = val >= 75 ? '#cbd5e144' : (val >= 40 ? '#64748b36' : '#0ea5e91c');
      } else if (mode === 'star') {
        const sc = core.computeStargazingScore(st.cloud[d], st.hum[d], st.wind[d], st.tmin[d], 3, moon.illum).total;
        fill = sc >= 75 ? '#34d39948' : (sc >= 50 ? '#38bdf838' : '#6366f128');
      } else if (mode === 'delta') {
        val = st.delta[d];
        fill = val <= -2.5 ? '#2563eb48' : (val >= 2.5 ? '#f9731648' : '#4755691c');
      } else {
        if (val <= -15) fill = '#3b82f644';
        else if (val <= 0) fill = '#38bdf83c';
        else if (val <= 12) fill = '#34d39938';
        else fill = '#fb923c44';
      }

      if (!skipCircle && heatCircles.length < 48) {
        heatCircles.push({
          latitude: st.lat,
          longitude: st.lon,
          color: '#00000000',
          fillColor: fill,
          radius: curScale >= 8 ? 55000 : 155000,
          strokeWidth: 0
        });
      }

      if (st.capital || (curScale >= 7 && !st.grid && markers.length < 24)) {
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

    // 视口智能裁剪山峰标记：全国缩小时只显示 22 座顶级名山；放大后按当前屏幕视野动态展示当地山峰（上限 30 座）
    if (this.data.showPeaks) {
      const minPrio = curScale >= 9 ? 0 : (curScale >= 6.5 ? 1 : 2);
      const maxPeaks = curScale >= 6.5 ? 30 : 22;
      const minDegGap = curScale >= 10 ? 0.08 : (curScale >= 7 ? 0.25 : 1.2);
      const picked = [];
      for (let i = 0; i < PEAKS_DATA.peaks.length && picked.length < maxPeaks; i++) {
        const p = PEAKS_DATA.peaks[i];
        if (p[6] < minPrio) continue;
        if (reg && curScale >= 6) {
          if (p[3] < reg.southwest.latitude || p[3] > reg.northeast.latitude ||
              p[2] < reg.southwest.longitude || p[2] > reg.northeast.longitude) continue;
        }
        let tooClose = false;
        for (let j = 0; j < picked.length; j++) {
          if (Math.abs(p[2] - picked[j][2]) < minDegGap && Math.abs(p[3] - picked[j][3]) < minDegGap) {
            tooClose = true; break;
          }
        }
        if (tooClose) continue;
        picked.push(p);
      }

      for (const p of picked) {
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
            display: curScale >= 7.5 ? 'ALWAYS' : 'BYCLICK'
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
    const mode = e.currentTarget.dataset.mode;
    this.setData({ mode, legend: LEGENDS[mode] || LEGENDS.all });
    if (this._renderer) {
      this._renderer.state.mode = mode;
      this._renderer.state.gridDirty = true;
      this._renderer.state.mapDirty = true;
    }
    if (this.data.useSatelliteMap) this.rebuildMapOverlays();
  },
  onToggleSatellite() {
    const next = !this.data.useSatelliteMap;
    if (next && this._renderer) {
      this._renderer.stop();
      this._renderer = null;
    }
    this.setData({ useSatelliteMap: next }, () => {
      if (next) this.rebuildMapOverlays();
      else this.initMapCanvas();
    });
  },
  onTogglePeaks() {
    const next = !this.data.showPeaks;
    this.setData({ showPeaks: next });
    if (this._renderer) {
      this._renderer.state.showPeaks = next;
      this._renderer.state.mapDirty = true;
    }
    if (this.data.useSatelliteMap) this.rebuildMapOverlays();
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
  onZoomIn() {
    if (this._renderer) {
      this._renderer.zoomBy(1.55);
      return;
    }
    const next = Math.min(18, Math.round((this._curScale || this.data.mapScale || 4) + 2));
    this._curScale = next;
    this.setData({ mapScale: next });
  },
  onZoomOut() {
    if (this._renderer) {
      this._renderer.zoomBy(0.65);
      return;
    }
    const next = Math.max(3, Math.round((this._curScale || this.data.mapScale || 4) - 2));
    this._curScale = next;
    this.setData({ mapScale: next });
  },
  onZoomReset() {
    if (this._renderer) {
      this._renderer.resetView();
      return;
    }
    this._curScale = config.defaultCenter.scale;
    this._curRegion = null;
    this.setData({
      mapLat: config.defaultCenter.latitude,
      mapLon: config.defaultCenter.longitude,
      mapScale: config.defaultCenter.scale
    });
    this.rebuildMapOverlays();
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
      mapCtx.getScale({
        success: sRes => {
          const sc = sRes.scale || 4;
          this._curScale = sc;
          const bucket = sc >= 9 ? 3 : (sc >= 6.5 ? 2 : 1);
          mapCtx.getRegion({
            success: rRes => {
              this._curRegion = rRes;
              if (bucket !== this._lastZoomBucket || sc >= 6.5) {
                this._lastZoomBucket = bucket;
                this.rebuildMapOverlays();
              }
            }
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
  async inspectArbitraryPoint(lon, lat, fallbackName, provinceHint) {
    // 先用最近气象站即时显示，同时异步调云函数取精确坐标气象与腾讯逆地理地名
    let nearest = this._weather.stations[0], bestD = 1e9;
    for (const s of this._weather.stations) {
      const d2 = (s.lon - lon) ** 2 + (s.lat - lat) ** 2;
      if (d2 < bestD) { bestD = d2; nearest = s; }
    }
    const lp = sampleLightPollution(lon, lat);
    this._customSeries = nearest;
    if (this._renderer) {
      this._renderer.state.selectedType = 'custom';
      this._renderer.state.selectedId = `${lon.toFixed(2)},${lat.toFixed(2)}`;
      this._renderer.state.customSpot = { lon, lat };
      this._renderer.state.mapDirty = true;
    }
    this.setData({
      sheetOpen: true, sheetMode: 'detail',
      selectedSpot: { type: 'custom', rawName: fallbackName, province: provinceHint || '', title: `📍 ${fallbackName}`, subtitle: `${provinceHint ? provinceHint + ' · ' : ''}${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E`, elev: nearest.elev, bortle: lp.bortle, lon, lat }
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
    const lp = sampleLightPollution(p[2], p[3]);
    this._customSeries = nearest;
    if (this._renderer) {
      this._renderer.state.selectedType = 'peak';
      this._renderer.state.selectedId = p[0];
      this._renderer.state.customSpot = { lon: p[2], lat: p[3] };
      this._renderer.centerOnLonLat(p[2], p[3], Math.max(this._renderer.state.zoom, 6.0));
    }
    this.setData({
      sheetOpen: true, sheetMode: 'detail',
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
        bortle: lp.bortle,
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
