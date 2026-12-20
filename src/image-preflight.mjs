// 本地像素级封面预检（REQ-05）：零 AI、零网络。
// 收到图片路径或 data URL 后交给 scripts/image_preflight.py（Pillow）裁切 / 加水印 / 压到体积上限，
// 结果落在 <DATA_DIR>/preflight/pf-<时间>-<预设>.<ext>，网页通过带白名单文件名的接口取图。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isAllowedPath } from './local-path.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(DIR, '..');
export const PREFLIGHT_SCRIPT = path.join(ROOT, 'scripts', 'image_preflight.py');
export const PRESETS = { 'xhs-3x4': [1242, 1660], 'bili-16x10': [1146, 717], 'yt-16x9': [1280, 720], 'douyin-9x16': [1080, 1920], 'ig-4x5': [1080, 1350], 'wechat-cover': [900, 383], 'square-1x1': [1080, 1080], original: [0, 0], custom: [0, 0] };
export const GRAVITIES = ['nw', 'n', 'ne', 'w', 'c', 'e', 'sw', 's', 'se'];
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const NAME_RE = /^pf-[a-zA-Z0-9._-]+$/;
const EXT = { jpeg: '.jpg', webp: '.webp', png: '.png' };
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png' };
const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_HISTORY = 60;

export function preflightDir(dataDir) { return path.join(dataDir, 'preflight'); }

function stamp() {
  const d = new Date(Date.now() + 8 * 3600e3);
  return d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/** 严格的输出文件名：pf- 开头、只含字母数字 ._-、不能有 ..，且必须真在 preflight 目录里。 */
export function resolveOutput(dataDir, name) {
  const n = String(name || '');
  if (!NAME_RE.test(n) || n.includes('..')) throw httpError(400, '文件名不合法');
  if (!MIME[path.extname(n).toLowerCase()]) throw httpError(400, '不是预检生成的图片');
  const file = path.join(preflightDir(dataDir), n);
  if (path.dirname(path.resolve(file)) !== path.resolve(preflightDir(dataDir)) || !fs.existsSync(file)) throw httpError(404, '没有这张图');
  return { file, mime: MIME[path.extname(n).toLowerCase()] };
}

function decodeDataUrl(imageBase64) {
  const text = String(imageBase64 || '');
  const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(text) || /^([A-Za-z0-9+/=\s]+)$/.exec(text);
  if (!m) throw httpError(400, '只接受 png / jpeg / webp 的 base64 图片');
  const b64 = (m[2] ?? m[1]).replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw httpError(400, '图片是空的');
  if (buf.length > MAX_UPLOAD_BYTES) throw httpError(413, '图片超过 15MB');
  return buf;
}

function runPython(job, { python = process.env.MOPS_PYTHON || 'python', timeout = 90000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(python, ['-B', PREFLIGHT_SCRIPT], { windowsHide: true });
    let out = '', err = '', timer = setTimeout(() => { try { child.kill(); } catch {} }, timeout);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, error: `无法启动 Python：${e.message}` }); });
    child.on('close', () => {
      clearTimeout(timer);
      const line = out.trim().split('\n').filter(Boolean).at(-1) || '';
      try { resolve(JSON.parse(line)); } catch { resolve({ ok: false, error: err.trim() || 'Python 没有返回结果' }); }
    });
    child.stdin.end(JSON.stringify(job));
  });
}

const num = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const pick = (v, allowed, dflt) => allowed.includes(String(v)) ? String(v) : dflt;

/**
 * 执行一次预检。inputPath 必须是 allowlist 内的本地图片；或者给 imageBase64（data URL）。
 * 返回值带 previewUrl，前端直接 <img src>。
 */
export async function preflight(input = {}, { dataDir, roots, env = process.env, python } = {}) {
  const preset = pick(input.preset, Object.keys(PRESETS), 'xhs-3x4');
  const format = pick(String(input.format || 'jpeg').toLowerCase(), ['jpeg', 'webp', 'png'], 'jpeg');
  let src = '', temp = '';
  if (input.imageBase64) {
    const buf = decodeDataUrl(input.imageBase64);
    fs.mkdirSync(dataDir, { recursive: true });
    temp = path.join(dataDir, `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${format === 'png' ? 'png' : format === 'webp' ? 'webp' : 'jpg'}`);
    fs.writeFileSync(temp, buf);
    src = temp;
  } else {
    src = String(input.inputPath || '').trim();
    if (!src) throw httpError(400, '请给 inputPath 或上传图片');
    if (!isAllowedPath(src, roots)) throw httpError(403, '图片不在允许访问的目录里');
  }
  if (input.watermarkPath && !isAllowedPath(input.watermarkPath, roots)) throw httpError(403, '水印图不在允许访问的目录里');
  const outDir = preflightDir(dataDir);
  fs.mkdirSync(outDir, { recursive: true });
  const name = `pf-${stamp()}-${(input.suffix || preset)}-${Math.random().toString(36).slice(2, 6)}${EXT[format]}`;
  const outputPath = path.join(outDir, name);
  const job = {
    inputPath: src, outputPath, preset, customWidth: num(input.customWidth, 0, 20000, 0), customHeight: num(input.customHeight, 0, 20000, 0),
    watermarkPath: input.watermarkPath ? String(input.watermarkPath) : '', gravity: pick(input.gravity, GRAVITIES, 'se'),
    wmScale: num(input.wmScale, 0.05, 0.5, 0.16), wmOpacity: num(input.wmOpacity, 0.1, 1, 0.85), wmMargin: num(input.wmMargin, 0, 400, 24),
    format, targetMaxBytes: num(input.targetMaxBytes, 0, 200 * 1024 * 1024, 0),
  };
  try {
    const result = await runPython(job, { python });
    if (!result.ok) return { ...result, ok: false };
    return { ...result, preset, name, previewUrl: `/api/tools/image-preflight/file?name=${encodeURIComponent(name)}`, downloadUrl: `/api/tools/image-preflight/file?name=${encodeURIComponent(name)}&download=1` };
  } finally { if (temp) { try { fs.unlinkSync(temp); } catch {} } }
}

/** 最近的产出（按修改时间倒序），供「历史」列表和再次下载。 */
export function history(dataDir, limit = 24) {
  const dir = preflightDir(dataDir);
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => NAME_RE.test(n) && MIME[path.extname(n).toLowerCase()]); } catch { return { items: [] }; }
  const items = names.map(n => { const st = fs.statSync(path.join(dir, n)); return { name: n, bytes: st.size, at: new Date(st.mtimeMs).toISOString(), previewUrl: `/api/tools/image-preflight/file?name=${encodeURIComponent(n)}` }; })
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, Math.min(MAX_HISTORY, Math.max(1, Number(limit) || 24)));
  return { items };
}
