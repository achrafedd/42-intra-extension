#!/usr/bin/env python3
"""Generate the extension icons (16/32/48/128 px) with Pillow."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "icons"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

SIZE = 1024
TOP = (23, 36, 49)
BOTTOM = (5, 8, 12)
TEAL = (0, 186, 188, 255)
TEXT = (242, 247, 252, 255)


def gradient(size: int) -> Image.Image:
    strip = Image.new("RGB", (1, size))
    for y in range(size):
        t = y / (size - 1)
        strip.putpixel(
            (0, y),
            tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)),
        )
    return strip.resize((size, size))


def build(simple: bool = False) -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, SIZE - 1, SIZE - 1], radius=230, fill=255
    )
    img.paste(gradient(SIZE), (0, 0), mask)

    draw = ImageDraw.Draw(img)

    # Thin accent ring just inside the edge.
    draw.rounded_rectangle(
        [12, 12, SIZE - 13, SIZE - 13],
        radius=219,
        outline=(0, 186, 188, 70),
        width=8,
    )

    if not simple:
        # Crescent moon, cut out of the accent color.
        moon = Image.new("L", (SIZE, SIZE), 0)
        moon_draw = ImageDraw.Draw(moon)
        moon_draw.ellipse([SIZE - 250, 60, SIZE - 60, 250], fill=255)
        moon_draw.ellipse([SIZE - 214, 36, SIZE - 24, 226], fill=0)
        img.paste(Image.new("RGBA", (SIZE, SIZE), TEAL), (0, 0), moon)

    # "42". Small sizes get a bigger, moon-free glyph for legibility.
    font = ImageFont.truetype(FONT, 470 if simple else 400)
    draw.text(
        (SIZE / 2, SIZE / 2 + (14 if simple else 46)),
        "42",
        font=font,
        fill=TEXT,
        anchor="mm",
    )

    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        icon = build(simple=size <= 16)
        icon.resize((size, size), Image.LANCZOS).save(
            OUT / f"icon{size}.png", "PNG", optimize=True
        )
        print(f"wrote {OUT / f'icon{size}.png'}")


if __name__ == "__main__":
    main()
