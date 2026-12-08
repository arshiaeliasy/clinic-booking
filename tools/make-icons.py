"""
ساخت آیکون‌های سایت (favicon/PWA/apple-touch-icon) از روی نشان مطب.

اجرا:
  python tools/make-icons.py

خروجی‌ها در public/ ذخیره می‌شوند:
  icon-192.png · icon-512.png · apple-touch-icon.png · favicon-32.png
"""
import os
import struct
import zlib
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public")

BRAND_A = (91, 156, 248)   # --brand
BRAND_B = (82, 200, 222)   # --brand-2
INK = (5, 16, 31)          # رنگ نشان روی پس‌زمینهٔ گرادیانی


def gradient(size):
    """پس‌زمینهٔ گرادیانی از بالا-راست به پایین-چپ (شبیه نشان سایت)."""
    img = Image.new("RGB", (size, size), BRAND_A)
    px = img.load()
    for y in range(size):
        for x in range(size):
            # نسبت ترکیب بر پایهٔ فاصله از گوشهٔ بالا-چپ
            t = (x + y) / (2 * (size - 1)) if size > 1 else 0
            px[x, y] = (
                int(BRAND_A[0] + (BRAND_B[0] - BRAND_A[0]) * t),
                int(BRAND_A[1] + (BRAND_B[1] - BRAND_A[1]) * t),
                int(BRAND_A[2] + (BRAND_B[2] - BRAND_A[2]) * t),
            )
    return img


def rounded_mask(size, radius_ratio=0.22):
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    radius = int(size * radius_ratio)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def plus_layer(size):
    """نشان «+» پزشکی، همان نشان نوار بالای سایت."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    thickness = max(2, int(size * 0.115))
    arm = int(size * 0.30)
    c = size // 2
    r = thickness // 2
    draw.rounded_rectangle([c - r, c - arm, c + r, c + arm], radius=r, fill=INK + (255,))
    draw.rounded_rectangle([c - arm, c - r, c + arm, c + r], radius=r, fill=INK + (255,))
    return layer


def build(size, rounded=True):
    base = gradient(size).convert("RGBA")
    base.putalpha(rounded_mask(size) if rounded else Image.new("L", (size, size), 255))
    base.alpha_composite(plus_layer(size))
    return base


def main():
    os.makedirs(OUT, exist_ok=True)
    targets = [
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("apple-touch-icon.png", 180),
        ("favicon-32.png", 32),
    ]
    for name, size in targets:
        img = build(size)
        path = os.path.join(OUT, name)
        img.save(path, "PNG", optimize=True)
        # خروجی فقط ASCII است تا در کنسول ویندوز (cp1252) خطا ندهد
        print("OK  %s (%dx%d) - %d bytes" % (name, size, size, os.path.getsize(path)))


if __name__ == "__main__":
    main()
