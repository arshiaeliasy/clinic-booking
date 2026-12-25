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

BRAND = (62, 201, 176)     # --brand (فیروزهٔ درمانی، تنها اکسنت)
INK = (18, 21, 26)         # --ink تیره برای نشان روی اکسنت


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
    base = Image.new("RGBA", (size, size), BRAND + (255,))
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
