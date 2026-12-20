// 各平台发布硬限制规则库：多平台交集、话题抽取、提示词限制注入、中文字幕标点清洗。
// 纯 ESM、零依赖，供 src/web.mjs 的 /api/tools/* 和 src/web/mt-tools.js 使用。
//
// 不自带网络与 IO；所有函数都只做字符串 / 数字运算，测试可以直接 import。

// 一篇稿子常用到的 15 家平台。titleMax / bodyMax / totalMax 里 0 表示这家平台没有单独的硬限制
// （由 totalMax 或人工检查兜底），方便算交集时不误伤。
const LIMITS = {
  bilibili: { name: 'B站', titleMax: 80, bodyMax: 2000, totalMax: 2100, topicMaxCount: 12, topicMaxChars: 20, topicNativeField: 'tag', videoMaxSec: 0, videoMaxMB: 32768, imageMaxCount: 0, aspectRatios: ['16:9', '1:1', '9:16'], aiDeclarationField: '', notes: '标题 80 字，简介 2000 字；封面 1146×717' },
  douyin: { name: '抖音', titleMax: 55, bodyMax: 1000, totalMax: 1555, topicMaxCount: 5, topicMaxChars: 20, topicNativeField: 'desc#话题', videoMaxSec: 900, videoMaxMB: 4096, imageMaxCount: 12, aspectRatios: ['9:16', '16:9', '1:1'], aiDeclarationField: '作品声明（内容由 AI 生成）', notes: '标题 55 字、正文 1000 字；AI 内容要显式勾选作品声明' },
  xhs: { name: '小红书', titleMax: 20, bodyMax: 1000, totalMax: 1020, topicMaxCount: 10, topicMaxChars: 20, topicNativeField: '话题', videoMaxSec: 900, videoMaxMB: 5000, imageMaxCount: 18, aspectRatios: ['3:4', '9:16', '4:3', '1:1'], aiDeclarationField: '内容声明（AI 生成/虚构内容）', notes: '标题 20 字、正文 1000 字；只填不点发布' },
  kuaishou: { name: '快手', titleMax: 55, bodyMax: 1000, totalMax: 1555, topicMaxCount: 5, topicMaxChars: 20, topicNativeField: '作品描述#话题', videoMaxSec: 600, videoMaxMB: 4096, imageMaxCount: 9, aspectRatios: ['9:16', '16:9', '1:1'], aiDeclarationField: 'AI 创作声明', notes: '标题 55 字、正文 1000 字' },
  channels: { name: '视频号', titleMax: 16, bodyMax: 1000, totalMax: 999, topicMaxCount: 10, topicMaxChars: 15, topicNativeField: '描述#话题', videoMaxSec: 1800, videoMaxMB: 4096, imageMaxCount: 9, aspectRatios: ['9:16', '16:9'], aiDeclarationField: '', notes: '短标题 16 字（列表页展示）；描述与话题另算' },
  wechat: { name: '公众号', titleMax: 64, bodyMax: 20000, totalMax: 20064, topicMaxCount: 0, topicMaxChars: 0, topicNativeField: '合集标签', videoMaxSec: 0, videoMaxMB: 65536, imageMaxCount: 100, aspectRatios: ['16:9', '2.35:1', '1:1', '3:4'], aiDeclarationField: '疑似 AI 生成提示', notes: '标题 64 字；摘要 120 字' },
  youtube: { name: 'YouTube', titleMax: 100, bodyMax: 5000, totalMax: 5100, topicMaxCount: 15, topicMaxChars: 30, topicNativeField: 'tags', videoMaxSec: 43200, videoMaxMB: 262144, imageMaxCount: 1, aspectRatios: ['16:9'], aiDeclarationField: 'Altered or synthetic content', notes: '标题 100 字，描述 5000 字；标签合计不超过 500 字符' },
  x: { name: 'X', titleMax: 0, bodyMax: 280, totalMax: 280, topicMaxCount: 3, topicMaxChars: 20, topicNativeField: 'hashtag', videoMaxSec: 140, videoMaxMB: 512, imageMaxCount: 4, aspectRatios: ['16:9', '1:1', '4:5'], aiDeclarationField: '', notes: '单条 280 字符；没有独立标题，正文即全部' },
  tiktok: { name: 'TikTok', titleMax: 0, bodyMax: 2200, totalMax: 2200, topicMaxCount: 5, topicMaxChars: 20, topicNativeField: 'caption#', videoMaxSec: 600, videoMaxMB: 4096, imageMaxCount: 35, aspectRatios: ['9:16'], aiDeclarationField: 'AI-generated content label', notes: '文案 2200 字符' },
  instagram: { name: 'Instagram', titleMax: 0, bodyMax: 2200, totalMax: 2200, topicMaxCount: 30, topicMaxChars: 30, topicNativeField: 'caption#', videoMaxSec: 90, videoMaxMB: 4096, imageMaxCount: 20, aspectRatios: ['4:5', '1:1', '9:16'], aiDeclarationField: 'AI content label', notes: '文案 2200 字符、最多 30 个话题' },
  facebook: { name: 'Facebook', titleMax: 0, bodyMax: 63206, totalMax: 63206, topicMaxCount: 30, topicMaxChars: 30, topicNativeField: 'post#', videoMaxSec: 14400, videoMaxMB: 10240, imageMaxCount: 10, aspectRatios: ['1:1', '4:5', '16:9'], aiDeclarationField: 'AI info label', notes: '正文 6 万字符' },
  threads: { name: 'Threads', titleMax: 0, bodyMax: 500, totalMax: 500, topicMaxCount: 1, topicMaxChars: 20, topicNativeField: 'topic', videoMaxSec: 300, videoMaxMB: 1024, imageMaxCount: 20, aspectRatios: ['4:5', '1:1', '9:16'], aiDeclarationField: '', notes: '单条 500 字符' },
  linkedin: { name: 'LinkedIn', titleMax: 0, bodyMax: 3000, totalMax: 3000, topicMaxCount: 3, topicMaxChars: 20, topicNativeField: 'hashtag', videoMaxSec: 600, videoMaxMB: 5120, imageMaxCount: 9, aspectRatios: ['1:1', '4:5', '16:9'], aiDeclarationField: '', notes: '正文 3000 字符' },
  pinterest: { name: 'Pinterest', titleMax: 100, bodyMax: 500, totalMax: 600, topicMaxCount: 20, topicMaxChars: 20, topicNativeField: 'tag', videoMaxSec: 900, videoMaxMB: 2048, imageMaxCount: 1, aspectRatios: ['2:3', '1:1', '9:16'], aiDeclarationField: '', notes: '标题 100 字、描述 500 字，竖版 2:3 最佳' },
  zhihu: { name: '知乎', titleMax: 50, bodyMax: 50000, totalMax: 50050, topicMaxCount: 5, topicMaxChars: 30, topicNativeField: '话题', videoMaxSec: 0, videoMaxMB: 4096, imageMaxCount: 200, aspectRatios: ['16:9', '3:4', '1:1'], aiDeclarationField: 'AI 生成内容声明', notes: '标题 50 字' },
};

const ALIASES = {
  rednote: 'xhs', xiaohongshu: 'xhs', kwai: 'kuaishou', 'wechat-channels': 'channels', 'wechat-official': 'wechat', weixin: 'wechat',
  twitter: 'x', ig: 'instagram', ins: 'instagram', yt: 'youtube', bili: 'bilibili', tky: 'tiktok', ln: 'linkedin', 'b站': 'bilibili', '视频号': 'channels',
};

export const PLATFORM_IDS = Object.keys(LIMITS);
export const PLATFORM_RULES = Object.freeze(Object.fromEntries(PLATFORM_IDS.map(id => [id, Object.freeze({ id, ...LIMITS[id] })])));
export const LIMIT_FIELDS = ['titleMax', 'bodyMax', 'totalMax', 'topicMaxCount', 'videoMaxSec', 'videoMaxMB', 'imageMaxCount'];
const ZERO_MEANS_UNLIMITED = new Set(['titleMax', 'videoMaxSec', 'imageMaxCount', 'topicMaxCount']);

export function normalizePlatformId(id) {
  const key = String(id ?? '').trim().toLowerCase();
  return Object.hasOwn(LIMITS, key) ? key : ALIASES[key] || '';
}

export const platformName = (id) => PLATFORM_RULES[normalizePlatformId(id)]?.name || String(id ?? '');

/** 多平台交集：每个字段取最严的规则，并记下是谁定的。 */
export function calcEffectiveLimitsDetailed(platformIds = []) {
  const ids = [...new Set((platformIds || []).map(normalizePlatformId).filter(Boolean))];
  const limits = {}, limitedBy = {}, unknown = [];
  for (const raw of platformIds || []) { const id = normalizePlatformId(raw); if (!id) unknown.push(String(raw)); }
  for (const field of LIMIT_FIELDS) {
    let cap = 0, by = [];
    for (const id of ids) {
      const v = PLATFORM_RULES[id][field];
      if (!v || (v === 0 && ZERO_MEANS_UNLIMITED.has(field))) continue;
      if (!cap || v < cap) { cap = v; by = [id]; } else if (v === cap) by.push(id);
    }
    limits[field] = cap;
    limitedBy[field] = by;
  }
  return { platforms: ids, limits, limitedBy, unknown };
}

const ratioValue = (r) => { const [w, h] = String(r).split(':').map(Number); return w && h ? w / h : 0; };

/** 按素材类型 / 时长 / 比例 / 图片数挑出能发的平台，并给出不能发的原因。 */
export function getCompatiblePlatforms({ mediaType = 'video', durationSec = 0, aspectRatio = '', imageCount = 0 } = {}) {
  const want = aspectRatio ? ratioValue(aspectRatio) : 0;
  const compatible = [], incompatible = [];
  for (const id of PLATFORM_IDS) {
    const r = PLATFORM_RULES[id], reasons = [];
    if (durationSec && r.videoMaxSec && durationSec > r.videoMaxSec) reasons.push(`时长超过 ${r.videoMaxSec} 秒`);
    if (mediaType === 'image' && imageCount && r.imageMaxCount && imageCount > r.imageMaxCount) reasons.push(`图片超过 ${r.imageMaxCount} 张`);
    if (want && r.aspectRatios.length && !r.aspectRatios.some(x => Math.abs(ratioValue(x) - want) < 0.02)) reasons.push(`不支持 ${aspectRatio}，支持 ${r.aspectRatios.join(' / ')}`);
    if (mediaType === 'image' && r.imageMaxCount === 0 && !['wechat', 'zhihu'].includes(id)) reasons.push('不支持图文');
    (reasons.length ? incompatible : compatible).push(reasons.length ? { id, name: r.name, reasons } : { id, name: r.name });
  }
  return { compatible, incompatible };
}

// 话题：中英文、数字、下划线；前面不能是 # 也不能是字母数字（避开 ## 标题和 a#b）；结尾逗号句号不算。
const TOPIC_RE = /(?<![#\w])#([\p{L}\p{N}_]{1,40})(?=$|[^\p{L}\p{N}_])/gu;

function topicSegments(body) {
  const text = String(body ?? '');
  const found = [];
  for (const m of text.matchAll(TOPIC_RE)) {
    if (/^[A-Za-z]+$/.test(m[1]) && text[m.index + m[0].length] === '.') continue;   // #include 这种代码
    found.push({ tag: m[1], text: m[0], index: m.index });
  }
  return found;
}

export function parseTopicsFromBody(body) {
  return [...new Set(topicSegments(body).map(x => x.tag))];
}

/** 去掉 #话题（连同前面多余的空格），保留 ## 标题、正文和换行结构。 */
export function stripTopicsFromBody(body) {
  const text = String(body ?? '');
  const segs = topicSegments(text);
  if (!segs.length) return text;
  let out = '', last = 0;
  for (const s of segs) {
    out += text.slice(last, s.index);
    last = s.index + s.text.length;
  }
  out += text.slice(last);
  return out
    .split('\n')
    .map(line => line.replace(/[ \t]{2,}/g, ' ').replace(/(^|[ \t])[ \t]+/g, '$1').replace(/[ \t]+$/g, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------- 字幕标点清洗
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const PROTECT_END = new Set(['？', '?', '！', '!', '…', '”', '’', '"', "'", '」', '』', '》', '〉', '）', ')', '】', ']', '」', ':', '：', '；', ';']);
const PAIRED_START = new Map([['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’'], ['《', '》'], ['〈', '〉'], ['（', '）'], ['(', ')'], ['【', '】'], ['[', ']']]);

function pairedBalanced(line) {
  const stack = [];
  for (const ch of line) {
    if (PAIRED_START.has(ch)) stack.push(PAIRED_START.get(ch));
    else if ([...PAIRED_START.values()].includes(ch) && stack.at(-1) === ch) stack.pop();
  }
  return stack.length === 0;
}

/** 中文硬/软字幕标点清洗：去掉行尾的 ，。、 与句读用的 ASCII , .；行中逗号句号换成空格；保留语义标点与数字/版本号。 */
export function cleanChineseSubtitle(text) {
  return String(text ?? '').split(/\r?\n/).map(line => {
    if (!CJK.test(line)) return line;                                   // 纯英文字幕不动
    let out = '', lastKept = '';
    const placeholders = [];
    const stash = (ch) => { placeholders.push(ch); return `Q${placeholders.length - 1}Z`; };
    // 先把受保护的标点藏起来：小数 / 版本号的小数点、成对引号书名号、末尾保留的语义标点
    let pre = line.replace(/(\d)\.(\d)/g, (m, a, b) => a + stash('.') + b);
    // 行尾的句读直接去掉（？!… 这类保留；末尾的右引号 / 右书名号留着）
    pre = pre.replace(/[\s]*[，。、,.;：]\s*$/, '').replace(/[\s]+$/, '');
    for (const [open, close] of PAIRED_START) if (pre.includes(open) && pre.includes(close)) { pre = pre.split(open).join(stash(open)); pre = pre.split(close).join(stash(close)); }
    const chars = [...pre];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (!(ch >= ' ' || ch === '	')) { out += ch; continue; }
      if (ch === '，' || ch === '。') {
        // 行内普通逗号 / 句号换成空格；紧跟标点的（像 ？」。）直接丢掉，不留尾空格
        const next = chars.slice(i + 1).find(c => !/\s/.test(c));
        const prev = chars[i - 1] ?? '';
        if (next && !/[，。、,.;:：；？！?!…」』”’》〉）\)\]】]/.test(next) && (CJK.test(prev) || /[a-zA-Z0-9%]/.test(prev))) out += ' ';
        continue;
      }
      if (ch === ',' || ch === '.') {
        // ASCII 句读：后面是空白 / 行尾、前面是中文或英文词，才算句子标点（小数点、URL、缩写不动）
        const next = chars[i + 1] ?? '';
        const boundary = next === '' || /\s/.test(next);
        if (boundary && CJK.test(chars[i - 1] ?? '')) { out += ' '; continue; }     // 中文之后的句读换空格
        if (boundary && /[a-zA-Z]/.test(lastKept)) { out += ch; lastKept = ch; continue; }
        out += ch; lastKept = ch; continue;
      }
      if (ch === '、') {
        // 列举用的顿号保留；句尾（后面没有内容或只剩空格）的顿号去掉
        if (!chars.slice(i + 1).some(c => c.trim())) continue;
        out += ch; continue;
      }
      out += ch;
      if (!/\s/.test(ch)) lastKept = ch;
    }
    out = out.replace(/Q(\d+)Z/g, (m, n) => placeholders[+n]);
    out = out.replace(/[ \t]{2,}/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!out && !/[\p{L}\p{N}]/u.test(line)) return line;               // 只剩标点的一行原样保留
    // 成对符号被拆散时退回原文，避免把引号洗坏
    if (!pairedBalanced(out) && pairedBalanced(line)) return line;
    return out;
  }).join('\n');
}

// ---------------------------------------------------------------- 预检 / 提示词
export function preflightCopy({ platforms = [], title = '', body = '' } = {}) {
  const { limits, limitedBy, unknown } = calcEffectiveLimitsDetailed(platforms);
  const topics = [...new Set([...parseTopicsFromBody(body), ...parseTopicsFromBody(title)])];
  const titleChars = [...String(title)].length, bodyChars = [...String(body)].length, totalChars = titleChars + bodyChars;
  const items = [];
  const push = (level, field, message, extra = {}) => items.push({ level, field, message, ...extra });
  for (const raw of platforms) {
    const id = normalizePlatformId(raw), r = PLATFORM_RULES[id];
    if (!r) { push('fail', 'platform', `不认识平台「${raw}」`); continue; }
    if (r.titleMax && titleChars > r.titleMax) push('fail', 'title', `${r.name} 标题 ${titleChars} 字，超过上限 ${r.titleMax} 字`, { platform: id });
    if (r.bodyMax && bodyChars > r.bodyMax) push('fail', 'body', `${r.name} 正文 ${bodyChars} 字，超过上限 ${r.bodyMax} 字`, { platform: id });
    if (r.topicMaxCount && topics.length > r.topicMaxCount) push('warn', 'topics', `${r.name} 话题 ${topics.length} 个，超过建议上限 ${r.topicMaxCount} 个`, { platform: id });
    if (!r.titleMax && title) push('warn', 'title', `${r.name} 没有独立标题，标题会被忽略（并入正文）`, { platform: id });
    if (r.topicNativeField && topics.length) push('info', 'topics', `${r.name} 话题填在「${r.topicNativeField}」`, { platform: id });
    if (r.aiDeclarationField) push('info', 'ai', `${r.name} 记得勾选「${r.aiDeclarationField}」`, { platform: id });
  }
  if (unknown.length) push('warn', 'platform', `未登记的平台：${unknown.join('、')}`);
  if (limits.totalMax && totalChars > limits.totalMax) push('fail', 'total', `标题+正文共 ${totalChars} 字，超过最严平台 ${limits.totalMax} 字（限自 ${limitedBy.totalMax.map(platformName).join('、')}）`);
  return {
    platforms: Object.fromEntries((platforms || []).map(p => [p, normalizePlatformId(p) || ''])),
    limits, limitedBy, topics, chars: { title: titleChars, body: bodyChars, total: totalChars },
    ok: !items.some(x => x.level === 'fail'),
    items,
    aiDeclarations: [...new Set((platforms || []).map(normalizePlatformId).filter(id => id && PLATFORM_RULES[id]?.aiDeclarationField).map(id => ({ platform: id, name: PLATFORM_RULES[id].name, field: PLATFORM_RULES[id].aiDeclarationField })))],
  };
}

export const PROMPT_LIMIT_START = '【平台发布限制】';
export const PROMPT_LIMIT_END = '【/平台发布限制】';

function limitLines(platforms) {
  const { limits, limitedBy } = calcEffectiveLimitsDetailed(platforms);
  const lines = [`- 同时发：${(platforms || []).map(p => `${platformName(p)}(${p})`).join('、') || '（未选平台）'}`];
  const label = { titleMax: '标题', bodyMax: '正文', totalMax: '标题+正文合计', topicMaxCount: '话题数', videoMaxSec: '视频时长(秒)', videoMaxMB: '视频体积(MB)', imageMaxCount: '图片数' };
  for (const [field, text] of Object.entries(label)) {
    if (!limits[field]) continue;
    const by = (limitedBy[field] || []).map(platformName).join('、');
    lines.push(`- ${text} ≤ ${limits[field]}${by ? `（限自 ${by}）` : ''}`);
  }
  return lines;
}

/** 把平台限制接到提示词后面；重复注入不会叠加。 */
export function injectPromptLimits(prompt, platforms = []) {
  const base = stripPromptLimits(prompt).replace(/\s+$/, '');
  const block = [PROMPT_LIMIT_START, ...limitLines(platforms), PROMPT_LIMIT_END].join('\n');
  return base ? `${base}\n\n${block}` : block;
}

/** 原样剥掉限制块，再编辑时不会把上一次的限制写进稿子。 */
export function stripPromptLimits(prompt) {
  return String(prompt ?? '').replace(new RegExp(`\\n*\\s*${PROMPT_LIMIT_START}[\\s\\S]*?${PROMPT_LIMIT_END}`), '').replace(/\s+$/, '');
}
