"""Deterministic local cover/image preflight (no network, no AI).

Reads a JSON job from stdin (or --job <file>), then:
  1. center-crops the source to the preset aspect ratio (or keeps it for `original`),
  2. optionally composites a watermark / logo / QR at a 9-grid anchor with alpha,
  3. shrinks to the preset size with Lanczos,
  4. if targetMaxBytes > 0, binary-searches JPEG/WebP quality (95..25) to fit under it.

Prints one JSON object on stdout: { ok, width, height, originalBytes, outputBytes, quality, format, outputPath }
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from io import BytesIO

try:
    from PIL import Image
except Exception as exc:  # pragma: no cover - Pillow missing is reported as JSON
    print(json.dumps({"ok": False, "error": f"Pillow 不可用：{exc}"}, ensure_ascii=False))
    sys.exit(1)

PRESETS = {
    "xhs-3x4": (1242, 1660),
    "bili-16x10": (1146, 717),
    "yt-16x9": (1280, 720),
    "douyin-9x16": (1080, 1920),
    "ig-4x5": (1080, 1350),
    "wechat-cover": (900, 383),
    "square-1x1": (1080, 1080),
    "original": (0, 0),
}

GRAVITY = {
    "nw": (0.0, 0.0), "n": (0.5, 0.0), "ne": (1.0, 0.0),
    "w": (0.0, 0.5), "c": (0.5, 0.5), "e": (1.0, 0.5),
    "sw": (0.0, 1.0), "s": (0.5, 1.0), "se": (1.0, 1.0),
}


def fail(message: str) -> int:
    print(json.dumps({"ok": False, "error": message}, ensure_ascii=False))
    return 1


def open_rgb(path: str) -> Image.Image:
    im = Image.open(path)
    im.load()
    if im.mode in ("RGBA", "LA", "P"):
        rgba = im.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(bg, rgba).convert("RGB")
    return im.convert("RGB")


def center_cover(im: Image.Image, tw: int, th: int) -> Image.Image:
    if tw <= 0 or th <= 0:
        return im
    sw, sh = im.size
    scale = max(tw / sw, th / sh)
    nw, nh = max(tw, round(sw * scale)), max(th, round(sh * scale))
    resized = im.resize((nw, nh), Image.LANCZOS)
    left, top = (nw - tw) // 2, (nh - th) // 2
    return resized.crop((left, top, left + tw, top + th))


def composite_watermark(im: Image.Image, wm_path: str, gravity: str, scale: float, opacity: float, margin: int) -> Image.Image:
    wm = Image.open(wm_path).convert("RGBA")
    scale = min(0.5, max(0.05, float(scale)))
    target_w = max(1, int(im.width * scale))
    target_h = max(1, round(wm.height * target_w / wm.width))
    wm = wm.resize((target_w, target_h), Image.LANCZOS)
    alpha = wm.getchannel("A").point(lambda a: int(a * min(1.0, max(0.1, float(opacity)))))
    wm.putalpha(alpha)
    fx, fy = GRAVITY.get(gravity, (1.0, 1.0))
    x = int((im.width - wm.width) * fx)
    y = int((im.height - wm.height) * fy)
    x = max(0, min(im.width - wm.width, x + (-margin if fx == 1.0 else margin if fx == 0.0 else 0)))
    y = max(0, min(im.height - wm.height, y + (-margin if fy == 1.0 else margin if fy == 0.0 else 0)))
    out = im.convert("RGBA")
    out.alpha_composite(wm, (x, y))
    return out.convert("RGB")


def encode(im: Image.Image, fmt: str, quality: int) -> bytes:
    buf = BytesIO()
    if fmt == "png":
        im.save(buf, format="PNG", optimize=True)
    elif fmt == "webp":
        im.save(buf, format="WEBP", quality=quality, method=4)
    else:
        im.save(buf, format="JPEG", quality=quality, optimize=True, progressive=True, subsampling=1)
    return buf.getvalue()


def search_quality(im: Image.Image, fmt: str, target: int) -> tuple[bytes, int]:
    """在 95..25 之间二分质量；都不达标时返回体积最小的那一份。"""
    lo, hi = 25, 95
    best, best_q, lowest, lowest_q = None, 95, None, 25
    while lo <= hi:
        q = (lo + hi) // 2
        data = encode(im, fmt, q)
        if lowest is None or len(data) < len(lowest):
            lowest, lowest_q = data, q
        if len(data) <= target:
            best, best_q = data, q
            lo = q + 1
        else:
            hi = q - 1
    if best is not None:
        return best, best_q
    return lowest, lowest_q


def fit_bytes(im: Image.Image, fmt: str, target: int) -> tuple[bytes, int, Image.Image]:
    """targetMaxBytes > 0 时保证输出不超过这个字节数：先降质量，再按 85% 逐步缩图。"""
    if target <= 0:
        return encode(im, fmt, 95), 95, im
    cur, smallest = im, None
    for _ in range(9):
        data, q = search_quality(cur, fmt, target)
        if len(data) <= target:
            return data, q, cur
        if smallest is None or len(data) < len(smallest[0]):
            smallest = (data, q, cur)
        nw, nh = max(64, int(cur.width * 0.85)), max(64, int(cur.height * 0.85))
        if (nw, nh) == cur.size:
            break
        cur = cur.resize((nw, nh), Image.LANCZOS)
    return smallest


def run(job: dict) -> dict:
    src = str(job.get("inputPath") or "").strip()
    dst = str(job.get("outputPath") or "").strip()
    if not src or not os.path.isfile(src):
        return {"ok": False, "error": f"找不到源图片：{src}"}
    if not dst:
        return {"ok": False, "error": "缺少 outputPath"}
    preset = str(job.get("preset") or "original")
    fmt = str(job.get("format") or "jpeg").lower()
    if fmt not in ("jpeg", "webp", "png"):
        fmt = "jpeg"
    if preset == "custom":
        tw, th = int(job.get("customWidth") or 0), int(job.get("customHeight") or 0)
        if tw <= 0 or th <= 0:
            return {"ok": False, "error": "custom 需要 customWidth / customHeight"}
    else:
        tw, th = PRESETS.get(preset, PRESETS["original"])
    original_bytes = os.path.getsize(src)
    im = open_rgb(src)
    if tw > 0 and th > 0:
        im = center_cover(im, tw, th)
    wm = str(job.get("watermarkPath") or "").strip()
    if wm:
        if not os.path.isfile(wm):
            return {"ok": False, "error": f"找不到水印图：{wm}"}
        im = composite_watermark(im, wm, str(job.get("gravity") or "se"), job.get("wmScale") or 0.16, job.get("wmOpacity") or 0.85, int(job.get("wmMargin") or 24))
    target = int(job.get("targetMaxBytes") or 0)
    data, quality, final = fit_bytes(im, fmt, target)
    os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
    with open(dst, "wb") as fh:
        fh.write(data)
    result = {
        "ok": True,
        "width": final.width,
        "height": final.height,
        "originalBytes": original_bytes,
        "outputBytes": len(data),
        "quality": quality,
        "format": fmt,
        "outputPath": dst,
    }
    if target > 0 and len(data) > target:
        result["warning"] = f"压到最低质量 {len(data)} 字节仍超过 {target} 字节上限"
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description="Local cover preflight")
    ap.add_argument("--job", default="", help="JSON job file; default reads stdin")
    args = ap.parse_args()
    try:
        raw = open(args.job, "r", encoding="utf-8").read() if args.job else sys.stdin.read()
        job = json.loads(raw or "{}")
    except Exception as exc:
        return fail(f"job 不是合法 JSON：{exc}")
    try:
        result = run(job)
    except Exception as exc:
        return fail(f"处理失败：{exc}")
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
