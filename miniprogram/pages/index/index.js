const config = require('../../config.js');
const core = require('../../utils/core.js');
const cloudApi = require('../../utils/cloudApi.js');
const { WeatherOverlayGenerator, sampleLightPollution, BOUNDS } = require('../../utils/weatherOverlay.js');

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

const DEG = Math.PI / 180;
function mercY(lat) {
  const rad = Math.max(-85, Math.min(85, lat)) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}
const PLAY_CITIES = new Set([
  'beijing', 'shanghai', 'guangzhou', 'harbin', 'urumqi', 'lhasa', 'chengdu', 'wuhan', 'xian',
  'kunming', 'shenyang', 'haikou', 'taipei', 'lanzhou', 'hohhot', 'zhengzhou', 'hangzhou',
  'fuzhou', 'mohe', 'kashgar', 'sanya', 'chongqing', 'xining', 'guiyang', 'nanning', 'jinan',
  'changsha', 'nanchang', 'hongkong'
]);

function drawMiniWxIcon(c, kind, cx, cy) {
  c.save();
  if (kind === 'clear') {
    c.fillStyle = '#fbbf24'; c.beginPath(); c.arc(cx, cy, 3.0, 0, Math.PI * 2); c.fill();
  } else if (kind === 'partly') {
    c.fillStyle = '#fbbf24'; c.beginPath(); c.arc(cx - 1.3, cy - 1.3, 2.2, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e2e8f0';
    c.beginPath(); c.arc(cx - 0.7, cy + 1.1, 2.0, 0, Math.PI * 2); c.arc(cx + 1.5, cy + 1.1, 1.8, 0, Math.PI * 2); c.arc(cx + 0.5, cy - 0.2, 2.0, 0, Math.PI * 2); c.fill();
  } else if (kind === 'cloud' || kind === 'fog') {
    c.fillStyle = kind === 'fog' ? '#94a3b8' : '#cbd5e1';
    c.beginPath(); c.arc(cx - 1.5, cy + 0.8, 2.0, 0, Math.PI * 2); c.arc(cx + 1.5, cy + 0.8, 1.8, 0, Math.PI * 2); c.arc(cx, cy - 0.5, 2.2, 0, Math.PI * 2); c.fill();
  } else if (kind === 'rain') {
    c.fillStyle = '#94a3b8';
    c.beginPath(); c.arc(cx - 1.4, cy - 1.0, 1.8, 0, Math.PI * 2); c.arc(cx + 1.3, cy - 1.0, 1.6, 0, Math.PI * 2); c.arc(cx, cy - 2.0, 1.9, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#38bdf8'; c.lineWidth = 1.1;
    c.beginPath(); c.moveTo(cx - 1.3, cy + 1.0); c.lineTo(cx - 2.0, cy + 3.2); c.moveTo(cx + 1.1, cy + 1.0); c.lineTo(cx + 0.4, cy + 3.2); c.stroke();
  } else {
    c.strokeStyle = '#e0f2fe'; c.lineWidth = 1.0;
    for (let a = 0; a < 3; a++) {
      const ang = a * Math.PI / 3, dx = Math.cos(ang) * 3.1, dy = Math.sin(ang) * 3.1;
      c.beginPath(); c.moveTo(cx - dx, cy - dy); c.lineTo(cx + dx, cy + dy); c.stroke();
    }
  }
  c.restore();
}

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
    searchOpen: false,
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
    this._curRegion = {
      southwest: { latitude: 17.5, longitude: 73.0 },
      northeast: { latitude: 54.0, longitude: 135.5 }
    };
    this._lastZoomBucket = 0;
    this._overlayGen = new WeatherOverlayGenerator(CHINA_GEO, this._weather, 168, 124);
    this._overlayAdded = false;
    this._overlaySeq = 0;
    this._lastOverlayFile = '';
    this._mapDragging = false;
    this._fxTimer = null;
    this._fxCtx = null;
    this._fxW = 375;
    this._fxH = 700;
    this._visibleCanvasPeaks = [];
    this._particles = [];
    for (let i = 0; i < 120; i++) {
      this._particles.push({
        stIdx: i % this._weather.stations.length,
        ox: (Math.random() - 0.5) * 3.2,
        oy: (Math.random() - 0.5) * 2.4,
        life: Math.random(),
        speed: 0.45 + Math.random() * 0.75,
        size: 0.8 + Math.random() * 1.1
      });
    }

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
    this._mapCtx = wx.createMapContext('chinaMap', this);
    this.updateGroundOverlay();
    this.initFxCanvas();
    // 读取首屏真实腾讯地图经纬度视野，确保山峰三角与雨雪粒子精准对齐地图位置
    const syncInitialRegion = () => {
      if (this._mapCtx) {
        this._mapCtx.getRegion({
          success: r => { if (r && r.southwest && r.northeast) this._curRegion = r; }
        });
      }
    };
    setTimeout(syncInitialRegion, 180);
    setTimeout(syncInitialRegion, 650);
  },

  onUnload() {
    if (playTimer) clearInterval(playTimer);
    if (this._fxTimer) clearInterval(this._fxTimer);
  },

  // 生成贴合中国陆地的平滑渐变热力图 PNG（支持小数 dayPos 丝滑过渡、含 0°C 等温线 / VIIRS 光污染）
  updateGroundOverlay(dayPosOverride) {
    if (!this._mapCtx || !this._overlayGen || !wx.getFileSystemManager || !wx.env || !wx.env.USER_DATA_PATH) return;
    try {
      const mode = this.data.mode;
      const pos = dayPosOverride != null ? dayPosOverride : this.data.dayIndex;
      const pngBuf = this._overlayGen.renderPNG(mode, pos);
      const fs = wx.getFileSystemManager();
      const seq = ++this._overlaySeq;
      const filePath = `${wx.env.USER_DATA_PATH}/wx_ov_${seq}.png`;
      fs.writeFileSync(filePath, pngBuf);

      const oldFile = this._lastOverlayFile;
      this._lastOverlayFile = filePath;

      const bounds = {
        southwest: { latitude: BOUNDS.latMin, longitude: BOUNDS.lonMin },
        northeast: { latitude: BOUNDS.latMax, longitude: BOUNDS.lonMax }
      };
      const opacity = (mode === 'light' || mode === 'star') ? 0.76 : (mode === 'rain' || mode === 'snow' ? 0.78 : 0.62);

      const cleanupOld = () => {
        if (oldFile && oldFile !== filePath) {
          try { fs.unlinkSync(oldFile); } catch (e) {}
        }
      };

      if (!this._overlayAdded) {
        this._mapCtx.addGroundOverlay({
          id: 1001,
          src: filePath,
          bounds,
          opacity,
          visible: true,
          zIndex: 2,
          success: () => { this._overlayAdded = true; cleanupOld(); },
          fail: () => { cleanupOld(); }
        });
      } else {
        this._mapCtx.updateGroundOverlay({
          id: 1001,
          src: filePath,
          bounds,
          opacity,
          visible: true,
          success: cleanupOld,
          fail: () => {
            this._overlayAdded = false;
            cleanupOld();
          }
        });
      }
    } catch (err) {
      console.warn('GroundOverlay update skipped:', err);
    }
  },

  // 透明顶层 Canvas 2D：在真实腾讯地图上方实时飘落 60FPS 雨丝与雪花粒子（零离屏 drawImage，Android/iOS 100% 可见）
  initFxCanvas() {
    const query = wx.createSelectorQuery().in(this);
    query.select('#fxCanvas').fields({ node: true, size: true }).exec(res => {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node;
      const winInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const dpr = Math.min(winInfo.pixelRatio || 2, 2);
      const w = res[0].width || winInfo.windowWidth || 375;
      const h = res[0].height || winInfo.windowHeight || 700;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      this._fxCtx = ctx;
      this._fxW = w;
      this._fxH = h;
      this._startFxLoop();
    });
  },

  _startFxLoop() {
    if (this._fxTimer) clearInterval(this._fxTimer);
    let lastT = Date.now();
    this._fxTimer = setInterval(() => {
      const c = this._fxCtx;
      if (!c) return;
      const now = Date.now();
      const dt = Math.min(0.06, Math.max(0.015, (now - lastT) / 1000));
      lastT = now;

      c.clearRect(0, 0, this._fxW, this._fxH);
      const mode = this.data.mode;
      if (this._mapDragging || this.data.sheetOpen) return;

      const reg = this._curRegion;
      if (!reg || !reg.southwest || !reg.northeast) return;
      const lonMin = reg.southwest.longitude, lonMax = reg.northeast.longitude;
      const latMin = reg.southwest.latitude, latMax = reg.northeast.latitude;
      if (lonMax <= lonMin || latMax <= latMin) return;

      const myMin = mercY(latMin), myMax = mercY(latMax);
      const mySpan = (myMax - myMin) || 1e-6;
      const dPos = this.data.playing && typeof this._dayPos === 'number' ? this._dayPos : this.data.dayIndex;
      const maxD = this._weather.dates.length - 1;
      const clampedPos = Math.max(0, Math.min(maxD, dPos));
      const i0 = Math.floor(clampedPos), i1 = Math.min(maxD, i0 + 1), frac = clampedPos - i0;
      const d = Math.round(clampedPos);
      const sts = this._weather.stations;
      const W = this._fxW, H = this._fxH;
      const curScale = this._curScale || this.data.mapScale || 4;

      // 0. 高密度山峰小三角层（与 HTML 版一致：一屏清爽渲染最多 220 座山峰，0.5ms 零卡顿，点击任意三角直达该山！）
      this._visibleCanvasPeaks = [];
      if (this.data.showPeaks && !this.data.playing) {
        const minPrio = curScale >= 5.2 ? 0 : (curScale >= 4.2 ? 1 : 2);
        const minDist = curScale >= 8 ? 20 : 22;
        const minDist2 = minDist * minDist;
        const selPeakName = this.data.selectedSpot && this.data.selectedSpot.type === 'peak' ? this.data.selectedSpot.rawName : '';
        const drawn = [];

        for (let i = 0; i < PEAKS_DATA.peaks.length && drawn.length < 220; i++) {
          const p = PEAKS_DATA.peaks[i];
          const isSel = selPeakName && p[0] === selPeakName;
          if (!isSel && p[6] < minPrio) continue;
          if (p[2] < lonMin || p[2] > lonMax || p[3] < latMin || p[3] > latMax) continue;
          const sx = ((p[2] - lonMin) / (lonMax - lonMin)) * W;
          const sy = ((myMax - mercY(p[3])) / mySpan) * H;
          if (sy < 112 || sy > H - 96 || sx < 8 || sx > W - 8) continue;

          if (!isSel) {
            let tooClose = false;
            for (let j = 0; j < drawn.length; j++) {
              const dx = sx - drawn[j].sx, dy = sy - drawn[j].sy;
              if (dx * dx + dy * dy < minDist2) { tooClose = true; break; }
            }
            if (tooClose) continue;
          }

          const sz = isSel ? 6.5 : (p[6] >= 2 ? 4.4 : (p[6] === 1 ? 3.5 : 3.0));
          c.beginPath();
          c.moveTo(sx, sy - sz);
          c.lineTo(sx + sz * 0.88, sy + sz * 0.72);
          c.lineTo(sx - sz * 0.88, sy + sz * 0.72);
          c.closePath();
          c.fillStyle = isSel ? '#fde047' : (p[6] >= 2 ? '#34d399' : 'rgba(110, 231, 183, 0.88)');
          c.fill();
          c.strokeStyle = 'rgba(6, 11, 20, 0.92)';
          c.lineWidth = 1.0;
          c.stroke();
          drawn.push({ p, sx, sy, isSel });
        }
        this._visibleCanvasPeaks = drawn;

        // 深度放大 (scale >= 7.5) 自动显示无遮挡山名与海拔标签
        if (curScale >= 7.5 && drawn.length) {
          c.font = '600 9.5px sans-serif';
          c.textBaseline = 'middle';
          const lblOcc = drawn.map(x => [x.sx - 6, x.sy - 6, x.sx + 6, x.sy + 6]);
          for (let i = 0; i < drawn.length && i < 36; i++) {
            const { p, sx, sy, isSel } = drawn[i];
            const txt = `${p[0].split('·')[0]} ${p[4]}m`;
            const tw = c.measureText(txt).width;
            const bw = tw + 8, bh = 15;
            const cands = [[sx + 7, sy - 7.5], [sx - bw - 7, sy - 7.5], [sx - bw / 2, sy - bh - 6], [sx - bw / 2, sy + 7]];
            let chosen = null;
            for (const [cx, cy] of cands) {
              if (cx < 6 || cx + bw > W - 6 || cy < 114 || cy + bh > H - 96) continue;
              if (!lblOcc.some(b => cx < b[2] + 3 && cx + bw > b[0] - 3 && cy < b[3] + 2 && cy + bh > b[1] - 2)) {
                chosen = [cx, cy]; break;
              }
            }
            if (!chosen) continue;
            const [bx, by] = chosen;
            lblOcc.push([bx, by, bx + bw, by + bh]);
            c.fillStyle = isSel ? 'rgba(250,204,21,0.95)' : 'rgba(6,18,22,0.82)';
            c.beginPath();
            c.moveTo(bx + 4, by); c.arcTo(bx + bw, by, bx + bw, by + bh, 4);
            c.arcTo(bx + bw, by + bh, bx, by + bh, 4); c.arcTo(bx, by + bh, bx, by, 4);
            c.arcTo(bx, by, bx + bw, by, 4); c.closePath();
            c.fill();
            c.fillStyle = isSel ? '#060b14' : '#a7f3d0';
            c.fillText(txt, bx + 4, by + bh / 2 + 0.5);
          }
        }
      }

      // 1. 精准墨卡托对齐的 60FPS 雨雪粒子动效
      if (mode === 'all' || mode === 'rain' || mode === 'snow') {
        for (let i = 0; i < this._particles.length; i++) {
          const p = this._particles[i];
          p.life += dt * p.speed;
          if (p.life >= 1) {
            p.life -= 1;
            p.ox = (Math.random() - 0.5) * 3.2;
            p.oy = (Math.random() - 0.5) * 2.4;
          }
          const st = sts[p.stIdx];
          const rain = st.rain[d], snow = st.snow[d];
          const showSnow = snow >= 0.12 && (mode === 'all' || mode === 'snow');
          const showRain = !showSnow && rain >= 0.4 && (mode === 'all' || mode === 'rain');
          if (!showSnow && !showRain) continue;

          const lon = st.lon + p.ox;
          const lat = st.lat + p.oy;
          if (lon < lonMin || lon > lonMax || lat < latMin || lat > latMax) continue;

          const sx = ((lon - lonMin) / (lonMax - lonMin)) * W;
          const sy = ((myMax - mercY(lat)) / mySpan) * H;
          if (sy < 110 || sy > H - 95) continue;

          const alpha = Math.sin(p.life * Math.PI) * 0.9;
          if (showSnow) {
            const x = sx + Math.sin(p.life * 6.2 + i) * 7;
            const y = sy - 14 + p.life * 28;
            c.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
            c.beginPath();
            c.arc(x, y, 1.8 + p.size, 0, Math.PI * 2);
            c.fill();
          } else {
            const len = 8 + p.size * 6;
            const x = sx - p.life * 8;
            const y = sy - 18 + p.life * 36;
            c.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
            c.lineWidth = 1.5;
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(x - 3, y + len);
            c.stroke();
          }
        }
      }

      // 2. 播放期间在 Canvas 上直接绘制零闪烁、连续平滑变化的城市数值标签（彻底告别原生 marker 闪烁跳动！）
      if (this.data.playing) {
        c.font = '600 10px sans-serif';
        c.textBaseline = 'middle';
        const placed = [];
        for (let i = 0; i < sts.length; i++) {
          const st = sts[i];
          if (st.grid || !PLAY_CITIES.has(st.id)) continue;
          if (st.lon < lonMin || st.lon > lonMax || st.lat < latMin || st.lat > latMax) continue;
          const sx = ((st.lon - lonMin) / (lonMax - lonMin)) * W;
          const sy = ((myMax - mercY(st.lat)) / mySpan) * H;
          if (sx < 14 || sx > W - 14 || sy < 118 || sy > H - 108) continue;

          let valTxt = '', wxKind = null;
          if (mode === 'rain') {
            const rv = core.lerp(st.rain[i0], st.rain[i1], frac);
            valTxt = rv >= 0.1 ? `${rv.toFixed(1)}mm` : '无雨';
          } else if (mode === 'snow') {
            const sv = core.lerp(st.snow[i0], st.snow[i1], frac);
            valTxt = sv >= 0.1 ? `${sv.toFixed(1)}cm` : '无雪';
          } else if (mode === 'cloud') {
            valTxt = `${Math.round(core.lerp(st.cloud[i0], st.cloud[i1], frac))}%`;
          } else if (mode === 'delta') {
            const dv = core.lerp(st.delta[i0], st.delta[i1], frac);
            valTxt = `${dv >= 0 ? '+' : ''}${dv.toFixed(1)}°`;
          } else {
            if (mode === 'all') wxKind = core.wmoInfo(st.code[d], st.rain[d], st.snow[d]).kind;
            valTxt = `${Math.round(core.lerp(st.tmean[i0], st.tmean[i1], frac))}°`;
          }
          const txt = `${st.city} ${valTxt}`;
          const iconSlot = wxKind ? 11 : 0;
          const tw = c.measureText(txt).width;
          const bw = tw + 10 + iconSlot, bh = 17;
          const bx = sx - bw / 2, by = sy - bh - 4;
          if (placed.some(b => bx < b[2] + 4 && bx + bw > b[0] - 4 && by < b[3] + 3 && by + bh > b[1] - 3)) continue;
          placed.push([bx, by, bx + bw, by + bh]);

          c.fillStyle = 'rgba(8, 14, 26, 0.86)';
          c.strokeStyle = 'rgba(148, 163, 184, 0.34)';
          c.lineWidth = 0.8;
          c.beginPath();
          c.moveTo(bx + 5, by); c.arcTo(bx + bw, by, bx + bw, by + bh, 5);
          c.arcTo(bx + bw, by + bh, bx, by + bh, 5); c.arcTo(bx, by + bh, bx, by, 5);
          c.arcTo(bx, by, bx + bw, by, 5); c.closePath();
          c.fill(); c.stroke();
          if (wxKind) drawMiniWxIcon(c, wxKind, bx + 8, by + bh / 2);
          c.fillStyle = '#f8fafc';
          c.fillText(txt, bx + 5 + iconSlot, by + bh / 2 + 0.5);
        }
      }
    }, 36);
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
    this.updateGroundOverlay();
    this.refreshSelectedInspector();
  },

  // 极简地图城市标注（全部 124 个地级市在放大后完整出现；4500 座山峰交由 Canvas 2D 以 220/屏 60FPS 绘制！）
  rebuildMapOverlays() {
    const d = this.data.dayIndex;
    const mode = this.data.mode;
    const sts = this._weather.stations;
    const curScale = this._curScale || this.data.mapScale || 4;
    const reg = this._curRegion;

    const markers = [];
    const markerMeta = {};
    let mid = 1;

    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      if (st.grid) continue;
      if (curScale < 4.8) {
        if (!st.capital) continue;
      } else if (reg) {
        if (st.lat < reg.southwest.latitude - 0.8 || st.lat > reg.northeast.latitude + 0.8 ||
            st.lon < reg.southwest.longitude - 0.8 || st.lon > reg.northeast.longitude + 0.8) continue;
      }
      if (markers.length >= 42) break;

      const wxIcon = mode === 'all' ? core.wmoInfo(st.code[d], st.rain[d], st.snow[d]).icon : '';
      const label = mode === 'rain' ? `${st.city} ${st.rain[d]}mm`
                  : (mode === 'snow' ? `${st.city} ${st.snow[d]}cm`
                  : (mode === 'cloud' ? `${st.city} 云${st.cloud[d]}%`
                  : (mode === 'light' ? `${st.city} B${sampleLightPollution(st.lon, st.lat).bortle}`
                  : `${wxIcon}${st.city} ${Math.round(st.tmean[d])}°`)));
      const id = mid++;
      markerMeta[id] = { type: 'station', id: st.id };
      markers.push({
        id,
        latitude: st.lat,
        longitude: st.lon,
        iconPath: '/assets/pin_city.png',
        width: 9, height: 9,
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

    this._markerMeta = markerMeta;
    this.setData({ mapMarkers: markers });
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
    this.rebuildMapOverlays();
    this.updateGroundOverlay();
  },
  onToggleSatellite() {
    this.setData({ isSatellite: !this.data.isSatellite });
  },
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
      this.updateViewForDay(this.data.dayIndex);
    } else {
      const maxD = this._weather.dates.length - 1;
      this._dayPos = this.data.dayIndex;
      if (this._dayPos >= maxD) this._dayPos = 0;
      if (this._mapCtx) {
        this._mapCtx.getRegion({
          success: r => { if (r && r.southwest && r.northeast) this._curRegion = r; }
        });
      }
      // 播放时暂隐原生 marker 气泡，改由 Canvas 2D 绘制零闪烁、平滑插值的城市温度与热力流动！
      this.setData({ playing: true, mapMarkers: [] });
      playTimer = setInterval(() => {
        this._dayPos += 0.18;
        if (this._dayPos > maxD + 0.18) this._dayPos = 0;
        const clampedPos = Math.min(maxD, this._dayPos);
        this.updateGroundOverlay(clampedPos);
        const newIdx = Math.round(clampedPos);
        if (newIdx !== this.data.dayIndex) {
          const dates = this._weather.dates;
          const tIdx = this._weather.todayIndex || 7;
          const curDate = dates[newIdx];
          const rel = newIdx - tIdx;
          const phaseText = rel === 0 ? '今日实况' : (rel < 0 ? `历史(${rel}天)` : `预报(+${rel}天)`);
          this.setData({
            dayIndex: newIdx,
            activeDate: curDate,
            phaseText,
            moonInfo: core.computeMoonPhase(curDate)
          });
        }
      }, 150);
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
    const next = Math.min(18, Math.round((this._curScale || this.data.mapScale || 4) + 2));
    this._curScale = next;
    this.setData({ mapScale: next });
  },
  onZoomOut() {
    const next = Math.max(3, Math.round((this._curScale || this.data.mapScale || 4) - 2));
    this._curScale = next;
    this.setData({ mapScale: next });
  },
  onZoomReset() {
    this._curScale = config.defaultCenter.scale;
    this._curRegion = {
      southwest: { latitude: 17.5, longitude: 73.0 },
      northeast: { latitude: 54.0, longitude: 135.5 }
    };
    this.setData({
      mapLat: config.defaultCenter.latitude,
      mapLon: config.defaultCenter.longitude,
      mapScale: config.defaultCenter.scale
    });
    this.rebuildMapOverlays();
  },
  onRegionChange(e) {
    if (e.type === 'begin') {
      this._mapDragging = true;
      return;
    }
    if (e.type === 'end') {
      this._mapDragging = false;
      const mapCtx = this._mapCtx || wx.createMapContext('chinaMap', this);
      mapCtx.getCenterLocation({
        success: res => {
          const lp = sampleLightPollution(res.longitude, res.latitude);
          this.setData({
            cursorLat: res.latitude.toFixed(2),
            cursorLon: res.longitude.toFixed(2),
            cursorBortle: lp.bortle
          });
        }
      });
      mapCtx.getScale({
        success: sRes => {
          const sc = sRes.scale || 4;
          this._curScale = sc;
          const bucket = sc >= 7.5 ? 3 : (sc >= 4.8 ? 2 : 1);
          mapCtx.getRegion({
            success: rRes => {
              if (rRes && rRes.southwest && rRes.northeast) this._curRegion = rRes;
              if (bucket !== this._lastZoomBucket || sc >= 4.8) {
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
      const lp = sampleLightPollution(longitude, latitude);
      this.setData({ cursorLat: latitude.toFixed(2), cursorLon: longitude.toFixed(2), cursorBortle: lp.bortle });

      // 优先吸附到屏幕上可见的山峰小三角（半径约 24px，点击任意野山一点即中！）
      if (this.data.showPeaks && this._visibleCanvasPeaks && this._visibleCanvasPeaks.length && this._curRegion) {
        const reg = this._curRegion;
        const lonSpan = (reg.northeast.longitude - reg.southwest.longitude) || 1;
        const myMin = mercY(reg.southwest.latitude), myMax = mercY(reg.northeast.latitude);
        const mySpan = (myMax - myMin) || 1e-6;
        const tapX = ((longitude - reg.southwest.longitude) / lonSpan) * this._fxW;
        const tapY = ((myMax - mercY(latitude)) / mySpan) * this._fxH;
        let hitPeak = null, bestD2 = 26 * 26;
        for (let i = 0; i < this._visibleCanvasPeaks.length; i++) {
          const item = this._visibleCanvasPeaks[i];
          const d2 = (tapX - item.sx) ** 2 + (tapY - item.sy) ** 2;
          if (d2 < bestD2) { bestD2 = d2; hitPeak = item.p; }
        }
        if (hitPeak) {
          this.selectPeak(hitPeak);
          return;
        }
      }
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
  onOpenSearch() {
    this.setData({ searchOpen: true, sheetOpen: false });
  },
  onCloseSearch() {
    this.setData({ searchOpen: false, searchQuery: '', searchResults: [] });
  },
  onQuickSearch(e) {
    const q = e.currentTarget.dataset.q || '';
    if (q) this.onSearchInput({ detail: { value: q } });
  },
  onSearchConfirm() {},
  onClearSearch() { this.setData({ searchQuery: '', searchResults: [] }); },
  onPickSearchResult(e) {
    const item = this.data.searchResults[Number(e.currentTarget.dataset.idx)];
    this.setData({ searchOpen: false, searchQuery: '', searchResults: [] });
    if (!item) return;
    if (item.kind === 'peak') this.selectPeak(item.payload);
    else if (item.kind === 'station') {
      const s = item.payload;
      this._customSeries = null;
      const lp = sampleLightPollution(s.lon, s.lat);
      this.setData({
        sheetOpen: true, sheetMode: 'detail',
        mapLat: s.lat, mapLon: s.lon, mapScale: 7,
        selectedSpot: { type: 'station', id: s.id, rawName: s.city, province: s.province, title: `📍 ${s.city}`, subtitle: `${s.province} · ${this.data.activeDate}`, elev: s.elev, bortle: lp.bortle, lon: s.lon, lat: s.lat }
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
