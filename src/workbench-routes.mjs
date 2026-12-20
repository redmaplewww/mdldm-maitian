// 统一创作工作台的网页接口：素材投递库、日历节气、平台预检、风格记忆、封面预检、短链解析、Prompt 规范库、互动巡检。
// 挂载点：src/web.mjs 的 handle() 在 /static/ 之后调用 handleWorkbench()。
// 认证复用 handle() 的口令 / 飞书 / Cloudflare Access；这里的写操作再按同源 + JSON 校验一次。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAMES } from './db.mjs';
import { config } from './feishu.mjs';
import { send } from './web.mjs';
import { getCalendarEvents } from './calendar-festivals.mjs';
import { PLATFORM_RULES, calcEffectiveLimitsDetailed, preflightCopy, parseTopicsFromBody, stripTopicsFromBody, injectPromptLimits, stripPromptLimits, cleanChineseSubtitle, getCompatiblePlatforms, platformName } from './platform-rules.mjs';
import * as mediaHub from './media-hub.mjs';
import { resolveLinks } from './link-resolver.mjs';
import * as studio from './creator-studio.mjs';
import { preflight, history as preflightHistory, resolveOutput, PRESETS, GRAVITIES } from './image-preflight.mjs';

// 示例平台表格要的固定字段顺序，前端直接照着画
const RULE_ORDER = ['id', 'name', 'titleMax', 'bodyMax', 'totalMax', 'topicMaxCount', 'topicMaxChars', 'topicNativeField', 'videoMaxSec', 'videoMaxMB', 'imageMaxCount', 'aspectRatios', 'aiDeclarationField', 'notes'];

function sendJson(res, code, body, extra) {
  if (extra) return send(res, code, body, 'application/json; charset=utf-8', extra);
  return send(res, code, body);
}
const errorStatus = (e) => (Number(e?.status) >= 400 && Number(e?.status) < 600 ? Number(e.status) : 500);
const fail = (res, e, fallback) => sendJson(res, errorStatus(e), { error: e?.status ? e.message : (fallback || '操作失败') });

function sameOrigin(req) {
  const origin = req.headers.origin;
  const protocol = req.headers['x-forwarded-proto'] || (req.socket.encrypted || /https/.test(req.headers['cf-visitor'] || '') ? 'https' : 'http');
  return !(req.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== `${protocol}://${req.headers.host}`));
}

/** 写操作：同源 + application/json。返回解析后的 body；不合法时直接回错误，调用方拿到 null 即可 return。 */
function readBody(req, res, limit = 256 * 1024) {
  if (!sameOrigin(req)) { sendJson(res, 403, { error: '不接受其他网站发起的操作' }); return null; }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) { sendJson(res, 415, { error: '请发送 JSON' }); return null; }
  return new Promise((resolve) => {
    let size = 0; const chunks = [];
    req.on('data', d => { size += d.length; if (size > limit) { req.destroy(); resolve(null); } else chunks.push(d); });
    req.on('end', () => {
      if (size > limit) { sendJson(res, 413, { error: '请求太大' }); return resolve(null); }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { sendJson(res, 400, { error: '请求格式不对' }); resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = () => process.env.MAITIAN_DATA || path.join(ROOT, 'data');

async function workbench(req, res, u) {
  const p = u.pathname, m = req.method, q = Object.fromEntries(u.searchParams);
  const hubEnv = () => (config?.mediaHubDb && !process.env.MOPS_DB_PATH ? { ...process.env, MOPS_DB_PATH: String(config.mediaHubDb) } : process.env);
  const roots = () => mediaHub.allowRoots(hubEnv(), config);

  // ---------------------------------------------------------------- 素材投递库（REQ-01）
  if (p === '/api/media-hub/summary' && m === 'GET') {
    const s = mediaHub.summary(hubEnv());
    return sendJson(res, 200, { available: !!s.available, dbPath: s.dbPath || '', ...(s.available ? { kpis: s.kpis, ideas: s.ideas, queue: s.queue, libraryStats: s.libraryStats } : { kpis: { ideasTotal: 0, harvestCount: 0, ideasNew: 0, queueReady: 0, queuePublished: 0, libraryTotal: 0, libraryUnpublished: 0, libraryDraftPushed: 0, libraryPublished: 0, rawSignals: 0 }, ideas: [], queue: [], libraryStats: { total: 0, published: 0, draft_pushed: 0, unpublished: 0, unpublished_local: 0, unpublished_total: 0, by_kind: {}, by_platform: {}, by_origin: {} } }) });
  }
  if (p === '/api/media-hub/library' && m === 'GET') return sendJson(res, 200, mediaHub.listLibrary(q, hubEnv(), DATA_DIR()));
  if (p === '/api/media-hub/library' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, mediaHub.upsertLibrary(body, hubEnv(), config)); } catch (e) { return fail(res, e, '入库失败'); }
  }
  if (p === '/api/media-hub/videos/warm-thumbs' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '不接受其他网站发起的操作' });
    try { return sendJson(res, 200, await mediaHub.warmVideoThumbs(hubEnv(), roots(), DATA_DIR())); } catch (e) { return fail(res, e, '生成视频缩略图失败'); }
  }
  let mm = p.match(/^\/api\/media-hub\/library\/([A-Za-z0-9_-]+)\/(preview|thumb|stream|open-folder)$/);
  if (mm) {
    const [, id, action] = mm;
    try {
      if (action === 'preview' && m === 'GET') {
        const pv = mediaHub.previewLibrary(id, hubEnv(), roots(), DATA_DIR());
        if (pv.video?.file && !pv.video.meta) {
          pv.video.meta = await mediaHub.probeVideoMeta(pv.video.file, id, DATA_DIR()).catch(() => null);
        }
        if (pv.video) delete pv.video.file;
        return sendJson(res, 200, pv);
      }
      if (action === 'thumb' && m === 'GET') {
        const hit = mediaHub.thumbPath(id, q.idx, hubEnv(), roots());
        if (hit.videoFile) {
          const jpg = await mediaHub.ensureVideoThumb(hit.videoFile, hit.id, DATA_DIR());
          if (!jpg) return sendJson(res, 404, { error: '视频抽帧失败' });
          return send(res, 200, fs.readFileSync(jpg), 'image/jpeg', { 'cache-control': 'max-age=600' });
        }
        return send(res, 200, fs.readFileSync(hit.file), hit.mime, { 'cache-control': 'max-age=120' });
      }
      if (action === 'stream' && m === 'GET') {
        const { file, mime, size } = mediaHub.streamVideoPath(id, hubEnv(), roots());
        const range = req.headers.range;
        if (range) {
          const rm = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
          if (!rm) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return true; }
          const start = rm[1] ? Number(rm[1]) : Math.max(0, size - Number(rm[2] || 0));
          const end = rm[2] ? Math.min(size - 1, Number(rm[2])) : Math.min(size - 1, start + 4 * 1024 * 1024 - 1);
          if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return true; }
          res.writeHead(206, {
            'content-type': mime,
            'content-range': `bytes ${start}-${end}/${size}`,
            'accept-ranges': 'bytes',
            'content-length': end - start + 1,
            'cache-control': 'private, max-age=120',
          });
          fs.createReadStream(file, { start, end }).pipe(res);
          return true;
        }
        res.writeHead(200, { 'content-type': mime, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=120' });
        fs.createReadStream(file).pipe(res);
        return true;
      }
      if (action === 'open-folder') {
        if (m !== 'POST') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'POST' });
        if (!sameOrigin(req)) return sendJson(res, 403, { error: '不接受其他网站发起的操作' });
        return sendJson(res, 200, mediaHub.openFolder(id, { env: hubEnv(), roots: roots() }));
      }
      return sendJson(res, 405, { error: '请求方法不支持' });
    } catch (e) { return fail(res, e, '读取素材失败'); }
  }
  mm = p.match(/^\/api\/media-hub\/library\/([A-Za-z0-9_-]+)\/status$/);
  if (mm) {
    if (m !== 'PATCH') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'PATCH' });
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, mediaHub.setLibraryStatus(mm[1], body, hubEnv())); } catch (e) { return fail(res, e, '更新状态失败'); }
  }
  if (p === '/api/media-hub/ideas' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, mediaHub.createIdea(body, hubEnv())); } catch (e) { return fail(res, e, '保存灵感失败'); }
  }
  mm = p.match(/^\/api\/media-hub\/ideas\/([A-Za-z0-9_-]+)\/(pick|drop)$/);
  if (mm) {
    if (m !== 'POST') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'POST' });
    const body = await readBody(req, res, 8192); if (!body) return;
    try { return sendJson(res, 200, mm[2] === 'pick' ? mediaHub.pickIdea(mm[1], hubEnv()) : mediaHub.dropIdea(mm[1], body, hubEnv())); } catch (e) { return fail(res, e, '更新灵感失败'); }
  }
  mm = p.match(/^\/api\/media-hub\/queue\/([A-Za-z0-9_-]+)\/done$/);
  if (mm) {
    if (m !== 'POST') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'POST' });
    const body = await readBody(req, res, 8192); if (!body) return;
    try { return sendJson(res, 200, mediaHub.doneQueue(mm[1], body, hubEnv())); } catch (e) { return fail(res, e, '更新排队失败'); }
  }
  if (p === '/api/media-hub/mops-action' && m === 'POST') {
    const body = await readBody(req, res, 8192); if (!body) return;
    if (!mediaHub.ALLOWED_ACTION_KEYS.includes(body.action)) return sendJson(res, 400, { error: '不支持的动作' });
    try { return sendJson(res, 200, await mediaHub.runMops(body.action, { env: hubEnv() })); } catch (e) { return fail(res, e, 'mops 执行失败'); }
  }

  // ---------------------------------------------------------------- 日历 / 节气（REQ-02）
  if (p === '/api/calendar-events' && m === 'GET') {
    const now = process.env.MAITIAN_NOW ? Date.parse(process.env.MAITIAN_NOW) : Date.now();
    try { return sendJson(res, 200, getCalendarEvents(q.start, q.end, { now })); } catch (e) { return fail(res, e, '日期不对'); }
  }

  // ---------------------------------------------------------------- 平台规则与预检（REQ-03）
  if (p === '/api/tools/platform-rules' && m === 'GET') {
    const platforms = Object.values(PLATFORM_RULES).map(r => Object.fromEntries(RULE_ORDER.map(k => [k, r[k]])));
    return sendJson(res, 200, { count: platforms.length, order: RULE_ORDER, platforms, presets: PRESETS, gravities: GRAVITIES });
  }
  if (p === '/api/tools/preflight-text' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    return sendJson(res, 200, preflightCopy(body));
  }
  if (p === '/api/tools/prompt-limits' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    const action = body.action === 'strip' ? 'strip' : 'inject';
    const prompt = action === 'strip' ? stripPromptLimits(body.prompt) : injectPromptLimits(body.prompt, body.platforms || []);
    return sendJson(res, 200, { action, prompt, platforms: body.platforms || [], limits: calcEffectiveLimitsDetailed(body.platforms || []).limits });
  }
  if (p === '/api/tools/clean-subtitle' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    return sendJson(res, 200, { text: cleanChineseSubtitle(body.text ?? '') });
  }
  if (p === '/api/tools/topics' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    return sendJson(res, 200, { topics: parseTopicsFromBody(body.body), body: stripTopicsFromBody(body.body) });
  }
  if (p === '/api/tools/compatibility' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    return sendJson(res, 200, getCompatiblePlatforms(body));
  }
  if (p === '/api/tools/platform-names' && m === 'GET') return sendJson(res, 200, Object.fromEntries(Object.keys(PLATFORM_RULES).map(id => [id, platformName(id)])));

  // ---------------------------------------------------------------- 风格记忆 / 双轨提示词（REQ-04）
  if (p === '/api/tools/memories' && m === 'GET') return sendJson(res, 200, studio.listMemories());
  if (p === '/api/tools/memories' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, studio.createMemory(body)); } catch (e) { return fail(res, e, '保存记忆失败'); }
  }
  mm = p.match(/^\/api\/tools\/memories\/(\d+)$/);
  if (mm) {
    if (m === 'PATCH') { const body = await readBody(req, res); if (!body) return; try { return sendJson(res, 200, studio.updateMemory(mm[1], body)); } catch (e) { return fail(res, e, '更新记忆失败'); } }
    if (m === 'DELETE') {
      if (!sameOrigin(req)) return sendJson(res, 403, { error: '不接受其他网站发起的操作' });
      try { return sendJson(res, 200, studio.deleteMemory(mm[1])); } catch (e) { return fail(res, e, '删除记忆失败'); }
    }
    return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'PATCH, DELETE' });
  }
  if (p === '/api/tools/memories/distill' && m === 'POST') {
    if (!(await readBody(req, res, 8192))) return;
    try { return sendJson(res, 200, studio.distillMemories()); } catch (e) { return fail(res, e, '蒸馏失败'); }
  }
  if (p === '/api/tools/dual-track-prompt' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, studio.buildDualTrackPrompt(body)); } catch (e) { return fail(res, e, '生成提示词失败'); }
  }

  // ---------------------------------------------------------------- 封面像素预检（REQ-05）
  if (p === '/api/tools/image-preflight' && m === 'POST') {
    const body = await readBody(req, res, 16 * 1024 * 1024); if (!body) return;
    try { return sendJson(res, 200, await preflight(body, { dataDir: DATA_DIR(), roots: roots(), env: process.env })); } catch (e) { return fail(res, e, '封面预检失败'); }
  }
  if (p === '/api/tools/image-preflight/file' && m === 'GET') {
    try {
      const { file, mime } = resolveOutput(DATA_DIR(), q.name);
      const extra = { 'cache-control': 'max-age=300' };
      if (q.download) extra['content-disposition'] = `attachment; filename="${q.name}"`;
      return send(res, 200, fs.readFileSync(file), mime, extra);
    } catch (e) { return fail(res, e, '文件不合法'); }
  }
  if (p === '/api/tools/image-preflight/history' && m === 'GET') return sendJson(res, 200, { ...preflightHistory(DATA_DIR()), dir: 'data/preflight' });

  // ---------------------------------------------------------------- 短链解析（REQ-06）
  if (p === '/api/tools/resolve-links' && m === 'POST') {
    const body = await readBody(req, res, 64 * 1024); if (!body) return;
    try { return sendJson(res, 200, await resolveLinks(body, { followRedirects: body.followRedirects !== false })); } catch (e) { return fail(res, e, '解析失败'); }
  }

  // ---------------------------------------------------------------- Prompt 规范库（REQ-07）
  if (p === '/api/tools/prompts' && m === 'GET') return sendJson(res, 200, studio.listPrompts(q.q || ''));
  mm = p.match(/^\/api\/tools\/prompts\/(.+)$/);
  if (mm) {
    if (m !== 'GET') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'GET' });
    try { return sendJson(res, 200, studio.getPrompt(decodeURIComponent(mm[1]))); } catch (e) { return fail(res, e, '没有这份规范'); }
  }

  // ---------------------------------------------------------------- 互动巡检（REQ-08）
  if (p === '/api/engage/overview' && m === 'GET') return sendJson(res, 200, studio.listEngage(q));
  if (p === '/api/engage/targets' && m === 'POST') {
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, studio.addEngageTarget(body)); } catch (e) { return fail(res, e, '登记作品失败'); }
  }
  mm = p.match(/^\/api\/engage\/targets\/([A-Za-z0-9_-]+)$/);
  if (mm && m === 'DELETE') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '不接受其他网站发起的操作' });
    try { return sendJson(res, 200, studio.removeEngageTarget(mm[1])); } catch (e) { return fail(res, e, '删除失败'); }
  }
  if (p === '/api/engage/comments' && m === 'POST') {
    const body = await readBody(req, res, 1024 * 1024); if (!body) return;
    try { return sendJson(res, 200, studio.addEngageComments(body)); } catch (e) { return fail(res, e, '导入评论失败'); }
  }
  mm = p.match(/^\/api\/engage\/comments\/([A-Za-z0-9_-]+)$/);
  if (mm) {
    if (m !== 'PATCH') return sendJson(res, 405, { error: '请求方法不支持' }, { allow: 'PATCH' });
    const body = await readBody(req, res); if (!body) return;
    try { return sendJson(res, 200, studio.updateEngageComment(mm[1], body)); } catch (e) { return fail(res, e, '更新评论失败'); }
  }
  if (p === '/api/engage/protocol' && m === 'GET') return sendJson(res, 200, studio.getEngageProtocol());
  if (p === '/api/engage/platforms' && m === 'GET') return sendJson(res, 200, { platforms: Object.entries(NAMES).map(([id, name]) => ({ id, name })) });

  return false;
}

export async function handleWorkbench(req, res, u) {
  const hit = await workbench(req, res, u);
  return hit !== false;
}
