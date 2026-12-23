/**
 * 微信小程序原生 Canvas 2D 高精气象·观星·登山渲染引擎
 * 与 GitHub Pages Web 端 100% 视觉同源：
 * - Albers 等面积投影 + 拓扑无缝省界 + 南海诸岛插图
 * - 连续平滑 IDW 气象场（8大模式）+ 0°C 冰冻等温线 + NASA VIIRS 光污染
 * - 60FPS 实时雨雪粒子动效
 * - 欧氏距离山峰去重 + 4方向防遮挡标签 + 80倍丝滑双指缩放与单指拖拽
 */
const core = require('./core.js');
const VIIRS_MINI = require('../data/viirs_mini.js');

const DEG = Math.PI / 180;
const clamp = core.clamp;
const lerp = core.lerp;

const SCALES = {
  temp: [
    [-36, 76, 29, 149], [-24, 37, 99, 235], [-12, 14, 165, 233], [-4, 56, 189, 248],
    [0, 147, 229, 252], [6, 52, 211, 153], [14, 163, 230, 53], [22, 250, 204, 21],
    [30, 249, 115, 22], [38, 220, 38, 38]
  ],
  rain: [
    [0, 13, 22, 38], [0.4, 12, 74, 110], [2.5, 2, 132, 199], [8, 56, 189, 248],
    [18, 99, 102, 241], [35, 168, 85, 247]
  ],
  snow: [
    [0, 13, 22, 38], [0.2, 30, 58, 138], [1.5, 96, 165, 250], [5, 186, 230, 253], [14, 248, 250, 252]
  ],
  cloud: [
    [0, 9, 22, 46], [25, 24, 54, 96], [50, 68, 96, 132], [75, 138, 160, 186], [100, 226, 235, 244]
  ],
  star: [
    [0, 15, 23, 42], [30, 49, 46, 129], [52, 124, 58, 237], [70, 14, 165, 233],
    [85, 16, 185, 129], [100, 253, 224, 71]
  ],
  light: [
    [0, 5, 10, 22], [12, 18, 36, 84], [32, 37, 99, 235], [68, 16, 185, 129],
    [125, 250, 204, 21], [185, 249, 115, 22], [240, 255, 250, 240]
  ],
  delta: [
    [-10, 29, 78, 216], [-5, 56, 189, 248], [-1.5, 100, 116, 139], [0, 30, 41, 59],
    [1.5, 120, 113, 108], [5, 251, 146, 60], [10, 220, 38, 38]
  ]
};

const PRIORITY_CITIES = new Set([
  'beijing', 'shanghai', 'guangzhou', 'harbin', 'urumqi', 'lhasa', 'chengdu', 'wuhan', 'xian',
  'kunming', 'shenyang', 'haikou', 'taipei', 'lanzhou', 'hohhot', 'zhengzhou', 'hangzhou',
  'fuzhou', 'mohe', 'kashgar', 'sanya', 'chongqing', 'xining', 'guiyang', 'nanning', 'jinan',
  'changsha', 'nanchang', 'hongkong', 'lenghu', 'daocheng', 'nyingchi'
]);

// 纯 JS Base64 解码（兼容所有微信基础库，无需 atob）
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Uint8Array(128);
for (let i = 0; i < B64_CHARS.length; i++) B64_LUT[B64_CHARS.charCodeAt(i)] = i;

function decodeBase64Bytes(str) {
  let len = str.length;
  while (len > 0 && str[len - 1] === '=') len--;
  const out = new Uint8Array((len * 3) >> 2);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LUT[str.charCodeAt(i)];
    const b = B64_LUT[str.charCodeAt(i + 1)];
    const c = i + 2 < len ? B64_LUT[str.charCodeAt(i + 2)] : 0;
    const d = i + 3 < len ? B64_LUT[str.charCodeAt(i + 3)] : 0;
    out[p++] = (a << 2) | (b >> 4);
    if (i + 2 < len) out[p++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < len) out[p++] = ((c & 3) << 6) | d;
  }
  return out;
}

const VIIRS_BYTES = decodeBase64Bytes(VIIRS_MINI.b64);

function sampleLightPollution(lon, lat) {
  const w = VIIRS_MINI.w, h = VIIRS_MINI.h;
  const fx = (lon - VIIRS_MINI.lonMin) / (VIIRS_MINI.lonMax - VIIRS_MINI.lonMin) * w;
  const fy = (VIIRS_MINI.latMax - lat) / (VIIRS_MINI.latMax - VIIRS_MINI.latMin) * h;
  const px = clamp(Math.floor(fx), 0, w - 1);
  const py = clamp(Math.floor(fy), 0, h - 1);
  const coreLum = VIIRS_BYTES[py * w + px];
  const xL = clamp(px - 1, 0, w - 1), xR = clamp(px + 1, 0, w - 1);
  const yU = clamp(py - 1, 0, h - 1), yD = clamp(py + 1, 0, h - 1);
  const halo = (coreLum * 2 + VIIRS_BYTES[py * w + xL] + VIIRS_BYTES[py * w + xR] + VIIRS_BYTES[yU * w + px] + VIIRS_BYTES[yD * w + px]) / 6;
  const eff = Math.min(255, coreLum * 0.72 + halo * 0.42);

  let bortle = 1, desc = '极致暗夜 (Bortle 1)';
  if (eff < 2.2) { bortle = 1; desc = '极致暗夜 (Bortle 1)'; }
  else if (eff < 6.5) { bortle = 2; desc = '典型暗夜 (Bortle 2)'; }
  else if (eff < 15) { bortle = 3; desc = '乡村星空 (Bortle 3)'; }
  else if (eff < 30) { bortle = 4; desc = '乡郊过渡 (Bortle 4)'; }
  else if (eff < 58) { bortle = 5; desc = '郊区夜空 (Bortle 5)'; }
  else if (eff < 100) { bortle = 6; desc = '亮郊区 (Bortle 6)'; }
  else if (eff < 148) { bortle = 7; desc = '城乡结合 (Bortle 7)'; }
  else if (eff < 195) { bortle = 8; desc = '城市夜空 (Bortle 8)'; }
  else { bortle = 9; desc = '市中心强光害 (Bortle 9)'; }

  return { lum: +eff.toFixed(1), bortle, desc };
}

function sampleScale(stops, val) {
  if (val <= stops[0][0]) return [stops[0][1], stops[0][2], stops[0][3]];
  const last = stops[stops.length - 1];
  if (val >= last[0]) return [last[1], last[2], last[3]];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (val >= a[0] && val <= b[0]) {
      const t = (val - a[0]) / (b[0] - a[0]);
      return [
        Math.round(lerp(a[1], b[1], t)),
        Math.round(lerp(a[2], b[2], t)),
        Math.round(lerp(a[3], b[3], t))
      ];
    }
  }
  return [last[1], last[2], last[3]];
}

const ALBERS = (() => {
  const phi1 = 25 * DEG, phi2 = 47 * DEG, phi0 = 35.5 * DEG, lam0 = 104.5 * DEG;
  const n = 0.5 * (Math.sin(phi1) + Math.sin(phi2));
  const C = Math.cos(phi1) ** 2 + 2 * n * Math.sin(phi1);
  const rho0 = Math.sqrt(C - 2 * n * Math.sin(phi0)) / n;
  return {
    forward(lon, lat) {
      const phi = lat * DEG;
      const theta = n * (lon * DEG - lam0);
      const rho = Math.sqrt(Math.max(0.0001, C - 2 * n * Math.sin(phi))) / n;
      return [rho * Math.sin(theta), -(rho0 - rho * Math.cos(theta))];
    },
    inverse(x, y) {
      const dy = rho0 + y;
      const rho = Math.hypot(x, dy);
      const theta = Math.atan2(x, dy);
      const sinPhi = clamp((C - (rho * n) ** 2) / (2 * n), -1, 1);
      const phi = Math.asin(sinPhi);
      const lam = lam0 + theta / n;
      return [lam / DEG, phi / DEG];
    }
  };
})();

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r); c.closePath();
}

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

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

class ChinaMapRenderer {
  constructor(canvas, width, height, dpr, geoData, weatherData, peaksRaw) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewW = width;
    this.viewH = height;
    this.dpr = Math.min(dpr || 2, 2);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);

    this.geoData = geoData;
    this.weather = weatherData;
    this.peaks = [];
    this.provinces = [];
    this.nineDash = null;
    this.mainBounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };

    // 移动端流畅 IDW 网格 (180x132，启动 < 25ms，插值平滑无锯齿)
    this.GRID_W = 180;
    this.GRID_H = 132;
    this.K_NEAR = 6;
    this.idwIndices = new Uint16Array(this.GRID_W * this.GRID_H * this.K_NEAR);
    this.idwWeights = new Float32Array(this.GRID_W * this.GRID_H * this.K_NEAR);
    this.gridTempField = new Float32Array(this.GRID_W * this.GRID_H);
    this.gridVIIRS = new Uint8Array(this.GRID_W * this.GRID_H);
    this.gridBortle = new Uint8Array(this.GRID_W * this.GRID_H);
    this.GB = { minX: 0, maxX: 1, minY: 0, maxY: 1 };
    this.stationAlbers = [];

    // Offscreen canvases for smooth heatmap & 1:1 cached static layer
    this.hasOffscreen = typeof wx !== 'undefined' && typeof wx.createOffscreenCanvas === 'function';
    if (this.hasOffscreen) {
      this.gridCanvas = wx.createOffscreenCanvas({ type: '2d', width: this.GRID_W, height: this.GRID_H });
      this.gridCtx = this.gridCanvas.getContext('2d');
      this.gridImg = this.gridCtx.createImageData(this.GRID_W, this.GRID_H);

      this.mapCache = wx.createOffscreenCanvas({ type: '2d', width: this.canvas.width, height: this.canvas.height });
      this.mapCacheCtx = this.mapCache.getContext('2d');
    }

    this.state = {
      mode: 'all',
      dayIndex: weatherData.todayIndex || 7,
      showPeaks: true,
      showZeroLine: true,
      showParticles: true,
      showLabels: true,
      selectedType: 'nation',
      selectedId: null,
      customSpot: null,
      zoom: 1.0,
      panX: 0,
      panY: 0,
      topPad: 140,
      bottomPad: 86,
      gridDirty: true,
      mapDirty: true
    };

    this.drawnPeaks = [];
    this.particles = [];
    this._running = false;
    this._lastTs = Date.now();

    this._prepareGeo();
    this._preparePeaks(peaksRaw);
    this._precomputeIDW();
    this._initParticles();
    this._updateBaseScale();
  }

  _prepareGeo() {
    this.provinces = [];
    this.nineDash = null;
    const b = this.mainBounds;
    for (const feat of this.geoData.features) {
      const adcode = String(feat.properties.adcode || '');
      const name = feat.properties.name || '';
      const rawPolys = feat.geometry.type === 'Polygon' ? [feat.geometry.coordinates] : feat.geometry.coordinates;
      const polys = [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const poly of rawPolys) {
        const rings = [];
        for (const ring of poly) {
          const pts = [];
          for (let i = 0; i < ring.length; i++) {
            const lon = ring[i][0], lat = ring[i][1];
            const [ax, ay] = ALBERS.forward(lon, lat);
            pts.push([ax, ay, lon, lat]);
            if (ax < minX) minX = ax; if (ax > maxX) maxX = ax;
            if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
            if (adcode !== '100000_JD' && lat >= 17.5) {
              if (ax < b.minX) b.minX = ax; if (ax > b.maxX) b.maxX = ax;
              if (ay < b.minY) b.minY = ay; if (ay > b.maxY) b.maxY = ay;
            }
          }
          rings.push(pts);
        }
        polys.push(rings);
      }
      const item = {
        adcode,
        name,
        short: name.replace(/(省|市|自治区|壮族自治区|回族自治区|维吾尔自治区|特别行政区)/g, ''),
        polys,
        bbox: [minX, minY, maxX, maxY]
      };
      if (adcode === '100000_JD') this.nineDash = item;
      else this.provinces.push(item);
    }
  }

  _preparePeaks(peaksRaw) {
    this.peaks = (peaksRaw || [])
      .slice()
      .sort((a, b) => (b[6] - a[6]) || (b[4] - a[4]))
      .map(p => {
        const [ax, ay] = ALBERS.forward(p[2], p[3]);
        return [p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7] || '', ax, ay];
      });
  }

  _precomputeIDW() {
    const padX = (this.mainBounds.maxX - this.mainBounds.minX) * 0.035;
    const padY = (this.mainBounds.maxY - this.mainBounds.minY) * 0.035;
    this.GB = {
      minX: this.mainBounds.minX - padX,
      maxX: this.mainBounds.maxX + padX,
      minY: this.mainBounds.minY - padY,
      maxY: this.mainBounds.maxY + padY
    };
    const sts = this.weather.stations;
    this.stationAlbers = sts.map(st => {
      const [ax, ay] = ALBERS.forward(st.lon, st.lat);
      const lp = sampleLightPollution(st.lon, st.lat);
      st._lum = lp.lum;
      st._bortle = lp.bortle;
      return { ax, ay };
    });

    const nSt = sts.length;
    const K = this.K_NEAR;
    const topD = new Float32Array(K);
    const topI = new Uint16Array(K);

    for (let gy = 0; gy < this.GRID_H; gy++) {
      const ay = this.GB.minY + (gy + 0.5) / this.GRID_H * (this.GB.maxY - this.GB.minY);
      for (let gx = 0; gx < this.GRID_W; gx++) {
        const ax = this.GB.minX + (gx + 0.5) / this.GRID_W * (this.GB.maxX - this.GB.minX);
        const [lon, lat] = ALBERS.inverse(ax, ay);
        const lp = sampleLightPollution(lon, lat);
        const pIdx = gy * this.GRID_W + gx;
        this.gridVIIRS[pIdx] = Math.round(lp.lum);
        this.gridBortle[pIdx] = lp.bortle;

        for (let k = 0; k < K; k++) { topD[k] = 1e9; topI[k] = 0; }
        for (let s = 0; s < nSt; s++) {
          const dx = ax - this.stationAlbers[s].ax, dy = ay - this.stationAlbers[s].ay;
          const d2 = dx * dx + dy * dy;
          if (d2 < topD[K - 1]) {
            let pos = K - 1;
            while (pos > 0 && d2 < topD[pos - 1]) {
              topD[pos] = topD[pos - 1]; topI[pos] = topI[pos - 1]; pos--;
            }
            topD[pos] = d2; topI[pos] = s;
          }
        }
        const base = pIdx * K;
        let wSum = 0;
        for (let k = 0; k < K; k++) {
          const d2 = topD[k] + 0.00018;
          const w = 1 / (d2 * Math.sqrt(d2));
          this.idwIndices[base + k] = topI[k];
          this.idwWeights[base + k] = w;
          wSum += w;
        }
        const inv = 1 / wSum;
        for (let k = 0; k < K; k++) this.idwWeights[base + k] *= inv;
      }
    }
  }

  _initParticles() {
    this.particles = [];
    for (let i = 0; i < 160; i++) {
      this.particles.push({
        stIdx: i % this.weather.stations.length,
        ox: (Math.random() - 0.5) * 0.14,
        oy: (Math.random() - 0.5) * 0.14,
        life: Math.random(),
        speed: 0.45 + Math.random() * 0.75,
        size: 0.7 + Math.random() * 1.1
      });
    }
  }

  _updateBaseScale() {
    const mapW = this.mainBounds.maxX - this.mainBounds.minX;
    const mapH = this.mainBounds.maxY - this.mainBounds.minY;
    const padL = 10, padR = 10;
    const padT = this.state.topPad;
    const padB = this.state.bottomPad;
    const availW = Math.max(160, this.viewW - padL - padR);
    const availH = Math.max(160, this.viewH - padT - padB);
    this.baseScale = Math.min(availW / mapW, availH / mapH);
    this.baseOffX = padL + (availW - mapW * this.baseScale) * 0.5 - this.mainBounds.minX * this.baseScale;
    this.baseOffY = padT + (availH - mapH * this.baseScale) * 0.5 - this.mainBounds.minY * this.baseScale;
    this.state.mapDirty = true;
  }

  setLayoutPads(topPad, bottomPad) {
    this.state.topPad = topPad;
    this.state.bottomPad = bottomPad;
    this._updateBaseScale();
  }

  albersToScreen(ax, ay) {
    const cx = this.viewW * 0.5, cy = this.viewH * 0.5;
    const sx0 = ax * this.baseScale + this.baseOffX;
    const sy0 = ay * this.baseScale + this.baseOffY;
    return [(sx0 - cx) * this.state.zoom + cx + this.state.panX, (sy0 - cy) * this.state.zoom + cy + this.state.panY];
  }

  screenToAlbers(sx, sy) {
    const cx = this.viewW * 0.5, cy = this.viewH * 0.5;
    const sx0 = (sx - this.state.panX - cx) / this.state.zoom + cx;
    const sy0 = (sy - this.state.panY - cy) / this.state.zoom + cy;
    return [(sx0 - this.baseOffX) / this.baseScale, (sy0 - this.baseOffY) / this.baseScale];
  }

  lonLatToScreen(lon, lat) {
    const [ax, ay] = ALBERS.forward(lon, lat);
    return this.albersToScreen(ax, ay);
  }

  screenToLonLat(sx, sy) {
    const [ax, ay] = this.screenToAlbers(sx, sy);
    return ALBERS.inverse(ax, ay);
  }

  centerOnLonLat(lon, lat, targetZoom) {
    const [ax, ay] = ALBERS.forward(lon, lat);
    const z = clamp(targetZoom || Math.max(this.state.zoom, 4.5), 0.85, 80);
    const sx0 = ax * this.baseScale + this.baseOffX;
    const sy0 = ay * this.baseScale + this.baseOffY;
    const cx = this.viewW * 0.5, cy = this.viewH * 0.5;
    this.state.zoom = z;
    this.state.panX = -(sx0 - cx) * z;
    this.state.panY = -(sy0 - cy) * z - 30;
    this.state.mapDirty = true;
  }

  resetView() {
    this.state.zoom = 1.0;
    this.state.panX = 0;
    this.state.panY = 0;
    this.state.mapDirty = true;
  }

  zoomBy(factor, focalX, focalY) {
    const newZoom = clamp(this.state.zoom * factor, 0.85, 80.0);
    const mx = (focalX != null ? focalX : this.viewW * 0.5) - this.viewW * 0.5;
    const my = (focalY != null ? focalY : this.viewH * 0.5) - this.viewH * 0.5;
    const ratio = newZoom / this.state.zoom;
    this.state.panX = mx - (mx - this.state.panX) * ratio;
    this.state.panY = my - (my - this.state.panY) * ratio;
    this.state.zoom = newZoom;
    this.state.mapDirty = true;
  }

  _updateIDWGrid() {
    if (!this.hasOffscreen) return;
    const sts = this.weather.stations;
    const nSt = sts.length;
    const d = this.state.dayIndex;
    const mode = this.state.mode;
    const moon = core.computeMoonPhase(this.weather.dates[d]);

    const tVals = new Float32Array(nSt);
    const mVals = new Float32Array(nSt);
    const humVals = new Float32Array(nSt);
    const windVals = new Float32Array(nSt);

    for (let s = 0; s < nSt; s++) {
      const st = sts[s];
      tVals[s] = st.tmean[d];
      humVals[s] = st.hum[d];
      windVals[s] = st.wind[d];
      if (mode === 'rain') mVals[s] = st.rain[d];
      else if (mode === 'snow') mVals[s] = st.snow[d];
      else if (mode === 'cloud') mVals[s] = st.cloud[d];
      else if (mode === 'star') mVals[s] = st.cloud[d];
      else if (mode === 'delta') mVals[s] = st.delta[d];
      else mVals[s] = st.tmean[d];
    }

    const scale = SCALES[mode] || SCALES.temp;
    const data = this.gridImg.data;
    const total = this.GRID_W * this.GRID_H;
    const K = this.K_NEAR;

    for (let p = 0; p < total; p++) {
      const base = p * K;
      let tv = 0, mv = 0, hv = 0, wv = 0;
      for (let k = 0; k < K; k++) {
        const idx = this.idwIndices[base + k], w = this.idwWeights[base + k];
        tv += tVals[idx] * w;
        mv += mVals[idx] * w;
        if (mode === 'star') { hv += humVals[idx] * w; wv += windVals[idx] * w; }
      }
      this.gridTempField[p] = tv;

      let rgb;
      if (mode === 'light') {
        rgb = sampleScale(SCALES.light, this.gridVIIRS[p]);
      } else if (mode === 'star') {
        const sc = core.computeStargazingScore(mv, hv, wv, tv, this.gridBortle[p], moon.illum).total;
        rgb = sampleScale(SCALES.star, sc);
      } else {
        rgb = sampleScale(scale, mv);
      }
      const o = p * 4;
      data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 242;
    }

    this.gridCtx.putImageData(this.gridImg, 0, 0);
    this.state.gridDirty = false;
  }

  _traceFeaturePolys(c, feat) {
    for (const poly of feat.polys) {
      for (const ring of poly) {
        if (ring.length < 3) continue;
        if (ring[0][3] < 17.5) continue;
        const [sx0, sy0] = this.albersToScreen(ring[0][0], ring[0][1]);
        c.moveTo(sx0, sy0);
        for (let i = 1; i < ring.length; i++) {
          const [sx, sy] = this.albersToScreen(ring[i][0], ring[i][1]);
          c.lineTo(sx, sy);
        }
        c.closePath();
      }
    }
  }

  _drawZeroIsotherm(c) {
    if (!this.state.showZeroLine) return;
    c.save();
    c.strokeStyle = 'rgba(224, 242, 254, 0.85)';
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]);
    c.beginPath();
    const dx = (this.GB.maxX - this.GB.minX) / this.GRID_W;
    const dy = (this.GB.maxY - this.GB.minY) / this.GRID_H;
    const f = this.gridTempField;
    for (let y = 0; y < this.GRID_H - 1; y++) {
      const ay0 = this.GB.minY + (y + 0.5) * dy, ay1 = ay0 + dy;
      for (let x = 0; x < this.GRID_W - 1; x++) {
        const a = f[y * this.GRID_W + x], b = f[y * this.GRID_W + x + 1];
        const d = f[(y + 1) * this.GRID_W + x], e = f[(y + 1) * this.GRID_W + x + 1];
        const mask = (a >= 0 ? 8 : 0) | (b >= 0 ? 4 : 0) | (e >= 0 ? 2 : 0) | (d >= 0 ? 1 : 0);
        if (mask === 0 || mask === 15) continue;
        const ax0 = this.GB.minX + (x + 0.5) * dx, ax1 = ax0 + dx;
        const pts = [];
        if ((a >= 0) !== (b >= 0)) pts.push([ax0 + (-a / (b - a)) * dx, ay0]);
        if ((b >= 0) !== (e >= 0)) pts.push([ax1, ay0 + (-b / (e - b)) * dy]);
        if ((d >= 0) !== (e >= 0)) pts.push([ax0 + (-d / (e - d)) * dx, ay1]);
        if ((a >= 0) !== (d >= 0)) pts.push([ax0, ay0 + (-a / (d - a)) * dy]);
        if (pts.length >= 2) {
          const [p0x, p0y] = this.albersToScreen(pts[0][0], pts[0][1]);
          const [p1x, p1y] = this.albersToScreen(pts[1][0], pts[1][1]);
          c.moveTo(p0x, p0y); c.lineTo(p1x, p1y);
        }
      }
    }
    c.stroke();
    c.restore();
  }

  _drawGraticule(c) {
    c.save();
    c.strokeStyle = 'rgba(148, 163, 184, 0.065)';
    c.lineWidth = 1;
    for (let lat = 15; lat <= 55; lat += 5) {
      c.beginPath();
      for (let lon = 68; lon <= 142; lon += 3) {
        const [sx, sy] = this.lonLatToScreen(lon, lat);
        if (lon === 68) c.moveTo(sx, sy); else c.lineTo(sx, sy);
      }
      c.stroke();
    }
    for (let lon = 70; lon <= 140; lon += 10) {
      c.beginPath();
      for (let lat = 15; lat <= 55; lat += 3) {
        const [sx, sy] = this.lonLatToScreen(lon, lat);
        if (lat === 15) c.moveTo(sx, sy); else c.lineTo(sx, sy);
      }
      c.stroke();
    }
    c.restore();
  }

  _drawPeaksLayer(c) {
    this.drawnPeaks = [];
    if (!this.state.showPeaks || !this.peaks.length) return;
    const z = this.state.zoom;
    const minPrio = z >= 3.2 ? 0 : (z >= 1.7 ? 1 : 2);
    const minDist = z >= 18 ? 22 : (z >= 6 ? 26 : 24);
    const minDist2 = minDist * minDist;
    const visiblePeaks = [];

    c.save();
    for (let i = 0; i < this.peaks.length; i++) {
      const p = this.peaks[i];
      const isSel = this.state.selectedType === 'peak' && this.state.selectedId === p[0];
      if (!isSel && p[6] < minPrio) continue;

      const [sx, sy] = this.albersToScreen(p[8], p[9]);
      if (sx < -15 || sx > this.viewW + 15 || sy < -15 || sy > this.viewH + 15) continue;

      if (!isSel) {
        let tooClose = false;
        for (let j = 0; j < this.drawnPeaks.length; j++) {
          const dx = sx - this.drawnPeaks[j].sx, dy = sy - this.drawnPeaks[j].sy;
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
      c.fillStyle = isSel ? '#fde047' : (p[6] >= 2 ? '#34d399' : 'rgba(110, 231, 183, 0.86)');
      c.fill();
      c.strokeStyle = 'rgba(6, 11, 20, 0.9)';
      c.lineWidth = 1.0;
      c.stroke();

      const rec = { p, sx, sy, isSel };
      this.drawnPeaks.push(rec);
      if (z >= 5.0 || isSel) visiblePeaks.push(rec);
    }

    if (visiblePeaks.length && this.state.showLabels) {
      c.font = '600 10px sans-serif';
      c.textBaseline = 'middle';
      const lblOcc = this.drawnPeaks.map(d => [d.sx - 7, d.sy - 7, d.sx + 7, d.sy + 7]);
      visiblePeaks.sort((a, b) => (b.isSel ? 1 : 0) - (a.isSel ? 1 : 0));
      for (const { p, sx, sy, isSel } of visiblePeaks.slice(0, 42)) {
        const txt = `${p[0].split('·')[0]} ${p[4]}m`;
        const tw = c.measureText(txt).width;
        const bw = tw + 8, bh = 16;
        const cands = [
          [sx + 8, sy - bh / 2],
          [sx - bw - 8, sy - bh / 2],
          [sx - bw / 2, sy - bh - 7],
          [sx - bw / 2, sy + 8]
        ];
        let chosen = null;
        for (const [cx, cy] of cands) {
          if (cx < 6 || cx + bw > this.viewW - 6 || cy < this.state.topPad - 10 || cy + bh > this.viewH - this.state.bottomPad) continue;
          const collides = lblOcc.some(b => cx < b[2] + 3 && cx + bw > b[0] - 3 && cy < b[3] + 2 && cy + bh > b[1] - 2);
          if (!collides) { chosen = [cx, cy]; break; }
        }
        if (!chosen && isSel) chosen = [sx + 8, sy - bh / 2];
        if (!chosen) continue;
        const [bx, by] = chosen;
        lblOcc.push([bx, by, bx + bw, by + bh]);
        c.fillStyle = isSel ? 'rgba(250,204,21,0.95)' : 'rgba(6,18,22,0.82)';
        c.strokeStyle = isSel ? 'rgba(255,255,255,0.6)' : 'rgba(52,211,153,0.28)';
        c.lineWidth = 0.8;
        roundRect(c, bx, by, bw, bh, 4);
        c.fill(); c.stroke();
        c.fillStyle = isSel ? '#060b14' : '#a7f3d0';
        c.fillText(txt, bx + 4, by + bh / 2 + 0.5);
      }
    }
    c.restore();
  }

  _drawStationsAndLabels(c) {
    const sts = this.weather.stations;
    const d = this.state.dayIndex;
    const mode = this.state.mode;
    const moon = core.computeMoonPhase(this.weather.dates[d]);

    const placedBoxes = [
      [0, this.viewH - this.state.bottomPad - 58, 178, this.viewH],
      [this.viewW - 56, this.viewH - this.state.bottomPad - 140, this.viewW, this.viewH]
    ];

    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      if (st.grid) continue;
      const [sx, sy] = this.albersToScreen(this.stationAlbers[i].ax, this.stationAlbers[i].ay);
      if (sx < -12 || sx > this.viewW + 12 || sy < -12 || sy > this.viewH + 12) continue;
      const isSel = this.state.selectedType === 'station' && this.state.selectedId === st.id;
      const r = isSel ? 4.8 : (st.capital ? 2.8 : 1.8);
      c.beginPath(); c.arc(sx, sy, r, 0, Math.PI * 2);
      c.fillStyle = isSel ? '#fde047' : (st.capital ? 'rgba(255,255,255,0.9)' : 'rgba(203,213,225,0.5)');
      c.fill();
      c.strokeStyle = 'rgba(7,12,22,0.85)'; c.lineWidth = 1; c.stroke();
    }

    if (!this.state.showLabels) return;
    const order = [];
    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      if (st.grid) continue;
      let prio = 0;
      if (this.state.selectedType === 'station' && this.state.selectedId === st.id) prio += 1000;
      if (PRIORITY_CITIES.has(st.id)) prio += 100;
      if (st.capital) prio += 40;
      if (mode === 'rain' && st.rain[d] >= 1) prio += 80 + st.rain[d];
      if (mode === 'snow' && st.snow[d] >= 0.5) prio += 80 + st.snow[d] * 5;
      order.push({ st, idx: i, prio });
    }
    order.sort((a, b) => b.prio - a.prio);

    c.font = '600 10px sans-serif';
    c.textBaseline = 'middle';
    const minY = this.state.topPad + 8;
    const maxY = this.viewH - this.state.bottomPad - 12;

    for (const item of order) {
      const { st, idx } = item;
      if (this.state.zoom < 1.35 && !PRIORITY_CITIES.has(st.id) && item.prio < 80) continue;
      const [sx, sy] = this.albersToScreen(this.stationAlbers[idx].ax, this.stationAlbers[idx].ay);
      if (sx < 8 || sx > this.viewW - 10 || sy < minY || sy > maxY) continue;

      let badgeText = '', wxKind = null;
      if (mode === 'rain') {
        if (st.rain[d] < 0.2 && this.state.zoom < 1.5 && item.prio < 500) continue;
        badgeText = st.rain[d] >= 0.1 ? `${st.rain[d].toFixed(1)}mm` : '无雨';
      } else if (mode === 'snow') {
        if (st.snow[d] < 0.1 && this.state.zoom < 1.5 && item.prio < 500) continue;
        badgeText = st.snow[d] >= 0.1 ? `${st.snow[d].toFixed(1)}cm` : '无雪';
      } else if (mode === 'cloud') {
        badgeText = `${Math.round(st.cloud[d])}%`;
      } else if (mode === 'star') {
        const sc = core.computeStargazingScore(st.cloud[d], st.hum[d], st.wind[d], st.tmin[d], st._bortle || 4, moon.illum).total;
        badgeText = `${sc}分`;
      } else if (mode === 'light') {
        badgeText = `B${st._bortle || 4}`;
      } else if (mode === 'delta') {
        badgeText = `${st.delta[d] >= 0 ? '+' : ''}${st.delta[d].toFixed(1)}°`;
      } else {
        const wx = core.wmoInfo(st.code[d], st.rain[d], st.snow[d]);
        if (mode === 'all') wxKind = wx.kind;
        badgeText = `${Math.round(st.tmean[d])}°`;
      }

      const labelText = `${st.city} ${badgeText}`;
      const iconSlot = wxKind ? 11 : 0;
      const tw = c.measureText(labelText).width;
      const bw = tw + 9 + iconSlot, bh = 16;
      const by = sy - bh / 2;

      let bx = null;
      for (const candX of [sx + 6, sx - bw - 6]) {
        if (candX < 6 || candX + bw > this.viewW - 6) continue;
        const collides = placedBoxes.some(b => candX < b[2] + 5 && candX + bw > b[0] - 5 && by < b[3] + 4 && by + bh > b[1] - 4);
        if (!collides) { bx = candX; break; }
      }
      if (bx === null) continue;
      placedBoxes.push([bx, by, bx + bw, by + bh]);

      const isHi = this.state.selectedType === 'station' && this.state.selectedId === st.id;
      c.fillStyle = isHi ? 'rgba(14, 165, 233, 0.92)' : 'rgba(8, 14, 26, 0.78)';
      c.strokeStyle = isHi ? 'rgba(255, 255, 255, 0.85)' : 'rgba(148, 163, 184, 0.25)';
      c.lineWidth = isHi ? 1.2 : 0.8;
      roundRect(c, bx, by, bw, bh, 5);
      c.fill(); c.stroke();
      if (wxKind) drawMiniWxIcon(c, wxKind, bx + 7.5, sy);
      c.fillStyle = '#f8fafc';
      c.fillText(labelText, bx + 4.5 + iconSlot, sy + 0.5);
    }
  }

  _drawSouthChinaSeaInset(c) {
    const boxW = 64, boxH = 82;
    const x = this.viewW - boxW - 58;
    const y = this.viewH - this.state.bottomPad - boxH - 8;
    c.save();
    c.fillStyle = 'rgba(8, 15, 29, 0.86)';
    c.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    c.lineWidth = 1;
    roundRect(c, x, y, boxW, boxH, 7);
    c.fill(); c.stroke();
    c.save();
    roundRect(c, x + 1, y + 1, boxW - 2, boxH - 2, 6);
    c.clip();
    const lonMin = 105.2, lonMax = 122.5, latMin = 2.8, latMax = 24.2;
    const proj = (lon, lat) => [x + ((lon - lonMin) / (lonMax - lonMin)) * boxW, y + (1 - (lat - latMin) / (latMax - latMin)) * boxH];
    if (this.nineDash) {
      c.beginPath();
      for (const poly of this.nineDash.polys) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          const [px0, py0] = proj(ring[0][2], ring[0][3]);
          c.moveTo(px0, py0);
          for (let i = 1; i < ring.length; i++) {
            const [px, py] = proj(ring[i][2], ring[i][3]);
            c.lineTo(px, py);
          }
        }
      }
      c.strokeStyle = 'rgba(226, 232, 240, 0.72)'; c.lineWidth = 1.1; c.stroke();
    }
    c.fillStyle = 'rgba(203, 213, 225, 0.82)';
    c.font = '600 8.5px sans-serif';
    c.fillText('南海诸岛', x + 5, y + boxH - 5);
    c.restore(); c.restore();
  }

  _rebuildMapCache() {
    if (this.state.gridDirty) this._updateIDWGrid();
    const c = this.hasOffscreen ? this.mapCacheCtx : this.ctx;
    c.save();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#060b14';
    c.fillRect(0, 0, this.viewW, this.viewH);

    this._drawGraticule(c);

    // Subtle map silhouette shadow
    c.save();
    c.beginPath();
    for (const f of this.provinces) this._traceFeaturePolys(c, f);
    c.fillStyle = '#0d1729';
    c.fill();
    c.restore();

    // Clipped continuous IDW smooth meteorological heatmap + 0°C isotherm
    if (this.hasOffscreen) {
      c.save();
      c.beginPath();
      for (const f of this.provinces) this._traceFeaturePolys(c, f);
      c.clip();
      const [x0, y0] = this.albersToScreen(this.GB.minX, this.GB.minY);
      const [x1, y1] = this.albersToScreen(this.GB.maxX, this.GB.maxY);
      c.imageSmoothingEnabled = true;
      c.drawImage(this.gridCanvas, x0, y0, x1 - x0, y1 - y0);
      if (this.state.mode === 'all' || this.state.mode === 'temp') this._drawZeroIsotherm(c);
      c.restore();
    }

    // Crisp provincial borders
    c.save();
    c.beginPath();
    for (const f of this.provinces) this._traceFeaturePolys(c, f);
    c.strokeStyle = 'rgba(226, 232, 240, 0.28)';
    c.lineWidth = 0.85;
    c.stroke();
    c.restore();

    this._drawPeaksLayer(c);
    this._drawStationsAndLabels(c);
    this._drawSouthChinaSeaInset(c);
    c.restore();
    this.state.mapDirty = false;
  }

  _drawWeatherParticles(c, dt) {
    if (!this.state.showParticles) return;
    const mode = this.state.mode;
    if (mode !== 'all' && mode !== 'rain' && mode !== 'snow') return;
    const d = this.state.dayIndex;
    const sts = this.weather.stations;

    c.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dt * p.speed;
      if (p.life >= 1) {
        p.life -= 1;
        p.ox = (Math.random() - 0.5) * 0.14;
        p.oy = (Math.random() - 0.5) * 0.14;
      }
      const st = sts[p.stIdx];
      const rain = st.rain[d], snow = st.snow[d];
      const showSnow = snow >= 0.12 && (mode === 'all' || mode === 'snow');
      const showRain = !showSnow && rain >= 0.4 && (mode === 'all' || mode === 'rain');
      if (!showSnow && !showRain) continue;

      const al = this.stationAlbers[p.stIdx];
      const [baseX, baseY] = this.albersToScreen(al.ax + p.ox, al.ay + p.oy);
      if (baseX < -20 || baseX > this.viewW + 20 || baseY < this.state.topPad - 20 || baseY > this.viewH - this.state.bottomPad + 20) continue;

      const intensity = showSnow ? clamp(snow / 4.5, 0.25, 1.3) : clamp(rain / 12, 0.25, 1.3);
      const alpha = Math.sin(p.life * Math.PI) * Math.min(0.92, 0.45 + intensity * 0.45);
      if (showSnow) {
        const x = baseX + Math.sin(p.life * 6.2 + i) * 7;
        const y = baseY - 14 + p.life * 28;
        c.fillStyle = `rgba(241, 245, 249, ${alpha.toFixed(2)})`;
        c.beginPath(); c.arc(x, y, 1.3 + p.size * 0.95, 0, Math.PI * 2); c.fill();
      } else {
        const len = (6 + p.size * 6) * (0.7 + intensity * 0.5);
        const x = baseX - p.life * 8;
        const y = baseY - 18 + p.life * 36;
        c.strokeStyle = `rgba(125, 211, 252, ${alpha.toFixed(2)})`;
        c.lineWidth = 1.1;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x - 2.8, y + len); c.stroke();
      }
    }
    c.restore();
  }

  _drawCustomPin(c) {
    const sp = this.state.customSpot;
    if (!sp || (this.state.selectedType !== 'custom' && this.state.selectedType !== 'peak')) return;
    const [sx, sy] = this.lonLatToScreen(sp.lon, sp.lat);
    const pulse = ((Date.now() * 0.002) % 1);
    c.save();
    c.beginPath();
    c.arc(sx, sy, 6 + pulse * 16, 0, Math.PI * 2);
    c.strokeStyle = `rgba(250, 204, 21, ${(1 - pulse) * 0.85})`;
    c.lineWidth = 2;
    c.stroke();
    c.beginPath();
    c.arc(sx, sy, 5.2, 0, Math.PI * 2);
    c.fillStyle = '#fde047';
    c.fill();
    c.strokeStyle = '#060b14';
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }

  renderFrame() {
    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.008, (now - this._lastTs) / 1000));
    this._lastTs = now;

    if (this.hasOffscreen) {
      if (this.state.mapDirty) this._rebuildMapCache();
      this.ctx.save();
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.ctx.drawImage(this.mapCache, 0, 0);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawWeatherParticles(this.ctx, dt);
      this._drawCustomPin(this.ctx);
      this.ctx.restore();
    } else {
      this._rebuildMapCache();
      this.ctx.save();
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawWeatherParticles(this.ctx, dt);
      this._drawCustomPin(this.ctx);
      this.ctx.restore();
    }
  }

  start() {
    if (this._running) return;
    this._running = true;
    const raf = (fn) => {
      if (this.canvas && typeof this.canvas.requestAnimationFrame === 'function') {
        this._rafId = this.canvas.requestAnimationFrame(fn);
      } else {
        this._rafId = setTimeout(fn, 16);
      }
    };
    const loop = () => {
      if (!this._running) return;
      this.renderFrame();
      raf(loop);
    };
    raf(loop);
  }

  stop() {
    this._running = false;
    if (this._rafId && this.canvas && typeof this.canvas.cancelAnimationFrame === 'function') {
      this.canvas.cancelAnimationFrame(this._rafId);
    }
  }

  hitTest(sx, sy) {
    // 1. Visible peak triangles
    if (this.state.showPeaks) {
      let best = null, bestD = 22 * 22;
      for (const d of this.drawnPeaks) {
        const d2 = (sx - d.sx) ** 2 + (sy - d.sy) ** 2;
        if (d2 < bestD) { bestD = d2; best = d.p; }
      }
      if (best) return { type: 'peak', payload: best };
    }
    // 2. Named cities
    let bestSt = null, bestStD = 20 * 20;
    for (let i = 0; i < this.weather.stations.length; i++) {
      const st = this.weather.stations[i];
      if (st.grid) continue;
      const [px, py] = this.albersToScreen(this.stationAlbers[i].ax, this.stationAlbers[i].ay);
      const d2 = (sx - px) ** 2 + (sy - py) ** 2;
      if (d2 < bestStD) { bestStD = d2; bestSt = st; }
    }
    if (bestSt) return { type: 'station', payload: bestSt };
    // 3. Province / arbitrary point
    const [ax, ay] = this.screenToAlbers(sx, sy);
    const [lon, lat] = ALBERS.inverse(ax, ay);
    for (const f of this.provinces) {
      const [minX, minY, maxX, maxY] = f.bbox;
      if (ax < minX || ax > maxX || ay < minY || ay > maxY) continue;
      for (const poly of f.polys) {
        if (pointInRing(ax, ay, poly[0])) {
          if (!poly.slice(1).some(h => pointInRing(ax, ay, h))) {
            return { type: 'point', province: f.name, short: f.short, lon, lat };
          }
        }
      }
    }
    return null;
  }
}

module.exports = {
  ChinaMapRenderer,
  sampleLightPollution,
  SCALES
};
