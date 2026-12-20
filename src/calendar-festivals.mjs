// 中国农历 / 二十四节气 / 法定节假日与调休（2026），给日历和选题排期用。
// 数据在 src/data/calendar/：一份 2026 年的节日 / 节气表，一份 2024–2035 的每天农历与节气。
// 都是懒加载，读一次缓存在内存里。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FESTIVAL_FILE = path.join(DIR, 'data', 'calendar', 'china-calendar-events-2026.json');
const LUNAR_FILE = path.join(DIR, 'data', 'calendar', 'china-lunar-solar-events.json');

let festivalCache = null, lunarCache = null;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function festivals() { return (festivalCache ??= readJson(FESTIVAL_FILE)); }
function lunar() { return (lunarCache ??= readJson(LUNAR_FILE)); }

// 农历日 / 月的中文写法，只在 初一、十五、节气这天显示，平时留空
const LUNAR_DAYS = ['', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
const LUNAR_MONTHS = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];

// 节气英文键（数据里的写法）→ 中文
export const SOLAR_TERMS = {
  lesser_cold: '小寒', greater_cold: '大寒', the_beginning_of_spring: '立春', rain_water: '雨水', the_waking_of_insects: '惊蛰', the_spring_equinox: '春分',
  pure_brightness: '清明', grain_rain: '谷雨', the_beginning_of_summer: '立夏', lesser_fullness_of_grain: '小满', grain_in_beard: '芒种', the_summer_solstice: '夏至',
  lesser_heat: '小暑', greater_heat: '大暑', the_beginning_of_autumn: '立秋', the_end_of_heat: '处暑', white_dew: '白露', the_autumn_equinox: '秋分',
  code_dew: '寒露', frost_descent: '霜降', the_beginning_of_winter: '立冬', lesser_snow: '小雪', greater_snow: '大雪', the_winter_solstice: '冬至',
};

// 农历传统节日英文键 → 中文（数据里的 traditional 字段）
export const LUNAR_FESTIVAL_NAMES = {
  laba: '腊八', xiaonian: '小年', chuxi: '除夕', springFestival: '春节', lanternFestival: '元宵节', dragonHeadsRaising: '龙抬头', shangsi: '上巳节',
  dragonBoat: '端午节', qixi: '七夕', zhongyuan: '中元节', midAutumn: '中秋节', doubleNinth: '重阳节', hanYi: '寒衣节', xiayuan: '下元节',
};

// 2026 年法定节假日与调休（国务院办公厅 2026 年部分节假日安排）。
// 只标注法定放假日与需要上班的调休日；节日当天的名字来自节日表，这里负责「休 / 班」。
export const STATUTORY_2026 = {
  '2026-01-01': ['holiday', '元旦'],
  '2026-01-02': ['holiday', '元旦'],
  '2026-01-03': ['holiday', '元旦'],
  '2026-02-15': ['holiday', '春节'],
  '2026-02-16': ['holiday', '春节'],
  '2026-02-17': ['holiday', '春节'],
  '2026-02-18': ['holiday', '春节'],
  '2026-02-19': ['holiday', '春节'],
  '2026-02-20': ['holiday', '春节'],
  '2026-02-21': ['holiday', '春节'],
  '2026-02-22': ['holiday', '春节'],
  '2026-02-23': ['holiday', '春节'],
  '2026-02-14': ['workday', '春节调休'],
  '2026-02-28': ['workday', '春节调休'],
  '2026-04-04': ['holiday', '清明节'],
  '2026-04-05': ['holiday', '清明节'],
  '2026-04-06': ['holiday', '清明节'],
  '2026-05-01': ['holiday', '劳动节'],
  '2026-05-02': ['holiday', '劳动节'],
  '2026-05-03': ['holiday', '劳动节'],
  '2026-05-04': ['holiday', '劳动节'],
  '2026-05-05': ['holiday', '劳动节'],
  '2026-05-09': ['workday', '劳动节调休'],
  '2026-06-19': ['holiday', '端午节'],
  '2026-06-20': ['holiday', '端午节'],
  '2026-06-21': ['holiday', '端午节'],
  '2026-09-25': ['holiday', '中秋节'],
  '2026-09-26': ['holiday', '中秋节'],
  '2026-09-27': ['holiday', '中秋节'],
  '2026-10-01': ['holiday', '国庆节'],
  '2026-10-02': ['holiday', '国庆节'],
  '2026-10-03': ['holiday', '国庆节'],
  '2026-10-04': ['holiday', '国庆节'],
  '2026-10-05': ['holiday', '国庆节'],
  '2026-10-06': ['holiday', '国庆节'],
  '2026-10-07': ['holiday', '国庆节'],
  '2026-10-08': ['holiday', '国庆节'],
  '2026-09-19': ['workday', '国庆节调休'],
  '2026-10-10': ['workday', '国庆节调休'],
};

// 日历格子里只放一行字的节日，优先用哪些（越靠前越先显示）
const PREFERRED = new Set(['元旦', '春节', '除夕', '元宵节', '龙抬头', '清明节', '劳动节', '端午节', '七夕', '中秋节', '重阳节', '国庆节', '腊八节', '小年', '情人节', '母亲节', '父亲节', '儿童节', '教师节', '双十一购物狂欢节', '双十二购物狂欢节', '圣诞节', '高考', '网络情人节']);
// 节气 / 传统节日当天，农历只写「初一」「十五」或秋分这种；平时不占地方
const DISPLAY_LUNAR_DAYS = new Set([1, 15]);

export const CN_OFFSET = 8 * 3600e3;
export const todayCN = (now = Date.now()) => new Date(now + CN_OFFSET).toISOString().slice(0, 10);
const dayNum = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);
const fromDayNum = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const shiftDate = (iso, days) => fromDayNum(dayNum(iso) + days);

/** 比较两个 YYYY-MM-DD，按北京时间的日历天算 */
export function diffDays(from, to) { return dayNum(to) - dayNum(from); }
/** 把「今天 / 明天 / N 天后 / 已过」等文字说清楚 */
export function countdownText(from, to) {
  const n = diffDays(from, to);
  return n === 0 ? '今天' : n === 1 ? '明天' : n > 1 ? `${n} 天后` : `已过 ${-n} 天`;
}

const brief = (e) => ({ name: e.name, shortName: e.shortName || e.name, important: !!e.important, type: e.type || '' });

function eventsForDay(iso, data = festivals(), lunarData = lunar()) {
  const mmdd = iso.slice(5), md = iso.slice(2).replace(/-/g, '-'), out = { lunarText: '', solarTerm: '', holidayType: null, holidayName: '', festivals: [] };

  const lunarEntry = lunarData.dates?.[iso];
  if (lunarEntry?.lunar) {
    const { month, day, isLeap } = lunarEntry.lunar;
    out.lunar = { month, day, isLeap: !!isLeap, text: `${isLeap ? '闰' : ''}${LUNAR_MONTHS[month] || month + '月'}` };
    if (day === 1) out.lunarText = out.lunar.text;
    else if (day === 15) out.lunarText = '十五';
    else if (DISPLAY_LUNAR_DAYS.has(day)) out.lunarText = LUNAR_DAYS[day];
  }

  // 节气：先查农历数据的英文键，再回落到节日表里的 24 节气名字
  const termKey = lunarEntry?.solarTerms?.find(k => SOLAR_TERMS[k]);
  if (termKey) out.solarTerm = SOLAR_TERMS[termKey];
  else if (data.solarTerms && Object.keys(data.solarTerms).length) {
    const found = Object.entries(data.solarTerms).find(([, list]) => list.some(x => x?.name && (x.date === iso || x.date === mmdd || x.date === md)));
    if (found) out.solarTerm = found[0];
  }

  for (const e of data.solarFestivals?.[mmdd] || []) if (e.display !== false) out.festivals.push({ ...brief(e), type: e.type || 'solarFestival' });
  // 农历节日：按 {lunarMonth, lunarDay} 匹配当天的农历
  if (lunarEntry?.lunar) {
    const { month, day, isLeap } = lunarEntry.lunar;
    for (const list of Object.values(data.lunarFestivals || {})) for (const e of list) {
      if (e.display === false) continue;
      if (e.lunarMonth === month && e.lunarDay === day) out.festivals.push({ ...brief(e), type: e.type || 'traditional', lunar: true, leap: !!isLeap });
    }
  }
  for (const key of lunarEntry?.traditional || []) {
    const name = LUNAR_FESTIVAL_NAMES[key];
    if (name && !out.festivals.some(f => f.name === name)) out.festivals.push({ name, shortName: name, important: true, type: 'traditional' });
  }
  const stat = STATUTORY_2026[iso];
  if (stat) [out.holidayType, out.holidayName] = stat;
  // 法定假日当天把「春节 / 国庆节」这些补进节日列表（节日表里可能没写）
  if (out.holidayType === 'holiday' && out.holidayName && !out.festivals.some(f => f.name === out.holidayName))
    out.festivals.unshift({ name: out.holidayName, shortName: out.holidayName, important: true, type: 'statutory' });
  return out;
}

const isHotspot = (d) => !!d.solarTerm || d.holidayType === 'holiday' || d.festivals.some(f => f.important);

function hotspotTitle(d) {
  if (d.holidayType === 'holiday' && d.holidayName) return d.holidayName;
  const f = d.festivals.find(x => x.important);
  return f ? f.name : d.solarTerm;
}

/**
 * 返回区间内每天的农历 / 节气 / 节日 / 休班，外加未来 21 天的选题热点。
 * holidays 会把区间内连续的同名假日合并成一条，方便前端按「假期」排期。
 */
export function getCalendarEvents(startDate, endDate, { now = Date.now() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDate || '')) throw Object.assign(new Error('日期格式应为 YYYY-MM-DD'), { status: 400 });
  const span = diffDays(startDate, endDate);
  if (span < 0) throw Object.assign(new Error('结束日期早于开始日期'), { status: 400 });
  if (span > 400) throw Object.assign(new Error('一次最多查 400 天'), { status: 400 });
  const data = festivals(), lunarData = lunar();
  const days = {};
  for (let i = 0; i <= span; i++) {
    const iso = shiftDate(startDate, i);
    const d = eventsForDay(iso, data, lunarData);
    // 一格只写一个词：法定假日 > 重要节日 > 普通节日；节气当天让给节气（元宵、冬至这种大家都熟的会盖过普通节日）
    const preferred = d.festivals.filter(f => PREFERRED.has(f.name));
    const top = d.holidayType === 'holiday' ? d.festivals.find(f => f.name === d.holidayName) || preferred[0] : preferred[0];
    d.label = d.holidayType === 'workday' ? '' : (top && top.shortName) || d.solarTerm || '';
    days[iso] = d;
  }
  // 假期合并：把区间里连续、同名、holiday 的日子收成一条
  const holidays = [];
  for (const [iso, d] of Object.entries(days)) {
    if (d.holidayType !== 'holiday') continue;
    const last = holidays.at(-1);
    if (last && last.name === d.holidayName && diffDays(last.end, iso) === 1) { last.end = iso; last.days += 1; }
    else holidays.push({ name: d.holidayName, start: iso, end: iso, days: 1 });
  }
  const today = todayCN(now);
  const upcomingHotspots = [];
  for (let i = 0; i <= 21; i++) {
    const iso = shiftDate(today, i);
    const d = days[iso] || eventsForDay(iso, data, lunarData);
    if (!isHotspot(d)) continue;
    upcomingHotspots.push({ date: iso, daysFromToday: i, title: hotspotTitle(d), solarTerm: d.solarTerm, holidayType: d.holidayType, lunarText: d.lunarText,
      festivals: d.festivals.filter(f => f.important).map(f => f.name), countdown: countdownText(today, iso) });
  }
  return { start: startDate, end: endDate, today, days, holidays, upcomingHotspots };
}

/** 只给日历格子用的轻量版（页面一次画 28 天） */
export function getCalendarMarks(startDate, endDate, opts) {
  const { days } = getCalendarEvents(startDate, endDate, opts);
  return days;
}
