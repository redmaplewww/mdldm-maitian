// 本地文件访问的路径闸门：预览、缩略图、打开文件夹、封面预检共用。
// 只放行「写全的绝对路径 + 落在 allowlist 根目录下 + 真实存在」，其余一律拒绝。
import path from 'node:path';
import fs from 'node:fs';

export function isUnder(root, file) {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 拿掉首尾引号，Windows 下允许 / 分隔。 */
export function normLocalPath(raw) {
  return String(raw ?? '').trim().replace(/^["']|["']$/g, '');
}

export function isAbsoluteLocal(p) {
  const text = normLocalPath(p);
  if (!text || text.includes('\0')) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return false;             // URL / file:// 不是本地路径
  if (text.split(/[\\/]+/).includes('..')) return false;               // 不许 ..
  if (/^[A-Za-z]:[\\/]/.test(text)) return true;                      // C:\… C:/…
  if (/^\\\\[^\\]+\\/.test(text)) return true;                        // \\server\share
  return /^\//.test(text);                                             // /Users/…（macOS）
}

export function isAllowedPath(raw, roots) {
  if (!isAbsoluteLocal(raw)) return false;
  const abs = path.resolve(normLocalPath(raw));
  if (!roots.some(r => isUnder(r, abs))) return false;
  try { return fs.statSync(abs).isFile() || fs.statSync(abs).isDirectory(); } catch { return false; }
}
