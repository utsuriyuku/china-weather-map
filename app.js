// =========================================================================
// 中国高精度气象 · 观星 · 登山交互地图 (Phase 1-3 Complete Engine)
// =========================================================================

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DEG = Math.PI / 180;
const LP_BOUNDS = { lonMin: 72.0, lonMax: 136.0, latMin: 17.0, latMax: 54.0 };

// -------------------- METEOROLOGICAL HELPERS & SCALES --------------------
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function rgbStr(rgb, a = 1) { return a === 1 ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`; }

function wmoInfo(code, rain, snow) {
  if (snow >= 5.0 || code === 75 || code === 86) return { text: '大雪', icon: '❄️', kind: 'snow' };
  if (snow >= 1.5 || code === 73) return { text: '中雪', icon: '🌨️', kind: 'snow' };
  if (snow >= 0.1 || code === 71 || code === 77 || code === 85) {
    return rain >= 0.5 ? { text: '雨夹雪', icon: '🌨️', kind: 'sleet' } : { text: '小雪', icon: '❄️', kind: 'snow' };
  }
  if (rain >= 20 || code === 65 || code === 82 || code === 95 || code === 96 || code === 99) return { text: '大雨', icon: '⛈️', kind: 'rain' };
  if (rain >= 8 || code === 63 || code === 81) return { text: '中雨', icon: '🌧️', kind: 'rain' };
  if (rain >= 0.2 || (code >= 51 && code <= 67) || code === 80) return { text: '小雨', icon: '🌦️', kind: 'rain' };
  if (code === 45 || code === 48) return { text: '雾/冻雾', icon: '🌫️', kind: 'fog' };
  if (code === 3) return { text: '阴天', icon: '☁️', kind: 'cloud' };
  if (code === 2) return { text: '多云', icon: '⛅', kind: 'partly' };
  if (code === 1) return { text: '晴间多云', icon: '🌤️', kind: 'clear' };
  return { text: '晴朗', icon: '☀️', kind: 'clear' };
}

const SCALES = {
  temp: [
    [-35, 62, 16, 130], [-25, 38, 56, 184], [-15, 22, 114, 222], [-6, 38, 178, 238],
    [0, 122, 224, 232], [6, 96, 212, 146], [13, 228, 214, 72], [20, 249, 134, 42],
    [28, 226, 46, 52], [36, 156, 16, 42]
  ],
  rain: [
    [0.0, 15, 25, 44], [0.15, 19, 54, 96], [1.5, 14, 116, 190], [5.0, 34, 178, 235],
    [12.0, 99, 102, 241], [22.0, 168, 85, 247], [35.0, 236, 72, 153]
  ],
  snow: [
    [0.0, 14, 23, 40], [0.08, 25, 58, 99], [0.6, 56, 132, 196], [2.0, 112, 198, 244],
    [5.0, 196, 234, 255], [10.0, 235, 244, 255], [18.0, 196, 181, 253]
  ],
  cloud: [
    [0, 8, 22, 54], [20, 18, 46, 92], [45, 52, 92, 136], [70, 124, 154, 184],
    [90, 194, 212, 228], [100, 236, 244, 250]
  ],
  star: [
    [0, 24, 24, 42], [25, 58, 36, 86], [45, 88, 66, 148], [65, 36, 128, 184],
    [80, 20, 184, 166], [92, 74, 222, 128], [100, 250, 204, 21]
  ],
  light: [
    [0, 6, 11, 24], [8, 18, 38, 84], [25, 34, 112, 148], [60, 74, 186, 122],
    [110, 234, 204, 52], [175, 249, 115, 22], [240, 255, 248, 235]
  ],
  delta: [
    [-10, 14, 65, 184], [-6, 24, 134, 230], [-2.5, 56, 189, 248], [0, 38, 52, 74],
    [2.5, 251, 146, 60], [6, 239, 68, 68], [10, 185, 28, 28]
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

function scaleGradientCSS(stops) {
  const min = stops[0][0], max = stops[stops.length - 1][0];
  return `linear-gradient(90deg, ${stops.map(s => `rgb(${s[1]},${s[2]},${s[3]}) ${(((s[0] - min) / (max - min)) * 100).toFixed(1)}%`).join(', ')})`;
}

// -------------------- ALBERS EQUAL-AREA CONIC PROJECTION --------------------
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

// -------------------- ASTRONOMY, MOON PHASE & STARGAZING ENGINE --------------------
function computeMoonPhase(dateStr) {
  // Reference New Moon: 2000-01-06 18:14 UTC (JD 2451550.26), synodic month = 29.530588853 days
  const dt = new Date(dateStr + 'T14:00:00Z'); // ~22:00 CST prime stargazing hour
  const jd = dt.getTime() / 86400000 + 2440587.5;
  let age = ((jd - 2451550.26) % 29.530588853 + 29.530588853) % 29.530588853;
  const phase = age / 29.530588853; // 0 = new, 0.5 = full
  const illum = Math.round((1 - Math.cos(phase * 2 * Math.PI)) * 50); // 0..100%

  let name = '新月', icon = '🌑';
  if (phase < 0.03 || phase >= 0.97) { name = '新月'; icon = '🌑'; }
  else if (phase < 0.22) { name = '蛾眉月'; icon = '🌒'; }
  else if (phase < 0.28) { name = '上弦月'; icon = '🌓'; }
  else if (phase < 0.47) { name = '盈凸月'; icon = '🌔'; }
  else if (phase < 0.53) { name = '满月'; icon = '🌕'; }
  else if (phase < 0.72) { name = '亏凸月'; icon = '🌖'; }
  else if (phase < 0.78) { name = '下弦月'; icon = '🌗'; }
  else { name = '残月'; icon = '🌘'; }

  return { age: +age.toFixed(1), phase, illum, name, icon };
}

function fmtHM(hours) {
  let h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  if (mm === 60) return `${String((hh + 1) % 24).padStart(2, '0')}:00`;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function computeSunMoonTimes(dateStr, lon, lat) {
  const dt = new Date(dateStr + 'T12:00:00Z');
  const startOfYear = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const doy = Math.floor((dt - startOfYear) / 86400000) + 1;

  // Solar declination & equation of time (NOAA standard formula)
  const gamma = (2 * Math.PI / 365) * (doy - 1);
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));

  const solarNoonCST = 12 + (120 - lon) / 15 - eqTime / 60;
  const latR = lat * DEG;

  function hourAngleForAlt(altDeg) {
    const cosH = (Math.sin(altDeg * DEG) - Math.sin(latR) * Math.sin(decl)) / (Math.cos(latR) * Math.cos(decl));
    if (cosH >= 1) return 0;
    if (cosH <= -1) return 12;
    return Math.acos(cosH) / DEG / 15;
  }

  const haSun = hourAngleForAlt(-0.833);
  const haAstro = hourAngleForAlt(-18.0);
  const sunrise = solarNoonCST - haSun;
  const sunset = solarNoonCST + haSun;
  const astroDusk = solarNoonCST + haAstro; // true dark begins
  const astroDawn = solarNoonCST - haAstro; // true dark ends (next morning)

  // Approximate Moonrise / Moonset based on phase lag (~48.8 min/day behind Sun)
  const moon = computeMoonPhase(dateStr);
  const lagH = moon.phase * 24;
  const moonrise = (sunrise + lagH) % 24;
  const moonset = (sunset + lagH) % 24;

  // Compute best moonless dark window between astroDusk (evening) and astroDawn+24 (next morning)
  const darkStart = astroDusk;
  const darkEnd = astroDawn + 24;
  let winText = '';
  if (moon.illum <= 15) {
    winText = `整夜极暗 ${fmtHM(darkStart)}–${fmtHM(darkEnd)}`;
  } else if (moon.phase < 0.5) {
    // Waxing: moon sets during evening/night -> best after moonset
    let ms = moonset < 12 ? moonset + 24 : moonset;
    if (ms < darkEnd - 0.5) {
      winText = `月落后暗夜 ${fmtHM(Math.max(darkStart, ms))}–${fmtHM(darkEnd)}`;
    } else {
      winText = `整夜受强月光影响 (${moon.illum}%)`;
    }
  } else {
    // Waning: moon rises late night -> best before moonrise
    let mr = moonrise < 12 ? moonrise + 24 : moonrise;
    if (mr > darkStart + 0.5) {
      winText = `月出前暗夜 ${fmtHM(darkStart)}–${fmtHM(Math.min(darkEnd, mr))}`;
    } else {
      winText = `整夜受强月光影响 (${moon.illum}%)`;
    }
  }

  return {
    moon,
    sunrise: fmtHM(sunrise),
    sunset: fmtHM(sunset),
    astroDusk: fmtHM(astroDusk),
    astroDawn: fmtHM(astroDawn),
    moonrise: fmtHM(moonrise),
    moonset: fmtHM(moonset),
    darkWindow: winText
  };
}

function computeStargazingScore(cloudPct, humPct, windKmh, tminC, bortle, moonIllum) {
  // 1. Cloud cover (48 pts) — decisive factor
  const sCloud = clamp(1 - Math.pow(cloudPct / 100, 0.85), 0, 1) * 48;
  // 2. Moon interference (18 pts)
  const sMoon = (1 - (moonIllum / 100) * 0.85) * 18;
  // 3. Light pollution Bortle 1..9 (20 pts)
  const sLight = clamp((9 - bortle) / 8, 0, 1) * 20;
  // 4. Transparency / humidity (8 pts)
  const sHum = clamp(1 - Math.max(0, humPct - 45) / 55, 0, 1) * 8;
  // 5. Wind / comfort (6 pts)
  const sWind = clamp(1 - Math.max(0, windKmh - 10) / 40, 0, 1) * 6;

  // Hard cap when overcast (>80% clouds cannot be a good stargazing night!)
  let total = Math.round(sCloud + sMoon + sLight + sHum + sWind);
  if (cloudPct >= 85) total = Math.min(total, 18);
  else if (cloudPct >= 65) total = Math.min(total, 42);

  let grade = '极佳', color = '#34d399';
  if (total < 35) { grade = '不佳'; color = '#94a3b8'; }
  else if (total < 55) { grade = '一般'; color = '#fbbf24'; }
  else if (total < 75) { grade = '良好'; color = '#38bdf8'; }

  return {
    total: clamp(total, 0, 100),
    grade,
    color,
    parts: {
      cloud: Math.round((sCloud / 48) * 100),
      moon: Math.round((sMoon / 18) * 100),
      light: Math.round((sLight / 20) * 100),
      hum: Math.round((sHum / 8) * 100),
      wind: Math.round((sWind / 6) * 100)
    }
  };
}

function computeMountainTemps(baseTmean, baseTmax, baseTmin, modelElev, peakElev, baseElev, humPct, windKmh) {
  // Dynamic environmental lapse rate: humid/saturated ~5.1 C/km, dry clear ~6.6 C/km
  const gamma = lerp(6.6, 5.1, clamp((humPct - 35) / 60, 0, 1));
  const dHTop = (peakElev - modelElev) / 1000;
  const dHBot = (baseElev - modelElev) / 1000;

  const topMean = +(baseTmean - gamma * dHTop).toFixed(1);
  const topMax = +(baseTmax - gamma * dHTop).toFixed(1);
  const topMin = +(baseTmin - gamma * dHTop).toFixed(1);

  const botMean = +(baseTmean - gamma * dHBot).toFixed(1);
  const botMax = +(baseTmax - gamma * dHBot).toFixed(1);
  const botMin = +(baseTmin - gamma * dHBot).toFixed(1);

  // Summit wind amplification (~1.35x valley model wind) & Wind Chill formula (Environment Canada)
  const summitWind = Math.max(5, +(windKmh * 1.35).toFixed(1));
  let windChill = topMin;
  if (topMin <= 10 && summitWind >= 4.8) {
    windChill = +(13.12 + 0.6215 * topMin - 11.37 * Math.pow(summitWind, 0.16) + 0.3965 * topMin * Math.pow(summitWind, 0.16)).toFixed(1);
  }

  const tips = [];
  if (topMin <= 0 && humPct >= 70) tips.push('❄️ 山顶夜间低于0°C且水汽足，易现雾凇/结冰，建议备冰爪');
  else if (topMin <= 0) tips.push('🥶 山顶夜间零下，注意防冻防失温');
  if (windChill <= -10) tips.push('🧥 极寒风寒警告：需厚羽绒服+防风冲锋衣+抓绒帽手套');
  else if (windChill <= 2) tips.push('🧥 山顶较冷：建议冲锋衣+轻羽绒/抓绒分层穿搭');
  else if (topMax <= 14) tips.push('🧥 山顶凉爽微风：建议防风外套');
  else tips.push('👕 气温舒适：轻便速干+薄防风衣即可');

  return { gamma: +gamma.toFixed(1), topMean, topMax, topMin, botMean, botMax, botMin, summitWind, windChill, tips };
}

// -------------------- DATA HOLDERS --------------------
let CHINA_GEO = null;
let WEATHER_DATA = null;
let PEAKS = []; // [name, prov, lon, lat, elev, baseElev, prio, alias, ax, ay]
let FEATURED_SPOTS = {};
let WEEKLY_FEED = null;

// NASA VIIRS Light Pollution offscreen sampling raster
let lpReady = false;
let lpW = 1024, lpH = 592;
let lpPixels = null; // Uint8ClampedArray RGBA
const lpCanvas = document.createElement('canvas');

function sampleLightPollution(lon, lat, fast = false) {
  if (!lpReady || !lpPixels) return { lum: 12, bortle: 3, desc: '乡村暗夜' };
  const fx = (lon - LP_BOUNDS.lonMin) / (LP_BOUNDS.lonMax - LP_BOUNDS.lonMin) * lpW;
  const fy = (LP_BOUNDS.latMax - lat) / (LP_BOUNDS.latMax - LP_BOUNDS.latMin) * lpH;
  const px = clamp(Math.floor(fx), 0, lpW - 1);
  const py = clamp(Math.floor(fy), 0, lpH - 1);

  const core = lpPixels[(py * lpW + px) * 4];
  let halo = core;
  if (fast) {
    // Crisp 5-point tight halo (s=2) so city light clusters stay sharp while preserving realistic Bortle skyglow
    const s = 2;
    const xL = clamp(px - s, 0, lpW - 1), xR = clamp(px + s, 0, lpW - 1);
    const yU = clamp(py - s, 0, lpH - 1), yD = clamp(py + s, 0, lpH - 1);
    halo = (core * 2 + lpPixels[(py * lpW + xL) * 4] + lpPixels[(py * lpW + xR) * 4] + lpPixels[(yU * lpW + px) * 4] + lpPixels[(yD * lpW + px) * 4]) / 6;
  } else {
    let haloSum = 0, haloCnt = 0;
    for (let dy = -6; dy <= 6; dy += 3) {
      for (let dx = -6; dx <= 6; dx += 3) {
        const nx = clamp(px + dx, 0, lpW - 1);
        const ny = clamp(py + dy, 0, lpH - 1);
        haloSum += lpPixels[(ny * lpW + nx) * 4];
        haloCnt++;
      }
    }
    halo = haloSum / haloCnt;
  }
  const eff = Math.min(255, core * 0.72 + halo * 0.42);

  let bortle = 1, desc = '极致暗夜 (银河耀眼)';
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

// -------------------- GEOJSON PROJECTION --------------------
const MAIN_BOUNDS = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
const PROVINCE_FEATURES = [];
let NINE_DASH_FEATURE = null;

function prepareGeo() {
  for (const feat of CHINA_GEO.features) {
    const adcode = String(feat.properties.adcode || '');
    const g = feat.geometry;
    const projPolys = [];
    const rawPolys = g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []);

    for (const poly of rawPolys) {
      const pRings = [];
      for (const ring of poly) {
        const pr = ring.map(([lon, lat]) => {
          const [x, y] = ALBERS.forward(lon, lat);
          if (adcode !== '100000_JD' && lat >= 17.5 && lon >= 72 && lon <= 136) {
            if (x < MAIN_BOUNDS.minX) MAIN_BOUNDS.minX = x;
            if (x > MAIN_BOUNDS.maxX) MAIN_BOUNDS.maxX = x;
            if (y < MAIN_BOUNDS.minY) MAIN_BOUNDS.minY = y;
            if (y > MAIN_BOUNDS.maxY) MAIN_BOUNDS.maxY = y;
          }
          return [x, y, lon, lat];
        });
        pRings.push(pr);
      }
      projPolys.push(pRings);
    }

    if (adcode === '100000_JD') {
      NINE_DASH_FEATURE = { adcode, polys: projPolys };
    } else {
      let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
      for (const poly of projPolys) {
        for (const pt of poly[0]) {
          if (pt[3] < 17.5 && adcode === '460000') continue;
          if (pt[0] < bMinX) bMinX = pt[0];
          if (pt[0] > bMaxX) bMaxX = pt[0];
          if (pt[1] < bMinY) bMinY = pt[1];
          if (pt[1] > bMaxY) bMaxY = pt[1];
        }
      }
      PROVINCE_FEATURES.push({
        adcode,
        name: feat.properties.name,
        short: feat.properties.name.replace(/(省|市|自治区|壮族|回族|维吾尔|特别行政区)/g, ''),
        center: feat.properties.center,
        polys: projPolys,
        bbox: [bMinX, bMinY, bMaxX, bMaxY]
      });
    }
  }
}

// -------------------- APPLICATION STATE --------------------
const state = {
  dayIndex: 7,
  dayPos: 7,
  mode: 'all',          // 'all' | 'temp' | 'rain' | 'snow' | 'cloud' | 'star' | 'light' | 'delta'
  tempMetric: 'tmean',  // 'tmean' | 'tmax' | 'tmin'
  style: 'smooth',      // 'smooth' | 'province'
  showParticles: true,
  showZeroLine: true,
  showPeaks: true,
  showLightOverlay: false,
  showLabels: true,
  allowAnyPoint: true,
  playing: false,
  speedIdx: 1,
  selectedType: 'nation', // 'nation' | 'province' | 'station' | 'peak' | 'custom'
  selectedId: null,
  customSpot: null,       // { name, province, lon, lat, elev, baseElev, isPeak, dates, tmax... }
  hoveredProvince: null,
  hoveredStation: null,
  hoveredPeak: null,
  panelView: 'detail',    // 'detail' | 'rankings'
  mainTab: 'trend',       // 'trend' | 'hourly' | 'astro' | 'eco'
  rankSubTab: 'hotcold',  // 'hotcold' | 'rainsnow' | 'star' | 'peaksdir'
  peakProvFilter: '全部',
  zoom: 1,
  panX: 0,
  panY: 0,
  mapDirty: true,
  gridDirty: true
};
const SPEEDS = [
  { label: '0.5x', daysPerSec: 0.55 },
  { label: '1.0x', daysPerSec: 1.1 },
  { label: '2.0x', daysPerSec: 2.2 }
];

// Caches for live on-demand APIs (Hourly, Wikipedia, iNaturalist)
const hourlyCache = new Map();
const ecoCache = new Map();

// -------------------- DATA ACCESSORS --------------------
function getStationVal(st, field, dayPos) {
  const arr = st[field];
  if (!arr || !arr.length) return 0;
  const clamped = clamp(dayPos, 0, arr.length - 1);
  const i0 = Math.floor(clamped);
  const i1 = Math.min(arr.length - 1, i0 + 1);
  return lerp(arr[i0], arr[i1], clamped - i0);
}

function getStationStarScore(st, dayPos) {
  const dIdx = clamp(Math.round(dayPos), 0, WEATHER_DATA.dates.length - 1);
  const moon = computeMoonPhase(WEATHER_DATA.dates[dIdx]);
  const cloud = getStationVal(st, 'cloud', dayPos);
  const hum = getStationVal(st, 'hum', dayPos);
  const wind = getStationVal(st, 'wind', dayPos);
  const tmin = getStationVal(st, 'tmin', dayPos);
  const bortle = st._bortle ?? 4;
  return computeStargazingScore(cloud, hum, wind, tmin, bortle, moon.illum).total;
}

function getStationActiveMetric(st, dayPos) {
  if (state.mode === 'rain') return getStationVal(st, 'rain', dayPos);
  if (state.mode === 'snow') return getStationVal(st, 'snow', dayPos);
  if (state.mode === 'cloud') return getStationVal(st, 'cloud', dayPos);
  if (state.mode === 'star') return getStationStarScore(st, dayPos);
  if (state.mode === 'light') return st._lum ?? 0;
  if (state.mode === 'delta') return getStationVal(st, 'delta', dayPos);
  return getStationVal(st, state.tempMetric, dayPos);
}

function getProvinceStations(adcode) {
  return WEATHER_DATA.stations.filter(s => s.adcode === adcode);
}

function getProvinceMetric(adcode, field, dayPos) {
  const sts = getProvinceStations(adcode);
  if (!sts.length) return 0;
  if (field === 'star') {
    let sum = 0;
    for (const s of sts) sum += getStationStarScore(s, dayPos);
    return sum / sts.length;
  }
  if (field === 'light') {
    let sum = 0;
    for (const s of sts) sum += (s._lum ?? 0);
    return sum / sts.length;
  }
  if (field === 'rain' || field === 'snow') {
    let maxV = 0, sum = 0;
    for (const s of sts) {
      const v = getStationVal(s, field, dayPos);
      if (v > maxV) maxV = v;
      sum += v;
    }
    return 0.6 * maxV + 0.4 * (sum / sts.length);
  }
  let wSum = 0, vSum = 0;
  for (const s of sts) {
    const w = s.capital ? 1.5 : (s.grid ? 0.8 : 1.0);
    wSum += w;
    vSum += getStationVal(s, field, dayPos) * w;
  }
  return vSum / wSum;
}

function getNationalSeries() {
  const days = WEATHER_DATA.dates.length;
  const sts = WEATHER_DATA.stations.filter(s => !s.grid); // Named cities for clean national KPIs
  const n = sts.length;
  const res = { tmax: [], tmin: [], tmean: [], delta: [], rain: [], snow: [], cloud: [], wind: [], hum: [], prob: [], rainCount: [], snowCount: [] };
  for (let d = 0; d < days; d++) {
    let sMax = 0, sMin = 0, sMean = 0, sDelta = 0, sRain = 0, sSnow = 0, sCloud = 0, sWind = 0, sHum = 0, sProb = 0;
    let rCnt = 0, snCnt = 0;
    for (const st of sts) {
      sMax += st.tmax[d]; sMin += st.tmin[d]; sMean += st.tmean[d]; sDelta += st.delta[d];
      sRain += st.rain[d]; sSnow += st.snow[d]; sCloud += st.cloud[d]; sWind += st.wind[d];
      sHum += st.hum[d]; sProb += st.prob[d];
      if (st.rain[d] >= 0.2) rCnt++;
      if (st.snow[d] >= 0.1) snCnt++;
    }
    res.tmax.push(+(sMax / n).toFixed(1));
    res.tmin.push(+(sMin / n).toFixed(1));
    res.tmean.push(+(sMean / n).toFixed(1));
    res.delta.push(+(sDelta / n).toFixed(1));
    res.rain.push(+(sRain / n).toFixed(2));
    res.snow.push(+(sSnow / n).toFixed(2));
    res.cloud.push(Math.round(sCloud / n));
    res.wind.push(+(sWind / n).toFixed(1));
    res.hum.push(Math.round(sHum / n));
    res.prob.push(Math.round(sProb / n));
    res.rainCount.push(rCnt);
    res.snowCount.push(snCnt);
  }
  return res;
}

// -------------------- HIGH-RES IDW + VIIRS CANVAS ENGINE --------------------
const canvas = document.getElementById('mapCanvas');
const ctx = canvas.getContext('2d');
const mapCache = document.createElement('canvas');
const mapCacheCtx = mapCache.getContext('2d');

// High-Resolution Meteorological IDW Grid (fast Math.sqrt algorithm keeps startup <70ms even at crisp res!)
const IS_MOBILE_DEVICE = window.innerWidth <= 768;
const GRID_W = IS_MOBILE_DEVICE ? 220 : 320;
const GRID_H = IS_MOBILE_DEVICE ? 162 : 236;
const gridCanvas = document.createElement('canvas');
gridCanvas.width = GRID_W;
gridCanvas.height = GRID_H;
const gridCtx = gridCanvas.getContext('2d');
const gridImg = gridCtx.createImageData(GRID_W, GRID_H);
const gridTempField = new Float32Array(GRID_W * GRID_H);

const gridVIIRS = new Uint8Array(GRID_W * GRID_H);
const gridBortle = new Uint8Array(GRID_W * GRID_H).fill(3);

const K_NEAR = IS_MOBILE_DEVICE ? 6 : 8;
const idwIndices = new Uint16Array(GRID_W * GRID_H * K_NEAR);
const idwWeights = new Float32Array(GRID_W * GRID_H * K_NEAR);
let GB = { minX: 0, maxX: 1, minY: 0, maxY: 1 };
let stationAlbers = [];

function precomputeIDW() {
  const padX = (MAIN_BOUNDS.maxX - MAIN_BOUNDS.minX) * 0.035;
  const padY = (MAIN_BOUNDS.maxY - MAIN_BOUNDS.minY) * 0.035;
  GB = {
    minX: MAIN_BOUNDS.minX - padX,
    maxX: MAIN_BOUNDS.maxX + padX,
    minY: MAIN_BOUNDS.minY - padY,
    maxY: MAIN_BOUNDS.maxY + padY
  };

  stationAlbers = WEATHER_DATA.stations.map(s => {
    const [ax, ay] = ALBERS.forward(s.lon, s.lat);
    s._lum = 12; s._bortle = 3;
    return { ax, ay };
  });

  const nSt = stationAlbers.length;
  const stAx = new Float32Array(nSt), stAy = new Float32Array(nSt);
  for (let s = 0; s < nSt; s++) { stAx[s] = stationAlbers[s].ax; stAy[s] = stationAlbers[s].ay; }
  const topIdx = new Int32Array(K_NEAR);
  const topDist = new Float32Array(K_NEAR);
  const stepX = (GB.maxX - GB.minX) / GRID_W;
  const stepY = (GB.maxY - GB.minY) / GRID_H;

  for (let gy = 0; gy < GRID_H; gy++) {
    const ay = GB.minY + (gy + 0.5) * stepY;
    for (let gx = 0; gx < GRID_W; gx++) {
      const ax = GB.minX + (gx + 0.5) * stepX;
      const pIdx = gy * GRID_W + gx;

      for (let k = 0; k < K_NEAR; k++) { topDist[k] = 1e9; topIdx[k] = 0; }
      for (let s = 0; s < nSt; s++) {
        const dx = ax - stAx[s], dy = ay - stAy[s];
        const d = dx * dx + dy * dy;
        if (d < topDist[K_NEAR - 1]) {
          let pos = K_NEAR - 1;
          while (pos > 0 && d < topDist[pos - 1]) {
            topDist[pos] = topDist[pos - 1];
            topIdx[pos] = topIdx[pos - 1];
            pos--;
          }
          topDist[pos] = d;
          topIdx[pos] = s;
        }
      }
      const base = pIdx * K_NEAR;
      let wSum = 0;
      for (let k = 0; k < K_NEAR; k++) {
        const d = topDist[k] + 0.00009;
        // Fast inverse distance weight (~10x faster than Math.pow!)
        const w = 1 / (d * Math.sqrt(d));
        idwIndices[base + k] = topIdx[k];
        idwWeights[base + k] = w;
        wSum += w;
      }
      const invW = 1 / wSum;
      for (let k = 0; k < K_NEAR; k++) idwWeights[base + k] *= invW;
    }
  }
}

function precomputeVIIRSGrid() {
  if (!lpReady || !WEATHER_DATA) return;
  for (let s = 0; s < WEATHER_DATA.stations.length; s++) {
    const st = WEATHER_DATA.stations[s];
    const lp = sampleLightPollution(st.lon, st.lat, true);
    st._lum = lp.lum;
    st._bortle = lp.bortle;
  }
  const stepX = (GB.maxX - GB.minX) / GRID_W;
  const stepY = (GB.maxY - GB.minY) / GRID_H;
  for (let gy = 0; gy < GRID_H; gy++) {
    const ay = GB.minY + (gy + 0.5) * stepY;
    for (let gx = 0; gx < GRID_W; gx++) {
      const ax = GB.minX + (gx + 0.5) * stepX;
      const pIdx = gy * GRID_W + gx;
      const [lon, lat] = ALBERS.inverse(ax, ay);
      const lp = sampleLightPollution(lon, lat, true);
      gridVIIRS[pIdx] = Math.round(lp.lum);
      gridBortle[pIdx] = lp.bortle;
    }
  }
  state.gridDirty = true;
  state.mapDirty = true;
}

let viewW = 1200, viewH = 800, dpr = 1;
let baseScale = 1, baseOffX = 0, baseOffY = 0;

function isMobilePortrait() { return window.innerWidth <= 768; }
function isOverlayDrawer() { return window.innerWidth <= 1280; }

function updateViewportMetrics() {
  const rect = document.getElementById('mapStage').getBoundingClientRect();
  viewW = Math.max(300, rect.width);
  viewH = Math.max(300, rect.height);
  // Full crisp Retina DPR (up to 2x) since static layers are cached in mapCache!
  dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  mapCache.width = canvas.width;
  mapCache.height = canvas.height;

  const topBarEl = document.getElementById('topBar');
  const tlEl = document.getElementById('timelineBar');
  const lcEl = document.getElementById('leftControls');
  const hdrH = topBarEl ? topBarEl.offsetHeight : 58;
  const tlH = tlEl ? tlEl.offsetHeight : 72;
  const leftDocked = lcEl && !lcEl.classList.contains('hidden') && window.innerWidth >= 1200;

  const mapW = MAIN_BOUNDS.maxX - MAIN_BOUNDS.minX;
  const mapH = MAIN_BOUNDS.maxY - MAIN_BOUNDS.minY;
  const padL = leftDocked ? 206 : (viewW <= 768 ? 10 : 22);
  const padR = viewW <= 768 ? 10 : 26;
  const padT = hdrH + (viewW <= 768 ? 44 : 26);
  const padB = tlH + (viewW <= 768 ? 92 : 66);
  const availW = Math.max(180, viewW - padL - padR);
  const availH = Math.max(180, viewH - padT - padB);

  baseScale = Math.min(availW / mapW, availH / mapH);
  baseOffX = padL + (availW - mapW * baseScale) * 0.5 - MAIN_BOUNDS.minX * baseScale;
  baseOffY = padT + (availH - mapH * baseScale) * 0.5 - MAIN_BOUNDS.minY * baseScale;
  state.mapDirty = true;
}

function albersToScreen(ax, ay) {
  const cx = viewW * 0.5, cy = viewH * 0.5;
  const sx0 = ax * baseScale + baseOffX;
  const sy0 = ay * baseScale + baseOffY;
  return [(sx0 - cx) * state.zoom + cx + state.panX, (sy0 - cy) * state.zoom + cy + state.panY];
}

function screenToAlbers(sx, sy) {
  const cx = viewW * 0.5, cy = viewH * 0.5;
  const sx0 = (sx - state.panX - cx) / state.zoom + cx;
  const sy0 = (sy - state.panY - cy) / state.zoom + cy;
  return [(sx0 - baseOffX) / baseScale, (sy0 - baseOffY) / baseScale];
}

function lonLatToScreen(lon, lat) {
  const [ax, ay] = ALBERS.forward(lon, lat);
  return albersToScreen(ax, ay);
}

// -------------------- MAP FIELD RENDERING --------------------
function traceFeaturePolys(c, feat, mainOnly = true) {
  for (const poly of feat.polys) {
    if (mainOnly && feat.adcode === '460000' && poly[0].length && poly[0][0][3] < 17.8) continue;
    for (const ring of poly) {
      if (ring.length < 3) continue;
      const [x0, y0] = albersToScreen(ring[0][0], ring[0][1]);
      c.moveTo(x0, y0);
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = albersToScreen(ring[i][0], ring[i][1]);
        c.lineTo(x, y);
      }
      c.closePath();
    }
  }
}

function updateIDWGrid() {
  const sts = WEATHER_DATA.stations;
  const nSt = sts.length;
  const vals = new Float32Array(nSt);
  const tVals = new Float32Array(nSt);
  const cVals = new Float32Array(nSt);
  const hVals = new Float32Array(nSt);
  const wVals = new Float32Array(nSt);

  const scale = SCALES[state.mode] || SCALES.temp;
  const dIdx = clamp(Math.round(state.dayPos), 0, WEATHER_DATA.dates.length - 1);
  const moonIllum = computeMoonPhase(WEATHER_DATA.dates[dIdx]).illum;

  for (let i = 0; i < nSt; i++) {
    tVals[i] = getStationVal(sts[i], state.tempMetric, state.dayPos);
    if (state.mode === 'star') {
      cVals[i] = getStationVal(sts[i], 'cloud', state.dayPos);
      hVals[i] = getStationVal(sts[i], 'hum', state.dayPos);
      wVals[i] = getStationVal(sts[i], 'wind', state.dayPos);
    } else if (state.mode !== 'light') {
      vals[i] = getStationActiveMetric(sts[i], state.dayPos);
    }
  }

  const data = gridImg.data;
  const total = GRID_W * GRID_H;
  for (let p = 0; p < total; p++) {
    const base = p * K_NEAR;
    let tv = 0;
    let rgb;

    if (state.mode === 'light') {
      rgb = sampleScale(SCALES.light, gridVIIRS[p]);
    } else if (state.mode === 'star') {
      let cl = 0, hu = 0, wi = 0;
      for (let k = 0; k < K_NEAR; k++) {
        const idx = idwIndices[base + k], w = idwWeights[base + k];
        cl += cVals[idx] * w;
        hu += hVals[idx] * w;
        wi += wVals[idx] * w;
        tv += tVals[idx] * w;
      }
      gridTempField[p] = tv;
      const sc = computeStargazingScore(cl, hu, wi, tv, gridBortle[p], moonIllum).total;
      rgb = sampleScale(SCALES.star, sc);
    } else {
      let v = 0;
      for (let k = 0; k < K_NEAR; k++) {
        const idx = idwIndices[base + k], w = idwWeights[base + k];
        v += vals[idx] * w;
        tv += tVals[idx] * w;
      }
      gridTempField[p] = tv;
      rgb = sampleScale(scale, v);
    }

    // Optional additive NASA VIIRS city-light overlay on non-light modes
    if (state.showLightOverlay && state.mode !== 'light' && gridVIIRS[p] > 18) {
      const boost = clamp((gridVIIRS[p] - 18) / 237, 0, 1) * 0.72;
      rgb = [
        Math.round(lerp(rgb[0], 255, boost)),
        Math.round(lerp(rgb[1], 224, boost)),
        Math.round(lerp(rgb[2], 120, boost))
      ];
    }

    const o = p * 4;
    data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 244;
  }
  gridCtx.putImageData(gridImg, 0, 0);
  state.gridDirty = false;
}

function drawZeroIsotherm(c) {
  c.save();
  c.beginPath();
  const dx = (GB.maxX - GB.minX) / GRID_W;
  const dy = (GB.maxY - GB.minY) / GRID_H;
  const iso = 0.0;
  function interpEdge(x1, y1, v1, x2, y2, v2) {
    const t = (iso - v1) / ((v2 - v1) || 1e-6);
    return albersToScreen(GB.minX + (x1 + (x2 - x1) * t + 0.5) * dx, GB.minY + (y1 + (y2 - y1) * t + 0.5) * dy);
  }
  for (let y = 0; y < GRID_H - 1; y++) {
    for (let x = 0; x < GRID_W - 1; x++) {
      const v0 = gridTempField[y * GRID_W + x], v1 = gridTempField[y * GRID_W + x + 1];
      const v2 = gridTempField[(y + 1) * GRID_W + x + 1], v3 = gridTempField[(y + 1) * GRID_W + x];
      let mask = 0;
      if (v0 >= iso) mask |= 1; if (v1 >= iso) mask |= 2; if (v2 >= iso) mask |= 4; if (v3 >= iso) mask |= 8;
      if (mask === 0 || mask === 15) continue;
      const pts = [];
      if ((mask & 1) !== ((mask >> 1) & 1)) pts.push(interpEdge(x, y, v0, x + 1, y, v1));
      if (((mask >> 1) & 1) !== ((mask >> 2) & 1)) pts.push(interpEdge(x + 1, y, v1, x + 1, y + 1, v2));
      if (((mask >> 2) & 1) !== ((mask >> 3) & 1)) pts.push(interpEdge(x + 1, y + 1, v2, x, y + 1, v3));
      if (((mask >> 3) & 1) !== (mask & 1)) pts.push(interpEdge(x, y + 1, v3, x, y, v0));
      if (pts.length >= 2) { c.moveTo(pts[0][0], pts[0][1]); c.lineTo(pts[1][0], pts[1][1]); }
      if (pts.length === 4) { c.moveTo(pts[2][0], pts[2][1]); c.lineTo(pts[3][0], pts[3][1]); }
    }
  }
  c.strokeStyle = 'rgba(224, 242, 254, 0.85)';
  c.lineWidth = 1.8;
  c.setLineDash([6, 4]);
  c.shadowColor = 'rgba(56, 189, 248, 0.9)';
  c.shadowBlur = 8;
  c.stroke();
  c.restore();
}

function drawGraticule(c) {
  c.save();
  c.strokeStyle = 'rgba(148, 163, 184, 0.065)';
  c.lineWidth = 1;
  for (let lat = 15; lat <= 55; lat += 5) {
    c.beginPath();
    for (let lon = 68; lon <= 142; lon += 2) {
      const [sx, sy] = lonLatToScreen(lon, lat);
      if (lon === 68) c.moveTo(sx, sy); else c.lineTo(sx, sy);
    }
    c.stroke();
  }
  for (let lon = 70; lon <= 140; lon += 10) {
    c.beginPath();
    for (let lat = 15; lat <= 55; lat += 2) {
      const [sx, sy] = lonLatToScreen(lon, lat);
      if (lat === 15) c.moveTo(sx, sy); else c.lineTo(sx, sy);
    }
    c.stroke();
  }
  c.restore();
}

function rebuildMapCache() {
  if (state.gridDirty) updateIDWGrid();
  const c = mapCacheCtx;
  c.save();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, viewW, viewH);

  drawGraticule(c);

  c.save();
  c.beginPath();
  for (const f of PROVINCE_FEATURES) traceFeaturePolys(c, f, true);
  c.shadowColor = 'rgba(0, 0, 0, 0.65)';
  c.shadowBlur = 24;
  c.shadowOffsetY = 8;
  c.fillStyle = '#0d1729';
  c.fill();
  c.restore();

  const scale = SCALES[state.mode] || SCALES.temp;
  if (state.style === 'smooth' || state.mode === 'light') {
    c.save();
    c.beginPath();
    for (const f of PROVINCE_FEATURES) traceFeaturePolys(c, f, true);
    c.clip();
    const [x0, y0] = albersToScreen(GB.minX, GB.minY);
    const [x1, y1] = albersToScreen(GB.maxX, GB.maxY);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(gridCanvas, x0, y0, x1 - x0, y1 - y0);
    if (state.showZeroLine && (state.mode === 'all' || state.mode === 'temp')) drawZeroIsotherm(c);
    c.restore();

    c.save();
    c.beginPath();
    for (const f of PROVINCE_FEATURES) traceFeaturePolys(c, f, true);
    c.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    c.lineWidth = 0.8;
    c.stroke();
    c.restore();
  } else {
    const field = (state.mode === 'all' || state.mode === 'temp') ? state.tempMetric : state.mode;
    for (const f of PROVINCE_FEATURES) {
      const val = getProvinceMetric(f.adcode, field, state.dayPos);
      const rgb = sampleScale(scale, val);
      c.beginPath();
      traceFeaturePolys(c, f, true);
      c.fillStyle = rgbStr(rgb, 0.92);
      c.fill();
      c.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      c.lineWidth = 0.9;
      c.stroke();
    }
    if (state.showZeroLine && (state.mode === 'all' || state.mode === 'temp')) {
      c.save();
      c.beginPath();
      for (const f of PROVINCE_FEATURES) traceFeaturePolys(c, f, true);
      c.clip();
      drawZeroIsotherm(c);
      c.restore();
    }
  }

  c.save();
  c.beginPath();
  for (const f of PROVINCE_FEATURES) traceFeaturePolys(c, f, true);
  c.strokeStyle = 'rgba(186, 230, 253, 0.22)';
  c.lineWidth = 1.15;
  c.stroke();
  c.restore();

  // Cache static peaks, city labels, South China Sea inset & date watermark into mapCache
  // so 60fps loop does ZERO heavy polygon re-tracing or measureText()!
  drawPeaksLayer(c);
  drawStationsAndLabels(c);
  drawSouthChinaSeaInset(c);
  drawDateWatermark(c);

  c.restore();
  state.mapDirty = false;
}

function drawDateWatermark(c) {
  const topBarEl = document.getElementById('topBar');
  const hdrH = topBarEl ? topBarEl.offsetHeight : 58;
  const mobile = viewW <= 768;
  const dIdx = clamp(Math.round(state.dayPos), 0, WEATHER_DATA.dates.length - 1);
  const curDate = WEATHER_DATA.dates[dIdx];
  const wd = WEEKDAYS[new Date(curDate + 'T12:00:00').getDay()];
  const tIdx = WEATHER_DATA.todayIndex ?? 7;
  const relDiff = dIdx - tIdx;
  const phaseLabel = relDiff === 0 ? '今日实况' : (relDiff < 0 ? `历史 (${relDiff}天)` : `预报 (+${relDiff}天)`);
  const moon = computeMoonPhase(curDate);
  const modeNames = { all: '综合气象', temp: '气温分布', rain: '降雨雷达', snow: '降雪分布', cloud: '云量分布', star: '观星指数', light: 'NASA光污染', delta: '24h变温' };

  c.save();
  c.textAlign = 'right';
  c.fillStyle = relDiff > 0 ? '#7dd3fc' : (relDiff === 0 ? '#fde047' : 'rgba(241,245,249,0.92)');
  c.font = mobile ? '800 17px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif' : '800 21px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  c.fillText(curDate, viewW - (mobile ? 11 : 16), hdrH + (mobile ? 20 : 26));
  c.fillStyle = 'rgba(148,163,184,0.92)';
  c.font = mobile ? '600 10px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif' : '600 11.5px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  c.fillText(`${wd} · ${phaseLabel} · ${modeNames[state.mode]} · ${moon.name}${moon.illum}%`, viewW - (mobile ? 11 : 16), hdrH + (mobile ? 36 : 44));
  c.restore();
}

// -------------------- PARTICLES --------------------
const PARTICLES = Array.from({ length: IS_MOBILE_DEVICE ? 150 : 360 }, (_, i) => ({
  idx: i, ox: (Math.random() - 0.5) * 2, oy: (Math.random() - 0.5) * 2,
  phase: Math.random() * Math.PI * 2, speed: 0.65 + Math.random() * 0.85,
  size: 0.7 + Math.random() * 1.1, life: Math.random()
}));

function drawWeatherParticles(c, dt) {
  if (!state.showParticles || isDragging || touchMode) return;
  const allowRain = (state.mode === 'all' || state.mode === 'rain');
  const allowSnow = (state.mode === 'all' || state.mode === 'snow');
  if (!allowRain && !allowSnow) return;

  const sts = WEATHER_DATA.stations;
  const emitters = [];
  for (let i = 0; i < sts.length; i++) {
    const rain = allowRain ? getStationVal(sts[i], 'rain', state.dayPos) : 0;
    const snow = allowSnow ? getStationVal(sts[i], 'snow', state.dayPos) : 0;
    if (rain >= 0.15 || snow >= 0.08) {
      const [sx, sy] = albersToScreen(stationAlbers[i].ax, stationAlbers[i].ay);
      if (sx > -30 && sx < viewW + 30 && sy > -30 && sy < viewH + 30) {
        emitters.push({ sx, sy, rain, snow });
      }
    }
  }
  if (!emitters.length) return;

  c.save();
  // Lightweight tight-radius emission around interior stations (avoids expensive 12,000-vertex ctx.clip() every frame!)
  const spread = 24 * Math.sqrt(state.zoom);
  for (let i = 0; i < PARTICLES.length; i++) {
    const p = PARTICLES[i];
    const em = emitters[i % emitters.length];
    const isSnow = em.snow >= 0.08 && (em.snow * 3.5 >= em.rain || !allowRain);
    const intensity = isSnow ? clamp(em.snow / 6, 0.25, 1.0) : clamp(em.rain / 14, 0.25, 1.0);
    if ((i * 37 % 100) / 100 > 0.2 + intensity * 0.8) continue;

    p.life += dt * p.speed * (isSnow ? 0.55 : 1.75);
    if (p.life > 1) { p.life -= 1; p.ox = (Math.random() - 0.5) * 2; p.oy = (Math.random() - 0.5) * 2; }

    const baseX = em.sx + p.ox * spread;
    const baseY = em.sy + p.oy * spread;
    const alpha = Math.sin(p.life * Math.PI) * (0.45 + intensity * 0.5);
    if (isSnow) {
      const x = baseX + Math.sin(p.life * 6 + p.phase) * 8;
      const y = baseY - 16 + p.life * 32;
      c.fillStyle = `rgba(240, 249, 255, ${alpha.toFixed(2)})`;
      c.beginPath(); c.arc(x, y, (1.4 + p.size * 1.3) * (0.75 + intensity * 0.35), 0, Math.PI * 2); c.fill();
    } else {
      const len = (7 + p.size * 7) * (0.7 + intensity * 0.55);
      const x = baseX - p.life * 9;
      const y = baseY - 20 + p.life * 40;
      c.strokeStyle = `rgba(125, 211, 252, ${alpha.toFixed(2)})`;
      c.lineWidth = 1.1;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x - 3.2, y + len); c.stroke();
    }
  }
  c.restore();
}

// -------------------- SOUTH CHINA SEA INSET --------------------
function getInsetRect() {
  const mobile = viewW <= 768;
  const boxW = mobile ? 74 : (viewW > 960 ? 96 : 82);
  const boxH = mobile ? 94 : (viewW > 960 ? 120 : 104);
  return { x: viewW - boxW - (mobile ? 10 : 14), y: viewH - boxH - (mobile ? 76 : 82), boxW, boxH };
}

function drawSouthChinaSeaInset(c) {
  const { x, y, boxW, boxH } = getInsetRect();
  c.save();
  c.fillStyle = 'rgba(8, 15, 29, 0.86)';
  c.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  c.lineWidth = 1;
  roundRect(c, x, y, boxW, boxH, 8);
  c.fill(); c.stroke();

  c.save();
  roundRect(c, x + 1, y + 1, boxW - 2, boxH - 2, 7);
  c.clip();

  const lonMin = 105.2, lonMax = 122.5, latMin = 2.8, latMax = 24.2;
  const proj = (lon, lat) => [x + ((lon - lonMin) / (lonMax - lonMin)) * boxW, y + (1 - (lat - latMin) / (latMax - latMin)) * boxH];
  const insetCodes = new Set(['440000', '450000', '460000', '710000', '810000', '820000', '350000']);
  const scale = SCALES[state.mode] || SCALES.temp;
  const field = (state.mode === 'all' || state.mode === 'temp') ? state.tempMetric : state.mode;

  for (const f of PROVINCE_FEATURES) {
    if (!insetCodes.has(f.adcode)) continue;
    const rgb = sampleScale(scale, getProvinceMetric(f.adcode, field, state.dayPos));
    c.beginPath();
    for (const poly of f.polys) {
      for (const ring of poly) {
        if (ring.length < 3) continue;
        const [px0, py0] = proj(ring[0][2], ring[0][3]);
        c.moveTo(px0, py0);
        for (let i = 1; i < ring.length; i++) { const [px, py] = proj(ring[i][2], ring[i][3]); c.lineTo(px, py); }
        c.closePath();
      }
    }
    c.fillStyle = rgbStr(rgb, 0.85); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 0.6; c.stroke();
  }
  if (NINE_DASH_FEATURE) {
    c.beginPath();
    for (const poly of NINE_DASH_FEATURE.polys) {
      for (const ring of poly) {
        if (ring.length < 2) continue;
        const [px0, py0] = proj(ring[0][2], ring[0][3]);
        c.moveTo(px0, py0);
        for (let i = 1; i < ring.length; i++) { const [px, py] = proj(ring[i][2], ring[i][3]); c.lineTo(px, py); }
      }
    }
    c.strokeStyle = 'rgba(226, 232, 240, 0.72)'; c.lineWidth = 1.2; c.stroke();
  }
  c.fillStyle = 'rgba(203, 213, 225, 0.82)';
  c.font = '600 9.5px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  c.fillText('南海诸岛', x + 6, y + boxH - 6);
  c.restore(); c.restore();
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r); c.closePath();
}

// -------------------- MOUNTAIN PEAKS, STATIONS & LABELS --------------------
const PRIORITY_CITIES = new Set([
  'beijing', 'shanghai', 'guangzhou', 'harbin', 'urumqi', 'lhasa', 'chengdu', 'wuhan', 'xian',
  'kunming', 'shenyang', 'haikou', 'taipei', 'lanzhou', 'hohhot', 'zhengzhou', 'hangzhou',
  'fuzhou', 'mohe', 'kashgar', 'sanya', 'chongqing', 'xining', 'guiyang', 'nanning', 'jinan',
  'changsha', 'nanchang', 'hongkong', 'lenghu', 'daocheng', 'nyingchi'
]);

function drawMiniWxIcon(c, kind, cx, cy) {
  c.save();
  if (kind === 'clear') {
    c.fillStyle = '#fbbf24'; c.beginPath(); c.arc(cx, cy, 3.4, 0, Math.PI * 2); c.fill();
  } else if (kind === 'partly') {
    c.fillStyle = '#fbbf24'; c.beginPath(); c.arc(cx - 1.5, cy - 1.5, 2.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e2e8f0';
    c.beginPath(); c.arc(cx - 0.8, cy + 1.3, 2.3, 0, Math.PI * 2); c.arc(cx + 1.8, cy + 1.3, 2.0, 0, Math.PI * 2); c.arc(cx + 0.6, cy - 0.2, 2.2, 0, Math.PI * 2); c.fill();
  } else if (kind === 'cloud' || kind === 'fog') {
    c.fillStyle = kind === 'fog' ? '#94a3b8' : '#cbd5e1';
    c.beginPath(); c.arc(cx - 1.8, cy + 0.9, 2.2, 0, Math.PI * 2); c.arc(cx + 1.8, cy + 0.9, 2.0, 0, Math.PI * 2); c.arc(cx, cy - 0.6, 2.5, 0, Math.PI * 2); c.fill();
  } else if (kind === 'rain') {
    c.fillStyle = '#94a3b8';
    c.beginPath(); c.arc(cx - 1.6, cy - 1.1, 2.0, 0, Math.PI * 2); c.arc(cx + 1.5, cy - 1.1, 1.8, 0, Math.PI * 2); c.arc(cx, cy - 2.2, 2.1, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#38bdf8'; c.lineWidth = 1.15;
    c.beginPath(); c.moveTo(cx - 1.5, cy + 1.1); c.lineTo(cx - 2.2, cy + 3.6); c.moveTo(cx + 1.3, cy + 1.1); c.lineTo(cx + 0.5, cy + 3.6); c.stroke();
  } else {
    c.strokeStyle = '#e0f2fe'; c.lineWidth = 1.1;
    for (let a = 0; a < 3; a++) {
      const ang = a * Math.PI / 3, dx = Math.cos(ang) * 3.5, dy = Math.sin(ang) * 3.5;
      c.beginPath(); c.moveTo(cx - dx, cy - dy); c.lineTo(cx + dx, cy + dy); c.stroke();
    }
  }
  c.restore();
}

let drawnPeaks = []; // Actually visible decluttered peaks on screen (used by hitTestPeak too)

function drawPeaksLayer(c) {
  drawnPeaks = [];
  if (!state.showPeaks || !PEAKS.length) return;
  const minPrio = state.zoom >= 3.2 ? 0 : (state.zoom >= 1.7 ? 1 : 2);
  // True Euclidean screen-space spacing so peaks never clump across grid boundaries!
  const minDist = state.zoom >= 18 ? 22 : (state.zoom >= 6 ? 26 : 24);
  const minDist2 = minDist * minDist;
  const visiblePeaks = [];

  c.save();
  for (let i = 0; i < PEAKS.length; i++) {
    const p = PEAKS[i];
    const isSel = state.selectedType === 'peak' && state.selectedId === p[0];
    if (!isSel && p[6] < minPrio) continue;

    const [sx, sy] = albersToScreen(p[8], p[9]);
    if (sx < -15 || sx > viewW + 15 || sy < -15 || sy > viewH + 15) continue;

    if (!isSel) {
      let tooClose = false;
      for (let j = 0; j < drawnPeaks.length; j++) {
        const dx = sx - drawnPeaks[j].sx, dy = sy - drawnPeaks[j].sy;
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
    drawnPeaks.push(rec);
    if (state.zoom >= 5.5 || isSel) visiblePeaks.push(rec);
  }

  // Show clean peak name labels when zoomed in (>= 5.5x), strictly avoiding ALL triangles & other labels!
  if (visiblePeaks.length && state.showLabels) {
    c.font = '600 10px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    c.textBaseline = 'middle';
    // Pre-seed collision list with every drawn peak triangle so labels NEVER cover a peak marker
    const lblOcc = drawnPeaks.map(d => [d.sx - 7, d.sy - 7, d.sx + 7, d.sy + 7]);
    // Sort selected peak first so it always wins label space
    visiblePeaks.sort((a, b) => (b.isSel ? 1 : 0) - (a.isSel ? 1 : 0));

    for (const { p, sx, sy, isSel } of visiblePeaks.slice(0, 50)) {
      const txt = `${p[0].split('·')[0]} ${p[4]}m`;
      const tw = c.measureText(txt).width;
      const bw = tw + 8, bh = 16;
      // Try 4 directions around the triangle: right, left, top, bottom
      const candidates = [
        [sx + 8, sy - bh / 2],
        [sx - bw - 8, sy - bh / 2],
        [sx - bw / 2, sy - bh - 7],
        [sx - bw / 2, sy + 8]
      ];
      let chosen = null;
      for (const [cx, cy] of candidates) {
        if (cx < 6 || cx + bw > viewW - 6 || cy < 60 || cy + bh > viewH - 80) continue;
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

function drawCustomPin(c) {
  if (!state.customSpot || (state.selectedType !== 'custom' && state.selectedType !== 'peak')) return;
  const sp = state.customSpot;
  const [sx, sy] = lonLatToScreen(sp.lon, sp.lat);
  const pulse = (performance.now() * 0.002) % 1;
  c.save();
  c.beginPath();
  c.arc(sx, sy, 6 + pulse * 18, 0, Math.PI * 2);
  c.strokeStyle = `rgba(250, 204, 21, ${(1 - pulse) * 0.85})`;
  c.lineWidth = 2;
  c.stroke();

  c.beginPath();
  c.arc(sx, sy, 5.5, 0, Math.PI * 2);
  c.fillStyle = '#fde047';
  c.fill();
  c.strokeStyle = '#060b14';
  c.lineWidth = 1.6;
  c.stroke();
  c.restore();
}

function drawStationsAndLabels(c) {
  const sts = WEATHER_DATA.stations;
  const topBarEl = document.getElementById('topBar');
  const hdrH = topBarEl ? topBarEl.offsetHeight : 58;
  const inset = getInsetRect();
  const mobile = viewW <= 768;
  const leftDocked = !document.getElementById('leftControls').classList.contains('hidden') && window.innerWidth >= 1200;

  const placedBoxes = [
    [viewW - 220, hdrH + 2, viewW - 6, hdrH + 58],
    [inset.x - 6, inset.y - 6, inset.x + inset.boxW + 6, inset.y + inset.boxH + 6],
    [0, viewH - 152, mobile ? 205 : 350, viewH]
  ];
  if (leftDocked) placedBoxes.push([0, hdrH, 212, hdrH + 280]);

  const dIdx = clamp(Math.round(state.dayPos), 0, WEATHER_DATA.dates.length - 1);

  // Named city dots
  for (let i = 0; i < sts.length; i++) {
    const st = sts[i];
    if (st.grid) continue;
    const [sx, sy] = albersToScreen(stationAlbers[i].ax, stationAlbers[i].ay);
    if (sx < -20 || sx > viewW + 20 || sy < -20 || sy > viewH + 20) continue;

    const isSel = state.selectedType === 'station' && state.selectedId === st.id;
    const isHov = state.hoveredStation && state.hoveredStation.id === st.id;
    const r = isSel || isHov ? 5.0 : (st.capital ? 3.0 : 2.0);
    c.beginPath(); c.arc(sx, sy, r, 0, Math.PI * 2);
    c.fillStyle = isSel ? '#fde047' : (isHov ? '#fff' : (st.capital ? 'rgba(255,255,255,0.9)' : 'rgba(203,213,225,0.55)'));
    c.fill();
    c.strokeStyle = 'rgba(7,12,22,0.8)'; c.lineWidth = 1.1; c.stroke();
  }

  if (!state.showLabels) return;

  const order = [];
  for (let i = 0; i < sts.length; i++) {
    const st = sts[i];
    if (st.grid) continue;
    let prio = 0;
    if (state.selectedType === 'station' && state.selectedId === st.id) prio += 1000;
    if (state.hoveredStation && state.hoveredStation.id === st.id) prio += 900;
    if (PRIORITY_CITIES.has(st.id)) prio += 100;
    if (st.capital) prio += 40;
    if (state.mode === 'rain' && st.rain[dIdx] >= 1) prio += 80 + st.rain[dIdx];
    if (state.mode === 'snow' && st.snow[dIdx] >= 0.5) prio += 80 + st.snow[dIdx] * 5;
    order.push({ st, idx: i, prio });
  }
  order.sort((a, b) => b.prio - a.prio);

  c.font = mobile
    ? '600 10px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    : '600 11px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  c.textBaseline = 'middle';
  const minLabelX = leftDocked ? 14 : 8;
  const minLabelY = hdrH + 14;
  const maxLabelY = viewH - (mobile ? 80 : 88);

  for (const item of order) {
    const { st, idx } = item;
    if (state.zoom < 1.35 && !PRIORITY_CITIES.has(st.id) && item.prio < 80) continue;
    const [sx, sy] = albersToScreen(stationAlbers[idx].ax, stationAlbers[idx].ay);
    if (sx < minLabelX || sx > viewW - 14 || sy < minLabelY || sy > maxLabelY) continue;

    const val = getStationActiveMetric(st, state.dayPos);
    let badgeText = '', wxKind = null;
    if (state.mode === 'rain') {
      if (val < 0.2 && state.zoom < 1.5 && item.prio < 500) continue;
      badgeText = val >= 0.1 ? `${val.toFixed(1)}mm` : '无雨';
    } else if (state.mode === 'snow') {
      if (val < 0.1 && state.zoom < 1.5 && item.prio < 500) continue;
      badgeText = val >= 0.1 ? `${val.toFixed(1)}cm` : '无雪';
    } else if (state.mode === 'cloud') {
      badgeText = `${Math.round(val)}%`;
    } else if (state.mode === 'star') {
      badgeText = `${Math.round(val)}分`;
    } else if (state.mode === 'light') {
      badgeText = `B${st._bortle ?? 4}`;
    } else if (state.mode === 'delta') {
      badgeText = `${val >= 0 ? '+' : ''}${val.toFixed(1)}°`;
    } else {
      const wx = wmoInfo(st.code[dIdx], st.rain[dIdx], st.snow[dIdx]);
      if (state.mode === 'all') wxKind = wx.kind;
      badgeText = `${Math.round(val)}°`;
    }

    const labelText = `${st.city} ${badgeText}`;
    const iconSlot = wxKind ? (mobile ? 11 : 13) : 0;
    const tw = c.measureText(labelText).width;
    const bw = tw + (mobile ? 8 : 10) + iconSlot, bh = mobile ? 16 : 18;
    const by = sy - bh / 2;

    let bx = null;
    for (const candX of [sx + 6, sx - bw - 6]) {
      if (candX < minLabelX || candX + bw > viewW - 8) continue;
      let collides = false;
      for (const b of placedBoxes) {
        if (candX < b[2] + (mobile ? 6 : 4) && candX + bw > b[0] - (mobile ? 6 : 4) && by < b[3] + (mobile ? 5 : 3) && by + bh > b[1] - (mobile ? 5 : 3)) {
          collides = true; break;
        }
      }
      if (!collides) { bx = candX; break; }
    }
    if (bx === null) continue;
    placedBoxes.push([bx, by, bx + bw, by + bh]);

    const isHi = (state.selectedType === 'station' && state.selectedId === st.id) || (state.hoveredStation && state.hoveredStation.id === st.id);
    c.fillStyle = isHi ? 'rgba(14, 165, 233, 0.92)' : 'rgba(8, 14, 26, 0.76)';
    c.strokeStyle = isHi ? 'rgba(255, 255, 255, 0.85)' : 'rgba(148, 163, 184, 0.24)';
    c.lineWidth = isHi ? 1.2 : 0.8;
    roundRect(c, bx, by, bw, bh, 5);
    c.fill(); c.stroke();
    if (wxKind) drawMiniWxIcon(c, wxKind, bx + 8.5, sy);
    c.fillStyle = '#f8fafc';
    c.fillText(labelText, bx + 5 + iconSlot, sy + 0.5);
  }
}

// -------------------- MAIN RENDER LOOP (ULTRA-LIGHT 60FPS) --------------------
let lastFrameTime = performance.now();

function renderFrame(now) {
  if (document.hidden) {
    lastFrameTime = now;
    requestAnimationFrame(renderFrame);
    return;
  }
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (state.playing && WEATHER_DATA) {
    state.dayPos += dt * SPEEDS[state.speedIdx].daysPerSec;
    const maxD = WEATHER_DATA.dates.length - 1;
    if (state.dayPos > maxD + 0.4) state.dayPos = 0;
    const clampedPos = Math.min(maxD, state.dayPos);
    const newIdx = Math.min(maxD, Math.round(clampedPos));
    state.gridDirty = true;
    state.mapDirty = true;
    if (newIdx !== state.dayIndex) {
      state.dayIndex = newIdx;
      syncTimelineUI();
      renderSidePanel();
    }
  }

  if (WEATHER_DATA) {
    if (state.mapDirty) rebuildMapCache();
    ctx.save();
    // Exact 1:1 physical-pixel blit (zero sub-pixel bilinear blur on text, borders & icons!)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(mapCache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Lightweight province highlight only when selected or hovered
    if (state.selectedType === 'province' && state.selectedId) {
      const feat = PROVINCE_FEATURES.find(f => f.adcode === state.selectedId);
      if (feat) {
        ctx.save();
        ctx.beginPath(); traceFeaturePolys(ctx, feat, true);
        ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
        ctx.strokeStyle = '#fde047'; ctx.lineWidth = 2.0; ctx.stroke();
        ctx.restore();
      }
    }
    if (state.hoveredProvince && state.hoveredProvince.adcode !== state.selectedId) {
      const feat = PROVINCE_FEATURES.find(f => f.adcode === state.hoveredProvince.adcode);
      if (feat) {
        ctx.save();
        ctx.beginPath(); traceFeaturePolys(ctx, feat, true);
        ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fill();
        ctx.strokeStyle = 'rgba(224,242,254,0.82)'; ctx.lineWidth = 1.3; ctx.stroke();
        ctx.restore();
      }
    }

    if (state.hoveredPeak && state.showPeaks) {
      const [hx, hy] = albersToScreen(state.hoveredPeak[8], state.hoveredPeak[9]);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hx, hy - 6.8); ctx.lineTo(hx + 6.0, hy + 4.8); ctx.lineTo(hx - 6.0, hy + 4.8); ctx.closePath();
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.strokeStyle = '#060b14'; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.restore();
    }

    drawWeatherParticles(ctx, dt);
    drawCustomPin(ctx);
    ctx.restore();
  }
  requestAnimationFrame(renderFrame);
}

// -------------------- HIT TESTING --------------------
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

function hitTestProvince(ax, ay) {
  for (const f of PROVINCE_FEATURES) {
    const [minX, minY, maxX, maxY] = f.bbox;
    if (ax < minX || ax > maxX || ay < minY || ay > maxY) continue;
    for (const poly of f.polys) {
      if (pointInRing(ax, ay, poly[0])) {
        if (!poly.slice(1).some(h => pointInRing(ax, ay, h))) return f;
      }
    }
  }
  return null;
}

function hitTestStation(sx, sy, radius = 14) {
  let best = null, bestD = radius * radius;
  for (let i = 0; i < WEATHER_DATA.stations.length; i++) {
    const st = WEATHER_DATA.stations[i];
    if (st.grid) continue;
    const [px, py] = albersToScreen(stationAlbers[i].ax, stationAlbers[i].ay);
    const d2 = (sx - px) ** 2 + (sy - py) ** 2;
    if (d2 < bestD) { bestD = d2; best = st; }
  }
  return best;
}

function hitTestPeak(sx, sy, radius = 14) {
  if (!state.showPeaks || !drawnPeaks.length) return null;
  let best = null, bestD = radius * radius;
  for (let i = 0; i < drawnPeaks.length; i++) {
    const d = drawnPeaks[i];
    const d2 = (sx - d.sx) ** 2 + (sy - d.sy) ** 2;
    if (d2 < bestD) { bestD = d2; best = d.p; }
  }
  return best;
}

// -------------------- ON-DEMAND LIVE POINT / PEAK / HOURLY / ECOLOGY FETCHERS --------------------
async function fetchCustomLocationWeather(name, province, lon, lat, elevOverride = null, baseElev = null, isPeak = false, alias = '') {
  const dailyVars = 'weather_code,temperature_2m_max,temperature_2m_min,temperature_2m_mean,rain_sum,snowfall_sum,precipitation_probability_max,cloud_cover_mean,wind_speed_10m_max,relative_humidity_2m_mean';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&daily=${dailyVars}&past_days=8&forecast_days=15&timezone=Asia%2FShanghai`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Weather API ' + resp.status);
  const payload = await resp.json();
  const d = payload.daily;
  const start = 1;
  const tMean = d.temperature_2m_mean.map((v, k) => v ?? +(((d.temperature_2m_max[k] ?? 0) + (d.temperature_2m_min[k] ?? 0)) / 2).toFixed(1));
  const modelElev = Math.round(payload.elevation ?? 0);
  const realElev = elevOverride ?? modelElev;
  const lp = sampleLightPollution(lon, lat);

  state.customSpot = {
    name,
    province: province || '',
    alias,
    lon,
    lat,
    modelElev,
    elev: realElev,
    baseElev: baseElev ?? Math.max(50, Math.round(realElev * 0.35)),
    isPeak,
    lum: lp.lum,
    bortle: lp.bortle,
    bortleDesc: lp.desc,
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
  return state.customSpot;
}

async function selectPeak(p, fromMap = false) {
  state.selectedType = 'peak';
  state.selectedId = p[0];
  state.mapDirty = true;
  if (state.panelView !== 'detail') setPanelView('detail', false);
  document.getElementById('resetNationBtn').style.display = 'inline-block';
  // Immediate optimistic header while live 22d weather fetches
  document.getElementById('regionTitle').textContent = `🏔️ ${p[0]}`;
  document.getElementById('regionMeta').textContent = `${p[1]} · 海拔 ${p[4]}m · 正在拉取精确气象...`;
  if (fromMap && isOverlayDrawer() && !isMobilePortrait()) setSidePanelOpen(true);

  try {
    await fetchCustomLocationWeather(p[0], p[1], p[2], p[3], p[4], p[5], true, p[7] || '');
    renderSidePanel();
    if (fromMap && isMobilePortrait()) updateMobilePeek(true);
    else if (isOverlayDrawer() && !isMobilePortrait()) setSidePanelOpen(true);
  } catch (err) {
    document.getElementById('regionMeta').textContent = `${p[1]} · 海拔 ${p[4]}m · 网络离线，请稍后重试`;
  }
}

async function selectCustomCoord(name, province, lon, lat, elev = null, fromMap = false) {
  state.selectedType = 'custom';
  state.selectedId = `${lon.toFixed(3)},${lat.toFixed(3)}`;
  if (state.panelView !== 'detail') setPanelView('detail', false);
  document.getElementById('resetNationBtn').style.display = 'inline-block';
  document.getElementById('regionTitle').textContent = `📍 ${name}`;
  document.getElementById('regionMeta').textContent = `${province || '自定义坐标'} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E) · 正在拉取精细气象...`;
  if (fromMap && isOverlayDrawer() && !isMobilePortrait()) setSidePanelOpen(true);

  try {
    await fetchCustomLocationWeather(name, province, lon, lat, elev, null, false);
    renderSidePanel();
    if (fromMap && isMobilePortrait()) updateMobilePeek(true);
    else if (isOverlayDrawer() && !isMobilePortrait()) setSidePanelOpen(true);
  } catch (err) {
    document.getElementById('regionMeta').textContent = `无法连接 Open-Meteo 实时接口`;
  }
}

async function fetchHourlyFor(lon, lat, dateStr) {
  const key = `${lon.toFixed(2)},${lat.toFixed(2)}:${dateStr}`;
  if (hourlyCache.has(key)) return hourlyCache.get(key);
  const vars = 'temperature_2m,apparent_temperature,precipitation_probability,rain,snowfall,snow_depth,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_gusts_10m,dew_point_2m';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${vars}&start_date=${dateStr}&end_date=${dateStr}&timezone=Asia%2FShanghai`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Hourly HTTP ' + resp.status);
  const d = (await resp.json()).hourly;
  hourlyCache.set(key, d);
  return d;
}

const AI_SUSPECT_RE = /(midjourney|stable[\s_-]?diffusion|dall[\s_-]?e|comfyui|novelai|jimeng|即梦|可灵|kling|sora|runway|ai生成|aigc|ai绘画|flux\.1)/i;

function verifyPhotoAuthenticity(item, targetLon, targetLat) {
  let score = 50;
  const metaBlob = `${item.title || ''} ${item.desc || ''} ${item.software || ''}`;
  if (AI_SUSPECT_RE.test(metaBlob)) return { status: 'rejected', badge: '🚫 疑似AI已过滤', score: 0 };
  if (item.source === 'inaturalist_research') score += 38;
  else if (item.source === 'wikimedia_geotagged') score += 28;
  if (item.observedAt) {
    const daysAgo = Math.max(0, Math.round((Date.now() - new Date(item.observedAt).getTime()) / 86400000));
    if (daysAgo <= 30) score += 12; else if (daysAgo <= 180) score += 6;
  }
  if (typeof item.lon === 'number' && typeof item.lat === 'number') {
    const distKm = Math.hypot((item.lon - targetLon) * 111 * Math.cos(targetLat * DEG), (item.lat - targetLat) * 111);
    if (distKm <= 20) score += 8; else if (distKm > 60) score -= 20;
  }
  score = clamp(score, 0, 100);
  if (score >= 80) return { status: 'verified', badge: '✅ 实拍核验', score };
  if (score >= 55) return { status: 'review', badge: '🟡 实景待核', score };
  return { status: 'rejected', badge: '🚫 过滤', score };
}

async function fetchEcologyFor(lon, lat, wikiQuery) {
  const key = `${lon.toFixed(2)},${lat.toFixed(2)}:${wikiQuery}`;
  if (ecoCache.has(key)) return ecoCache.get(key);

  const out = { wiki: null, species: [], scenicPhotos: [], wildlifePhotos: [] };
  const cleanTitle = (wikiQuery || '').split(/[·(（]/)[0].trim();

  const tasks = [];
  if (cleanTitle && cleanTitle.length >= 2) {
    tasks.push(
      fetch(`https://zh.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTitle)}`)
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          if (d && d.extract) {
            out.wiki = { title: d.title, extract: d.extract, url: d.content_urls?.desktop?.page, thumb: d.thumbnail?.source };
            const th = d.thumbnail?.source || '';
            if (th && /\.(jpg|jpeg|png|webp)/i.test(th) && !/map|locator|flag|coat/i.test(th)) {
              out.scenicPhotos.push({
                title: d.title || cleanTitle,
                img: th,
                url: d.content_urls?.desktop?.page || th,
                observedAt: '百科实景',
                camera: '',
                source: '📖 维基实景',
                auth: { status: 'verified', badge: '📖 维基实景', score: 88 }
              });
            }
          }
        })
        .catch(() => {})
    );
  }
  // Fetch real scenic/landscape geotagged photos with EXIF from Wikimedia Commons (CORS enabled via origin=*)
  tasks.push(
    fetch(`https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat.toFixed(4)}|${lon.toFixed(4)}&ggsradius=15000&ggsnamespace=6&ggslimit=6&prop=imageinfo|coordinates&iiprop=url|extmetadata|metadata&iiurlwidth=520&format=json&origin=*`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const pages = d?.query?.pages || {};
        for (const pg of Object.values(pages)) {
          const ii = pg.imageinfo?.[0];
          const thumb = ii?.thumburl || ii?.url;
          if (!thumb || !/\.(jpg|jpeg|png|webp)$/i.test(thumb)) continue;
          const rawMeta = {};
          for (const m of (ii.metadata || [])) { if (m && m.name) rawMeta[m.name] = String(m.value ?? ''); }
          const camera = (rawMeta.Model || rawMeta.Make || '').trim();
          const software = (rawMeta.Software || '').trim();
          const dateOrig = (rawMeta.DateTimeOriginal || ii.extmetadata?.DateTimeOriginal?.value || '').slice(0, 10).replace(/:/g, '-');
          const title = (pg.title || '').replace(/^File:/, '').replace(/\.[^.]+$/, '');
          const coords = pg.coordinates?.[0];
          const item = {
            title: title.slice(0, 26),
            desc: (ii.extmetadata?.ImageDescription?.value || '').replace(/<[^>]+>/g, ''),
            software,
            source: 'wikimedia_geotagged',
            observedAt: dateOrig || '地理实景',
            camera: camera.slice(0, 22),
            lon: coords?.lon,
            lat: coords?.lat,
            img: thumb,
            url: ii.descriptionurl || thumb
          };
          const auth = verifyPhotoAuthenticity(item, lon, lat);
          if (auth.status !== 'rejected') {
            out.scenicPhotos.push({
              ...item,
              source: '📷 Wikimedia实景',
              auth: { ...auth, badge: camera ? `📷 Wikimedia·EXIF` : '📷 Wikimedia实景' }
            });
          }
        }
      })
      .catch(() => {})
  );
  tasks.push(
    fetch(`https://api.inaturalist.org/v1/observations/species_counts?lat=${lat.toFixed(4)}&lng=${lon.toFixed(4)}&radius=25&per_page=14&locale=zh-CN`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d && d.results) {
          out.species = d.results.map(x => ({
            name: x.taxon.preferred_common_name || x.taxon.name,
            sci: x.taxon.name,
            group: x.taxon.iconic_taxon_name || 'Other',
            count: x.count,
            img: x.taxon.default_photo?.square_url || '',
            url: `https://www.inaturalist.org/taxa/${x.taxon.id}`
          }));
        }
      })
      .catch(() => {})
  );
  // Fetch recent Research-Grade wildlife/flora observations (kept strictly in Wildlife section, labeled iNaturalist!)
  tasks.push(
    fetch(`https://api.inaturalist.org/v1/observations?lat=${lat.toFixed(4)}&lng=${lon.toFixed(4)}&radius=25&quality_grade=research&photos=true&order_by=observed_on&per_page=6&locale=zh-CN`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d && d.results) {
          for (const obs of d.results) {
            const pUrl = obs.photos?.[0]?.url?.replace('square', 'medium');
            if (!pUrl) continue;
            const coords = obs.geojson?.coordinates || [lon, lat];
            const item = {
              title: obs.taxon?.preferred_common_name || obs.species_guess || '野外观测实拍',
              desc: obs.description || '',
              source: 'inaturalist_research',
              observedAt: obs.observed_on || obs.created_at?.slice(0, 10) || '',
              lon: coords[0],
              lat: coords[1],
              img: pUrl,
              url: obs.uri || `https://www.inaturalist.org/observations/${obs.id}`
            };
            const auth = verifyPhotoAuthenticity(item, lon, lat);
            if (auth.status !== 'rejected') {
              out.wildlifePhotos.push({
                ...item,
                source: '🦋 iNaturalist野外观测',
                auth: { ...auth, badge: '🦋 iNaturalist实拍' }
              });
            }
          }
        }
      })
      .catch(() => {})
  );
  await Promise.all(tasks);
  ecoCache.set(key, out);
  return out;
}

// -------------------- TOOLTIP (DESKTOP HOVER) --------------------
const tooltipEl = document.getElementById('tooltip');

function showTooltip(clientX, clientY, peak, station, province, cursorLon = null, cursorLat = null) {
  const d = state.dayIndex;
  let title = '', wxText = '', rows = [];
  const coordStr = (cursorLon != null && cursorLat != null)
    ? `${cursorLat.toFixed(2)}°N, ${cursorLon.toFixed(2)}°E`
    : '';

  if (peak) {
    const lp = sampleLightPollution(peak[2], peak[3], true);
    title = `🏔️ ${peak[0]}`;
    wxText = `${peak[1]} · 海拔 ${peak[4]}m`;
    rows = [
      `山峰/山脚 <b>${peak[4]}m / ${peak[5]}m</b>`,
      `光污染 <b>Bortle ${lp.bortle}</b>`,
      `坐标 <b>${peak[3].toFixed(2)}°N, ${peak[2].toFixed(2)}°E</b>`,
      `操作 <b>点击算山顶温差</b>`
    ];
  } else if (station) {
    const wx = wmoInfo(station.code[d], station.rain[d], station.snow[d]);
    const stScore = getStationStarScore(station, d);
    title = `${station.city} · ${station.province.replace(/(省|市|自治区|壮族|回族|维吾尔|特别行政区)/g, '')}`;
    wxText = `${wx.icon} ${wx.text}`;
    rows = [
      `气温 <b>${station.tmean[d]}°C</b> (${station.tmax[d]}°/${station.tmin[d]}°)`,
      `云量/降水率 <b>${station.cloud[d]}% · ${station.prob[d]}%</b>`,
      `降雨/降雪 <b>${station.rain[d]}mm / ${station.snow[d]}cm</b>`,
      `坐标/观星 <b>${station.lat.toFixed(2)}°N,${station.lon.toFixed(2)}°E · ${stScore}分</b>`
    ];
  } else if (province) {
    const tmean = getProvinceMetric(province.adcode, 'tmean', d).toFixed(1);
    const rain = getProvinceMetric(province.adcode, 'rain', d).toFixed(1);
    const snow = getProvinceMetric(province.adcode, 'snow', d).toFixed(1);
    const cloud = Math.round(getProvinceMetric(province.adcode, 'cloud', d));
    const star = Math.round(getProvinceMetric(province.adcode, 'star', d));
    title = province.name;
    wxText = `均温 ${tmean}°C`;
    rows = [
      `降雨 / 降雪 <b>${rain}mm / ${snow}cm</b>`,
      `平均云量 <b>${cloud}%</b>`,
      `✨ 观星指数 <b>${star} 分</b>`,
      `当前坐标 <b>${coordStr}</b>`
    ];
  } else {
    tooltipEl.classList.remove('visible');
    return;
  }

  tooltipEl.innerHTML = `
    <div class="tt-head"><div class="tt-title">${title}</div><div class="tt-wx">${wxText}</div></div>
    <div class="tt-grid">${rows.map(r => `<div>${r}</div>`).join('')}</div>
  `;
  const left = (clientX + 265 > window.innerWidth) ? clientX - 260 : clientX + 16;
  const top = (clientY + 135 > window.innerHeight) ? clientY - 125 : clientY + 14;
  tooltipEl.style.left = `${Math.max(8, left)}px`;
  tooltipEl.style.top = `${Math.max(8, top)}px`;
  tooltipEl.classList.add('visible');
}

// -------------------- MAP INTERACTIONS (MOUSE + MULTI-TOUCH) --------------------
let isDragging = false, dragMoved = false, dragStartX = 0, dragStartY = 0, panStartX = 0, panStartY = 0;

canvas.addEventListener('mousedown', e => {
  isDragging = true; dragMoved = false;
  dragStartX = e.clientX; dragStartY = e.clientY;
  panStartX = state.panX; panStartY = state.panY;
});

window.addEventListener('mousemove', e => {
  if (!WEATHER_DATA) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;

  if (isDragging) {
    const dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    state.panX = panStartX + dx; state.panY = panStartY + dy;
    state.mapDirty = true;
    tooltipEl.classList.remove('visible');
    return;
  }

  // Only show map hover tooltip when cursor is directly on the map canvas itself
  // (never when hovering over the right drawer, backdrop, top bar, layer controls, or timeline!)
  const overlayOpen = drawerBackdrop.classList.contains('visible');
  if (e.target !== canvas || overlayOpen || sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) {
    state.hoveredPeak = null; state.hoveredStation = null; state.hoveredProvince = null;
    tooltipEl.classList.remove('visible');
    return;
  }

  const pk = hitTestPeak(sx, sy, 13);
  const st = pk ? null : hitTestStation(sx, sy, 13);
  const [ax, ay] = screenToAlbers(sx, sy);
  const [cLon, cLat] = ALBERS.inverse(ax, ay);
  const prov = hitTestProvince(ax, ay);
  state.hoveredPeak = pk; state.hoveredStation = st; state.hoveredProvince = prov;

  // Update live cursor lat/lon HUD pill
  const coordPill = document.getElementById('coordPill');
  if (coordPill && isFinite(cLat) && isFinite(cLon) && cLat > 0 && cLat < 65 && cLon > 60 && cLon < 150) {
    const lpTag = (lpReady && prov) ? ` · B${sampleLightPollution(cLon, cLat, true).bortle}` : '';
    coordPill.textContent = `📍 ${cLat.toFixed(2)}°N, ${cLon.toFixed(2)}°E${lpTag}`;
  }

  if (pk || st || prov) {
    canvas.style.cursor = 'pointer';
    showTooltip(e.clientX, e.clientY, pk, st, prov, cLon, cLat);
  } else {
    canvas.style.cursor = 'grab';
    tooltipEl.classList.remove('visible');
  }
});

canvas.addEventListener('mouseleave', () => {
  state.hoveredPeak = null;
  state.hoveredStation = null;
  state.hoveredProvince = null;
  tooltipEl.classList.remove('visible');
});

function handleMapClick(sx, sy, isTouch = false) {
  // Dismiss hover tooltip immediately on click so attention moves cleanly to the detail panel
  tooltipEl.classList.remove('visible');
  state.hoveredPeak = null; state.hoveredStation = null; state.hoveredProvince = null;
  const rad = isTouch ? 24 : 14;
  const pk = hitTestPeak(sx, sy, rad);
  if (pk) { selectPeak(pk, true); return; }
  const st = hitTestStation(sx, sy, rad);
  if (st) { selectRegion('station', st.id, true); return; }
  const [ax, ay] = screenToAlbers(sx, sy);
  const prov = hitTestProvince(ax, ay);
  if (prov) {
    if (state.allowAnyPoint) {
      const [lon, lat] = ALBERS.inverse(ax, ay);
      selectCustomCoord(`${prov.short}·选定点`, prov.name, lon, lat, null, true);
    } else {
      selectRegion('province', prov.adcode, true);
    }
  } else {
    if (window.innerWidth < 1200) setLayerPopover(false);
    hideMobilePeek();
  }
}

window.addEventListener('mouseup', e => {
  if (!isDragging) return;
  isDragging = false;
  if (!dragMoved && WEATHER_DATA) {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) handleMapClick(sx, sy, false);
  }
});

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.22 : 0.82;
  const newZoom = clamp(state.zoom * factor, 0.8, 80.0);
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left - viewW * 0.5, my = e.clientY - rect.top - viewH * 0.5;
  const ratio = newZoom / state.zoom;
  state.panX = mx - (mx - state.panX) * ratio;
  state.panY = my - (my - state.panY) * ratio;
  state.zoom = newZoom;
  state.mapDirty = true;
}, { passive: false });

// Multi-Touch: 1-finger pan, 2-finger pinch zoom, tap inspect
let touchMode = null, touchMoved = false, tStartX = 0, tStartY = 0, tPanX = 0, tPanY = 0;
let pinchStartDist = 0, pinchStartZoom = 1, pinchMidX = 0, pinchMidY = 0, pinchStartPanX = 0, pinchStartPanY = 0;

canvas.addEventListener('touchstart', e => {
  if (e.touches.length === 1) {
    touchMode = 'pan'; touchMoved = false;
    tStartX = e.touches[0].clientX; tStartY = e.touches[0].clientY;
    tPanX = state.panX; tPanY = state.panY;
  } else if (e.touches.length >= 2) {
    touchMode = 'pinch'; touchMoved = true;
    const t0 = e.touches[0], t1 = e.touches[1];
    pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
    pinchStartZoom = state.zoom;
    const rect = canvas.getBoundingClientRect();
    pinchMidX = (t0.clientX + t1.clientX) * 0.5 - rect.left - viewW * 0.5;
    pinchMidY = (t0.clientY + t1.clientY) * 0.5 - rect.top - viewH * 0.5;
    pinchStartPanX = state.panX; pinchStartPanY = state.panY;
  }
}, { passive: true });

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  if (touchMode === 'pan' && e.touches.length === 1) {
    const dx = e.touches[0].clientX - tStartX, dy = e.touches[0].clientY - tStartY;
    if (Math.hypot(dx, dy) > 6) touchMoved = true;
    state.panX = tPanX + dx; state.panY = tPanY + dy; state.mapDirty = true;
  } else if (touchMode === 'pinch' && e.touches.length >= 2) {
    const t0 = e.touches[0], t1 = e.touches[1];
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
    const newZoom = clamp(pinchStartZoom * (dist / pinchStartDist), 0.85, 80.0);
    const ratio = newZoom / pinchStartZoom;
    state.panX = pinchMidX - (pinchMidX - pinchStartPanX) * ratio;
    state.panY = pinchMidY - (pinchMidY - pinchStartPanY) * ratio;
    state.zoom = newZoom; state.mapDirty = true;
  }
}, { passive: false });

canvas.addEventListener('touchend', e => {
  if (touchMode === 'pan' && !touchMoved && e.changedTouches.length === 1 && WEATHER_DATA) {
    if (window.innerWidth < 1200) setLayerPopover(false);
    const t = e.changedTouches[0], rect = canvas.getBoundingClientRect();
    handleMapClick(t.clientX - rect.left, t.clientY - rect.top, true);
  }
  if (e.touches.length === 0) touchMode = null;
}, { passive: true });

// -------------------- LEGEND & TIMELINE --------------------
function updateLegend() {
  const titleEl = document.getElementById('legendTitle');
  const unitEl = document.getElementById('legendUnit');
  const barEl = document.getElementById('legendBar');
  const ticksEl = document.getElementById('legendTicks');
  document.getElementById('tempMetricGroup').style.display = (state.mode === 'all' || state.mode === 'temp') ? 'flex' : 'none';

  const mLbl = state.tempMetric === 'tmax' ? '最高气温' : (state.tempMetric === 'tmin' ? '最低气温' : '日均气温');
  if (state.mode === 'all' || state.mode === 'temp') {
    titleEl.textContent = state.mode === 'all' ? `${mLbl} + 实时雨雪` : `${mLbl}分布`;
    unitEl.textContent = '单位：°C';
    barEl.style.background = scaleGradientCSS(SCALES.temp);
    ticksEl.innerHTML = '<span>-35°</span><span>-15°</span><span>0°</span><span>+15°</span><span>+35°</span>';
  } else if (state.mode === 'rain') {
    titleEl.textContent = '日累计降雨量'; unitEl.textContent = '单位：mm';
    barEl.style.background = scaleGradientCSS(SCALES.rain);
    ticksEl.innerHTML = '<span>0</span><span>2</span><span>8</span><span>18</span><span>35+ mm</span>';
  } else if (state.mode === 'snow') {
    titleEl.textContent = '日累计降雪量'; unitEl.textContent = '单位：cm';
    barEl.style.background = scaleGradientCSS(SCALES.snow);
    ticksEl.innerHTML = '<span>0</span><span>1</span><span>4</span><span>10</span><span>18+ cm</span>';
  } else if (state.mode === 'cloud') {
    titleEl.textContent = '全国总云量覆盖'; unitEl.textContent = '单位：%';
    barEl.style.background = scaleGradientCSS(SCALES.cloud);
    ticksEl.innerHTML = '<span>0% 晴空</span><span>25%</span><span>50%</span><span>75%</span><span>100% 满云</span>';
  } else if (state.mode === 'star') {
    titleEl.textContent = '综合观星指数 (云+月+光害)'; unitEl.textContent = '0–100分';
    barEl.style.background = scaleGradientCSS(SCALES.star);
    ticksEl.innerHTML = '<span>0 不佳</span><span>40 一般</span><span>65 良好</span><span>85 极佳</span><span>100</span>';
  } else if (state.mode === 'light') {
    titleEl.textContent = 'NASA VIIRS 夜间光污染'; unitEl.textContent = 'Bortle 1–9';
    barEl.style.background = scaleGradientCSS(SCALES.light);
    ticksEl.innerHTML = '<span>B1 暗夜</span><span>B3 乡村</span><span>B5 郊区</span><span>B7 城乡</span><span>B9 市心</span>';
  } else {
    titleEl.textContent = '24小时日均温变化'; unitEl.textContent = '单位：°C';
    barEl.style.background = scaleGradientCSS(SCALES.delta);
    ticksEl.innerHTML = '<span>-10° 降温</span><span>-3°</span><span>0°</span><span>+3°</span><span>+10° 升温</span>';
  }
}

function buildTimelineUI() {
  const strip = document.getElementById('daysStrip');
  const nat = getNationalSeries();
  const tIdx = WEATHER_DATA.todayIndex ?? 7;
  strip.innerHTML = '';
  WEATHER_DATA.dates.forEach((ds, idx) => {
    if (idx === tIdx) { const div = document.createElement('div'); div.className = 'today-divider'; strip.appendChild(div); }
    const btn = document.createElement('button');
    const isToday = idx === tIdx, isFc = idx > tIdx;
    btn.className = 'day-chip' + (isToday ? ' is-today' : '') + (isFc ? ' is-forecast' : '') + (idx === state.dayIndex ? ' active' : '');
    btn.dataset.dayIdx = idx;
    const wd = WEEKDAYS[new Date(ds + 'T12:00:00').getDay()];
    btn.innerHTML = `
      <span class="day-date">${ds.slice(5)}</span>
      <span class="${isToday ? 'day-week day-tag-today' : (isFc ? 'day-week day-tag-fc' : 'day-week')}">${isToday ? '今日' : (isFc ? wd + '·预' : wd)}</span>
      <span class="day-dots">
        ${nat.rainCount[idx] >= 10 ? '<span class="dot-rain"></span>' : ''}
        ${nat.snowCount[idx] >= 6 ? '<span class="dot-snow"></span>' : ''}
      </span>
    `;
    btn.addEventListener('click', () => { state.playing = false; updatePlayBtn(); setDay(idx); });
    strip.appendChild(btn);
  });
}

function syncTimelineUI() {
  document.querySelectorAll('#daysStrip .day-chip').forEach(el => {
    const isAct = Number(el.dataset.dayIdx) === state.dayIndex;
    el.classList.toggle('active', isAct);
    if (isAct && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  });
}

function setDay(idx) {
  const maxD = WEATHER_DATA.dates.length - 1;
  state.dayIndex = clamp(idx, 0, maxD);
  state.dayPos = state.dayIndex;
  state.gridDirty = true;
  state.mapDirty = true;
  syncTimelineUI();
  renderSidePanel();
  updateMobilePeek();
}

function selectRegion(type, id, fromMap = false) {
  state.selectedType = type;
  state.selectedId = id;
  state.mapDirty = true;
  if (state.panelView !== 'detail') setPanelView('detail', false);
  if (type === 'nation' || type === 'station' || type === 'province') state.customSpot = null;
  document.getElementById('resetNationBtn').style.display = type === 'nation' ? 'none' : 'inline-block';
  renderSidePanel();
  if (fromMap && type !== 'nation') {
    if (isMobilePortrait()) updateMobilePeek(true);
    else if (isOverlayDrawer() && sidePanel.classList.contains('collapsed')) setSidePanelOpen(true);
  } else if (type === 'nation') hideMobilePeek();
}

// -------------------- INSPECTOR SERIES RESOLVER --------------------
function getSelectedSeries() {
  const dates = WEATHER_DATA.dates;
  const d = state.dayIndex;
  if ((state.selectedType === 'peak' || state.selectedType === 'custom') && state.customSpot) {
    const sp = state.customSpot;
    return {
      title: `${sp.isPeak ? '🏔️' : '📍'} ${sp.name}`,
      rawName: sp.name,
      subtitle: `${sp.province || '精准坐标'} · ${dates[d]} (${sp.lat.toFixed(2)}°N, ${sp.lon.toFixed(2)}°E)`,
      lon: sp.lon, lat: sp.lat, elev: sp.elev, modelElev: sp.modelElev, baseElev: sp.baseElev,
      isPeak: sp.isPeak, bortle: sp.bortle, bortleDesc: sp.bortleDesc,
      ...sp
    };
  }
  if (state.selectedType === 'station') {
    const st = WEATHER_DATA.stations.find(s => s.id === state.selectedId);
    if (st) {
      const lp = sampleLightPollution(st.lon, st.lat);
      return {
        title: `📍 ${st.city}`,
        rawName: st.city,
        subtitle: `${st.province} · ${dates[d]}`,
        lon: st.lon, lat: st.lat, elev: st.elev, modelElev: st.elev,
        bortle: lp.bortle, bortleDesc: lp.desc,
        ...st
      };
    }
  }
  if (state.selectedType === 'province') {
    const prov = PROVINCE_FEATURES.find(f => f.adcode === state.selectedId);
    const sts = getProvinceStations(state.selectedId);
    if (prov && sts.length) {
      const cap = sts.find(s => s.capital) || sts[0];
      const lp = sampleLightPollution(cap.lon, cap.lat);
      return {
        title: `🗺️ ${prov.name}`,
        rawName: prov.short,
        subtitle: `${dates[d]} · 省内 ${sts.length} 个网格站均值`,
        lon: cap.lon, lat: cap.lat, elev: cap.elev, modelElev: cap.elev,
        bortle: lp.bortle, bortleDesc: lp.desc,
        tmax: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'tmax', i).toFixed(1)),
        tmin: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'tmin', i).toFixed(1)),
        tmean: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'tmean', i).toFixed(1)),
        delta: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'delta', i).toFixed(1)),
        rain: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'rain', i).toFixed(1)),
        snow: dates.map((_, i) => +getProvinceMetric(prov.adcode, 'snow', i).toFixed(1)),
        cloud: dates.map((_, i) => Math.round(getProvinceMetric(prov.adcode, 'cloud', i))),
        prob: cap.prob, wind: cap.wind, hum: cap.hum, code: cap.code
      };
    }
  }
  const nat = getNationalSeries();
  return {
    title: '🗺️ 全国综合概览',
    rawName: '中国',
    subtitle: `${dates[d]} · 全国 ${WEATHER_DATA.stations.length} 个高精度网格点`,
    lon: 104.5, lat: 35.5, elev: null, bortle: null,
    ...nat,
    isNation: true
  };
}

// -------------------- RENDER SIDE PANEL & ALL 5 TABS --------------------
function renderSidePanel() {
  if (!WEATHER_DATA) return;
  const s = getSelectedSeries();
  const d = state.dayIndex;
  const dateStr = WEATHER_DATA.dates[d];
  const moon = computeMoonPhase(dateStr);

  document.getElementById('regionTitle').textContent = s.title;
  document.getElementById('regionMeta').textContent = s.subtitle;

  // Badges: Elevation + Bortle + Moon Phase
  const badges = [];
  if (s.elev != null) badges.push(`<span class="badge-chip green">⛰️ 海拔 ${s.elev}m</span>`);
  if (s.bortle != null) badges.push(`<span class="badge-chip purple">🌌 Bortle ${s.bortle}</span>`);
  badges.push(`<span class="badge-chip gold">${moon.icon} ${moon.name} ${moon.illum}%</span>`);
  document.getElementById('metaBadges').innerHTML = badges.join('');

  // Mountain Summit vs Base Calculator Card
  const mtnCard = document.getElementById('mountainCard');
  if (s.isPeak) {
    const m = computeMountainTemps(s.tmean[d], s.tmax[d], s.tmin[d], s.modelElev, s.elev, s.baseElev, s.hum[d], s.wind[d]);
    mtnCard.innerHTML = `
      <div class="card-head" style="margin-bottom:2px;">
        <div class="card-title">🏔️ 山底 ↔ 山顶气温换算 (直减率 ${m.gamma}°C/km)</div>
        <span style="font-size:10px;color:#7dd3fc;">高差 ${s.elev - s.baseElev}m</span>
      </div>
      <div class="mtn-grid">
        <div class="mtn-stat">
          <div class="mtn-stat-lbl">山脚 (${s.baseElev}m)</div>
          <div class="mtn-stat-val" style="color:#fb923c">${m.botMean}°C</div>
          <div class="mtn-stat-sub">${m.botMax}° / ${m.botMin}°</div>
        </div>
        <div class="mtn-stat">
          <div class="mtn-stat-lbl">山顶 (${s.elev}m)</div>
          <div class="mtn-stat-val" style="color:#38bdf8">${m.topMean}°C</div>
          <div class="mtn-stat-sub">${m.topMax}° / ${m.topMin}°</div>
        </div>
        <div class="mtn-stat">
          <div class="mtn-stat-lbl">夜间风寒体感</div>
          <div class="mtn-stat-val" style="color:#e0f2fe">${m.windChill}°C</div>
          <div class="mtn-stat-sub">阵风 ~${m.summitWind}km/h</div>
        </div>
      </div>
      <div class="mtn-tip">${m.tips.join('<br>')}</div>
    `;
    mtnCard.classList.add('visible');
  } else {
    mtnCard.classList.remove('visible');
  }

  // 4 KPI Cards
  const delta = s.delta[d];
  const deltaStr = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°C`;
  const deltaCol = delta > 0.5 ? '#fb923c' : (delta < -0.5 ? '#38bdf8' : '#cbd5e1');
  const kpiGrid = document.getElementById('kpiGrid');

  if (s.isNation) {
    const named = WEATHER_DATA.stations.filter(x => !x.grid);
    const hottest = [...named].sort((a, b) => b.tmax[d] - a.tmax[d])[0];
    const coldest = [...named].sort((a, b) => a.tmin[d] - b.tmin[d])[0];
    kpiGrid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>全国平均气温</span><span style="color:${deltaCol}">${deltaStr}</span></div>
        <div class="kpi-val">${s.tmean[d]}°C</div>
        <div class="kpi-sub">均高 ${s.tmax[d]}° / 均低 ${s.tmin[d]}°</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>当日极端温差</span><span>${(hottest.tmax[d] - coldest.tmin[d]).toFixed(0)}°C</span></div>
        <div class="kpi-val" style="font-size:14px;line-height:1.45;">
          <span style="color:#fb923c">${hottest.city} ${hottest.tmax[d]}°</span><br>
          <span style="color:#38bdf8">${coldest.city} ${coldest.tmin[d]}°</span>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>降雨 / 降雪站数</span><span>🌧️❄️</span></div>
        <div class="kpi-val" style="font-size:16px;"><span style="color:#38bdf8">${s.rainCount[d]}雨</span> · <span style="color:#e0f2fe">${s.snowCount[d]}雪</span></div>
        <div class="kpi-sub">共 ${named.length} 个主要城市站</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>全国平均云量</span><span>☁️</span></div>
        <div class="kpi-val">${s.cloud[d]}%</div>
        <div class="kpi-sub">月相 ${moon.name} (${moon.illum}%)</div>
      </div>
    `;
  } else {
    const wx = wmoInfo(s.code[d], s.rain[d], s.snow[d]);
    const star = computeStargazingScore(s.cloud[d], s.hum[d], s.wind[d], s.tmin[d], s.bortle ?? 4, moon.illum);
    kpiGrid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>日均气温</span><span style="color:${deltaCol}">${deltaStr}</span></div>
        <div class="kpi-val">${s.tmean[d]}°C</div>
        <div class="kpi-sub">最高 ${s.tmax[d]}° / 最低 ${s.tmin[d]}°</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>实况 / 降水率</span><span>${wx.icon}</span></div>
        <div class="kpi-val" style="font-size:16px;">${wx.text} <span style="font-size:12px;color:#38bdf8">${s.prob[d]}%</span></div>
        <div class="kpi-sub">雨 ${s.rain[d]}mm · 雪 ${s.snow[d]}cm</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>云量 / 湿度风</span><span>☁️</span></div>
        <div class="kpi-val">${s.cloud[d]}%</div>
        <div class="kpi-sub">湿 ${s.hum[d]}% · 风 ${s.wind[d]}km/h</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>✨ 观星指数</span><span style="color:${star.color}">${star.grade}</span></div>
        <div class="kpi-val" style="color:${star.color}">${star.total}<span style="font-size:12px;color:#94a3b8">/100</span></div>
        <div class="kpi-sub">光害 Bortle ${s.bortle ?? 4}</div>
      </div>
    `;
  }

  renderActiveTab(s);
  if (state.panelView === 'rankings') {
    const rb = document.getElementById('rankingsBody');
    const rm = document.getElementById('rankDateMeta');
    if (rm) rm.textContent = `${dateStr} · 冷暖极值 · 强雨雪 · 暗夜观星 · ${PEAKS.length} 座山峰`;
    if (rb) renderPeaksAndRankTab(rb);
  }
}

function renderActiveTab(s) {
  const body = document.getElementById('tabBody');
  if (state.mainTab === 'trend') renderTrendTab(body, s);
  else if (state.mainTab === 'hourly') renderHourlyTab(body, s);
  else if (state.mainTab === 'astro') renderAstroTab(body, s);
  else renderEcoTab(body, s);
}

// TAB 1: 22-Day Trend Chart + Table
function renderTrendTab(container, series) {
  const dates = WEATHER_DATA.dates;
  const n = dates.length;
  const W = 336, H_TEMP = 112, H_GAP = 10, H_PREC = 44, PAD_L = 30, PAD_R = 10, PAD_T = 10, PAD_B = 18;
  const totalH = PAD_T + H_TEMP + H_GAP + H_PREC + PAD_B;
  const plotW = W - PAD_L - PAD_R;

  const allT = [...series.tmax, ...series.tmin, 0];
  let tMin = Math.floor(Math.min(...allT) / 5) * 5, tMax = Math.ceil(Math.max(...allT) / 5) * 5;
  if (tMax - tMin < 10) { tMax += 5; tMin -= 5; }

  const xOf = i => PAD_L + (i / (n - 1)) * plotW;
  const yTemp = v => PAD_T + (1 - (v - tMin) / (tMax - tMin)) * H_TEMP;
  const maxRain = Math.max(2, ...series.rain), maxSnow = Math.max(1, ...series.snow);
  const precBaseY = PAD_T + H_TEMP + H_GAP + H_PREC;
  const yRainH = v => (v / maxRain) * (H_PREC - 6);
  const ySnowH = v => (v / maxSnow) * (H_PREC - 6);

  const tIdx = clamp(WEATHER_DATA.todayIndex ?? 7, 0, n - 1);
  const todayX = xOf(tIdx);
  let gridSvg = `
    <rect x="${todayX.toFixed(1)}" y="${PAD_T}" width="${(W - PAD_R - todayX).toFixed(1)}" height="${(H_TEMP + H_GAP + H_PREC).toFixed(1)}" fill="rgba(56,189,248,0.06)"/>
    <line x1="${todayX.toFixed(1)}" y1="${PAD_T}" x2="${todayX.toFixed(1)}" y2="${precBaseY}" stroke="rgba(250,204,21,0.45)" stroke-width="1" stroke-dasharray="2 2"/>
    <text x="${(todayX - 4).toFixed(1)}" y="${PAD_T + 9}" text-anchor="end" fill="rgba(148,163,184,0.75)" font-size="8.5">← 实况</text>
    <text x="${(todayX + 4).toFixed(1)}" y="${PAD_T + 9}" text-anchor="start" fill="rgba(125,211,252,0.85)" font-size="8.5">预报 →</text>
  `;
  const step = (tMax - tMin) > 30 ? 10 : 5;
  for (let tv = tMin; tv <= tMax; tv += step) {
    const y = yTemp(tv);
    gridSvg += `<line x1="${PAD_L}" y1="${y.toFixed(1)}" x2="${W - PAD_R}" y2="${y.toFixed(1)}" stroke="${tv === 0 ? 'rgba(186,230,253,0.45)' : 'rgba(148,163,184,0.12)'}" stroke-dasharray="${tv === 0 ? '4 3' : ''}"/>`;
    gridSvg += `<text x="${PAD_L - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="${tv === 0 ? '#bae6fd' : '#64748b'}" font-size="9">${tv}°</text>`;
  }

  const topPts = series.tmax.map((v, i) => `${xOf(i).toFixed(1)},${yTemp(v).toFixed(1)}`);
  const botPts = series.tmin.map((v, i) => `${xOf(i).toFixed(1)},${yTemp(v).toFixed(1)}`).reverse();
  const areaPath = `M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`;
  const maxLine = topPts.join(' ');
  const minLine = series.tmin.map((v, i) => `${xOf(i).toFixed(1)},${yTemp(v).toFixed(1)}`).join(' ');
  const meanLine = series.tmean.map((v, i) => `${xOf(i).toFixed(1)},${yTemp(v).toFixed(1)}`).join(' ');

  let barsSvg = `<line x1="${PAD_L}" y1="${precBaseY}" x2="${W - PAD_R}" y2="${precBaseY}" stroke="rgba(148,163,184,0.2)"/>`;
  barsSvg += `<text x="${PAD_L - 5}" y="${precBaseY - H_PREC + 10}" text-anchor="end" fill="#64748b" font-size="8.5">雨雪</text>`;
  const barW = Math.max(3, plotW / n * 0.34);
  const labelTicks = new Set([0, tIdx, Math.round((tIdx + n - 1) / 2), n - 1]);
  for (let i = 0; i < n; i++) {
    const cx = xOf(i), rh = yRainH(series.rain[i]), sh = ySnowH(series.snow[i]);
    if (rh > 0.6) barsSvg += `<rect x="${(cx - barW - 0.4).toFixed(1)}" y="${(precBaseY - rh).toFixed(1)}" width="${barW.toFixed(1)}" height="${rh.toFixed(1)}" rx="1.2" fill="rgba(56,189,248,0.85)"/>`;
    if (sh > 0.6) barsSvg += `<rect x="${(cx + 0.4).toFixed(1)}" y="${(precBaseY - sh).toFixed(1)}" width="${barW.toFixed(1)}" height="${sh.toFixed(1)}" rx="1.2" fill="rgba(226,232,240,0.92)"/>`;
    if (labelTicks.has(i)) barsSvg += `<text x="${cx.toFixed(1)}" y="${precBaseY + 13}" text-anchor="middle" fill="${i === tIdx ? '#fde047' : '#64748b'}" font-size="9">${i === tIdx ? '今日' : dates[i].slice(5)}</text>`;
  }

  const ax = xOf(state.dayIndex);
  const colW = plotW / (n - 1);
  const hitCols = dates.map((_, i) => `<rect class="chart-hit" data-day="${i}" x="${(xOf(i) - colW / 2).toFixed(1)}" y="0" width="${colW.toFixed(1)}" height="${totalH}" fill="transparent" style="cursor:pointer"/>`).join('');

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div class="card-title">22天气温与雨雪趋势</div>
        <div class="card-legend">
          <span><i class="lg-dot" style="background:#fb923c"></i>高</span>
          <span><i class="lg-dot" style="background:#38bdf8"></i>低</span>
          <span><i class="lg-dot" style="background:#60a5fa"></i>雨</span>
          <span><i class="lg-dot" style="background:#e2e8f0"></i>雪</span>
        </div>
      </div>
      <div class="svg-box">
        <svg viewBox="0 0 ${W} ${totalH}">
          <defs><linearGradient id="trb" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb923c" stop-opacity="0.28"/><stop offset="100%" stop-color="#38bdf8" stop-opacity="0.16"/></linearGradient></defs>
          ${gridSvg}
          <path d="${areaPath}" fill="url(#trb)"/>
          <polyline fill="none" stroke="#fb923c" stroke-width="1.8" points="${maxLine}"/>
          <polyline fill="none" stroke="#38bdf8" stroke-width="1.8" points="${minLine}"/>
          <polyline fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.15" stroke-dasharray="3 2" points="${meanLine}"/>
          ${barsSvg}
          <line x1="${ax.toFixed(1)}" y1="${PAD_T}" x2="${ax.toFixed(1)}" y2="${precBaseY}" stroke="#fde047" stroke-width="1.3" stroke-dasharray="3 2"/>
          <circle cx="${ax.toFixed(1)}" cy="${yTemp(series.tmax[state.dayIndex]).toFixed(1)}" r="3.3" fill="#fb923c" stroke="#090f1c" stroke-width="1.1"/>
          <circle cx="${ax.toFixed(1)}" cy="${yTemp(series.tmin[state.dayIndex]).toFixed(1)}" r="3.3" fill="#38bdf8" stroke="#090f1c" stroke-width="1.1"/>
          ${hitCols}
        </svg>
      </div>
    </div>

    <div class="card" style="margin-top:9px;max-height:230px;overflow-y:auto;">
      <table class="daily-table">
        <thead><tr><th>日期</th><th>高/低</th><th>云量</th><th>雨(mm)</th><th>雪(cm)</th></tr></thead>
        <tbody>
          ${dates.map((ds, i) => {
            const tag = i === tIdx ? '<span style="color:#fde047;font-size:9.5px;margin-left:2px;">今</span>' : (i > tIdx ? '<span style="color:#7dd3fc;font-size:9.5px;margin-left:2px;">预</span>' : '');
            return `<tr class="${i === state.dayIndex ? 'active-row' : ''}" data-day="${i}">
              <td>${ds.slice(5)}${tag}</td>
              <td>${series.tmax[i]}°/${series.tmin[i]}°</td>
              <td>${series.cloud[i]}%</td>
              <td style="color:${series.rain[i] >= 0.2 ? '#38bdf8' : ''}">${series.rain[i].toFixed(1)}</td>
              <td style="color:${series.snow[i] >= 0.1 ? '#e0f2fe' : ''}">${series.snow[i].toFixed(1)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('.chart-hit, tr[data-day]').forEach(el => {
    el.addEventListener('click', () => { state.playing = false; updatePlayBtn(); setDay(Number(el.dataset.day)); });
  });
}

// TAB 2: Live Hourly Fine-Grained Breakdown (Temp, Apparent, Rain, Snow, Cloud Low/Mid/High, Snow Depth, Dew Point)
async function renderHourlyTab(container, s) {
  const dateStr = WEATHER_DATA.dates[state.dayIndex];
  const lon = s.isNation ? 116.4074 : s.lon;
  const lat = s.isNation ? 39.9042 : s.lat;
  const locName = s.isNation ? '北京 (点击地图任意处查看当地逐小时)' : s.rawName;

  container.innerHTML = `<div class="card" style="text-align:center;padding:24px 12px;color:#94a3b8;font-size:12px;">⏳ 正在拉取 <b>${locName}</b> ${dateStr} 24小时精细气象...</div>`;
  try {
    const h = await fetchHourlyFor(lon, lat, dateStr);
    if (state.mainTab !== 'hourly') return;

    const temps = h.temperature_2m.map(v => +(v ?? 0).toFixed(1));
    const app = h.apparent_temperature.map(v => +(v ?? 0).toFixed(1));
    const rain = h.rain.map(v => +(v ?? 0).toFixed(2));
    const snow = h.snowfall.map(v => +(v ?? 0).toFixed(2));
    const prob = h.precipitation_probability.map(v => Math.round(v ?? 0));
    const clLow = h.cloud_cover_low.map(v => Math.round(v ?? 0));
    const clMid = h.cloud_cover_mid.map(v => Math.round(v ?? 0));
    const clHigh = h.cloud_cover_high.map(v => Math.round(v ?? 0));
    const clTot = h.cloud_cover.map(v => Math.round(v ?? 0));
    const maxSnowDepth = Math.max(...h.snow_depth.map(v => +(v ?? 0)));
    const maxGust = Math.max(...h.wind_gusts_10m.map(v => +(v ?? 0)));
    const minVisKm = Math.min(...h.visibility.map(v => (v ?? 20000) / 1000));
    const nightDewDiff = Math.min(...[20, 21, 22, 23, 0, 1, 2, 3].map(hr => Math.abs((temps[hr] ?? 0) - (h.dew_point_2m[hr] ?? 0))));

    // Cloud-sea hint: early morning (05-07) low cloud >= 45% & mid+high avg <= 45%
    const amLow = (clLow[5] + clLow[6] + clLow[7]) / 3;
    const amHighMid = (clMid[6] + clHigh[6]) / 2;
    const cloudSeaScore = clamp(Math.round(amLow * 0.9 - amHighMid * 0.45), 0, 100);

    const W = 336, HT = 95, HP = 38, HC = 32, PL = 28, PR = 8, PT = 8, PB = 16;
    const totalH = PT + HT + 10 + HP + 10 + HC + PB;
    const pw = W - PL - PR;
    const xOf = i => PL + (i / 23) * pw;

    const allT = [...temps, ...app];
    let tMin = Math.floor(Math.min(...allT) / 2) * 2 - 2, tMax = Math.ceil(Math.max(...allT) / 2) * 2 + 2;
    if (tMax - tMin < 6) { tMax += 3; tMin -= 3; }
    const yT = v => PT + (1 - (v - tMin) / (tMax - tMin)) * HT;

    let tGrid = '';
    const tStep = (tMax - tMin) > 16 ? 5 : 2;
    for (let tv = Math.ceil(tMin / tStep) * tStep; tv <= tMax; tv += tStep) {
      const y = yT(tv);
      tGrid += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${W - PR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.12)"/><text x="${PL - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="8.5">${tv}°</text>`;
    }
    const tLine = temps.map((v, i) => `${xOf(i).toFixed(1)},${yT(v).toFixed(1)}`).join(' ');
    const aLine = app.map((v, i) => `${xOf(i).toFixed(1)},${yT(v).toFixed(1)}`).join(' ');

    // Rain/Snow + Prob bars
    const pBase = PT + HT + 10 + HP;
    const maxP = Math.max(1.5, ...rain, ...snow);
    let pBars = `<line x1="${PL}" y1="${pBase}" x2="${W - PR}" y2="${pBase}" stroke="rgba(148,163,184,0.18)"/><text x="${PL - 4}" y="${pBase - HP + 9}" text-anchor="end" fill="#64748b" font-size="8">雨雪</text>`;
    const bw = pw / 24 * 0.42;
    for (let i = 0; i < 24; i++) {
      const cx = xOf(i);
      const rh = (rain[i] / maxP) * (HP - 4), sh = (snow[i] / maxP) * (HP - 4);
      if (rh > 0.5) pBars += `<rect x="${(cx - bw).toFixed(1)}" y="${(pBase - rh).toFixed(1)}" width="${bw.toFixed(1)}" height="${rh.toFixed(1)}" fill="#38bdf8" rx="1"/>`;
      if (sh > 0.5) pBars += `<rect x="${cx.toFixed(1)}" y="${(pBase - sh).toFixed(1)}" width="${bw.toFixed(1)}" height="${sh.toFixed(1)}" fill="#e2e8f0" rx="1"/>`;
    }

    // Cloud cover stacked bands (low/mid/high)
    const cBase = pBase + 10 + HC;
    let cBars = `<line x1="${PL}" y1="${cBase}" x2="${W - PR}" y2="${cBase}" stroke="rgba(148,163,184,0.18)"/><text x="${PL - 4}" y="${cBase - HC + 9}" text-anchor="end" fill="#64748b" font-size="8">云层</text>`;
    const cbw = pw / 24 * 0.72;
    for (let i = 0; i < 24; i++) {
      const cx = xOf(i) - cbw / 2;
      const totH = (clTot[i] / 100) * (HC - 2);
      const lowH = (clLow[i] / 100) * (HC - 2);
      if (totH > 0.5) cBars += `<rect x="${cx.toFixed(1)}" y="${(cBase - totH).toFixed(1)}" width="${cbw.toFixed(1)}" height="${totH.toFixed(1)}" fill="rgba(148,163,184,0.48)" rx="1"/>`;
      if (lowH > 0.5) cBars += `<rect x="${cx.toFixed(1)}" y="${(cBase - lowH).toFixed(1)}" width="${cbw.toFixed(1)}" height="${lowH.toFixed(1)}" fill="rgba(125,211,252,0.75)" rx="1"/>`;
      if (i % 4 === 0 || i === 23) cBars += `<text x="${xOf(i).toFixed(1)}" y="${cBase + 12}" text-anchor="middle" fill="#64748b" font-size="8.5">${String(i).padStart(2, '0')}时</text>`;
    }

    container.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div class="card-title">${locName} · 24小时精细曲线</div>
          <div class="card-legend">
            <span><i class="lg-dot" style="background:#fb923c"></i>实温</span>
            <span><i class="lg-dot" style="background:#a78bfa"></i>体感</span>
            <span><i class="lg-dot" style="background:#7dd3fc"></i>低云</span>
          </div>
        </div>
        <div class="svg-box">
          <svg viewBox="0 0 ${W} ${totalH}">
            ${tGrid}
            <polyline fill="none" stroke="#a78bfa" stroke-width="1.3" stroke-dasharray="3 2" points="${aLine}"/>
            <polyline fill="none" stroke="#fb923c" stroke-width="2" points="${tLine}"/>
            ${pBars}
            ${cBars}
          </svg>
        </div>
        <div class="kpi-grid" style="margin-top:9px;">
          <div class="kpi-card">
            <div class="kpi-label"><span>最大阵风 / 能见度</span><span>💨</span></div>
            <div class="kpi-val" style="font-size:14px;">${maxGust.toFixed(0)} km/h · ${minVisKm.toFixed(1)}km</div>
            <div class="kpi-sub">积雪深度 ${(maxSnowDepth * 100).toFixed(1)} cm</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label"><span>清晨云海 / 起雾露水</span><span>🌫️</span></div>
            <div class="kpi-val" style="font-size:14px;color:${cloudSeaScore >= 45 ? '#34d399' : '#cbd5e1'}">云海 ${cloudSeaScore}%</div>
            <div class="kpi-sub">${nightDewDiff < 2.2 ? '⚠️ 夜间易结露起雾' : '空气较干爽不易结露'}</div>
          </div>
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="card" style="padding:18px;font-size:12px;color:#94a3b8;">暂时无法加载逐小时数据，请检查网络连接。</div>`;
  }
}

// TAB 3: Stargazing & Astronomy (Moon Phase, Twilight, Dark Window, Bortle, 5-Factor Breakdown)
function renderAstroTab(container, s) {
  const d = state.dayIndex;
  const dateStr = WEATHER_DATA.dates[d];
  const lon = s.isNation ? 104.5 : s.lon;
  const lat = s.isNation ? 35.5 : s.lat;
  const astro = computeSunMoonTimes(dateStr, lon, lat);
  const lp = s.isNation ? { bortle: 3, desc: '全国参考均值' } : sampleLightPollution(lon, lat);
  const star = computeStargazingScore(s.cloud[d], s.hum[d], s.wind[d], s.tmin[d], lp.bortle, astro.moon.illum);

  const lpmUrl = `https://www.lightpollutionmap.info/#zoom=9&lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&state=eyJiYXNlbWFwIjoiTGF5ZXJCaW5nUm9hZCIsIm92ZXJsYXkiOiJ3YV8yMDE1Iiwib3ZlcmxheWNvbG9yIjpmYWxzZSwib3ZlcmxheW9wYWNpdHkiOiI2MCIsImZlYXR1cmVzb3BhY2l0eSI6Ijg1In0=`;

  const factorRows = [
    ['夜间晴空度', star.parts.cloud, `${100 - s.cloud[d]}%晴`, '#38bdf8'],
    ['无月暗夜度', star.parts.moon, `月照${astro.moon.illum}%`, '#fde047'],
    ['暗夜光污染', star.parts.light, `Bortle ${lp.bortle}`, '#a78bfa'],
    ['大气通透度', star.parts.hum, `湿${s.hum[d]}%`, '#34d399'],
    ['风速舒适度', star.parts.wind, `${s.wind[d]}km/h`, '#fb923c']
  ];

  container.innerHTML = `
    <div class="card">
      <div class="astro-hero">
        <div class="astro-score-ring" style="border-color:${star.color}">
          <div class="astro-score-num" style="color:${star.color}">${star.total}</div>
          <div class="astro-score-lbl">${star.grade}</div>
        </div>
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:700;">${astro.moon.icon} ${astro.moon.name} · 照明 ${astro.moon.illum}% (月龄${astro.moon.age}天)</div>
          <div style="font-size:11.5px;color:#7dd3fc;margin-top:3px;font-weight:600;">✨ ${astro.darkWindow}</div>
          <div style="font-size:10.5px;color:#94a3b8;margin-top:3px;">光污染：${lp.desc}</div>
        </div>
      </div>

      <div class="astro-bars">
        ${factorRows.map(([lbl, pct, val, col]) => `
          <div class="bar-row">
            <span class="bar-lbl">${lbl}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${col}"></div></div>
            <span class="bar-val">${val}</span>
          </div>
        `).join('')}
      </div>

      <div class="kpi-grid" style="margin-top:10px;">
        <div class="kpi-card">
          <div class="kpi-label"><span>日出 / 日落</span><span>🌅</span></div>
          <div class="kpi-val" style="font-size:14px;">${astro.sunrise} / ${astro.sunset}</div>
          <div class="kpi-sub">天文暮光 ${astro.astroDusk} – ${astro.astroDawn}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>月出 / 月落 (估算)</span><span>🌙</span></div>
          <div class="kpi-val" style="font-size:14px;">${astro.moonrise} / ${astro.moonset}</div>
          <div class="kpi-sub"><a href="${lpmUrl}" target="_blank" rel="noopener" style="color:#38bdf8;text-decoration:none;">查看精细光害地图 ↗</a></div>
        </div>
      </div>
    </div>
  `;
}

// TAB 4: Ecology (101 Curated Guides + 4,500-Peak Regional Fallback + Weekly Anti-AI Photos + iNaturalist!)
async function renderEcoTab(container, s) {
  const feat = FEATURED_SPOTS[s.rawName] || Object.entries(FEATURED_SPOTS).find(([k]) => s.rawName && (k.includes(s.rawName) || s.rawName.includes(k.split('·')[0])))?.[1];
  const guide = feat || (!s.isNation && (s.isPeak || s.elev != null) && window.ChinaWeatherCore?.buildRegionalPeakGuide
    ? window.ChinaWeatherCore.buildRegionalPeakGuide(s.rawName, s.province, s.elev, s.bortle)
    : null);

  let html = '';
  if (guide) {
    const isFallback = !!guide.isRegionalFallback;
    const badgeHtml = isFallback
      ? `<span style="font-size:10px;color:#7dd3fc;">区域生态参考 · ${guide.zoneName.slice(0, 8)}</span>`
      : `<span style="font-size:10px;color:#6ee7b7;">人工精选百科 (${Object.keys(FEATURED_SPOTS).length}座)</span>`;
    html += `
      <div class="card" style="margin-bottom:9px;border-color:${isFallback ? 'rgba(56,189,248,0.28)' : 'rgba(52,211,153,0.34)'};">
        <div class="card-head">
          <div class="card-title">${isFallback ? '🌿 山峰垂直带生态与徒步参考' : '🎒 精选山峰 / 景区攻略'}</div>
          ${badgeHtml}
        </div>
        <div class="meta-badges" style="margin:0 0 7px;">${guide.tags.map(t => `<span class="badge-chip green">${t}</span>`).join('')}</div>
        <div style="font-size:11.5px;color:#e2e8f0;line-height:1.55;">${guide.highlights}</div>
        <div style="font-size:11px;color:#94a3b8;margin-top:6px;line-height:1.5;">
          <div><b>📅 最佳季节：</b>${guide.bestSeason}</div>
          <div><b>🥾 行程参考：</b>${guide.hikeTime}</div>
          ${guide.pets ? `<div style="color:#fde68a;"><b>🐱 萌宠/偶遇：</b>${guide.pets}</div>` : ''}
          <div><b>🌿 特色动植物：</b>${guide.ecology}</div>
          <div><b>✨ 观星贴士：</b>${guide.stargazing}</div>
        </div>
      </div>
    `;
  }

  if (s.isNation) {
    const curatedKeys = Object.keys(FEATURED_SPOTS);
    if (curatedKeys.length) {
      const sampleKeys = ['黄山·莲花峰', '衡山·祝融峰', '武功山·金顶', '泰山·玉皇顶', '老君山·马鬃岭', '五台山·叶斗峰', '峨眉山·万佛顶', '猫儿山'].filter(k => FEATURED_SPOTS[k]);
      html += `
        <div class="card" style="margin-bottom:9px;border-color:rgba(52,211,153,0.28);">
          <div class="card-head">
            <div class="card-title">🐱 全国 ${curatedKeys.length} 座名山攻略 & 寻猫奇遇</div>
            <button id="randomPeakBtn" class="pill-action" style="padding:2px 8px;font-size:10.5px;">🎲 随机逛一座</button>
          </div>
          <div style="font-size:10.5px;color:#94a3b8;margin-bottom:7px;">覆盖全国 34 省市人工精选百科 + 其余 4,400+ 山峰智能垂直生态推演：</div>
          <div class="social-links">
            ${sampleKeys.map(k => `<button class="social-chip" data-jump-peak="${encodeURIComponent(k)}" style="background:rgba(52,211,153,0.12);border-color:rgba(52,211,153,0.3);color:#a7f3d0;cursor:pointer;">🏔️ ${k.split('·')[0]}</button>`).join('')}
          </div>
        </div>
      `;
    }
    if (WEEKLY_FEED && WEEKLY_FEED.highlights && WEEKLY_FEED.highlights.length) {
      html += `
        <div class="card">
          <div class="card-head">
            <div class="card-title">📸 全国山区周更实拍墙 (防AI核验)</div>
            <span style="font-size:10px;color:#6ee7b7;">${WEEKLY_FEED.stats?.regions || 0}个区域周更</span>
          </div>
          <div style="font-size:10.5px;color:#94a3b8;margin-bottom:8px;">
            最近更新：${WEEKLY_FEED.updatedAt} · 共收录 ${WEEKLY_FEED.stats?.scenicPhotos ?? WEEKLY_FEED.stats?.verifiedPhotos ?? 0} 张实景实拍 / ${WEEKLY_FEED.stats?.speciesRecords || 0} 条动植物（点击卡片定位该山峰）
          </div>
          <div class="photo-strip">
            ${WEEKLY_FEED.highlights.slice(0, 12).map(ph => `
              <div class="photo-card" data-jump-peak="${encodeURIComponent(ph.peakName)}" style="cursor:pointer;">
                <img src="${ph.img}" alt="${ph.peakName}" loading="lazy"/>
                <span class="photo-badge">${ph.source || ph.auth?.badge || '📷 实拍'}</span>
                <div class="photo-cap">🏔️ ${ph.peakName.split('·')[0]} (${ph.province || ''}) · ${ph.camera || ph.observedAt || '实景'}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      html += `<div class="card" style="font-size:12px;color:#94a3b8;line-height:1.6;">点击地图上任意 <b>山峰 ⛰️</b>、<b>城市</b> 或 <b>搜索冷门村庄</b>，即可查看当地的 <b>周更动植物图鉴与防AI核验实拍</b>。</div>`;
    }
    container.innerHTML = html;
    container.querySelectorAll('[data-jump-peak]').forEach(el => {
      el.addEventListener('click', () => {
        const pn = decodeURIComponent(el.dataset.jumpPeak);
        const pk = PEAKS.find(p => p[0] === pn || p[0].startsWith(pn.split('·')[0]));
        if (pk) selectPeak(pk);
      });
    });
    const rndBtn = container.querySelector('#randomPeakBtn');
    if (rndBtn && curatedKeys.length) {
      rndBtn.addEventListener('click', () => {
        const k = curatedKeys[Math.floor(Math.random() * curatedKeys.length)];
        const pk = PEAKS.find(p => p[0] === k || p[0].startsWith(k.split('·')[0]));
        if (pk) selectPeak(pk);
      });
    }
    return;
  }

  // Prefer pre-refreshed weekly verified cache for instant zero-latency display on flagship peaks!
  const weeklySpot = WEEKLY_FEED?.spots?.[s.rawName] || Object.entries(WEEKLY_FEED?.spots || {}).find(([k]) => s.rawName && (k.includes(s.rawName) || s.rawName.includes(k.split('·')[0])))?.[1];

  container.innerHTML = html + `<div class="card" style="text-align:center;padding:20px;font-size:12px;color:#94a3b8;">🌿 正在加载 <b>${s.rawName}</b> 周更生态与实拍核验...</div>`;
  const wikiTitle = feat?.wiki || s.rawName;
  const eco = await fetchEcologyFor(s.lon, s.lat, wikiTitle);
  if (state.mainTab !== 'eco') return;

  const dedupPhotos = arr => {
    const seen = new Set();
    return arr.filter(p => { if (!p || !p.img || seen.has(p.img)) return false; seen.add(p.img); return true; });
  };
  const weeklyScenic = weeklySpot?.scenicPhotos || (weeklySpot?.photos || []).filter(p => !/iNaturalist/i.test(p.source || ''));
  const weeklyWildlife = weeklySpot?.wildlifePhotos || (weeklySpot?.photos || []).filter(p => /iNaturalist/i.test(p.source || ''));

  const scenicPhotos = dedupPhotos([...weeklyScenic, ...(eco.scenicPhotos || [])]).slice(0, 4);
  const wildlifePhotos = dedupPhotos([...weeklyWildlife, ...(eco.wildlifePhotos || [])]).slice(0, 4);
  const mergedSpecies = (eco.species && eco.species.length) ? eco.species : (weeklySpot?.species || []);
  const groupZh = { Plantae: '🌿植物', Aves: '🐦鸟类', Mammalia: '🐒哺乳', Insecta: '🦋昆虫', Reptilia: '🦎爬行', Amphibia: '🐸两栖', Fungi: '🍄真菌', Arachnida: '🕷️蛛形' };

  let liveHtml = '';
  if (eco.wiki) {
    liveHtml += `
      <div class="eco-section-title"><span>📖 地理与人文简介</span><a href="${eco.wiki.url || '#'}" target="_blank" rel="noopener" style="color:#38bdf8;font-size:10.5px;text-decoration:none;">来源：维基百科 ↗</a></div>
      <div class="wiki-box">${eco.wiki.extract.slice(0, 220)}${eco.wiki.extract.length > 220 ? '...' : ''}</div>
    `;
  }

  liveHtml += `<div class="eco-section-title"><span>📸 景区实景 / 近期实拍 (防AI筛查)</span><span style="font-size:10px;color:#6ee7b7;">${weeklySpot ? '周更公开图源' : '实时地理检索'}</span></div>`;
  if (scenicPhotos.length) {
    liveHtml += `<div class="photo-strip">${scenicPhotos.map(ph => `
      <a class="photo-card" href="${ph.url}" target="_blank" rel="noopener" title="点击查看原图来源：${ph.source || ''}">
        <img src="${ph.img}" alt="${ph.title}" loading="lazy"/>
        <span class="photo-badge">${ph.source || ph.auth?.badge || '📷 公开实拍'}</span>
        <div class="photo-cap">${ph.title} · ${ph.camera || ph.observedAt || '实景'}</div>
      </a>
    `).join('')}</div>`;
  } else {
    liveHtml += `<div class="wiki-box" style="color:#94a3b8;">已自动检索小红书/抖音公开索引、游记图源与 Wikimedia 地理图库，该小众点位暂未匹配到最新实景图（下方保留周边野外观测实拍）。</div>`;
  }

  if (wildlifePhotos.length) {
    liveHtml += `<div class="eco-section-title"><span>🦋 周边动植物野外观测实拍</span><span style="font-size:10px;color:#7dd3fc;">来源：iNaturalist 研究级</span></div>`;
    liveHtml += `<div class="photo-strip">${wildlifePhotos.map(ph => `
      <a class="photo-card" href="${ph.url}" target="_blank" rel="noopener" title="来源：iNaturalist 野外观测记录">
        <img src="${ph.img}" alt="${ph.title}" loading="lazy"/>
        <span class="photo-badge">🦋 iNaturalist 观测</span>
        <div class="photo-cap">${ph.title} · ${ph.observedAt || '近期观测'}</div>
      </a>
    `).join('')}</div>`;
  }

  liveHtml += `<div class="eco-section-title"><span>🐾 周边 25km 野生动植物名录</span><span style="font-size:10px;color:#64748b;">来源：iNaturalist</span></div>`;
  if (mergedSpecies.length) {
    liveHtml += `<div class="species-grid">${mergedSpecies.slice(0, 12).map(sp => `
      <a class="species-card" href="${sp.url || '#'}" target="_blank" rel="noopener">
        ${sp.img ? `<img class="species-img" src="${sp.img}" alt="${sp.name}" loading="lazy"/>` : `<div class="species-img" style="display:grid;place-items:center;font-size:16px;">🌿</div>`}
        <div class="species-info">
          <div class="species-name" title="${sp.name}">${sp.name}</div>
          <div class="species-meta">${sp.groupLabel || groupZh[sp.group] || '自然物种'} · ${sp.count}次</div>
        </div>
      </a>
    `).join('')}</div>`;
  } else {
    liveHtml += `<div class="wiki-box" style="color:#94a3b8;">该点半径 25km 内暂无公开的野外观测记录。</div>`;
  }
  container.innerHTML = html + `<div class="card">${liveHtml}</div>`;
}

// TAB 5: Peaks Directory (4,500 Mountains!) & Daily Extremes
function renderPeaksAndRankTab(container) {
  const d = state.dayIndex;
  const named = WEATHER_DATA.stations.filter(s => !s.grid);

  let bodyHtml = '';
  if (state.rankSubTab === 'hotcold') {
    const hot = [...named].sort((a, b) => b.tmax[d] - a.tmax[d]).slice(0, 5);
    const cold = [...named].sort((a, b) => a.tmin[d] - b.tmin[d]).slice(0, 5);
    bodyHtml = `
      <div style="font-size:11px;color:#fb923c;font-weight:700;margin-bottom:5px;">🔥 当日最高温 TOP 5</div>
      <div class="rank-list" style="margin-bottom:10px;">
        ${hot.map((st, i) => `<div class="rank-item" data-st="${st.id}"><div class="rank-left"><span class="rank-badge" style="background:rgba(251,146,60,0.2);color:#fdba74">${i + 1}</span><span class="rank-city">${st.city}<span class="rank-prov">${st.province.replace(/(省|市|自治区|壮族|回族|维吾尔|特别行政区)/g, '')}</span></span></div><div class="rank-val" style="color:#fb923c">${st.tmax[d]}°C</div></div>`).join('')}
      </div>
      <div style="font-size:11px;color:#38bdf8;font-weight:700;margin-bottom:5px;">🧊 当日最低温 TOP 5</div>
      <div class="rank-list">
        ${cold.map((st, i) => `<div class="rank-item" data-st="${st.id}"><div class="rank-left"><span class="rank-badge" style="background:rgba(56,189,248,0.2);color:#7dd3fc">${i + 1}</span><span class="rank-city">${st.city}<span class="rank-prov">${st.province.replace(/(省|市|自治区|壮族|回族|维吾尔|特别行政区)/g, '')}</span></span></div><div class="rank-val" style="color:#38bdf8">${st.tmin[d]}°C</div></div>`).join('')}
      </div>
    `;
  } else if (state.rankSubTab === 'rainsnow') {
    const rain = [...named].filter(s => s.rain[d] >= 0.2).sort((a, b) => b.rain[d] - a.rain[d]).slice(0, 5);
    const snow = [...named].filter(s => s.snow[d] >= 0.1).sort((a, b) => b.snow[d] - a.snow[d]).slice(0, 5);
    bodyHtml = `
      <div style="font-size:11px;color:#38bdf8;font-weight:700;margin-bottom:5px;">🌧️ 当日强降雨 TOP 5</div>
      <div class="rank-list" style="margin-bottom:10px;">
        ${rain.length ? rain.map((st, i) => `<div class="rank-item" data-st="${st.id}"><div class="rank-left"><span class="rank-badge">${i + 1}</span><span class="rank-city">${st.city}</span></div><div class="rank-val" style="color:#38bdf8">${st.rain[d]} mm</div></div>`).join('') : '<div style="font-size:11px;color:#64748b;padding:6px;">当日无显著降雨</div>'}
      </div>
      <div style="font-size:11px;color:#e0f2fe;font-weight:700;margin-bottom:5px;">❄️ 当日强降雪 TOP 5</div>
      <div class="rank-list">
        ${snow.length ? snow.map((st, i) => `<div class="rank-item" data-st="${st.id}"><div class="rank-left"><span class="rank-badge">${i + 1}</span><span class="rank-city">${st.city}</span></div><div class="rank-val" style="color:#e0f2fe">${st.snow[d]} cm</div></div>`).join('') : '<div style="font-size:11px;color:#64748b;padding:6px;">当日无显著降雪</div>'}
      </div>
    `;
  } else if (state.rankSubTab === 'star') {
    const bestStar = [...named].map(st => ({ st, sc: getStationStarScore(st, d) })).sort((a, b) => b.sc - a.sc).slice(0, 8);
    bodyHtml = `
      <div style="font-size:11px;color:#34d399;font-weight:700;margin-bottom:5px;">✨ 当夜最佳观星城市/观测地 TOP 8</div>
      <div class="rank-list">
        ${bestStar.map(({ st, sc }, i) => `<div class="rank-item" data-st="${st.id}"><div class="rank-left"><span class="rank-badge" style="background:rgba(52,211,153,0.18);color:#6ee7b7">${i + 1}</span><span class="rank-city">${st.city}<span class="rank-prov">云${st.cloud[d]}% · B${st._bortle ?? 4}</span></span></div><div class="rank-val" style="color:#34d399">${sc} 分</div></div>`).join('')}
      </div>
    `;
  } else {
    // 4,500+ China Peaks Directory filterable by province!
    const provs = ['全部', ...Array.from(new Set(PEAKS.map(p => p[1]))).sort()];
    const list = PEAKS.filter(p => state.peakProvFilter === '全部' || p[1] === state.peakProvFilter)
      .sort((a, b) => (b[6] - a[6]) || (b[4] - a[4]))
      .slice(0, 40);
    bodyHtml = `
      <div class="filter-row">
        <select class="filter-select" id="peakProvSel">
          ${provs.map(pr => `<option value="${pr}" ${pr === state.peakProvFilter ? 'selected' : ''}>省份：${pr} ${pr === '全部' ? `(${PEAKS.length}座)` : ''}</option>`).join('')}
        </select>
      </div>
      <div class="rank-list" style="max-height:270px;overflow-y:auto;">
        ${list.map((p, i) => `
          <div class="rank-item" data-peak="${encodeURIComponent(p[0])}">
            <div class="rank-left">
              <span class="rank-badge" style="${p[6] >= 2 ? 'background:rgba(52,211,153,0.2);color:#6ee7b7' : ''}">⛰️</span>
              <span class="rank-city">${p[0]}<span class="rank-prov">${p[1]}</span></span>
            </div>
            <div class="rank-val" style="color:#7dd3fc">${p[4]}m</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  container.innerHTML = `
    <div class="card">
      <div class="sub-tab-row" id="rankSubTabs">
        <button class="tab-btn ${state.rankSubTab === 'hotcold' ? 'active' : ''}" data-sub="hotcold">冷暖榜</button>
        <button class="tab-btn ${state.rankSubTab === 'rainsnow' ? 'active' : ''}" data-sub="rainsnow">雨雪榜</button>
        <button class="tab-btn ${state.rankSubTab === 'star' ? 'active' : ''}" data-sub="star">观星榜</button>
        <button class="tab-btn ${state.rankSubTab === 'peaksdir' ? 'active' : ''}" data-sub="peaksdir">山峰库</button>
      </div>
      ${bodyHtml}
    </div>
  `;

  container.querySelectorAll('#rankSubTabs .tab-btn').forEach(b => {
    b.addEventListener('click', () => { state.rankSubTab = b.dataset.sub; renderPeaksAndRankTab(container); });
  });
  const sel = container.querySelector('#peakProvSel');
  if (sel) sel.addEventListener('change', () => { state.peakProvFilter = sel.value; renderPeaksAndRankTab(container); });
  container.querySelectorAll('.rank-item[data-st]').forEach(el => {
    el.addEventListener('click', () => { state.mainTab = 'trend'; syncMainTabs(); selectRegion('station', el.dataset.st); });
  });
  container.querySelectorAll('.rank-item[data-peak]').forEach(el => {
    el.addEventListener('click', () => {
      const pname = decodeURIComponent(el.dataset.peak);
      const pk = PEAKS.find(p => p[0] === pname);
      if (pk) { state.mainTab = 'trend'; syncMainTabs(); selectPeak(pk); }
    });
  });
}

// -------------------- UNIFIED GLOBAL SEARCH (CITIES + 4500 PEAKS + ANY CHINESE VILLAGE) --------------------
const searchInput = document.getElementById('globalSearch');
const searchResultsEl = document.getElementById('searchResults');
let geoDebounce = null;

function renderSearchDropdown(q, onlineItems = [], loadingOnline = false) {
  const ql = q.toLowerCase();
  const cityHits = WEATHER_DATA.stations.filter(s => !s.grid && (s.city.includes(q) || s.province.includes(q))).slice(0, 5);
  const peakHits = PEAKS.filter(p => p[0].includes(q) || p[7].includes(q) || (p[1] + p[0]).includes(q))
    .sort((a, b) => (b[6] - a[6]) || (b[4] - a[4]))
    .slice(0, 6);

  let html = '';
  if (peakHits.length) {
    html += `<div class="sr-group-title">🏔️ 全国山峰库 (${PEAKS.length}座)</div>`;
    html += peakHits.map(p => `<div class="sr-item" data-kind="peak" data-val="${encodeURIComponent(p[0])}"><span class="sr-name">${p[0]}${p[7] ? ` <span style="color:#64748b;font-weight:400;font-size:10.5px;">(${p[7].split('/')[0]})</span>` : ''}</span><span class="sr-meta">${p[1]} · ${p[4]}m</span></div>`).join('');
  }
  if (cityHits.length) {
    html += `<div class="sr-group-title">📍 内置城市站</div>`;
    html += cityHits.map(s => `<div class="sr-item" data-kind="station" data-val="${s.id}"><span class="sr-name">${s.city}</span><span class="sr-meta">${s.province.replace(/(省|市|自治区|壮族|回族|维吾尔|特别行政区)/g, '')} · ${s.tmean[state.dayIndex]}°C</span></div>`).join('');
  }
  if (loadingOnline) {
    html += `<div class="sr-group-title">🌐 正在全网检索冷门县镇 / 村庄...</div>`;
  } else if (onlineItems.length) {
    html += `<div class="sr-group-title">🌐 全国冷门城镇 / 村庄 / 景点 (实时查气温)</div>`;
    html += onlineItems.map((it, idx) => `<div class="sr-item" data-kind="online" data-idx="${idx}"><span class="sr-name">${it.name}</span><span class="sr-meta">${[it.admin1, it.admin2].filter(Boolean).join('·') || it.country || ''} ${it.elevation ? Math.round(it.elevation) + 'm' : ''}</span></div>`).join('');
  }
  if (!html) {
    html = `<div style="padding:10px;font-size:11.5px;color:#64748b;">未找到“${q}”，可尝试更简短的地名或直接点击地图任意位置。</div>`;
  }
  searchResultsEl.innerHTML = html;
  searchResultsEl.classList.add('open');

  searchResultsEl.querySelectorAll('.sr-item').forEach(el => {
    el.addEventListener('click', () => {
      const k = el.dataset.kind;
      searchResultsEl.classList.remove('open');
      searchInput.value = '';
      if (k === 'peak') {
        const pk = PEAKS.find(p => p[0] === decodeURIComponent(el.dataset.val));
        if (pk) selectPeak(pk);
      } else if (k === 'station') {
        selectRegion('station', el.dataset.val);
      } else if (k === 'online') {
        const it = onlineItems[Number(el.dataset.idx)];
        if (it) selectCustomCoord(it.name, [it.admin1, it.admin2].filter(Boolean).join(' · '), it.longitude, it.latitude, it.elevation ? Math.round(it.elevation) : null);
      }
    });
  });
}

searchInput.addEventListener('input', () => {
  const q = searchInput.value.trim();
  clearTimeout(geoDebounce);
  if (!q) { searchResultsEl.classList.remove('open'); return; }
  renderSearchDropdown(q, [], q.length >= 2);
  if (q.length >= 2) {
    geoDebounce = setTimeout(async () => {
      try {
        const u = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=zh&format=json`;
        const d = await (await fetch(u)).json();
        const cn = (d.results || []).filter(r => r.country_code === 'CN' || r.country_code === 'TW' || r.country_code === 'HK' || r.country_code === 'MO').slice(0, 6);
        if (searchInput.value.trim() === q) renderSearchDropdown(q, cn, false);
      } catch {
        if (searchInput.value.trim() === q) renderSearchDropdown(q, [], false);
      }
    }, 260);
  }
});
document.addEventListener('click', e => {
  if (!document.getElementById('searchWrap').contains(e.target)) searchResultsEl.classList.remove('open');
});

// -------------------- MOBILE PEEK & DRAWER CONTROLS --------------------
const sidePanel = document.getElementById('sidePanel');
const drawerBackdrop = document.getElementById('drawerBackdrop');
const panelToggleBtn = document.getElementById('panelToggleBtn');
const rankToggleBtn = document.getElementById('rankToggleBtn');
const leftControlsEl = document.getElementById('leftControls');
const layerToggleBtn = document.getElementById('layerToggleBtn');

function setPanelView(view, ensureOpen = true) {
  state.panelView = view;
  const dv = document.getElementById('detailView');
  const rv = document.getElementById('rankingsView');
  if (dv) dv.style.display = view === 'detail' ? '' : 'none';
  if (rv) rv.style.display = view === 'rankings' ? '' : 'none';
  if (rankToggleBtn) rankToggleBtn.classList.toggle('active', view === 'rankings' && !sidePanel.classList.contains('collapsed'));
  if (view === 'rankings') {
    const rb = document.getElementById('rankingsBody');
    const rm = document.getElementById('rankDateMeta');
    if (rm && WEATHER_DATA) rm.textContent = `${WEATHER_DATA.dates[state.dayIndex]} · 冷暖极值 · 强雨雪 · 暗夜观星 · ${PEAKS.length} 座山峰`;
    if (rb && WEATHER_DATA) renderPeaksAndRankTab(rb);
  }
  if (ensureOpen && sidePanel.classList.contains('collapsed')) {
    if (window.innerWidth < 1200) setLayerPopover(false);
    setSidePanelOpen(true);
  }
}

function updateMobilePeek(forceShow = false) {
  const peek = document.getElementById('mobilePeek');
  if (!peek) return;
  if (!isMobilePortrait() || state.selectedType === 'nation') { peek.classList.remove('visible'); return; }
  if (!forceShow && !peek.classList.contains('visible')) return;
  const s = getSelectedSeries(), d = state.dayIndex;
  const wx = wmoInfo(s.code[d], s.rain[d], s.snow[d]);
  document.getElementById('peekTitle').textContent = `${s.title} · ${wx.icon} ${wx.text}`;
  const extra = s.isPeak ? `山顶约 ${computeMountainTemps(s.tmean[d], s.tmax[d], s.tmin[d], s.modelElev, s.elev, s.baseElev, s.hum[d], s.wind[d]).topMean}°C` : `云量 ${s.cloud[d]}%`;
  document.getElementById('peekSub').textContent = `均温 ${s.tmean[d]}°C · ${extra} · Bortle ${s.bortle ?? 4}`;
  peek.classList.add('visible');
}
function hideMobilePeek() { document.getElementById('mobilePeek')?.classList.remove('visible'); }

function setSidePanelOpen(open) {
  sidePanel.classList.toggle('collapsed', !open);
  panelToggleBtn.classList.toggle('active', open && state.panelView === 'detail');
  if (rankToggleBtn) rankToggleBtn.classList.toggle('active', open && state.panelView === 'rankings');
  const showBackdrop = open && isOverlayDrawer();
  drawerBackdrop.classList.toggle('visible', showBackdrop);
  if (open) {
    hideMobilePeek();
    tooltipEl.classList.remove('visible');
  }
  if (!isOverlayDrawer()) setTimeout(updateViewportMetrics, 260);
}
function setLayerPopover(open) {
  leftControlsEl.classList.toggle('hidden', !open);
  layerToggleBtn.classList.toggle('active', open);
  if (window.innerWidth >= 1200) updateViewportMetrics();
}
function applyInitialResponsiveState() {
  setSidePanelOpen(!isOverlayDrawer());
  setLayerPopover(window.innerWidth >= 1200);
}

// -------------------- WIRING ALL CONTROLS --------------------
function syncMainTabs() {
  document.querySelectorAll('#mainTabs .main-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === state.mainTab));
}
document.querySelectorAll('#mainTabs .main-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => { state.mainTab = btn.dataset.tab; syncMainTabs(); renderActiveTab(getSelectedSeries()); });
});

document.querySelectorAll('#modeBar .mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#modeBar .mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
    state.gridDirty = true; state.mapDirty = true;
    updateLegend();
  });
});

document.querySelectorAll('#tempMetricSeg .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#tempMetricSeg .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.tempMetric = btn.dataset.metric;
    state.gridDirty = true; state.mapDirty = true;
    updateLegend();
  });
});

document.querySelectorAll('#styleSeg .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#styleSeg .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.style = btn.dataset.style; state.mapDirty = true;
  });
});

document.getElementById('toggleParticles').addEventListener('click', function() { state.showParticles = !state.showParticles; this.classList.toggle('on', state.showParticles); });
document.getElementById('toggleZeroLine').addEventListener('click', function() { state.showZeroLine = !state.showZeroLine; this.classList.toggle('on', state.showZeroLine); state.mapDirty = true; });
document.getElementById('togglePeaks').addEventListener('click', function() { state.showPeaks = !state.showPeaks; this.classList.toggle('on', state.showPeaks); state.mapDirty = true; });
document.getElementById('toggleLightOverlay').addEventListener('click', function() { state.showLightOverlay = !state.showLightOverlay; this.classList.toggle('on', state.showLightOverlay); state.gridDirty = true; state.mapDirty = true; });
document.getElementById('toggleLabels').addEventListener('click', function() { state.showLabels = !state.showLabels; this.classList.toggle('on', state.showLabels); state.mapDirty = true; });
document.getElementById('toggleAnyPoint').addEventListener('click', function() { state.allowAnyPoint = !state.allowAnyPoint; this.classList.toggle('on', state.allowAnyPoint); });

document.getElementById('zoomInBtn').addEventListener('click', () => { state.zoom = clamp(state.zoom * 1.4, 0.8, 80.0); state.mapDirty = true; });
document.getElementById('zoomOutBtn').addEventListener('click', () => { state.zoom = clamp(state.zoom * 0.72, 0.8, 80.0); state.mapDirty = true; });
document.getElementById('zoomResetBtn').addEventListener('click', () => { state.zoom = 1; state.panX = 0; state.panY = 0; state.mapDirty = true; });

function updatePlayBtn() { document.getElementById('playBtn').textContent = state.playing ? '⏸' : '▶'; }
document.getElementById('playBtn').addEventListener('click', () => { state.playing = !state.playing; if (state.playing && state.dayPos >= WEATHER_DATA.dates.length - 1) state.dayPos = 0; updatePlayBtn(); });
document.getElementById('prevDayBtn').addEventListener('click', () => { state.playing = false; updatePlayBtn(); setDay(state.dayIndex > 0 ? state.dayIndex - 1 : WEATHER_DATA.dates.length - 1); });
document.getElementById('nextDayBtn').addEventListener('click', () => { state.playing = false; updatePlayBtn(); setDay((state.dayIndex + 1) % WEATHER_DATA.dates.length); });
document.getElementById('speedBtn').addEventListener('click', () => { state.speedIdx = (state.speedIdx + 1) % SPEEDS.length; document.getElementById('speedBtn').textContent = SPEEDS[state.speedIdx].label; });
document.getElementById('todayJumpBtn').addEventListener('click', () => { state.playing = false; updatePlayBtn(); setDay(WEATHER_DATA.todayIndex ?? 7); });
document.getElementById('resetNationBtn').addEventListener('click', () => selectRegion('nation', null));

panelToggleBtn.addEventListener('click', () => {
  if (!sidePanel.classList.contains('collapsed') && state.panelView === 'rankings') {
    setPanelView('detail', false);
    panelToggleBtn.classList.add('active');
    return;
  }
  const willOpen = sidePanel.classList.contains('collapsed');
  if (willOpen && window.innerWidth < 1200) setLayerPopover(false);
  if (willOpen) setPanelView('detail', false);
  setSidePanelOpen(willOpen);
});
if (rankToggleBtn) {
  rankToggleBtn.addEventListener('click', () => {
    const alreadyShowing = !sidePanel.classList.contains('collapsed') && state.panelView === 'rankings';
    if (alreadyShowing) {
      setPanelView('detail', false);
      if (isOverlayDrawer()) setSidePanelOpen(false);
    } else {
      setPanelView('rankings', true);
    }
  });
}
document.getElementById('backToDetailBtn')?.addEventListener('click', () => setPanelView('detail', false));
document.getElementById('rankCloseBtn')?.addEventListener('click', () => setSidePanelOpen(false));
document.getElementById('drawerCloseBtn').addEventListener('click', () => setSidePanelOpen(false));
document.getElementById('sheetHandle').addEventListener('click', () => setSidePanelOpen(false));
drawerBackdrop.addEventListener('click', () => setSidePanelOpen(false));
layerToggleBtn.addEventListener('click', () => setLayerPopover(leftControlsEl.classList.contains('hidden')));
document.getElementById('peekOpenBtn').addEventListener('click', () => { hideMobilePeek(); setSidePanelOpen(true); });
document.getElementById('peekCloseBtn').addEventListener('click', hideMobilePeek);

// Live Weather Refresh across all 206 grid points
async function refreshLiveWeather(silent = false) {
  const btns = [document.getElementById('liveRefreshBtn'), document.getElementById('topRefreshBtn')].filter(Boolean);
  btns.forEach(b => { b.disabled = true; });
  const setBtnText = (fullTxt, shortTxt) => {
    const b1 = document.getElementById('liveRefreshBtn'), b2 = document.getElementById('topRefreshBtn');
    if (b1) b1.textContent = fullTxt;
    if (b2) b2.innerHTML = `${shortTxt}<span class="hdr-label-full"> ${fullTxt.replace(/^🔄\s*/, '')}</span>`;
  };
  if (!silent) setBtnText('拉取中...', '⏳');
  try {
    const sts = WEATHER_DATA.stations;
    const vars = 'weather_code,temperature_2m_max,temperature_2m_min,temperature_2m_mean,rain_sum,snowfall_sum,precipitation_probability_max,cloud_cover_mean,wind_speed_10m_max,relative_humidity_2m_mean';
    const chunkSize = 45;
    let newDates = null;
    for (let i = 0; i < sts.length; i += chunkSize) {
      const chunk = sts.slice(i, i + chunkSize);
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${chunk.map(s => s.lat).join(',')}&longitude=${chunk.map(s => s.lon).join(',')}&daily=${vars}&past_days=8&forecast_days=15&timezone=Asia%2FShanghai`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      let payload = await resp.json();
      if (!Array.isArray(payload)) payload = [payload];
      chunk.forEach((st, idx) => {
        const d = payload[idx].daily, start = 1;
        newDates = d.time.slice(start);
        const tMean = d.temperature_2m_mean.map((v, k) => v ?? +(((d.temperature_2m_max[k] ?? 0) + (d.temperature_2m_min[k] ?? 0)) / 2).toFixed(1));
        st.tmax = d.temperature_2m_max.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.tmin = d.temperature_2m_min.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.tmean = tMean.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.delta = tMean.slice(start).map((v, k) => +(v - (tMean[start + k - 1] ?? v)).toFixed(1));
        st.rain = d.rain_sum.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.snow = d.snowfall_sum.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.prob = d.precipitation_probability_max.slice(start).map(v => Math.round(v ?? 0));
        st.cloud = d.cloud_cover_mean.slice(start).map(v => Math.round(v ?? 0));
        st.wind = d.wind_speed_10m_max.slice(start).map(v => +(v ?? 0).toFixed(1));
        st.hum = d.relative_humidity_2m_mean.slice(start).map(v => Math.round(v ?? 50));
        st.code = d.weather_code.slice(start).map(v => Math.round(v ?? 0));
      });
    }
    if (newDates) {
      WEATHER_DATA.dates = newDates; WEATHER_DATA.todayIndex = 7; WEATHER_DATA.todayDate = newDates[7];
      document.getElementById('dateRangeSubtitle').textContent = `${newDates[0]} 至 ${newDates[newDates.length - 1]} · ${sts.length}高密点 · ${PEAKS.length}山峰`;
      buildTimelineUI(); setDay(7);
    }
    setBtnText('✓ 已更新', '✓');
    setTimeout(() => { setBtnText('🔄 实时更新', '🔄'); btns.forEach(b => { b.disabled = false; }); }, 2200);
  } catch {
    if (!silent) setBtnText('离线模式', '⚠️');
    setTimeout(() => { setBtnText('🔄 实时更新', '🔄'); btns.forEach(b => { b.disabled = false; }); }, 2200);
  }
}
document.getElementById('liveRefreshBtn').addEventListener('click', () => refreshLiveWeather(false));
document.getElementById('topRefreshBtn').addEventListener('click', () => refreshLiveWeather(false));

window.addEventListener('keydown', e => {
  if (document.activeElement.tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); state.playing = !state.playing; if (state.playing && state.dayPos >= WEATHER_DATA.dates.length - 1) state.dayPos = 0; updatePlayBtn(); }
  else if (e.code === 'ArrowLeft') { state.playing = false; updatePlayBtn(); setDay(state.dayIndex > 0 ? state.dayIndex - 1 : WEATHER_DATA.dates.length - 1); }
  else if (e.code === 'ArrowRight') { state.playing = false; updatePlayBtn(); setDay((state.dayIndex + 1) % WEATHER_DATA.dates.length); }
});

let prevOverlayMode = isOverlayDrawer();
let prevWideLeft = window.innerWidth >= 1200;
window.addEventListener('resize', () => {
  const curOverlay = isOverlayDrawer();
  const curWideLeft = window.innerWidth >= 1200;
  if (curOverlay !== prevOverlayMode || curWideLeft !== prevWideLeft) {
    prevOverlayMode = curOverlay;
    prevWideLeft = curWideLeft;
    applyInitialResponsiveState();
  }
  updateViewportMetrics();
});

// -------------------- ASYNC BOOTSTRAP --------------------
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function bootstrap() {
  try {
    // Stage 1 (Fast First Paint): ONLY fetch China GeoJSON + Weather Grid (2 files!)
    const [geo, weather] = await Promise.all([
      fetch('./data/china_geo.json?v=20261223e').then(r => r.json()),
      fetch('./data/weather_grid.json', { cache: 'no-cache' }).then(r => r.json())
    ]);

    CHINA_GEO = geo;
    WEATHER_DATA = weather;
    prepareGeo();

    state.dayIndex = WEATHER_DATA.todayIndex ?? 7;
    state.dayPos = state.dayIndex;
    precomputeIDW();

    document.getElementById('dateRangeSubtitle').textContent =
      `${WEATHER_DATA.dates[0]} 至 ${WEATHER_DATA.dates[WEATHER_DATA.dates.length - 1]} · ${WEATHER_DATA.stations.length}高密点`;

    applyInitialResponsiveState();
    updateViewportMetrics();
    updateLegend();
    buildTimelineUI();
    syncTimelineUI();
    renderSidePanel();
    requestAnimationFrame(renderFrame);

    // Dismiss loading screen immediately — user can interact right away!
    document.getElementById('loadingMask').classList.add('done');

    // Stage 2 (Non-blocking background lazy load): 4500 Mountains + Featured Cards + NASA VIIRS
    Promise.allSettled([
      fetch('./data/peaks_china.json').then(r => r.json()).then(peaksObj => {
        PEAKS = (peaksObj.peaks || [])
          .sort((a, b) => (b[6] - a[6]) || (b[4] - a[4]))
          .map(p => {
            const [ax, ay] = ALBERS.forward(p[2], p[3]);
            return [...p, ax, ay];
          });
        document.getElementById('dateRangeSubtitle').textContent =
          `${WEATHER_DATA.dates[0]} 至 ${WEATHER_DATA.dates[WEATHER_DATA.dates.length - 1]} · ${WEATHER_DATA.stations.length}点 · ${PEAKS.length}山峰`;
        state.mapDirty = true;
        if (state.panelView === 'rankings') setPanelView('rankings', false);
      }),
      fetch('./data/featured_spots.json', { cache: 'no-cache' }).then(r => r.json()).then(featured => {
        FEATURED_SPOTS = featured;
        if (state.mainTab === 'eco') renderSidePanel();
      }),
      fetch('./data/weekly_live_feed.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(feed => {
        if (feed) {
          WEEKLY_FEED = feed;
          if (state.mainTab === 'eco') renderSidePanel();
        }
      }),
      loadImage('./data/light_pollution.png').then(lpImg => {
        lpW = lpImg.width; lpH = lpImg.height;
        lpCanvas.width = lpW; lpCanvas.height = lpH;
        const lctx = lpCanvas.getContext('2d', { willReadFrequently: true });
        lctx.drawImage(lpImg, 0, 0);
        lpPixels = lctx.getImageData(0, 0, lpW, lpH).data;
        lpReady = true;
        precomputeVIIRSGrid();
        renderSidePanel();
      })
    ]);

    // Auto-sync live weather when opened on a newer calendar day
    const now = new Date();
    const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (WEATHER_DATA.todayDate && localToday !== WEATHER_DATA.todayDate) refreshLiveWeather(true);
  } catch (err) {
    console.error('Bootstrap error:', err);
    document.getElementById('loadingText').textContent = '数据加载失败，请检查网络或刷新重试。';
  }
}

bootstrap();
