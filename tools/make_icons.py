#!/usr/bin/env python3
"""Generate the PWA icons for the ledger app (icon.svg + PNG set).

Palette matches the app's own .logo gradient: #4f46e5 -> #7c3aed (60%) -> #2563eb.
"""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"

STOPS = [(0.00, (0x4f, 0x46, 0xe5)), (0.60, (0x7c, 0x3a, 0xed)), (1.00, (0x25, 0x6e, 0xeb))]


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def stop_color(t):
    t = max(0.0, min(1.0, t))
    for i in range(len(STOPS) - 1):
        t0, c0 = STOPS[i]
        t1, c1 = STOPS[i + 1]
        if t <= t1:
            return lerp(c0, c1, (t - t0) / (t1 - t0))
    return STOPS[-1][1]


def gradient(size, ss=4):
    w = size * ss
    img = Image.new("RGB", (w, w))
    px = img.load()
    for y in range(w):
        for x in range(w):
            # diagonal 135deg ramp
            t = (x + y) / (2.0 * (w - 1))
            px[x, y] = stop_color(t)
    return img.resize((size, size), Image.LANCZOS)


def rounded_mask(size, radius, ss=4):
    w = size * ss
    m = Image.new("L", (w, w), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, w - 1], radius=radius * ss, fill=255)
    return m.resize((size, size), Image.LANCZOS)


def glyph_layer(size, ratio, ss=4):
    """`ratio` is the glyph's cap height relative to the icon size."""
    w = size * ss
    layer = Image.new("L", (w, w), 0)
    d = ImageDraw.Draw(layer)
    target = w * ratio
    # binary-search the font size that renders the glyph at `target` px tall
    lo, hi = 10, w
    while lo < hi:
        mid = (lo + hi + 1) // 2
        f = ImageFont.truetype(FONT, mid)
        _, t, _, b = d.textbbox((0, 0), "\u20a9", font=f)
        if (b - t) <= target:
            lo = mid
        else:
            hi = mid - 1
    f = ImageFont.truetype(FONT, lo)
    l, t, r, b = d.textbbox((0, 0), "\u20a9", font=f)
    d.text(((w - (r - l)) / 2 - l, (w - (b - t)) / 2 - t), "\u20a9", font=f, fill=255)
    return layer.resize((size, size), Image.LANCZOS)


def build(size, radius_ratio, glyph_ratio, out):
    bg = gradient(size)
    gly = glyph_layer(size, glyph_ratio)
    icon = bg.copy()
    icon.paste((255, 255, 255), (0, 0), gly)
    if radius_ratio:
        icon = icon.convert("RGBA")
        icon.putalpha(rounded_mask(size, int(size * radius_ratio)))
    icon.save(os.path.join(HERE, out), "PNG", optimize=True)
    print("wrote", out, icon.size)


SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="15일 가계부">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4f46e5"/>
      <stop offset=".6" stop-color="#7c3aed"/>
      <stop offset="1" stop-color="#2563eb"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" ry="112" fill="url(#g)"/>
  <text x="256" y="256" fill="#fff" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif"
        font-size="300" font-weight="700" text-anchor="middle" dominant-baseline="central">&#8361;</text>
</svg>
"""

if __name__ == "__main__":
    # "any" icons: rounded square, glyph slightly larger
    build(192, 0.22, 0.42, "icon-192.png")
    build(512, 0.22, 0.42, "icon-512.png")
    # maskable icons: full-bleed, glyph inside the 80% safe circle
    build(192, 0.0, 0.34, "icon-192-maskable.png")
    build(512, 0.0, 0.34, "icon-512-maskable.png")
    # iOS home screen (iOS applies its own mask, so full-bleed)
    build(180, 0.0, 0.38, "icon-180.png")
    with open(os.path.join(HERE, "icon.svg"), "w", encoding="utf-8") as f:
        f.write(SVG)
    print("wrote icon.svg")
