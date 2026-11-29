"""Draws Cadence's app icons (the brand wave on moonstone) as PNGs into public/icons.
Run once after changing the mark:  python scripts/make-icons.py"""
import os
from PIL import Image, ImageDraw

MOON = (76, 157, 176, 255)  # #4c9db0
VANILLA = (255, 235, 175, 255)  # #ffebaf
OUT = os.path.join('public', 'icons')


def cubic(p0, p1, p2, p3, n=48):
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        pts.append((u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
                    u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]))
    return pts


# the favicon path in a 32-unit box: M8 20.5 c2.6 0 3.4-9 6-9 s3.4 9 6 9 2.6-5 4-5
WAVE = (cubic((8, 20.5), (10.6, 20.5), (11.4, 11.5), (14, 11.5))
        + cubic((14, 11.5), (16.6, 11.5), (17.4, 20.5), (20, 20.5))[1:]
        + cubic((20, 20.5), (22.6, 20.5), (22, 15.5), (24, 15.5))[1:])


def icon(size, maskable=False, rounded=True):
    s = 4  # supersample for smooth edges
    big = size * s
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable or not rounded:
        d.rectangle((0, 0, big, big), fill=MOON)  # full bleed: the OS applies its own mask
    else:
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=big * 8 / 32, fill=MOON)
    # maskable icons keep the mark inside the central 80% safe zone
    scale = (big / 32) * (0.72 if maskable else 1.0)
    off = (big - 32 * scale) / 2
    pts = [(off + x * scale, off + y * scale) for x, y in WAVE]
    r = 2.6 * scale / 2
    # stamp discs densely along the path: an even, round-capped stroke without wide-line join artefacts
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        steps = max(1, int(((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5 / 2))
        for k in range(steps + 1):
            x = x0 + (x1 - x0) * k / steps
            y = y0 + (y1 - y0) * k / steps
            d.ellipse((x - r, y - r, x + r, y + r), fill=VANILLA)
    return img.resize((size, size), Image.LANCZOS)


os.makedirs(OUT, exist_ok=True)
icon(192).save(os.path.join(OUT, 'icon-192.png'))
icon(512).save(os.path.join(OUT, 'icon-512.png'))
icon(512, maskable=True).save(os.path.join(OUT, 'icon-maskable-512.png'))
icon(180, rounded=False).save(os.path.join(OUT, 'apple-touch-icon.png'))  # iOS rounds it itself
print('icons written to', OUT)
