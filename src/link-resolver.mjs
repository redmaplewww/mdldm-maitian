// 短链还原与 ID / xsec_token 校验：小红书、抖音、B站。
// 只对白名单域名发网络请求，其他地址一律只做离线解析（ssrfBlocked: true），不会去访问内网地址。

export const ALLOWED_REDIRECT_HOSTS = new Set([
  'xhslink.com', 'www.xiaohongshu.com', 'xiaohongshu.com',
  'v.douyin.com', 'www.douyin.com', 'douyin.com', 'www.iesdouyin.com',
  'b23.tv', 'www.bilibili.com', 'bilibili.com',
]);
export const XHS_NO_TOKEN_WARNING = '缺少 xsec_token，外链可能无法打开或被风控拦截';

const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const clean = (u) => String(u ?? '').trim().replace(/[)\]>」』，。；、]+$/u, '');

export function parsePlatform(url) {
  const host = hostOf(url);
  if (['xhslink.com', 'www.xiaohongshu.com', 'xiaohongshu.com'].includes(host)) return 'xhs';
  if (['v.douyin.com', 'www.douyin.com', 'douyin.com', 'www.iesdouyin.com'].includes(host)) return 'douyin';
  if (['b23.tv', 'www.bilibili.com', 'bilibili.com'].includes(host)) return 'bilibili';
  return '';
}

/** 解析单条链接（不发网络请求）。 */
export function parseUrl(raw) {
  const url = clean(raw);
  const out = { input: String(raw ?? ''), url, platform: '', workId: '', xsecToken: '', noteType: '', ssrfBlocked: false, status: 'UNKNOWN', warning: '' };
  let u;
  try { u = new URL(url); } catch { out.status = 'LINK_ERROR'; out.warning = '不是合法的链接'; return out; }
  if (!/^https?:$/.test(u.protocol)) { out.status = 'LINK_ERROR'; out.warning = '只支持 http / https 链接'; return out; }
  out.platform = parsePlatform(url);
  const seg = u.pathname.split('/').filter(Boolean);
  if (out.platform === 'xhs') {
    out.xsecToken = u.searchParams.get('xsec_token') || '';
    let i = seg.indexOf('explore');
    if (i < 0) i = seg.indexOf('item') >= 0 ? seg.indexOf('item') : -1;
    out.noteType = i >= 0 ? (seg[i] === 'item' ? 'discovery' : 'explore') : '';
    if (i >= 0 && seg[i + 1]) out.workId = seg[i + 1];
    if (!out.workId && seg[0] === 'user' && seg[1] === 'profile') { out.profileId = seg[2] || ''; out.workId = seg[3] || ''; }
    if (/^[0-9a-f]{24}$/i.test(out.workId)) out.fullShareCode = `${out.workId}${out.xsecToken ? '?xsec_token=' + out.xsecToken : ''}`;
    if (out.workId) out.status = out.xsecToken ? 'ok' : 'LINK_ERROR';
    if (out.workId && !out.xsecToken) out.warning = XHS_NO_TOKEN_WARNING;
  } else if (out.platform === 'douyin') {
    const modal = u.searchParams.get('modal_id') || '';
    const i = seg.findIndex((x, n) => ['video', 'note'].includes(x) && seg[n + 1]);
    out.workId = i >= 0 ? seg[i + 1] : modal;
    out.noteType = i >= 0 ? seg[i] : modal ? 'modal' : '';
    out.status = out.workId ? 'ok' : (ALLOWED_REDIRECT_HOSTS.has(u.hostname.toLowerCase()) ? 'SHORT_LINK' : 'LINK_ERROR');
  } else if (out.platform === 'bilibili') {
    out.bvid = (u.pathname.match(/\bBV[0-9A-Za-z]{10}/) || [])[0] || '';
    out.aid = (u.pathname.match(/\/video\/av(\d+)/) || [])[1] || '';
    out.workId = out.bvid || '';
    out.status = out.workId || out.aid ? 'ok' : 'SHORT_LINK';
  } else {
    out.status = 'UNSUPPORTED';
    out.ssrfBlocked = true;
    out.warning = '不在短链白名单里，只做了离线解析';
  }
  return out;
}

/** 白名单内的域名才允许发 HEAD/GET 跟随跳转；其余一律拦下。 */
export async function resolveUrl(raw, { followRedirects = true, timeout = 4000, maxHops = 5 } = {}) {
  const parsed = parseUrl(raw);
  if (!followRedirects || !parsed.platform) return parsed;
  if (!ALLOWED_REDIRECT_HOSTS.has(hostOf(parsed.url))) { parsed.ssrfBlocked = true; return parsed; }
  let current = parsed.url;
  for (let hop = 0; hop < maxHops; hop++) {
    // 每一次跳转都重新检查目标域名，防止白名单短链 302 到内网
    if (!ALLOWED_REDIRECT_HOSTS.has(hostOf(current))) { parsed.ssrfBlocked = true; parsed.status = 'LINK_ERROR'; parsed.warning = '跳转到了白名单之外的域名，已停止'; return parsed; }
    let res;
    try { res = await fetch(current, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36' } }); }
    catch (e) { parsed.warning = `短链还原失败：${e.message}`; return parsed; }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) { current = new URL(location, current).toString(); continue; }
    break;
  }
  const final = parseUrl(current);
  return { ...final, input: parsed.input, status: final.status === 'SHORT_LINK' ? 'LINK_ERROR' : final.status,
    ...(final.status === 'SHORT_LINK' ? { warning: '短链没还原出作品 ID' } : {}) };
}

export function splitInput({ urls, text } = {}) {
  const list = [];
  if (Array.isArray(urls)) list.push(...urls.map(String));
  else if (typeof urls === 'string') list.push(urls);
  if (typeof text === 'string') list.push(...text.split(/\s+/));
  return [...new Set(list.map(clean).filter(Boolean))].slice(0, 50);
}

/** 批量解析；urls 数组或一段粘贴文本都行。 */
export async function resolveLinks(input = {}, opts = {}) {
  const seen = [];
  const items = splitInput(input);
  if (!items.length) return { items: seen, ok: false, error: '没有可解析的链接' };
  for (const url of items) seen.push(await resolveUrl(url, opts));
  return { items: seen, ok: seen.every(x => x.status === 'ok' || x.status === 'SHORT_LINK') };
}
