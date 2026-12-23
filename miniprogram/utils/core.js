/**
 * 共享核心计算模块（Web 与 微信小程序 100% 通用，无 DOM 依赖）
 * 包含：月相与天文时间、5 维观星指数、山底↔山顶动态直减率温差与风寒、
 * 实况图防 AI 真实性核验、WMO 天气码映射。
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChinaWeatherCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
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

/**
 * 全国 4,500 座山峰的生物地理分区 + 海拔垂直带生态推演引擎
 * 当选中非 101 座人工精选的冷门野山时，自动匹配所属地理气候带与海拔垂直带，
 * 生成对应的植被带、常见野生动物/偶遇萌宠、徒步建议与观星参考。
 */
const BIO_ZONES = [
  {
    id: 'south_china',
    name: '岭南/华南亚热带山地带',
    provs: ['广东', '广西', '福建', '香港', '澳门'],
    tags: ['亚热带常绿阔叶林', '溪谷云海', '四季可徒步'],
    bestSeason: '10月–次年4月凉爽少蚊虫；5–6月高山杜鹃与萤火虫季',
    pets: '山脚村落与茶园常见田园中华土狗/散养橘猫狸花猫，林缘栈道偶遇赤腹松鼠、暗绿绣眼鸟与斑鸠',
    ecologyLow: '南亚热带季风常绿阔叶林、毛竹林与桫椤溪谷；常见赤腹松鼠、白头鹎、褐翅鸦鹃及多种凤蝶',
    ecologyMid: '山地常绿阔叶林与山脊矮林草甸（广东松、红花荷、云锦杜鹃）；可见白鹇、豹猫踪迹与华南湍蛙',
    ecologyHigh: '山顶风口矮曲林与箭竹灌丛，冬季寒潮南下时易现华南罕见雾凇冰挂'
  },
  {
    id: 'island_tropical',
    name: '海岛热带/亚热带山地带',
    provs: ['海南', '台湾'],
    tags: ['热带雨林/高山箭竹', '海岛云海', '特有物种丰富'],
    bestSeason: '11月–次年4月干季视野最通透，避开夏秋台风天',
    pets: '步道入口农家与茶庄常有亲人店猫店狗，中高海拔营地偶遇金翼白眉或猕猴（请勿投喂）',
    ecologyLow: '热带低地雨林、板根巨树与附生兰科植物；常见树蛙、太阳鸟、翠鸟与艳丽凤蝶',
    ecologyMid: '热带山地云雾林与扁柏红桧带，终年湿润苔藓丰厚；常见蓝腹鹇、赤腹松鼠与特有画眉',
    ecologyHigh: '高山箭竹草原与冷杉铁杉林，夜间辐射降温剧烈，盛夏亦需防寒'
  },
  {
    id: 'east_china',
    name: '华东花岗岩与江南竹海带',
    provs: ['浙江', '安徽', '江西', '江苏', '上海'],
    tags: ['花岗岩峰林', '竹海茶山', '云海雾凇'],
    bestSeason: '3–5月映山红与春茶季，10–11月红枫秋色，12–2月雪后雾凇',
    pets: '古刹道观、山腰民宿与茶亭常驻亲人橘猫/三花猫，步道竹林间常见松鼠与喜鹊',
    ecologyLow: '江南毛竹林、甜槠苦槠阔叶林与高山茶园；常见画眉、红嘴蓝鹊、竹鸡与小麂',
    ecologyMid: '花岗岩崖壁松（黄山松系）、高山杜鹃与落叶阔叶混交林；可见白颈长尾雉、猕猴与斑羚',
    ecologyHigh: '山脊高山草甸与云雾矮林带，风大湿重，清晨极易形成壮观平流云海'
  },
  {
    id: 'central_china',
    name: '华中秦巴与武陵山地带',
    provs: ['湖南', '湖北', '河南', '重庆'],
    tags: ['立体垂直气候', '原始次生林', '华中屋脊过渡带'],
    bestSeason: '4–6月杜鹃云海，9–11月层林尽染，12–2月高山雾凇雪景',
    pets: '景区寺庙、观景台驿站与古村常有“巡山猫”与带路中华田园犬；林区偶遇猕猴与岩松鼠',
    ecologyLow: '亚热带常绿与落叶阔叶混交林、楠竹溪谷；常见红腹锦鸡、红嘴相思鸟、麂与果子狸',
    ecologyMid: '华山松、巴山冷杉与箭竹林过渡带，秋叶色彩层次丰富；可见毛冠鹿、羚牛或金丝猴分布区',
    ecologyHigh: '亚高山草甸与苔藓冷杉矮林，冬季积雪期长，具备极佳高空观星透明度'
  },
  {
    id: 'southwest',
    name: '西南横断山脉与云贵高原带',
    provs: ['四川', '云南', '贵州'],
    tags: ['生物多样性热点', '立体雪山/喀斯特', '暗夜星空'],
    bestSeason: '10月–次年5月旱季雪山/云海通透；5–6月满山高山杜鹃花海',
    pets: '藏彝羌村寨、牧场木屋与徒步驿站常见悠闲牦牛、骏马、亲人小藏狗与晒太阳的寨猫',
    ecologyLow: '喀斯特干热河谷或亚热带常绿林；常见绿孔雀/白腹锦鸡、猕猴、多种野生兰花与蝴蝶',
    ecologyMid: '原始云杉冷杉针叶林、高山杜鹃与松萝挂树；常见小熊猫、岩羊、血雉与红腹角雉',
    ecologyHigh: '高寒流石滩、雪莲绿绒蒿与冰川缘带；可见雪豹/藏狐/高原鼠兔与秃鹫盘旋'
  },
  {
    id: 'qinghai_tibet',
    name: '青藏高原极高寒山地带',
    provs: ['西藏', '青海'],
    tags: ['世界屋脊', '顶级暗夜星空', '高寒草甸雪峰'],
    bestSeason: '5–6月与9–10月晴朗少雨雪、通透度最佳（高海拔注意预防高反）',
    pets: '寺庙广场、牧民帐篷与国道驿站常见温顺牦牛、喜马拉雅旱獭（土拨鼠，切勿近距离投喂）与守营藏犬',
    ecologyLow: '高原河谷灌丛与耐寒柳柏林；常见高原兔、藏雪鸡、赤麻鸭与红嘴山鸦',
    ecologyMid: '高寒草甸、紫花针茅与金露梅灌丛；常见喜马拉雅旱獭、藏原羚、藏野驴与藏狐',
    ecologyHigh: '冰缘流石滩与永久雪线带，分布雪莲与垫状点地梅；常见岩羊、高山兀鹫，夜间极寒极暗'
  },
  {
    id: 'northwest',
    name: '西北天山祁连与黄土山地带',
    provs: ['新疆', '甘肃', '宁夏', '陕西'],
    tags: ['干旱大通透暗夜', '雪岭云杉/草甸', '大温差'],
    bestSeason: '6–9月草原山花避暑，9–10月胡杨白桦金秋；全年夜空晴空率高',
    pets: '牧场毡房与山脚古镇常遇牧羊犬、温顺马羊群与“沙漠/草原胖土拨鼠”，部分古刹有亲人寺猫',
    ecologyLow: '干旱山地荒漠草原、野杏野苹果林与沙棘红柳；常见沙狐、旱獭、石鸡与百灵鸟',
    ecologyMid: '雪岭云杉/青海云杉林与亚高山草甸垂直带，森林草甸交错；常见马鹿、盘羊、北山羊与金雕',
    ecologyHigh: '高山冰川融水带与高寒苔原，分布雪莲等珍稀耐寒植物；风大干燥，需强防风防失温'
  },
  {
    id: 'north_china',
    name: '华北燕山太行暖温带山地带',
    provs: ['北京', '天津', '河北', '山西', '山东', '内蒙古'],
    tags: ['暖温带落叶林', '高山草甸', '秋色与星空'],
    bestSeason: '5–6月山花草甸，9–10月漫山红叶黄栌，11–2月干爽观星与雾凇',
    pets: '北方古寺、长城敌楼与山顶农家乐常见“巡山大橘/奶牛猫”和忠厚土狗；林间松鼠与岩鸽常见',
    ecologyLow: '油松、侧柏、蒙古栎与黄栌暖温带落叶林；常见岩松鼠、红嘴蓝鹊、环颈雉与豹猫',
    ecologyMid: '华北落叶松、白桦林与山脊亚高山草甸（金莲花、野罂粟）；可见狍子、斑羚与褐马鸡',
    ecologyHigh: '高海拔风口草甸与冻原石海，秋季极早入冬，大风寒潮时体感骤降'
  },
  {
    id: 'northeast',
    name: '东北长白兴安针阔林带',
    provs: ['黑龙江', '吉林', '辽宁'],
    tags: ['红松白桦林海', '极品粉雪雾凇', '避暑胜地'],
    bestSeason: '6–8月清凉避暑，9月下旬五花山秋色，11–3月粉雪林海雪原',
    pets: '林场屯子与雪乡民宿常见毛茸茸的耐寒大花猫、东北大笨狗与林缘不怕人的东北松鼠/花栗鼠',
    ecologyLow: '红松阔叶混交林、白桦林与柞树林；常见东北松鼠、花栗鼠、棒鸡（花尾榛鸡）与傻狍子',
    ecologyMid: '鱼鳞云杉、臭冷杉暗针叶林与岳桦林带；常见黑熊、野猪、紫貂、中华秋沙鸭栖息区',
    ecologyHigh: '高山苔原带（牛皮杜鹃、松毛翠），夏季花期短促艳丽，冬季严寒多强风雪'
  }
];

function buildRegionalPeakGuide(name, province, elev, bortle) {
  const pStr = String(province || '');
  const h = Number(elev) || 1000;
  const b = Number(bortle) || 3;
  const zone = BIO_ZONES.find(z => z.provs.some(pr => pStr.includes(pr))) || BIO_ZONES[3];

  let elevBand = '中低山带', ecology = zone.ecologyLow, hikeTime = '轻徒步往返约 2–4 小时，注意防滑与补水';
  if (h >= 3800) {
    elevBand = '极高海拔雪山/冰缘带';
    ecology = zone.ecologyHigh;
    hikeTime = '高海拔重装/专业登山路线，严防高反与失温，建议结伴并关注逐小时阵风';
  } else if (h >= 2400) {
    elevBand = '亚高山针叶林/草甸带';
    ecology = zone.ecologyHigh;
    hikeTime = '中高强度登山约 5–8 小时或 2 日露营，山顶昼夜温差极大';
  } else if (h >= 1200) {
    elevBand = '中山云雾林带';
    ecology = zone.ecologyMid;
    hikeTime = '经典一日登山约 4–6 小时，高差显著，建议带防风保暖层与登山杖';
  }

  let stargazing = '';
  if (b <= 2) {
    stargazing = `NASA VIIRS 显示该处约 Bortle ${b} 级顶级暗夜，晴夜无月时肉眼银河与黄道光清晰可见，极适合深空摄影`;
  } else if (b <= 4) {
    stargazing = `约 Bortle ${b} 级乡村/山地暗夜，避开近地低云与强月光窗口即可清晰观赏银河拱桥`;
  } else {
    stargazing = `约 Bortle ${b} 级城郊光害环境，适合观赏月亮、木星土星及亮星座，拍深空建议向背城山脊移动`;
  }

  const cleanName = String(name || '该山峰').split('·')[0];
  return {
    isRegionalFallback: true,
    zoneName: zone.name,
    tags: [elevBand, ...zone.tags.slice(0, 2)],
    bestSeason: zone.bestSeason,
    hikeTime,
    highlights: `${cleanName}（海拔 ${h}m）位于${zone.name}，属于典型${elevBand}。系统已自动结合海拔垂直气温直减率与 NASA 暗夜光害数据为您推演当地植被、徒步与观星条件。`,
    pets: zone.pets,
    ecology,
    stargazing
  };
}

  return {
    clamp, lerp, wmoInfo, fmtHM,
    computeMoonPhase, computeSunMoonTimes, computeStargazingScore,
    computeMountainTemps, verifyPhotoAuthenticity, buildRegionalPeakGuide
  };
});
