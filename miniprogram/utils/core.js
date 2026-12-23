/**
 * 共享核心计算模块（Web 与 微信小程序 100% 通用，无 DOM 依赖）
 * 包含：月相与天文时间、5 维观星指数、山底↔山顶动态直减率温差与风寒、
 * 实况图防 AI 真实性核验、WMO 天气码映射。
 */

const DEG = Math.PI / 180;

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }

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

function fmtHM(hours) {
  const h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  if (mm === 60) return `${String((hh + 1) % 24).padStart(2, '0')}:00`;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function computeMoonPhase(dateStr) {
  const dt = new Date(dateStr + 'T14:00:00Z');
  const jd = dt.getTime() / 86400000 + 2440587.5;
  const age = ((jd - 2451550.26) % 29.530588853 + 29.530588853) % 29.530588853;
  const phase = age / 29.530588853;
  const illum = Math.round((1 - Math.cos(phase * 2 * Math.PI)) * 50);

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

function computeSunMoonTimes(dateStr, lon, lat) {
  const dt = new Date(dateStr + 'T12:00:00Z');
  const startOfYear = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const doy = Math.floor((dt - startOfYear) / 86400000) + 1;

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
  const astroDusk = solarNoonCST + haAstro;
  const astroDawn = solarNoonCST - haAstro;

  const moon = computeMoonPhase(dateStr);
  const lagH = moon.phase * 24;
  const moonrise = (sunrise + lagH) % 24;
  const moonset = (sunset + lagH) % 24;

  const darkStart = astroDusk;
  const darkEnd = astroDawn + 24;
  let darkWindow = '';
  if (moon.illum <= 15) {
    darkWindow = `整夜极暗 ${fmtHM(darkStart)}–${fmtHM(darkEnd)}`;
  } else if (moon.phase < 0.5) {
    const ms = moonset < 12 ? moonset + 24 : moonset;
    darkWindow = ms < darkEnd - 0.5
      ? `月落后暗夜 ${fmtHM(Math.max(darkStart, ms))}–${fmtHM(darkEnd)}`
      : `整夜受强月光影响 (${moon.illum}%)`;
  } else {
    const mr = moonrise < 12 ? moonrise + 24 : moonrise;
    darkWindow = mr > darkStart + 0.5
      ? `月出前暗夜 ${fmtHM(darkStart)}–${fmtHM(Math.min(darkEnd, mr))}`
      : `整夜受强月光影响 (${moon.illum}%)`;
  }

  return {
    moon,
    sunrise: fmtHM(sunrise),
    sunset: fmtHM(sunset),
    astroDusk: fmtHM(astroDusk),
    astroDawn: fmtHM(astroDawn),
    moonrise: fmtHM(moonrise),
    moonset: fmtHM(moonset),
    darkWindow
  };
}

function computeStargazingScore(cloudPct, humPct, windKmh, tminC, bortle, moonIllum) {
  const sCloud = clamp(1 - Math.pow(cloudPct / 100, 0.85), 0, 1) * 48;
  const sMoon = (1 - (moonIllum / 100) * 0.85) * 18;
  const sLight = clamp((9 - bortle) / 8, 0, 1) * 20;
  const sHum = clamp(1 - Math.max(0, humPct - 45) / 55, 0, 1) * 8;
  const sWind = clamp(1 - Math.max(0, windKmh - 10) / 40, 0, 1) * 6;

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
  const gamma = lerp(6.6, 5.1, clamp((humPct - 35) / 60, 0, 1));
  const dHTop = (peakElev - modelElev) / 1000;
  const dHBot = (baseElev - modelElev) / 1000;

  const topMean = +(baseTmean - gamma * dHTop).toFixed(1);
  const topMax = +(baseTmax - gamma * dHTop).toFixed(1);
  const topMin = +(baseTmin - gamma * dHTop).toFixed(1);
  const botMean = +(baseTmean - gamma * dHBot).toFixed(1);
  const botMax = +(baseTmax - gamma * dHBot).toFixed(1);
  const botMin = +(baseTmin - gamma * dHBot).toFixed(1);

  const summitWind = Math.max(5, +(windKmh * 1.35).toFixed(1));
  let windChill = topMin;
  if (topMin <= 10 && summitWind >= 4.8) {
    windChill = +(13.12 + 0.6215 * topMin - 11.37 * Math.pow(summitWind, 0.16) + 0.3965 * topMin * Math.pow(summitWind, 0.16)).toFixed(1);
  }

  const tips = [];
  if (topMin <= 0 && humPct >= 70) tips.push('❄️ 山顶夜间低于0°C且水汽足，易现雾凇/结冰，建议备冰爪');
  else if (topMin <= 0) tips.push('🥶 山顶夜间零下，注意防冻防失温');
  if (windChill <= -10) tips.push('🧥 极寒风寒：需厚羽绒服+防风冲锋衣+抓绒帽手套');
  else if (windChill <= 2) tips.push('🧥 山顶较冷：建议冲锋衣+轻羽绒/抓绒分层穿搭');
  else if (topMax <= 14) tips.push('🧥 山顶凉爽微风：建议防风外套');
  else tips.push('👕 气温舒适：轻便速干+薄防风衣即可');

  return { gamma: +gamma.toFixed(1), topMean, topMax, topMin, botMean, botMax, botMin, summitWind, windChill, tips };
}

/**
 * 实况图真实性与防 AI 生成核验引擎
 * 检测：AI 软件/生成标签、研究级地理观测背书、EXIF/时间/GPS 距离一致性
 */
const AI_SUSPECT_RE = /(midjourney|stable[\s_-]?diffusion|dall[\s_-]?e|comfyui|novelai|jimeng|即梦|可灵|kling|sora|runway|ai生成|aigc|ai绘画|flux\.1|leonardo\.ai)/i;

function verifyPhotoAuthenticity(item, targetLon, targetLat) {
  let score = 50;
  const reasons = [];
  const metaBlob = `${item.title || ''} ${item.desc || ''} ${item.software || ''} ${item.tags || ''}`;

  if (AI_SUSPECT_RE.test(metaBlob)) {
    return { status: 'rejected', badge: '🚫 疑似AI生成', score: 0, reasons: ['命中AI生成软件/文案关键词'] };
  }
  if (item.source === 'inaturalist_research') {
    score += 38;
    reasons.push('iNaturalist 研究级社区复核实拍');
  } else if (item.source === 'wikimedia_geotagged') {
    score += 28;
    reasons.push('Wikimedia 地理坐标实拍图库');
  } else if (item.source === 'official_webcam') {
    score += 45;
    reasons.push('景区/气象官方实时监控');
  }

  if (item.hasExifCamera) { score += 10; reasons.push('含相机型号EXIF'); }
  if (item.observedAt) {
    const daysAgo = Math.max(0, Math.round((Date.now() - new Date(item.observedAt).getTime()) / 86400000));
    if (daysAgo <= 14) { score += 12; reasons.push(`近期实拍 (${daysAgo}天内)`); }
    else if (daysAgo <= 90) { score += 6; reasons.push(`当季实拍 (${daysAgo}天前)`); }
  }
  if (typeof item.lon === 'number' && typeof item.lat === 'number' && typeof targetLon === 'number') {
    const distKm = Math.hypot((item.lon - targetLon) * 111 * Math.cos(targetLat * DEG), (item.lat - targetLat) * 111);
    if (distKm <= 15) { score += 8; reasons.push(`GPS 距目标 ${distKm.toFixed(1)}km`); }
    else if (distKm > 60) { score -= 20; reasons.push(`GPS 偏离较远 (${distKm.toFixed(0)}km)`); }
  }

  score = clamp(score, 0, 100);
  if (score >= 80) return { status: 'verified', badge: '✅ 真实实拍核验', score, reasons };
  if (score >= 55) return { status: 'review', badge: '🟡 待复核实景', score, reasons };
  return { status: 'rejected', badge: '🚫 可信度过低', score, reasons };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    clamp, lerp, wmoInfo, fmtHM,
    computeMoonPhase, computeSunMoonTimes, computeStargazingScore,
    computeMountainTemps, verifyPhotoAuthenticity
  };
}
