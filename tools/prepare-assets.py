"""Crop the downloaded IITR equipment photos to their visible content, downscale them to the size
they are drawn at on the bench, and save small WebP files that Vite inlines into the single-file
bundle. Originals live in packages/ui/assets-src (see SOURCES.md there)."""
import json, sys
from pathlib import Path
from PIL import Image

SRC = Path('packages/ui/assets-src')
OUT = Path('packages/ui/src/assets')
OUT.mkdir(parents=True, exist_ok=True)

# name -> width (bench units, of 1000) the part is drawn at; pixels are produced at ~1.8x that.
SIZES = {'klystron': 118, 'isolator': 84, 'wavemeter': 54, 'attenuator': 78,
         'slotted': 184, 'detector': 130, 'matched': 56, 'cro': 180}

meta = {}
total = 0
for name, units in SIZES.items():
    im = Image.open(SRC / f'{name}.png').convert('RGBA')
    bbox = im.getchannel('A').point(lambda a: 255 if a > 24 else 0).getbbox()
    im = im.crop(bbox)
    cw, ch = im.size
    # fraction of the cropped image that is the bright-green phosphor screen (scope only)
    screen = None
    if name == 'cro':
        px = im.load()
        cols = [0] * cw; rows = [0] * ch
        for y in range(ch):
            for x in range(cw):
                r, g, b, a = px[x, y]
                if a > 200 and g > 170 and g > r + 50 and g > b + 50:
                    cols[x] += 1; rows[y] += 1
        cx = [x for x, v in enumerate(cols) if v > 0.5 * max(cols)]
        cy = [y for y, v in enumerate(rows) if v > 0.5 * max(rows)]
        screen = [cx[0] / cw, cy[0] / ch, (cx[-1] + 1) / cw, (cy[-1] + 1) / ch]
    tw = min(cw, round(units * 1.8))
    th = round(ch * tw / cw)
    im = im.resize((tw, th), Image.LANCZOS)
    path = OUT / f'{name}.webp'
    im.save(path, 'WEBP', quality=82, method=6)
    size = path.stat().st_size
    total += size
    meta[name] = {'px': [tw, th], 'aspect': round(th / tw, 5), 'units': units, 'screen': screen}
    print(f'{name:10s} crop {cw}x{ch} -> {tw}x{th}  {size/1024:5.1f} kB  screen={screen}')

(OUT / 'catalog.json').write_text(json.dumps(meta, indent=2))
print(f'total {total/1024:.1f} kB')
