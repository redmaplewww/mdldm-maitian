// 素材投递库：直接读写 media-ops 的 media_hub.db（ideas / queue_items / library_items / raw_signals）。
// 默认路径 C:\Users\zzg\.agents\assets\redmaple\media_hub.db，可用 MOPS_DB_PATH 或 config.mediaHubDb 覆盖。
// 所有写操作都走这里的函数，网页只负责鉴权与转发；读文件（预览、缩略图、打开文件夹）一律走 allowlist。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fixText } from './media-hub-text.mjs';
import { isAbsoluteLocal, isAllowedPath, isUnder, normLocalPath } from './local-path.mjs';

const execFileAsync = promisify(execFile);

export const DEFAULT_MEDIA_HUB_DB = path.join(os.homedir(), '.agents', 'assets', 'media_hub.db');
export const DEFAULT_ALLOW_ROOTS = [path.join(os.homedir(), '.agents', 'assets') + path.sep];
// 网页上「扫描同步 / 发现候选 / 排队」只允许跑这几条 mops 子命令，不接受任意参数。
export const MOPS_ACTIONS = {
  'discover-scan': ['discover', 'scan', '--json'],
  'discover-digest': ['discover', 'digest', '--json'],
  'library-scan': ['library', 'scan', '--json'],
  'queue-plan': ['queue', 'plan', '--json'],
  'queue-run-due': ['queue', 'run-due', '--json'],
};
export const ALLOWED_KINDS = ['article', 'xhs_pack', 'video', 'raw_material', 'cover', 'outline'];
export const ALLOWED_PLATFORMS = ['zhihu', 'wechat', 'xhs', 'bilibili', 'douyin', 'zsxq', 'multi'];
export const ALLOWED_STATUSES = ['published', 'draft_pushed', 'unpublished'];
export const ALLOWED_ORIGINS = ['hook_auto', 'scan_import', 'manual', 'online_sync'];
export const STATUS_RANK = { unpublished: 0, draft_pushed: 1, published: 2 };
const PLATFORM_ALIASES = { xiaohongshu: 'xhs', wechat_mp: 'wechat', mp: 'wechat', bili: 'bilibili', dy: 'douyin', 抖音: 'douyin', 星球: 'zsxq', 小红书: 'xhs', 知乎: 'zhihu', 公众号: 'wechat', '视频号': 'channels' };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS raw_signals(id TEXT PRIMARY KEY, source_type TEXT, project TEXT, title TEXT, summary TEXT, evidence_paths_json TEXT, dedupe_key TEXT UNIQUE, seen_at TEXT, consumed INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS ideas(id TEXT PRIMARY KEY, origin TEXT, title TEXT, raw_text TEXT, angle TEXT, platforms TEXT, recommended_theme TEXT, project_tag TEXT, evidence_paths_json TEXT, tags_json TEXT, kb_ref TEXT, score REAL DEFAULT 0, status TEXT DEFAULT 'new', drop_reason TEXT DEFAULT '', created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS queue_items(id TEXT PRIMARY KEY, idea_id TEXT, platform TEXT, title TEXT, md_path TEXT, html_path TEXT, cover_path TEXT, pack_dir TEXT, digest TEXT, gate_passed INTEGER DEFAULT 0, priority INTEGER DEFAULT 50, scheduled_at TEXT, status TEXT DEFAULT 'ready', external_url TEXT DEFAULT '', last_error TEXT DEFAULT '', created_at TEXT, updated_at TEXT, published_at TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS scan_cursors(source_key TEXT PRIMARY KEY, last_cursor TEXT, last_run_at TEXT);
CREATE TABLE IF NOT EXISTS library_items(id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, title TEXT NOT NULL, content_kind TEXT NOT NULL DEFAULT 'article', platform TEXT NOT NULL DEFAULT 'multi', publish_status TEXT NOT NULL DEFAULT 'unpublished', source_origin TEXT NOT NULL DEFAULT 'scan_import', source_skill TEXT DEFAULT '', primary_path TEXT DEFAULT '', cover_path TEXT DEFAULT '', extra_paths_json TEXT DEFAULT '[]', external_url TEXT DEFAULT '', summary TEXT DEFAULT '', project_tag TEXT DEFAULT '', tags_json TEXT DEFAULT '[]', idea_id TEXT DEFAULT '', queue_item_id TEXT DEFAULT '', content_date TEXT DEFAULT '', created_at TEXT, updated_at TEXT, published_at TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(status);
CREATE INDEX IF NOT EXISTS idx_queue_status ON queue_items(status);
CREATE INDEX IF NOT EXISTS idx_queue_platform ON queue_items(platform);
CREATE INDEX IF NOT EXISTS idx_raw_consumed ON raw_signals(consumed);
CREATE INDEX IF NOT EXISTS idx_library_publish_status ON library_items(publish_status);
CREATE INDEX IF NOT EXISTS idx_library_platform ON library_items(platform);
CREATE INDEX IF NOT EXISTS idx_library_content_kind ON library_items(content_kind);
CREATE INDEX IF NOT EXISTS idx_library_fingerprint ON library_items(fingerprint);
`;

const httpError = (status, message) => Object.assign(new Error(message), { status });
// ---------------------------------------------------------------- 时区与 ID
const CN_TZ = '+08:00';
const cnParts = (d = new Date()) => {
  const t = new Date(d.getTime() + 8 * 3600e3);
  return { day: t.toISOString().slice(0, 10), stamp: t.toISOString().slice(0, 19).replace('T', ' ') + CN_TZ, compact: t.toISOString().slice(0, 10).replace(/-/g, '') };
};
export const nowCN = () => cnParts().stamp;
export const todayCN = () => cnParts().day;

const ID_TABLE = { IDEA: 'ideas', LIB: 'library_items', Q: 'queue_items' };
/** IDEA-20261207-003 这种按天递增的可读 ID（UTC+8） */
export function nextId(conn, prefix, date = new Date()) {
  const table = ID_TABLE[prefix];
  if (!table) throw httpError(500, `unknown id prefix: ${prefix}`);
  const like = `${prefix}-${cnParts(date).compact}-%`;
  const row = conn.prepare(`SELECT id FROM ${table} WHERE id LIKE ? ORDER BY LENGTH(id) DESC, id DESC LIMIT 1`).get(like);
  let seq = 1;
  if (row) { const n = Number(String(row.id).split('-').at(-1)); seq = Number.isFinite(n) ? n + 1 : 1; }
  return `${prefix}-${cnParts(date).compact}-${String(seq).padStart(3, '0')}`;
}

// ---------------------------------------------------------------- 打开数据库
export function mediaHubDbPath(env = process.env) {
  const raw = String(env.MOPS_DB_PATH || '').trim();
  return raw || DEFAULT_MEDIA_HUB_DB;
}

function resolveDbFile(env = process.env) {
  const file = mediaHubDbPath(env);
  const explicit = !!String(env.MOPS_DB_PATH || '').trim();
  // 默认路径不存在（隔离测试、换机器）时不建库，返回 available:false
  if (!explicit && !fs.existsSync(file)) return null;
  if (explicit) fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

/** 打开（必要时按 media_hub_db.py 初始化 5 张表）。打不开就返回 null，不让网页崩。 */
export function openMediaHub(env = process.env) {
  const file = resolveDbFile(env);
  if (!file) return null;
  try {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    db.exec(SCHEMA);
    return db;
  } catch { return null; }
}

/** 每个请求开一次库，用完就关（WAL 之下并发读没问题）。 */
function session(fn, env = process.env) {
  const db = openMediaHub(env);
  if (!db) return { available: false, dbPath: mediaHubDbPath(env) };
  try { return { available: true, dbPath: mediaHubDbPath(env), ...fn(db) }; }
  finally { try { db.close(); } catch {} }
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const parseList = (v) => { if (Array.isArray(v)) return v; try { const j = JSON.parse(v || '[]'); return Array.isArray(j) ? j : []; } catch { return []; } };
const asList = (v) => Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : typeof v === 'string' ? v.split(/[,，、\n]+/).map(x => x.trim()).filter(Boolean) : [];
const oneOf = (v, allowed, fallback) => { const s = String(v ?? '').trim().toLowerCase(); return allowed.includes(s) ? s : fallback; };

function ideaRow(r) {
  return { ...r, title: fixText(r.title), raw_text: fixText(r.raw_text), angle: fixText(r.angle), project_tag: fixText(r.project_tag),
    platforms: String(r.platforms || '').split(/[,，、\s]+/).filter(Boolean), evidence_paths: parseList(r.evidence_paths_json), tags: parseList(r.tags_json), score: num(r.score) };
}
function libraryRow(r, dataDir = '') {
  const row = { ...r, title: fixText(r.title), summary: fixText(r.summary), project_tag: fixText(r.project_tag), extra_paths: parseList(r.extra_paths_json), tags: parseList(r.tags_json) };
  row.isVideo = row.content_kind === 'video' || VIDEO_EXT.has(path.extname(row.primary_path || '').toLowerCase());
  row.folderHint = folderHintOf(row.primary_path);
  if (row.isVideo && dataDir) {
    const cached = readCachedVideoMeta(row.id, dataDir);
    if (cached) row.videoMeta = cached;
  }
  return row;
}
function queueRow(r) { return { ...r, title: fixText(r.title), gate_passed: !!r.gate_passed }; }

export function libraryStats(db) {
  const by = (col) => Object.fromEntries(db.prepare(`SELECT ${col} AS k, COUNT(*) AS n FROM library_items GROUP BY ${col}`).all().map(r => [r.k || '', num(r.n)]));
  const status = by('publish_status');
  return { total: Object.values(status).reduce((a, b) => a + b, 0), published: status.published || 0, draft_pushed: status.draft_pushed || 0,
    unpublished: status.unpublished || 0, unpublished_local: status.unpublished || 0, unpublished_total: (status.unpublished || 0) + (status.draft_pushed || 0),
    by_kind: by('content_kind'), by_platform: by('platform'), by_origin: by('source_origin') };
}

// ---------------------------------------------------------------- 概览
export function summary(env = process.env) {
  return session(db => {
    const c = (sql, ...p) => num(db.prepare(sql).get(...p)?.n);
    const status = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM ideas GROUP BY status').all().map(r => [r.status, num(r.n)]));
    const lib = libraryStats(db);
    return {
      kpis: { ideasTotal: c('SELECT COUNT(*) n FROM ideas'), harvestCount: c("SELECT COUNT(*) n FROM ideas WHERE origin='harvest'"), ideasNew: status.new || 0, selectedIdeas: status.selected || 0,
        queueReady: c("SELECT COUNT(*) n FROM queue_items WHERE status='ready'"), queueScheduled: c("SELECT COUNT(*) n FROM queue_items WHERE status='scheduled'"), queuePublished: c("SELECT COUNT(*) n FROM queue_items WHERE status='published'"),
        libraryTotal: lib.total, libraryUnpublished: lib.unpublished_total, libraryUnpublishedLocal: lib.unpublished_local, libraryDraftPushed: lib.draft_pushed, libraryPublished: lib.published,
        videoTotal: lib.by_kind?.video || 0, videoUnpublished: c("SELECT COUNT(*) n FROM library_items WHERE content_kind='video' AND publish_status IN ('unpublished','draft_pushed')"),
        rawSignals: c('SELECT COUNT(*) n FROM raw_signals') },
      ideas: db.prepare('SELECT * FROM ideas ORDER BY created_at DESC, id DESC LIMIT 80').all().map(ideaRow),
      queue: db.prepare('SELECT * FROM queue_items ORDER BY COALESCE(NULLIF(scheduled_at,\'\'), created_at) ASC, id ASC LIMIT 80').all().map(queueRow),
      libraryStats: lib,
    };
  }, env);
}

// ---------------------------------------------------------------- 素材库
const BUCKET_SQL = { all: '', published: "publish_status='published'", unpublished: "publish_status IN ('unpublished','draft_pushed')", unpublished_local: "publish_status='unpublished'", draft_pushed: "publish_status='draft_pushed'" };

export function listLibrary({ bucket = 'all', status = '', platform = '', kind = '', exclude_kind = '', origin = '', q = '', limit = 100 } = {}, env = process.env, dataDir = '') {
  return session(db => {
    const where = [], params = [];
    const b = BUCKET_SQL[String(bucket || 'all').toLowerCase()] ?? BUCKET_SQL.all;
    if (b) where.push(b);
    if (status) { where.push('publish_status=?'); params.push(String(status)); }
    if (platform) { where.push('platform=?'); params.push(String(platform)); }
    if (kind) { where.push('content_kind=?'); params.push(String(kind)); }
    if (exclude_kind) { where.push('content_kind!=?'); params.push(String(exclude_kind)); }
    if (origin) { where.push('source_origin=?'); params.push(String(origin)); }
    const keyword = String(q || '').trim();
    if (keyword) { const like = `%${keyword}%`; where.push('(title LIKE ? OR summary LIKE ? OR primary_path LIKE ? OR external_url LIKE ? OR project_tag LIKE ?)'); params.push(like, like, like, like, like); }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = num(db.prepare(`SELECT COUNT(*) n FROM library_items${clause}`).get(...params).n);
    const n = Math.min(500, Math.max(1, Number(limit) || 100));
    const items = db.prepare(`SELECT * FROM library_items${clause} ORDER BY COALESCE(NULLIF(content_date,''), created_at) DESC, updated_at DESC, id DESC LIMIT ?`).all(...params, n).map(r => libraryRow(r, dataDir));
    return { items, total, stats: libraryStats(db) };
  }, env);
}

/** 指纹：本地路径优先（小写、统一斜杠），否则 url:<平台>:<链接>，再否则 key:<标题> —— 与 library_manager.py 一致。 */
export function fingerprintOf({ primary_path = '', external_url = '', platform = 'multi', fallback_key = '' } = {}) {
  const p = String(primary_path || '').trim().replace(/^["']|["']$/g, '');
  if (p) return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
  if (external_url) return `url:${String(platform || 'multi').toLowerCase()}:${String(external_url).trim()}`;
  const key = String(fallback_key || '').trim();
  if (!key) throw httpError(400, '缺少 primary_path 或 external_url，无法生成去重指纹');
  return 'key:' + key.replace(/\s+/g, ' ').toLowerCase();
}

export function sha256Fingerprint(text) { return crypto.createHash('sha256').update(String(text)).digest('hex'); }

const getItem = (db, id) => { const r = db.prepare('SELECT * FROM library_items WHERE id=?').get(id); return r ? libraryRow(r) : null; };
export const getLibraryItem = (id, env = process.env) => session(db => ({ item: getItem(db, id) }), env);

/**
 * 手动入库 / 按指纹 upsert。状态只升不降：published > draft_pushed > unpublished。
 * 没给指纹时用 primary_path → external_url → 标题 的哈希生成，保证同一条素材重复提交只更新一行。
 */
export function upsertLibrary(input = {}, env = process.env, config = {}) {
  return session(db => {
    const title = String(input.title || '').trim();
    const kind = oneOf(input.content_kind, ALLOWED_KINDS, 'article');
    const platform = oneOf(input.platform, ALLOWED_PLATFORMS, 'multi');
    const status = oneOf(input.publish_status, ALLOWED_STATUSES, 'unpublished');
    const origin = oneOf(input.source_origin || input.origin, ALLOWED_ORIGINS, 'manual');
    const primary = String(input.primary_path || '').trim(), cover = String(input.cover_path || '').trim(), url = String(input.external_url || '').trim();
    if (!title && !primary) throw httpError(400, '请填写标题或素材文件路径');
    // 指向本机文件时必须在 allowlist 内：不让网页登记 C:\Windows 这类路径
    const roots = allowRoots(env, config);
    for (const [field, value] of [['primary_path', primary], ['cover_path', cover], ...asList(input.extra_paths).map(x => ['extra_paths', x])]) {
      if (!value) continue;
      if (!isAbsoluteLocal(value)) throw httpError(400, `${field} 要写完整路径`);
      if (!isAllowedPath(value, roots)) throw httpError(403, `${field} 不在允许访问的目录里：${value}`);
    }
    const explicit = String(input.fingerprint || '').trim();
    const fp = explicit || (primary || url ? fingerprintOf({ primary_path: primary, external_url: url, platform, fallback_key: title }) : 'sha256:' + sha256Fingerprint(title));
    const extra = asList(input.extra_paths), tags = asList(input.tags);
    const stamp = nowCN();
    const existing = db.prepare('SELECT * FROM library_items WHERE fingerprint=?').get(fp);
    let finalStatus = status, finalUrl = url, finalPubAt = '';
    if (existing) {
      const oldRank = STATUS_RANK[existing.publish_status] ?? 0, newRank = STATUS_RANK[status] ?? 0;
      if (oldRank > newRank) { finalStatus = existing.publish_status; finalUrl = existing.external_url || ''; finalPubAt = existing.published_at || ''; }
      else { finalStatus = status; finalUrl = url || existing.external_url || ''; finalPubAt = status === 'published' ? (String(input.published_at || '') || existing.published_at || stamp) : ''; }
    } else finalPubAt = status === 'published' ? (String(input.published_at || '') || stamp) : '';
    if (existing) {
      db.prepare(`UPDATE library_items SET title=?, content_kind=?, platform=?, publish_status=?, source_origin=?, primary_path=?, cover_path=?, extra_paths_json=?, external_url=?, summary=?, project_tag=?, tags_json=?, updated_at=?, published_at=? WHERE id=?`)
        .run(title || existing.title, kind, platform, finalStatus, origin, primary || existing.primary_path || '', cover || existing.cover_path || '',
          extra.length ? JSON.stringify(extra) : existing.extra_paths_json || '[]', finalUrl, String(input.summary || '') || existing.summary || '', String(input.project_tag || '') || existing.project_tag || '',
          tags.length ? JSON.stringify(tags) : existing.tags_json || '[]', stamp, finalPubAt, existing.id);
      return { action: 'updated', id: existing.id, fingerprint: fp, publish_status: finalStatus, item: getItem(db, existing.id) };
    }
    const id = nextId(db, 'LIB');
    db.prepare(`INSERT INTO library_items(id, fingerprint, title, content_kind, platform, publish_status, source_origin, source_skill, primary_path, cover_path, extra_paths_json, external_url, summary, project_tag, tags_json, idea_id, queue_item_id, content_date, created_at, updated_at, published_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, fp, title || path.basename(primary), kind, platform, finalStatus, origin, '', primary, cover, JSON.stringify(extra), finalUrl, String(input.summary || ''), String(input.project_tag || ''),
        JSON.stringify(tags), String(input.idea_id || ''), String(input.queue_item_id || ''), String(input.content_date || ''), stamp, stamp, finalPubAt);
    return { action: 'created', id, fingerprint: fp, publish_status: finalStatus, item: getItem(db, id) };
  }, env);
}

export function setLibraryStatus(id, { publish_status, external_url = '', published_at = '' } = {}, env = process.env) {
  return session(db => {
    const row = db.prepare('SELECT * FROM library_items WHERE id=?').get(id);
    if (!row) throw httpError(404, '没有这条素材');
    const status = oneOf(publish_status, ALLOWED_STATUSES, '');
    if (!status) throw httpError(400, 'publish_status 只能是 unpublished / draft_pushed / published');
    const stamp = nowCN();
    const pubAt = status === 'published' ? (String(published_at || '') || row.published_at || stamp) : row.published_at || '';
    db.prepare('UPDATE library_items SET publish_status=?, external_url=?, published_at=?, updated_at=? WHERE id=?').run(status, String(external_url || '') || row.external_url || '', pubAt, stamp, id);
    return { item: getItem(db, id) };
  }, env);
}

// ---------------------------------------------------------------- 路径 allowlist（预览 / 缩略图 / 打开文件夹共用）
export function allowRoots(env = process.env, config = {}) {
  const extra = String(env.MOPS_ALLOW_ROOTS || '').split(/[;,]/).map(x => x.trim()).filter(Boolean);
  const cfgRoots = Array.isArray(config?.mediaHubAllowRoots) ? config.mediaHubAllowRoots.map(x => String(x || '').trim()).filter(Boolean) : [];
  const roots = [...extra, ...cfgRoots, ...DEFAULT_ALLOW_ROOTS, ...(config?.rootPath ? [String(config.rootPath)] : [])];
  return [...new Set(roots.map(r => path.resolve(r)))];
}


const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.json', '.html', '.htm', '.srt', '.csv']);
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp' };
const VIDEO_MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.m4v': 'video/x-m4v' };

function folderHintOf(p) {
  if (!p) return '';
  const parts = String(p).replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  parts.pop(); // drop filename
  const noise = new Set(['out', 'video', 'videos', 'deliverables', 'dist', 'output', 'release_packs', 'workspace', 'data', 'assets', 'materials', 'evidence', '全自动托管商家方案', 'Antigravity', 'Users', 'zzg', '.zcode', '.agents', 'redmaple']);
  const meaningful = parts.filter(seg => !noise.has(seg) && !/^[a-f0-9-]{36}$/i.test(seg) && !/^[A-Za-z]:$/.test(seg));
  return meaningful.slice(-2).join(' / ');
}

function videoThumbDir(dataDir) {
  const dir = path.join(dataDir || path.resolve(process.cwd(), 'data'), 'video-thumbs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeId(id) { return String(id || '').replace(/[^A-Za-z0-9_-]/g, '_'); }

function readCachedVideoMeta(id, dataDir) {
  try {
    const f = path.join(dataDir, 'video-thumbs', `${safeId(id)}.json`);
    if (!fs.existsSync(f)) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return null; }
}

function aspectLabel(w, h) {
  if (!w || !h) return '';
  const r = w / h;
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9 横屏';
  if (Math.abs(r - 16 / 10) < 0.08) return '16:10 横屏';
  if (Math.abs(r - 9 / 16) < 0.08) return '9:16 竖屏';
  if (Math.abs(r - 3 / 4) < 0.08) return '3:4 竖屏';
  if (Math.abs(r - 4 / 3) < 0.08) return '4:3';
  if (Math.abs(r - 1) < 0.06) return '1:1 方形';
  return r > 1 ? '横屏' : '竖屏';
}

export async function probeVideoMeta(file, id, dataDir) {
  const stat = fs.statSync(file);
  const dir = videoThumbDir(dataDir);
  const metaFile = path.join(dir, `${safeId(id)}.json`);
  try {
    if (fs.existsSync(metaFile) && fs.statSync(metaFile).mtimeMs >= stat.mtimeMs) {
      return JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    }
  } catch {}
  const fallback = { durationSec: 0, width: 0, height: 0, fps: 0, codec: '', aspect: '', sizeBytes: stat.size };
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,codec_name,r_frame_rate:format=duration',
      '-of', 'json', file,
    ], { timeout: 10000, windowsHide: true });
    const parsed = JSON.parse(stdout || '{}');
    const st = parsed.streams?.[0] || {};
    const dur = Number(parsed.format?.duration || 0);
    const [fn, fd] = String(st.r_frame_rate || '0/1').split('/').map(Number);
    const fps = fd ? Math.round((fn / fd) * 10) / 10 : 0;
    const width = Number(st.width || 0), height = Number(st.height || 0);
    const meta = { durationSec: Number.isFinite(dur) ? Math.round(dur * 10) / 10 : 0, width, height, fps, codec: st.codec_name || '', aspect: aspectLabel(width, height), sizeBytes: stat.size };
    fs.writeFileSync(metaFile, JSON.stringify(meta), 'utf8');
    return meta;
  } catch {
    return fallback;
  }
}

export async function ensureVideoThumb(file, id, dataDir) {
  const stat = fs.statSync(file);
  const dir = videoThumbDir(dataDir);
  const jpg = path.join(dir, `${safeId(id)}.jpg`);
  if (fs.existsSync(jpg) && fs.statSync(jpg).mtimeMs >= stat.mtimeMs && fs.statSync(jpg).size > 500) return jpg;
  const meta = await probeVideoMeta(file, id, dataDir);
  const seek = meta.durationSec > 4 ? Math.min(Math.max(meta.durationSec * 0.14, 1.8), 10) : (meta.durationSec > 1 ? 0.5 : 0);
  const tryAt = async (ss) => {
    await execFileAsync('ffmpeg', [
      '-y', '-loglevel', 'error', '-ss', ss.toFixed(2), '-i', file,
      '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', jpg,
    ], { timeout: 20000, windowsHide: true });
    return fs.existsSync(jpg) && fs.statSync(jpg).size > 200;
  };
  try {
    if (await tryAt(seek)) return jpg;
  } catch {}
  try {
    if (seek > 0 && await tryAt(0)) return jpg;
  } catch {}
  return '';
}

export async function warmVideoThumbs(env = process.env, roots = allowRoots(env), dataDir = '') {
  const res = listLibrary({ kind: 'video', limit: 200 }, env, dataDir);
  if (!res.available) return { ok: false, processed: 0, total: 0 };
  let processed = 0, skipped = 0, failed = 0;
  for (const it of res.items) {
    if (!it.primary_path || !fs.existsSync(it.primary_path) || !isAllowedPath(it.primary_path, roots)) { skipped++; continue; }
    try {
      await probeVideoMeta(it.primary_path, it.id, dataDir);
      if (!it.cover_path || !fs.existsSync(it.cover_path)) {
        const out = await ensureVideoThumb(it.primary_path, it.id, dataDir);
        if (out) processed++; else failed++;
      } else { skipped++; }
    } catch { failed++; }
  }
  return { ok: true, total: res.items.length, processed, skipped, failed };
}

function readTextPreview(file) {
  const ext = path.extname(file).toLowerCase();
  const raw = fs.readFileSync(file);
  const head = raw.subarray(0, 64 * 1024);
  let text = head.toString('utf8');
  if (ext === '.html' || ext === '.htm') text = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ');
  return text;
}

function discoverSiblingText(primaryPath, roots) {
  if (!primaryPath) return null;
  const dir = path.dirname(primaryPath);
  const parent = path.dirname(dir);
  const stem = path.basename(primaryPath, path.extname(primaryPath)).split('_')[0];
  const dirs = [dir];
  if (['out', 'video', 'videos', 'deliverables'].includes(path.basename(dir).toLowerCase())) dirs.push(parent);
  const preferred = ['发布操作单.md', 'metadata.json', 'meta.json', 'README.md', 'material.md', 'script.md'];
  for (const d of dirs) {
    if (!fs.existsSync(d) || !isAllowedPath(d, roots)) continue;
    let entries = [];
    try { entries = fs.readdirSync(d); } catch { continue; }
    for (const name of preferred) {
      if (entries.includes(name)) return path.join(d, name);
    }
    const matched = entries.find(n => TEXT_EXT.has(path.extname(n).toLowerCase()) && stem.length >= 4 && n.toLowerCase().includes(stem.toLowerCase()));
    if (matched) return path.join(d, matched);
  }
  return null;
}

export function previewLibrary(id, env = process.env, roots = allowRoots(env), dataDir = '') {
  return session(db => {
    const item = getItem(db, id);
    if (!item) throw httpError(404, '没有这条素材');
    item.folderHint = folderHintOf(item.primary_path);
    const files = [];
    const record = (p, role) => {
      if (!p) return;
      const exists = fs.existsSync(p);
      const stat = exists ? fs.statSync(p) : null;
      const ext = path.extname(p).toLowerCase();
      files.push({ path: p, role, name: path.basename(p), exists, isImage: IMAGE_EXT.has(ext), isVideo: VIDEO_EXT.has(ext), isText: TEXT_EXT.has(ext), ext, size: stat?.isFile() ? stat.size : 0 });
    };
    record(item.primary_path, 'primary');
    item.extra_paths.forEach(p => record(p, 'extra'));
    if (item.cover_path && item.cover_path !== item.primary_path) record(item.cover_path, 'cover');
    const idxOf = new Map(); let seq = 0;
    for (const f of files) if (f.role === 'primary' || f.role === 'extra') idxOf.set(f, seq++);
    const assets = files.filter(f => f.isImage || f.isText || f.isVideo).map(f => ({ path: f.path, name: f.name, exists: f.exists, isImage: f.isImage, isVideo: f.isVideo, ext: f.ext, size: f.size, role: f.role, idx: idxOf.has(f) ? idxOf.get(f) : null }));
    let textPreview = '', truncated = false, textSourceName = '';
    const primaryFile = files[0];
    if (item.primary_path && primaryFile?.exists && primaryFile?.isText) {
      const raw = readTextPreview(item.primary_path);
      truncated = raw.length > 32768;
      textPreview = raw.slice(0, 32768);
      textSourceName = primaryFile.name;
    } else {
      const extraText = files.find(f => f.role === 'extra' && f.exists && f.isText && isAllowedPath(f.path, roots));
      const sibling = extraText ? extraText.path : discoverSiblingText(item.primary_path, roots);
      if (sibling && fs.existsSync(sibling) && isAllowedPath(sibling, roots)) {
        try {
          const raw = readTextPreview(sibling);
          truncated = raw.length > 32768;
          textPreview = raw.slice(0, 32768);
          textSourceName = path.basename(sibling);
        } catch {}
      }
    }
    let video = null;
    const vidFile = files.find(f => f.isVideo && f.exists && isAllowedPath(f.path, roots));
    if (vidFile) {
      video = {
        exists: true,
        name: vidFile.name,
        size: vidFile.size,
        ext: vidFile.ext,
        streamUrl: `/api/media-hub/library/${encodeURIComponent(item.id)}/stream`,
        posterUrl: `/api/media-hub/library/${encodeURIComponent(item.id)}/thumb`,
        meta: dataDir ? readCachedVideoMeta(item.id, dataDir) : null,
        file: vidFile.path,
      };
    }
    const denied = files.filter(f => f.exists && !isAllowedPath(f.path, roots)).map(f => f.path);
    return { item, textPreview, textSourceName, truncated, assets, video, denied };
  }, env);
}

export function streamVideoPath(id, env = process.env, roots = allowRoots(env)) {
  const { available, item } = getLibraryItem(id, env);
  if (!available || !item) throw httpError(404, '没有这条素材');
  const target = [item.primary_path, ...item.extra_paths].filter(Boolean).find(p => VIDEO_EXT.has(path.extname(p).toLowerCase())) || '';
  if (!target || !fs.existsSync(target)) throw httpError(404, '视频文件不存在');
  if (!isAllowedPath(target, roots)) throw httpError(403, '视频不在允许访问的目录里');
  const ext = path.extname(target).toLowerCase();
  return { file: target, mime: VIDEO_MIME[ext] || 'video/mp4', size: fs.statSync(target).size };
}

/** 缩略图：优先取 cover_path，其次 ?idx=<n> 指向的图片素材；若是视频则返回 videoFile 供异步抽帧。 */
export function thumbPath(id, idx = null, env = process.env, roots = allowRoots(env)) {
  const { available, item } = getLibraryItem(id, env);
  if (!available || !item) throw httpError(404, '没有这条素材');
  let target = '';
  if (idx != null && idx !== '') {
    const list = [item.primary_path, ...item.extra_paths].filter(Boolean);
    target = list[Number(idx)] || '';
  }
  if (!target) target = item.cover_path || '';
  if (!target) { const list = [item.primary_path, ...item.extra_paths].filter(Boolean); target = list.find(p => IMAGE_EXT.has(path.extname(p).toLowerCase()) && !/\.svg$/.test(p)) || ''; }
  if (!target) {
    const vid = [item.primary_path, ...item.extra_paths].filter(Boolean).find(p => VIDEO_EXT.has(path.extname(p).toLowerCase()) && fs.existsSync(p)) || '';
    if (vid) {
      if (!isAllowedPath(vid, roots)) throw httpError(403, '视频不在允许访问的目录里');
      return { videoFile: vid, id: item.id };
    }
    throw httpError(404, '这条素材没有图片');
  }
  if (!isAllowedPath(target, roots)) throw httpError(403, '图片不在允许访问的目录里');
  const ext = path.extname(target).toLowerCase();
  if (!IMAGE_MIME[ext]) throw httpError(415, '不是支持的图片格式');
  return { file: target, mime: IMAGE_MIME[ext] };
}

export function openFolder(id, { env = process.env, roots = allowRoots(env), config = {} } = {}) {
  const { available, item } = getLibraryItem(id, env);
  if (!available || !item) throw httpError(404, '没有这条素材');
  const candidates = [item.primary_path, item.cover_path, ...item.extra_paths].filter(Boolean);
  const hit = candidates.find(p => isAllowedPath(p, roots));
  if (!hit) throw httpError(403, '素材文件不在允许打开的目录里');
  const dir = fs.statSync(hit).isDirectory() ? hit : path.dirname(hit);
  if (env.MAITIAN_NO_OPEN === '1' || config.noOpen) return { ok: true, dir, opened: false };
  if (process.platform !== 'win32') throw httpError(400, '只有 Windows 能打开资源管理器');
  spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
  return { ok: true, dir, opened: true };
}

// ---------------------------------------------------------------- 灵感与投递
function deriveTitle(text, maxLen = 48) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').replace(/^[#>*\-\s]+/, '').trim();
  if (!cleaned) return '未命名灵感';
  const first = cleaned.split(/[。！？!?；;\n]/)[0].trim() || cleaned;
  return [...first].length > maxLen ? [...first].slice(0, maxLen).join('').trim() : first;
}
export function normalizePlatforms(list) {
  const out = [];
  for (const raw of asList(list)) { const k = PLATFORM_ALIASES[String(raw).toLowerCase()] || String(raw).toLowerCase(); if (k && !out.includes(k)) out.push(k); }
  return out;
}

export function createIdea({ title = '', raw_text = '', platforms = [], project_tag = '', angle = '', evidence_paths = [], origin = 'manual', tags = [] } = {}, env = process.env) {
  const text = String(raw_text || title || '').trim();
  if (!text) throw httpError(400, '写一句话再保存');
  return session(db => {
    const plats = normalizePlatforms(platforms.length ? platforms : ['zhihu', 'wechat', 'xhs']);
    const id = nextId(db, 'IDEA'), stamp = nowCN();
    db.prepare(`INSERT INTO ideas(id, origin, title, raw_text, angle, platforms, recommended_theme, project_tag, evidence_paths_json, tags_json, kb_ref, score, status, drop_reason, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, oneOf(origin, ALLOWED_ORIGINS, 'manual'), (String(title || '').trim() || deriveTitle(text)), text, String(angle || ''), plats.join(','), '', String(project_tag || ''),
        JSON.stringify(asList(evidence_paths)), JSON.stringify(asList(tags)), '', 0, 'new', '', stamp, stamp);
    return { id, idea: ideaRow(db.prepare('SELECT * FROM ideas WHERE id=?').get(id)) };
  }, env);
}

const SKILL_CMD = {
  'zhihu+wechat': 'mops dual prep --zhihu <zhihu.md> --wechat <wechat.md>',
  xhs: 'mops xhs render <pack.json> --out <publish_pack_dir>',
  bilibili: 'Read C:/Users/zzg/.agents/skills/cream-mascot-promo/SKILL.md',
  douyin: 'Read C:/Users/zzg/.agents/skills/vertical-project-reel/SKILL.md',
  zsxq: 'smem / 知识星球：按选题写短帖（zsxq）',
};
function skillCmd(plats) {
  if (plats.includes('zhihu') && plats.includes('wechat')) return SKILL_CMD['zhihu+wechat'];
  for (const p of ['xhs', 'douyin', 'bilibili', 'zsxq']) if (plats.includes(p)) return SKILL_CMD[p];
  return SKILL_CMD['zhihu+wechat'];
}

/** 《选题开工卡》：复制给 media-ops / maitian-publish 用 */
export function workBrief(idea) {
  const plats = normalizePlatforms(idea.platforms || []);
  const command = skillCmd(plats);
  const publish = plats.map(p => (['zhihu', 'wechat', 'xhs'].includes(p) ? `mops dual prep` : '')).filter(Boolean)[0] || '';
  const lines = [
    `# 《选题开工卡》${idea.title}`,
    '',
    `- 编号：${idea.id}`,
    `- 选题：${idea.title}`,
    `- 角度：${idea.angle || idea.title}`,
    `- 平台：${plats.join('、') || '（未指定）'}`,
    idea.project_tag ? `- 项目：${idea.project_tag}` : '',
    idea.raw_text && idea.raw_text !== idea.title ? `- 原始灵感：${idea.raw_text}` : '',
    `- 真料路径：${(idea.evidence_paths || []).length ? '\n  - ' + idea.evidence_paths.join('\n  - ') : '（无）'}`,
    '',
    '## 制作命令',
    '```bash',
    command,
    '```',
    '## 发布',
    '```bash',
    'node src/make-publish.mjs 发布素材.md <工程目录>',
    'node src/validate.mjs <工程目录>',
    'node src/hub.mjs plan <工程目录>',
    '```',
    publish ? '' : '',
    '',
    '- 完成后用 `mops queue add` 或麦田「素材投递库 → 成品素材库 → 手动入库」登记。',
  ];
  return lines.filter(x => x !== null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
}

export function pickIdea(id, env = process.env) {
  return session(db => {
    const row = db.prepare('SELECT * FROM ideas WHERE id=?').get(id);
    if (!row) throw httpError(404, '没有这条灵感');
    const idea = ideaRow(row);
    const plats = normalizePlatforms(idea.platforms);
    db.prepare('UPDATE ideas SET status=?, platforms=?, updated_at=? WHERE id=?').run('selected', plats.join(','), nowCN(), id);
    const next = ideaRow(db.prepare('SELECT * FROM ideas WHERE id=?').get(id));
    return { id, status: 'selected', brief: workBrief(next), idea: next };
  }, env);
}

export function dropIdea(id, { reason = '' } = {}, env = process.env) {
  return session(db => {
    if (!db.prepare('SELECT 1 FROM ideas WHERE id=?').get(id)) throw httpError(404, '没有这条灵感');
    db.prepare("UPDATE ideas SET status='dropped', drop_reason=?, updated_at=? WHERE id=?").run(String(reason || ''), nowCN(), id);
    return { id, status: 'dropped', drop_reason: String(reason || ''), idea: ideaRow(db.prepare('SELECT * FROM ideas WHERE id=?').get(id)) };
  }, env);
}

export function doneQueue(id, { external_url = '', published_at = '' } = {}, env = process.env) {
  return session(db => {
    const row = db.prepare('SELECT * FROM queue_items WHERE id=?').get(id);
    if (!row) throw httpError(404, '没有这条排队');
    const stamp = nowCN();
    db.prepare("UPDATE queue_items SET status='published', external_url=?, published_at=?, updated_at=?, last_error='' WHERE id=?").run(String(external_url || ''), String(published_at || '') || stamp, stamp, id);
    if (row.idea_id) {
      const left = num(db.prepare("SELECT COUNT(*) n FROM queue_items WHERE idea_id=? AND id<>? AND status NOT IN ('published','canceled')").get(row.idea_id, id).n);
      if (left === 0) db.prepare("UPDATE ideas SET status='done', updated_at=? WHERE id=?").run(stamp, row.idea_id);
    }
    return { item: queueRow(db.prepare('SELECT * FROM queue_items WHERE id=?').get(id)) };
  }, env);
}

// ---------------------------------------------------------------- mops.py 子命令
export function mopsScriptPath(env = process.env) {
  return String(env.MOPS_PY || '').trim() || 'C:\\Users\\zzg\\.agents\\skills\\media-ops\\scripts\\mops.py';
}

/** 跑一条白名单里的 mops 子命令；超时会被杀掉。 */
export function runMops(action, { env = process.env, timeout = 180000, python = process.env.MOPS_PYTHON || 'python' } = {}) {
  const args = MOPS_ACTIONS[action];
  if (!args) return Promise.reject(httpError(400, `不支持的 mops 动作：${action}`));
  const script = mopsScriptPath(env);
  if (!fs.existsSync(script)) return Promise.reject(httpError(503, `找不到 mops.py：${script}`));
  return new Promise((resolve) => {
    const child = spawn(python, ['-B', script, ...args], { env: { ...env, MOPS_DB_PATH: mediaHubDbPath(env) }, windowsHide: true });
    let stdout = '', stderr = '', timer = setTimeout(() => { try { child.kill(); } catch {} }, timeout);
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-200000); });
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-200000); });
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, code: -1, stdout, stderr: String(e.message) }); });
    child.on('close', code => { clearTimeout(timer); resolve({ ok: code === 0, code, stdout, stderr }); });
  });
}

export const ALLOWED_ACTION_KEYS = Object.keys(MOPS_ACTIONS);
