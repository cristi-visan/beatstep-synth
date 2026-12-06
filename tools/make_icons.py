"""Generate the app icons (same mark as BeatStep Bridge): python tools/make_icons.py"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "icons")


def mark(size, pad_frac, bg_full=False):
    s = size
    img = Image.new("RGBA", (s, s), (15, 16, 19, 255) if bg_full else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    p = int(s * pad_frac)
    box = [p, p, s - p - 1, s - p - 1]
    if not bg_full:
        d.rounded_rectangle(box, radius=int((s - 2 * p) * 0.22), fill=(24, 26, 31, 255))
    inner = s - 2 * p
    g = inner * 0.08
    cell = (inner - 3 * g) / 2
    cols = [(70, 74, 84), (255, 138, 61), (255, 138, 61), (70, 74, 84)]
    for i, c in enumerate(cols):
        x = p + g + (i % 2) * (cell + g)
        y = p + g + (i // 2) * (cell + g)
        d.rounded_rectangle([x, y, x + cell, y + cell], radius=int(cell * 0.18), fill=c + (255,))
    return img


os.makedirs(OUT, exist_ok=True)
mark(192, 0.04).save(os.path.join(OUT, "icon-192.png"))
mark(512, 0.04).save(os.path.join(OUT, "icon-512.png"))
mark(512, 0.2, bg_full=True).save(os.path.join(OUT, "maskable-512.png"))
print("icons written to", OUT)
