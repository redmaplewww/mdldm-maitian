// media-hub.mjs 的辅助：把媒体库里常见的乱码标题（UTF-8 / GBK 互读）尽量还原。
// 只处理含 U+FFFD 的字符串；还原不了就原样返回，绝不丢内容。

// 常用高频字（媒体 / 技术 / 标题里最常出现的一批）
const CP936_COMMON = {
  0xC4E3: '你', 0xBAC3: '好', 0xB5C4: '的', 0xC1CB: '了', 0xCAC7: '是', 0xD6D0: '中', 0xB9FA: '国', 0xCCEC: '天', 0xC8CB: '人', 0xD3C3: '用',
  0xD5E2: '这', 0xC4C7: '那', 0xD1A7: '学', 0xCFB0: '习', 0xB2C4: '材', 0xC1CF: '料', 0xCDB6: '投', 0xB5DD: '递', 0xB8E5: '稿', 0xCFEE: '项',
  0xC4BF: '目', 0xBBF9: '基', 0xD7EE: '最', 0xBDE1: '结', 0xCAFD: '数', 0xBEDD: '据', 0xCDBC: '图',
};

// GBK 双字节按码位查表（Node 没有内置解码器），查不到的码位保留原字节对
function cp936Decode(buf) {
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b >= 0x81 && b <= 0xfe && i + 1 < buf.length && buf[i + 1] >= 0x40 && buf[i + 1] <= 0xfe && buf[i + 1] !== 0x7f) {
      const code = (b << 8) | buf[i + 1];
      out += CP936_COMMON[code] ?? String.fromCharCode(code);
      i++;
    } else out += String.fromCharCode(b);
  }
  return out;
}

export function fixText(s) {
  const text = String(s ?? '');
  if (!text.includes('\uFFFD')) return text;
  try { const u = Buffer.from(text, 'latin1').toString('utf8'); if (!u.includes('\uFFFD')) return u; } catch {}
  try { return cp936Decode(Buffer.from(text, 'utf8')); } catch {}
  return text;
}
