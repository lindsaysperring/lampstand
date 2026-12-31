#!/usr/bin/env python3
"""Generate on-brand Lampstand launcher/adaptive/splash/favicon PNGs.

Lampstand brand: a small oil-lamp glyph (bowl + stem + knop + plinth + flame)
on warm paper, using the palette from src/theme.ts.

Run from the repo root:  python3 scripts/gen-brand-assets.py
Writes: assets/icon.png, assets/android-icon-foreground.png,
        assets/android-icon-background.png, assets/android-icon-monochrome.png,
        assets/splash-icon.png, assets/favicon.png
"""
from __future__ import annotations

import math
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")

PAPER = (0xF8, 0xF5, 0xEF)
INK = (0x2B, 0x26, 0x20)
ACCENT = (0x8A, 0x5A, 0x2B)      # lamp metal (theme.colors.accent)
ACCENT_DARK = (0x6B, 0x43, 0x1E)
FLAME_OUTER = (0xD9, 0x82, 0x2B)
FLAME_INNER = (0xF2, 0xC1, 0x4E)

SS = 4  # supersampling factor for smooth anti-aliased shapes


def bezier(p0, p1, p2, steps=64):
    """Quadratic bezier points from p0 to p2 with control p1."""
    out = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1 - t
        x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0]
        y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1]
        out.append((x, y))
    return out


def teardrop(cx, tip_y, base_y, rx, steps=48):
    """Flame polygon: tip at (cx, tip_y), rounded bottom at base_y, half-width rx."""
    shoulder_y = base_y - rx * 0.55
    ctrl = (cx + rx * 0.35, tip_y + (base_y - tip_y) * 0.35)
    pts = [(cx, tip_y)]
    # right side: tip -> right shoulder
    pts += bezier((cx, tip_y), ctrl, (cx + rx, shoulder_y), steps)
    # rounded bottom, right -> left (elliptical arc, radius rx x 0.55rx)
    for i in range(1, steps):
        a = math.pi * i / steps
        pts.append((cx + rx * math.cos(a), shoulder_y + rx * 0.55 * math.sin(a)))
    # left side: left shoulder -> tip
    pts += bezier((cx - rx, shoulder_y),
                  (cx - rx * 0.35, tip_y + (base_y - tip_y) * 0.35), (cx, tip_y), steps)
    return pts


def rounded_rect(draw, x0, y0, x1, y1, r, fill):
    draw.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=fill)


def glyph_layer(size, cx, cy, height, color_mode="full"):
    """Return RGBA glyph layer of `size` x `size`, glyph centred at (cx, cy) with
    total design height `height` px (design box is 400 wide x 560 tall)."""
    s = (size * SS)
    scale = (height * SS) / 560.0
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    def px(x, y):
        return (cx * SS + x * scale, cy * SS + y * scale)

    def col(c):
        if color_mode == "mono":
            return (255, 255, 255, 255)
        return (c[0], c[1], c[2], 255)

    # --- flame -----------------------------------------------------------
    outer = [px(x, y) for x, y in teardrop(0, -282, -168, 54)]
    d.polygon(outer, fill=col(FLAME_OUTER))
    inner = [px(x, y) for x, y in teardrop(0, -236, -176, 25)]
    d.polygon(inner, fill=col(FLAME_INNER))

    # --- bowl (half ellipse, flat rim on top) ----------------------------
    rx, ry = 132, 58
    bowl = []
    for i in range(0, 97):
        a = math.pi * i / 96.0
        x = -rx * math.cos(a)
        y = -132 + ry * math.sin(a)
        bowl.append(px(x, y))
    d.polygon(bowl, fill=col(ACCENT))
    rounded_rect(d, *px(-146, -138), *px(146, -124), 8 * scale, col(ACCENT_DARK))

    # --- stem + knops -----------------------------------------------------
    rounded_rect(d, *px(-15, -126), *px(15, 222), 15 * scale, col(ACCENT))
    for (ky, krx, kry) in ((38, 36, 23), (126, 27, 17)):
        p0 = px(-krx, ky - kry)
        p1 = px(krx, ky + kry)
        d.ellipse([p0[0], p0[1], p1[0], p1[1]], fill=col(ACCENT_DARK))

    # --- base / plinth ----------------------------------------------------
    rounded_rect(d, *px(-128, 212), *px(128, 252), 18 * scale, col(ACCENT))
    rounded_rect(d, *px(-162, 252), *px(162, 288), 20 * scale, col(ACCENT))

    return layer.resize((size, size), Image.LANCZOS)


def compose(bg_color, glyph, size):
    img = Image.new("RGBA", (size, size), bg_color + (255,) if len(bg_color) == 3 else bg_color)
    img.alpha_composite(glyph)
    return img


def main():
    os.makedirs(ASSETS, exist_ok=True)

    # 1) icon.png 1024x1024 — warm paper, glyph centred (~58% of canvas)
    icon = compose(PAPER, glyph_layer(1024, 512, 512, 596), 1024).convert("RGB")
    icon.save(os.path.join(ASSETS, "icon.png"), "PNG", optimize=True)

    # 2) adaptive foreground 1024x1024 — transparent, glyph inside the 66% safe zone
    fg = glyph_layer(1024, 512, 512, 548)
    fg.save(os.path.join(ASSETS, "android-icon-foreground.png"), "PNG", optimize=True)

    # 3) adaptive background — solid warm paper (the adaptive icon background layer)
    bg = Image.new("RGB", (1024, 1024), PAPER)
    bg.save(os.path.join(ASSETS, "android-icon-background.png"), "PNG", optimize=True)

    # 4) monochrome (themed icons): white glyph on transparent, same safe zone
    mono = glyph_layer(1024, 512, 512, 548, color_mode="mono")
    mono.save(os.path.join(ASSETS, "android-icon-monochrome.png"), "PNG", optimize=True)

    # 5) splash-icon.png 1024x1024 — transparent glyph + serif wordmark; sits on #F8F5EF
    splash = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    splash.alpha_composite(glyph_layer(1024, 512, 392, 470))
    d = ImageDraw.Draw(splash)
    font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
    font = ImageFont.truetype(font_path, 108) if os.path.exists(font_path) else ImageFont.load_default()
    text = "Lampstand"
    box = d.textbbox((0, 0), text, font=font)
    tw = box[2] - box[0]
    d.text((512 - tw / 2, 712), text, font=font, fill=INK + (255,))
    d.line([(512 - 90, 852), (512 + 90, 852)], fill=ACCENT + (255,), width=6)
    splash.save(os.path.join(ASSETS, "splash-icon.png"), "PNG", optimize=True)

    # 6) favicon 48x48 from icon
    icon.resize((48, 48), Image.LANCZOS).save(os.path.join(ASSETS, "favicon.png"), "PNG", optimize=True)

    for name in ("icon.png", "android-icon-foreground.png", "android-icon-background.png",
                 "android-icon-monochrome.png", "splash-icon.png", "favicon.png"):
        p = os.path.join(ASSETS, name)
        with Image.open(p) as im:
            print(f"{name}: {im.size} {im.mode} {os.path.getsize(p)} bytes")


if __name__ == "__main__":
    main()
