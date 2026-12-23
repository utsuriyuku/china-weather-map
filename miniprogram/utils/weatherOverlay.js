/**
 * 纯 JS Web-Mercator 气象平滑热力图 + 0°C 等温线 + NASA VIIRS 光污染 PNG 生成器
 * 专供微信小程序 <map> mapCtx.addGroundOverlay 使用：
 * - 与真实腾讯地图（矢量/卫星）像素级经纬度贴合，零延迟原生 60FPS 硬件缩放
 * - 严格按中国陆地轮廓裁剪（海洋完全透明，只着色陆地，告别一坨坨圆点！）
 * - 纯 JS 生成标准 PNG（零 offscreenCanvas / drawImage 兼容性坑，Android/iOS 100% 必显示）
 */
const core = require('./core.js');
const VIIRS_MINI = require('../data/viirs_mini.js');

const DEG = Math.PI / 180;
const clamp = core.clamp;
const lerp = core.lerp;

// 精确覆盖中国大陆 + 台湾 + 海南的 Web Mercator 地理包围盒
const BOUNDS = {
  lonMin: 73.2,
  lonMax: 135.4,
  latMin: 17.8,
  latMax: 53.8
};

function latToMercY(lat) {
  const rad = clamp(lat, -85, 85) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}
function mercYToLat(my) {
  return (2 * Math.atan(Math.exp(my)) - Math.PI / 2) / DEG;
}

const MERC_Y_MIN = latToMercY(BOUNDS.latMin);
const MERC_Y_MAX = latToMercY(BOUNDS.latMax);

const SCALES = {
  temp: [
    [-36, 76, 29, 149], [-24, 37, 99, 235], [-12, 14, 165, 233], [-4, 56, 189, 248],
    [0, 147, 229, 252], [6, 52, 211, 153], [14, 163, 230, 53], [22, 250, 204, 21],
    [30, 249, 115, 22], [38, 220, 38, 38]
  ],
  rain: [
    [0, 13, 22, 38], [0.3, 12, 74, 110], [2.5, 2, 132, 199], [8, 56, 189, 248],
    [18, 99, 102, 241], [35, 168, 85, 247]
  ],
  snow: [
    [0, 13, 22, 38], [0.15, 30, 58, 138], [1.5, 96, 165, 250], [5, 186, 230, 253], [14, 248, 250, 252]
  ],
  cloud: [
    [0, 15, 23, 42], [25, 30, 58, 102], [50, 74, 104, 140], [75, 148, 170, 196], [100, 236, 242, 248]
  ],
  star: [
    [0, 15, 23, 42], [30, 49, 46, 129], [52, 124, 58, 237], [70, 14, 165, 233],
    [85, 16, 185, 129], [100, 253, 224, 71]
  ],
  light: [
    [0, 6, 12, 26], [12, 18, 36, 84], [32, 37, 99, 235], [68, 16, 185, 129],
    [125, 250, 204, 21], [185, 249, 115, 22], [240, 255, 250, 240]
  ],
  delta: [
    [-10, 29, 78, 216], [-5, 56, 189, 248], [-1.5, 100, 116, 139], [0, 30, 41, 59],
    [1.5, 120, 113, 108], [5, 251, 146, 60], [10, 220, 38, 38]
  ]
};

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

// 纯 JS Base64 解码 VIIRS 光污染图
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Uint8Array(128);
for (let i = 0; i < B64_CHARS.length; i++) B64_LUT[B64_CHARS.charCodeAt(i)] = i;

const VIIRS_BYTES = (() => {
  const str = VIIRS_MINI.b64;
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
})();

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
  let bortle = 1;
  if (eff < 2.2) bortle = 1;
  else if (eff < 6.5) bortle = 2;
  else if (eff < 15) bortle = 3;
  else if (eff < 30) bortle = 4;
  else if (eff < 58) bortle = 5;
  else if (eff < 100) bortle = 6;
  else if (eff < 148) bortle = 7;
  else if (eff < 195) bortle = 8;
  else bortle = 9;
  return { lum: +eff.toFixed(1), bortle };
}

// ==================== 纯 JS 标准 PNG 编码器 (Stored Zlib) ====================
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(bytes, start, len) {
  let c = 0xffffffff;
  const end = start + len;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function writeU32BE(buf, off, val) {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function encodeRGBAtoPNG(rgba, width, height) {
  const rowStride = width * 4 + 1;
  const rawLen = rowStride * height;
  const raw = new Uint8Array(rawLen);
  for (let y = 0; y < height; y++) {
    const rOff = y * rowStride;
    raw[rOff] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rOff + 1);
  }

  // Adler-32 over raw scanlines
  let s1 = 1, s2 = 0;
  for (let i = 0; i < rawLen; i++) {
    s1 = (s1 + raw[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  const adler = ((s2 << 16) | s1) >>> 0;

  // Stored DEFLATE blocks (max 65535 bytes per block)
  const maxBlock = 65535;
  const numBlocks = Math.ceil(rawLen / maxBlock);
  const zlibLen = 2 + rawLen + numBlocks * 5 + 4;
  const zlib = new Uint8Array(zlibLen);
  zlib[0] = 0x78; zlib[1] = 0x01; // zlib header (no compression)
  let zp = 2, rp = 0;
  for (let b = 0; b < numBlocks; b++) {
    const len = Math.min(maxBlock, rawLen - rp);
    const isLast = (b === numBlocks - 1) ? 1 : 0;
    zlib[zp++] = isLast;
    zlib[zp++] = len & 0xff;
    zlib[zp++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlib[zp++] = nlen & 0xff;
    zlib[zp++] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(rp, rp + len), zp);
    zp += len;
    rp += len;
  }
  writeU32BE(zlib, zp, adler);

  // Assemble PNG chunks: Signature(8) + IHDR(25) + IDAT(12 + zlibLen) + IEND(12)
  const totalLen = 8 + 25 + (12 + zlibLen) + 12;
  const png = new Uint8Array(totalLen);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);

  let p = 8;
  // IHDR
  writeU32BE(png, p, 13); p += 4;
  const ihdrStart = p;
  png.set([73, 72, 68, 82], p); p += 4;
  writeU32BE(png, p, width); p += 4;
  writeU32BE(png, p, height); p += 4;
  png[p++] = 8; png[p++] = 6; png[p++] = 0; png[p++] = 0; png[p++] = 0;
  writeU32BE(png, p, crc32(png, ihdrStart, 17)); p += 4;

  // IDAT
  writeU32BE(png, p, zlibLen); p += 4;
  const idatStart = p;
  png.set([73, 68, 65, 84], p); p += 4;
  png.set(zlib, p); p += zlibLen;
  writeU32BE(png, p, crc32(png, idatStart, 4 + zlibLen)); p += 4;

  // IEND
  writeU32BE(png, p, 0); p += 4;
  const iendStart = p;
  png.set([73, 69, 78, 68], p); p += 4;
  writeU32BE(png, p, crc32(png, iendStart, 4));
  return png.buffer;
}

// ==================== 扫描线中国陆地掩码 + IDW 预计算 ====================
class WeatherOverlayGenerator {
  constructor(geoData, weatherData, width, height) {
    this.W = width || 168;
    this.H = height || 124;
    this.weather = weatherData;
    this.K = 6;
    this.landMask = new Uint8Array(this.W * this.H);
    this.idwIndices = new Uint16Array(this.W * this.H * this.K);
    this.idwWeights = new Float32Array(this.W * this.H * this.K);
    this.gridVIIRS = new Uint8Array(this.W * this.H);
    this.gridBortle = new Uint8Array(this.W * this.H);
    this.tempField = new Float32Array(this.W * this.H);
    this.rgba = new Uint8Array(this.W * this.H * 4);
    this._buildLandMask(geoData);
    this._precomputeIDW();
  }

  _buildLandMask(geoData) {
    // 收集全部中国省份外环（跳过南海九段线），用扫描线算法一次性光栅化陆地掩码
    const rings = [];
    for (const feat of geoData.features) {
      if (String(feat.properties.adcode || '') === '100000_JD') continue;
      const polys = feat.geometry.type === 'Polygon' ? [feat.geometry.coordinates] : feat.geometry.coordinates;
      for (const poly of polys) {
        const outer = poly[0];
        if (!outer || outer.length < 3 || outer[0][1] < 17.5) continue;
        // 转换到栅格像素坐标系 (px, py)
        const pxRing = [];
        for (let i = 0; i < outer.length; i++) {
          const px = (outer[i][0] - BOUNDS.lonMin) / (BOUNDS.lonMax - BOUNDS.lonMin) * this.W;
          const py = (MERC_Y_MAX - latToMercY(outer[i][1])) / (MERC_Y_MAX - MERC_Y_MIN) * this.H;
          pxRing.push([px, py]);
        }
        rings.push(pxRing);
      }
    }

    const xs = [];
    for (let y = 0; y < this.H; y++) {
      const scanY = y + 0.5;
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        xs.length = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const y1 = ring[i][1], y2 = ring[j][1];
          if ((y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY)) {
            const x = ring[i][0] + (scanY - y1) / (y2 - y1) * (ring[j][0] - ring[i][0]);
            xs.push(x);
          }
        }
        if (xs.length < 2) continue;
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const x0 = Math.max(0, Math.floor(xs[k]));
          const x1 = Math.min(this.W - 1, Math.ceil(xs[k + 1]));
          const rowBase = y * this.W;
          for (let x = x0; x <= x1; x++) this.landMask[rowBase + x] = 1;
        }
      }
    }
  }

  _precomputeIDW() {
    const sts = this.weather.stations;
    const nSt = sts.length;
    const stX = new Float32Array(nSt);
    const stY = new Float32Array(nSt);
    for (let i = 0; i < nSt; i++) {
      stX[i] = sts[i].lon;
      stY[i] = sts[i].lat;
    }

    const K = this.K;
    const topD = new Float32Array(K);
    const topI = new Uint16Array(K);

    for (let y = 0; y < this.H; y++) {
      const my = MERC_Y_MAX - (y + 0.5) / this.H * (MERC_Y_MAX - MERC_Y_MIN);
      const lat = mercYToLat(my);
      const cosLat = Math.cos(lat * DEG);
      for (let x = 0; x < this.W; x++) {
        const pIdx = y * this.W + x;
        if (!this.landMask[pIdx]) continue;

        const lon = BOUNDS.lonMin + (x + 0.5) / this.W * (BOUNDS.lonMax - BOUNDS.lonMin);
        const lp = sampleLightPollution(lon, lat);
        this.gridVIIRS[pIdx] = Math.round(lp.lum);
        this.gridBortle[pIdx] = lp.bortle;

        for (let k = 0; k < K; k++) { topD[k] = 1e9; topI[k] = 0; }
        for (let s = 0; s < nSt; s++) {
          const dx = (lon - stX[s]) * cosLat;
          const dy = lat - stY[s];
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
          const d2 = topD[k] + 0.12;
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

  renderPNG(mode, dayPos) {
    const sts = this.weather.stations;
    const nSt = sts.length;
    const maxD = this.weather.dates.length - 1;
    const pos = clamp(Number(dayPos) || 0, 0, maxD);
    const i0 = Math.floor(pos);
    const i1 = Math.min(maxD, i0 + 1);
    const frac = pos - i0;
    const d = Math.round(pos);
    const moon = core.computeMoonPhase(this.weather.dates[d]);

    const tVals = new Float32Array(nSt);
    const mVals = new Float32Array(nSt);
    const humVals = new Float32Array(nSt);
    const windVals = new Float32Array(nSt);

    for (let s = 0; s < nSt; s++) {
      const st = sts[s];
      tVals[s] = lerp(st.tmean[i0], st.tmean[i1], frac);
      humVals[s] = lerp(st.hum[i0], st.hum[i1], frac);
      windVals[s] = lerp(st.wind[i0], st.wind[i1], frac);
      if (mode === 'rain') mVals[s] = lerp(st.rain[i0], st.rain[i1], frac);
      else if (mode === 'snow') mVals[s] = lerp(st.snow[i0], st.snow[i1], frac);
      else if (mode === 'cloud') mVals[s] = lerp(st.cloud[i0], st.cloud[i1], frac);
      else if (mode === 'star') mVals[s] = lerp(st.cloud[i0], st.cloud[i1], frac);
      else if (mode === 'delta') mVals[s] = lerp(st.delta[i0], st.delta[i1], frac);
      else mVals[s] = tVals[s];
    }

    const scale = SCALES[mode] || SCALES.temp;
    const total = this.W * this.H;
    const K = this.K;
    const rgba = this.rgba;
    rgba.fill(0);

    for (let p = 0; p < total; p++) {
      if (!this.landMask[p]) continue;
      const base = p * K;
      let tv = 0, mv = 0, hv = 0, wv = 0;
      for (let k = 0; k < K; k++) {
        const idx = this.idwIndices[base + k], w = this.idwWeights[base + k];
        tv += tVals[idx] * w;
        mv += mVals[idx] * w;
        if (mode === 'star') { hv += humVals[idx] * w; wv += windVals[idx] * w; }
      }
      this.tempField[p] = tv;

      let rgb;
      let alpha = 195;
      if (mode === 'light') {
        const lum = this.gridVIIRS[p];
        rgb = sampleScale(SCALES.light, lum);
        alpha = lum < 3 ? 135 : 215;
      } else if (mode === 'star') {
        const sc = core.computeStargazingScore(mv, hv, wv, tv, this.gridBortle[p], moon.illum).total;
        rgb = sampleScale(SCALES.star, sc);
        alpha = 195;
      } else if (mode === 'rain') {
        if (mv < 0.15) continue; // 无雨区保持真实地图透亮可见！
        rgb = sampleScale(SCALES.rain, mv);
        alpha = Math.min(220, Math.round(95 + mv * 10));
      } else if (mode === 'snow') {
        if (mv < 0.08) continue; // 无雪区保持真实地图透亮可见！
        rgb = sampleScale(SCALES.snow, mv);
        alpha = Math.min(230, Math.round(115 + mv * 20));
      } else if (mode === 'cloud') {
        rgb = sampleScale(SCALES.cloud, mv);
        alpha = Math.round(45 + mv * 1.65);
      } else {
        rgb = sampleScale(scale, mv);
        alpha = 178;
      }

      const o = p * 4;
      rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = alpha;
    }

    // 在综合/气温模式下直接在热力图上刻画清晰的 2px 冰蓝虚线 0°C 冰冻等温线（随小数 dayPos 连续流动）
    if (mode === 'all' || mode === 'temp') {
      const W = this.W, H = this.H, tf = this.tempField, lm = this.landMask;
      for (let y = 0; y < H - 1; y++) {
        for (let x = 0; x < W - 1; x++) {
          const p = y * W + x;
          if (!lm[p] || !lm[p + 1] || !lm[p + W]) continue;
          const t0 = tf[p], tR = tf[p + 1], tB = tf[p + W];
          if ((t0 >= 0) !== (tR >= 0) || (t0 >= 0) !== (tB >= 0)) {
            if (((x + y) & 5) < 3) {
              const o = p * 4;
              rgba[o] = 224; rgba[o + 1] = 246; rgba[o + 2] = 255; rgba[o + 3] = 255;
              if (x + 1 < W && lm[p + 1]) {
                const o2 = (p + 1) * 4;
                rgba[o2] = 224; rgba[o2 + 1] = 246; rgba[o2 + 2] = 255; rgba[o2 + 3] = 220;
              }
            }
          }
        }
      }
    }

    return encodeRGBAtoPNG(rgba, this.W, this.H);
  }
}

module.exports = {
  WeatherOverlayGenerator,
  sampleLightPollution,
  BOUNDS
};
