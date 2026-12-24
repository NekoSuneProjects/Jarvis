"""Builds the Jarvis installer and uninstaller artwork (packaging/windows/art) from the J icon.

Side banners for the welcome and finish pages, a header image for the other pages, and
the uninstaller's banner, each at 100%, 150% and 200% so Windows picks a sharp one.
Run: python scripts/icons/build_installer_art.py
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
ICON = ROOT / "assets/branding/png/jarvis-512.png"
OUT = ROOT / "packaging/windows/art"
BG = (2, 8, 20)
PANEL = (8, 22, 42)
CYAN = (30, 214, 255)
BRIGHT = (143, 240, 255)


def font(size):
    for name in ("seguisb.ttf", "segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def rings(draw, cx, cy, radius, scale):
    for i, r in enumerate((radius, radius * 0.82, radius * 0.64)):
        alpha = 150 - i * 40
        box = (cx - r, cy - r, cx + r, cy + r)
        draw.ellipse(box, outline=CYAN + (alpha,), width=max(1, round(scale * (2 if i == 0 else 1))))
        # Tick marks round the outer ring, like the app's reactor.
    for k in range(60):
        a = k * math.tau / 60
        r1, r2 = radius * 1.06, radius * (1.12 if k % 5 == 0 else 1.09)
        draw.line(
            (cx + r1 * math.cos(a), cy + r1 * math.sin(a), cx + r2 * math.cos(a), cy + r2 * math.sin(a)),
            fill=CYAN + (120,),
            width=max(1, round(scale)),
        )


def grid(draw, w, h, step):
    for x in range(0, w, step):
        draw.line((x, 0, x, h), fill=CYAN + (14,))
    for y in range(0, h, step):
        draw.line((0, y, w, y), fill=CYAN + (14,))


def banner(scale, title, subtitle):
    w, h = round(164 * scale), round(314 * scale)
    img = Image.new("RGBA", (w, h), BG + (255,))
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    grid(d, w, h, round(14 * scale))
    cx, cy, r = w / 2, h * 0.36, w * 0.36
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((cx - r, cy - r, cx + r, cy + r), fill=CYAN + (70,))
    img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(18 * scale)))
    rings(d, cx, cy, r, scale)
    img = Image.alpha_composite(img, layer)
    icon = Image.open(ICON).convert("RGBA").resize((round(r * 1.15),) * 2, Image.LANCZOS)
    img.alpha_composite(icon, (round(cx - icon.width / 2), round(cy - icon.height / 2)))
    d = ImageDraw.Draw(img)
    f1, f2 = font(round(17 * scale)), font(round(9 * scale))
    for text, f, y, colour in ((title, f1, h * 0.66, BRIGHT), (subtitle, f2, h * 0.66 + 24 * scale, CYAN)):
        tw = d.textlength(text, font=f)
        d.text(((w - tw) / 2, y), text, font=f, fill=colour)
    d.line((w * 0.2, h * 0.78, w * 0.8, h * 0.78), fill=CYAN + (160,), width=max(1, round(scale)))
    d.rectangle((0, 0, w - 1, h - 1), outline=CYAN + (90,), width=max(1, round(scale)))
    return img.convert("RGB")


def header(scale):
    s = round(58 * scale)
    img = Image.new("RGBA", (s, s), PANEL + (255,))
    icon = Image.open(ICON).convert("RGBA").resize((round(s * 0.86),) * 2, Image.LANCZOS)
    img.alpha_composite(icon, ((s - icon.width) // 2, (s - icon.height) // 2))
    return img.convert("RGB")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for scale, tag in ((1, "100"), (1.5, "150"), (2, "200")):
        banner(scale, "J.A.R.V.I.S.", "NEKOSUNE  ASSISTANT").save(OUT / f"wizard-{tag}.bmp")
        banner(scale, "UNINSTALL", "NEKOSUNE  JARVIS").save(OUT / f"uninstall-{tag}.bmp")
        header(scale).save(OUT / f"header-{tag}.bmp")
    print("wrote", sorted(p.name for p in OUT.iterdir()))


if __name__ == "__main__":
    main()
