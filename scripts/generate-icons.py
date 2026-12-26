"""Generate the PWA icons from the Money Manager by MW monogram.

Requires Pillow. Run from the repository root with Python.
"""
from pathlib import Path

from PIL import Image, ImageDraw


def make_icon(size: int, apple: bool = False) -> Image.Image:
    scale = 8
    image = Image.new("RGBA", (64 * scale, 64 * scale), "#0F1F16" if apple else (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    if not apple:
        draw.rounded_rectangle((0, 0, 64 * scale - 1, 64 * scale - 1), radius=16 * scale, fill="#0F1F16")
    for points, color in (
        ([(10, 44), (10, 20), (20, 33), (30, 20), (30, 44)], "#EAF3E7"),
        ([(35, 20), (40, 44), (47, 30), (54, 44), (59, 20)], "#8BC8B4"),
    ):
        scaled = [(x * scale, y * scale) for x, y in points]
        draw.line(scaled, fill=color, width=5 * scale, joint="curve")
        radius = 2.5 * scale
        for x, y in (scaled[0], scaled[-1]):
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=color)
    return image.resize((size, size), Image.Resampling.LANCZOS)


icons = Path(__file__).resolve().parents[1] / "site" / "icons"
icons.mkdir(exist_ok=True)
for filename, size, apple in (("icon-192.png", 192, False), ("icon-512.png", 512, False), ("apple-touch-icon.png", 180, True)):
    make_icon(size, apple).save(icons / filename, optimize=True)
