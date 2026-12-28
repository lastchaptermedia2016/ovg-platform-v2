"""Builds the Lastchapter AI web logo set from the master artwork.

Usage (from the repo root, needs Pillow and NumPy):
    python3 -I scripts/brand/make_logo_assets.py scripts/brand/lastchapter-ai-logo-master.png public/brand

Then update the sizes in src/config/platform-brand.ts if they changed.

The master is a 1024x1024 RGBA PNG: gold brain mark above the wordmark
("Lastchapter" in black, "AI" in red) on a transparent background.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

NOISE_ALPHA = 4          # alpha below this is stray generator noise: cleared
DARK_TEXT_R = 120        # wordmark pixels with red channel below this are the black word
LIGHT_TEXT = (244, 245, 247)   # Night studio text colour (--lc-text #f4f5f7)
NIGHT_BG = (10, 11, 15)        # Night studio page colour, for the cards that need a solid fill


def bbox(alpha: np.ndarray):
    ys, xs = np.where(alpha > 0)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def pad_to(img: Image.Image, w: int, h: int, fill=(0, 0, 0, 0)) -> Image.Image:
    canvas = Image.new("RGBA", (w, h), fill)
    canvas.alpha_composite(img, ((w - img.width) // 2, (h - img.height) // 2))
    return canvas


def fit(img: Image.Image, max_w: int, max_h: int) -> Image.Image:
    scale = min(max_w / img.width, max_h / img.height)
    return img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)


def save_png(img: Image.Image, path: Path):
    img.save(path, optimize=True)
    print(f"{path.name}: {img.width}x{img.height}, {path.stat().st_size // 1024} KB")


def main(master_path: str, out_dir: str):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    a = np.array(Image.open(master_path).convert("RGBA"))
    a[a[..., 3] < NOISE_ALPHA] = 0

    alpha = a[..., 3]
    rows = np.where((alpha > 0).any(1))[0]
    gap = int(np.argmax(np.diff(rows)))          # the widest empty band splits mark and wordmark
    split = int(rows[gap]) + 1 + (int(rows[gap + 1]) - int(rows[gap]) - 1) // 2

    # Light-background lockup: the master, trimmed.
    on_light = a.copy()
    # Dark-background lockup: the black word turned light, the red "AI" untouched.
    on_dark = a.copy()
    word = on_dark[split:]
    black = (word[..., 3] > 0) & (word[..., 0] < DARK_TEXT_R)
    word[black, :3] = LIGHT_TEXT

    full_box = bbox(alpha)
    mark_alpha = alpha.copy()
    mark_alpha[split:] = 0
    mark_box = bbox(mark_alpha)

    full_light = Image.fromarray(on_light).crop(full_box)
    full_dark = Image.fromarray(on_dark).crop(full_box)
    mark = Image.fromarray(a).crop(mark_box)
    side = max(mark.size)
    mark_sq = pad_to(mark, side, side)

    # Lockups, 800 px wide (hero shows ~260 CSS px; enough for 3x screens).
    save_png(fit(full_dark, 800, 800), out / "lastchapter-ai-logo-on-dark.png")
    save_png(fit(full_light, 800, 800), out / "lastchapter-ai-logo-on-light.png")
    # The mark alone, square, for next/image (header, footer, sign-up).
    save_png(fit(mark_sq, 512, 512), out / "lastchapter-ai-mark.png")

    # Browser tab icons: the mark with a little breathing room.
    for size in (32, 192):
        inner = fit(mark_sq, round(size * 0.94), round(size * 0.94))
        save_png(pad_to(inner, size, size), out / f"lastchapter-ai-icon-{size}.png")

    # Home-screen icon: iOS fills transparency with black, so give it the page colour.
    inner = fit(mark_sq, 140, 140)
    save_png(pad_to(inner, 180, 180, NIGHT_BG + (255,)).convert("RGB"), out / "lastchapter-ai-apple-icon.png")

    # Social preview card, 1200x630, on the Night studio page colour.
    card = Image.new("RGBA", (1200, 630), NIGHT_BG + (255,))
    lock = fit(full_dark, 1000, 500)
    card.alpha_composite(lock, ((1200 - lock.width) // 2, (630 - lock.height) // 2))
    save_png(card.convert("RGB"), out / "lastchapter-ai-social.png")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
