"""Turn a photo of a marble bust into glyph rows in three tone layers, for the Olympus wallpaper.

python tools/ascii_bust.py PHOTO --name zeus --cols 62 --rows 62 --align right [--mirror]
       [--eye COL,ROW] [--source URL] --out art/zeus.json --preview E:/TOOLS/olympus-build/previews/zeus.png

The background is the part of the photo joined to its border and close to the border's median colour.
The bust is everything else (holes filled), cut to its largest piece, fitted into the cell grid with its
own aspect kept, and set against the inner edge (`--align right` for a bust facing right).
"""
import argparse
import json
import math
from bisect import bisect_left, bisect_right
from collections import deque

from PIL import Image, ImageDraw, ImageFilter, ImageFont

RAMP = ' .:-=+*#%@'
# hooks/layout.ts: CELL and TONES, copied by hand. Keep in step with that file.
CELL_W, CELL_H = 6, 10
TONES = ['#181818', '#202020', '#282828', '#303030', '#383838']
GROUND = '#0A0A0B'
# Every bust cell shows at least '.', so the bust never melts into the ground.
FLOOR = 0.08
# Volume shading: a dome rises from the silhouette over this many layout units, lit from above and in front
# (the shader adds the light that moves with the time of day), and the rim darkens over RIM units.
DOME = 70.0
RIM = 12.0
LIGHT = (0.0, -0.45, 0.893)
# Work size for keying the background, in pixels along the longer side.
WORK = 480
# How far a pixel may be from the border's median colour and still count as background (0..255 per channel).
KEY = 28


def to_layers(gray, ramp=RAMP, tones=3):
    """Values 0..1 per cell to glyphs, split into `tones` layers by value: layer k holds k/tones <= v < (k+1)/tones."""
    rows = len(gray)
    cols = len(gray[0]) if rows else 0
    layers = [[[' '] * cols for _ in range(rows)] for _ in range(tones)]
    top = len(ramp) - 1
    for r in range(rows):
        for c in range(cols):
            v = min(max(gray[r][c], 0.0), 1.0)
            glyph = ramp[round(v * top)]
            if glyph == ' ':
                continue
            tone = min(int(v * tones), tones - 1)
            layers[tone][r][c] = glyph
    return [[''.join(row) for row in layer] for layer in layers]


def _shape_mask(img, key=None, chroma=None):
    """True where the bust is: not background joined to the border, holes filled, largest piece only."""
    w, h = img.size
    px = img.load()
    border = [px[x, 0] for x in range(w)] + [px[x, h - 1] for x in range(w)]
    border += [px[0, y] for y in range(h)] + [px[w - 1, y] for y in range(h)]
    median = [sorted(p[i] for p in border)[len(border) // 2] for i in range(3)]

    def near(p):
        if chroma is not None:
            # A neutral backdrop of any brightness: grey pixels are background, coloured marble is not.
            return max(p) - min(p) <= chroma
        return max(abs(p[i] - median[i]) for i in range(3)) <= (KEY if key is None else key)

    background = [[False] * w for _ in range(h)]
    queue = deque()
    for x in range(w):
        for y in (0, h - 1):
            if near(px[x, y]) and not background[y][x]:
                background[y][x] = True
                queue.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if near(px[x, y]) and not background[y][x]:
                background[y][x] = True
                queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and not background[ny][nx] and near(px[nx, ny]):
                background[ny][nx] = True
                queue.append((nx, ny))

    # Largest 4-connected piece of what is left.
    seen = [[False] * w for _ in range(h)]
    best = []
    for y in range(h):
        for x in range(w):
            if background[y][x] or seen[y][x]:
                continue
            piece = []
            seen[y][x] = True
            queue.append((x, y))
            while queue:
                cx, cy = queue.popleft()
                piece.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and not background[ny][nx] and not seen[ny][nx]:
                        seen[ny][nx] = True
                        queue.append((nx, ny))
            if len(piece) > len(best):
                best = piece
    mask = Image.new('L', (w, h), 0)
    mp = mask.load()
    for x, y in best:
        mp[x, y] = 255
    return mask


def _geometry(img, cols, rows, align, mirror, key, chroma, crop):
    """Every step from the photo to the cell grid: crop, mirror, work size, the bust's box and its cells."""
    img = img.convert('RGB')
    ox = oy = 0
    if crop is not None:
        # Fractions of the source photo: cuts away a modern base or a neighbour before anything else.
        x0, y0, x1, y1 = crop
        ox, oy = round(x0 * img.width), round(y0 * img.height)
        img = img.crop((ox, oy, round(x1 * img.width), round(y1 * img.height)))
    cut = img.size
    if mirror:
        img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    scale = WORK / max(img.size)
    if scale < 1:
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.Resampling.LANCZOS)
    mask = _shape_mask(img, key, chroma)
    box = mask.getbbox()
    if box is None:
        raise SystemExit('ascii_bust: no shape found apart from the background')
    bw, bh = box[2] - box[0], box[3] - box[1]
    # Fit the shape's own aspect into the grid, in layout units (a cell is CELL_W x CELL_H).
    fit = min(cols * CELL_W / bw, rows * CELL_H / bh)
    cw = max(1, min(cols, round(bw * fit / CELL_W)))
    ch = max(1, min(rows, round(bh * fit / CELL_H)))
    return {
        'work': img, 'mask': mask, 'box': box, 'cw': cw, 'ch': ch,
        'top': (rows - ch) // 2, 'left': cols - cw if align == 'right' else 0,
        'offset': (ox, oy), 'cut': cut, 'mirror': mirror,
    }


def cell_of(img, point, cols, rows, align='right', mirror=False, key=None, chroma=None, crop=None):
    """The (col, row) cell where a pixel of the source photo lands, by the same steps as bust_from_image."""
    g = _geometry(img, cols, rows, align, mirror, key, chroma, crop)
    x, y = point[0] - g['offset'][0], point[1] - g['offset'][1]
    if g['mirror']:
        x = g['cut'][0] - 1 - x
    x *= g['work'].width / g['cut'][0]
    y *= g['work'].height / g['cut'][1]
    box = g['box']
    col = g['left'] + int((x - box[0]) * g['cw'] / (box[2] - box[0]))
    row = g['top'] + int((y - box[1]) * g['ch'] / (box[3] - box[1]))
    return min(max(col, 0), cols - 1), min(max(row, 0), rows - 1)


def _volume(inside, strength):
    """A factor per cell (0..1) that rounds a flat silhouette: a dome lit from above-front, darker at the rim."""
    h, w = len(inside), len(inside[0])
    # Distance from the silhouette edge in layout units (a cell is CELL_W x CELL_H), shortest path over cells.
    d = [[math.inf if inside[y][x] else 0.0 for x in range(w)] for y in range(h)]
    queue = deque((x, y) for y in range(h) for x in range(w) if not inside[y][x])
    for y in range(h):
        for x in range(w):
            if inside[y][x] and (x in (0, w - 1) or y in (0, h - 1)):
                d[y][x] = float(min(CELL_W, CELL_H))
                queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        for dx, dy, step in ((1, 0, CELL_W), (-1, 0, CELL_W), (0, 1, CELL_H), (0, -1, CELL_H)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and d[y][x] + step < d[ny][nx]:
                d[ny][nx] = d[y][x] + step
                queue.append((nx, ny))
    z = [[math.sqrt(max(0.0, 1 - (1 - min(d[y][x] / DOME, 1.0)) ** 2)) if inside[y][x] else 0.0
          for x in range(w)] for y in range(h)]
    lx, ly, lz = LIGHT
    out = [[1.0] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            if not inside[y][x]:
                continue
            gx = (z[y][min(x + 1, w - 1)] - z[y][max(x - 1, 0)]) / (2 * CELL_W) * DOME
            gy = (z[min(y + 1, h - 1)][x] - z[max(y - 1, 0)][x]) / (2 * CELL_H) * DOME
            norm = math.sqrt(gx * gx + gy * gy + 1.0)
            diffuse = max(0.0, (-gx * lx - gy * ly + lz) / norm)
            edge = min(d[y][x] / RIM, 1.0)
            out[y][x] = ((1 - strength) + strength * diffuse) * (1 - 0.9 * strength * (1 - edge))
    return out


def bust_from_image(img, cols, rows, align='right', mirror=False, key=None, chroma=None, crop=None,
                    equalize=False, sharpen=0.0, volume=0.0, gamma=1.0, tones=3):
    """The bust in `img` as three tone layers of `rows` strings, each `cols` glyphs wide."""
    g = _geometry(img, cols, rows, align, mirror, key, chroma, crop)
    gray = g['work'].convert('L').crop(g['box'])
    mask = g['mask'].crop(g['box'])
    cw, ch, top, left = g['cw'], g['ch'], g['top'], g['left']
    small = gray.resize((cw, ch), Image.Resampling.BOX)
    if sharpen > 0:
        # Unsharp mask at the scale of one cell: lifts eyes, lips and curls where the glyphs can show them.
        small = small.filter(ImageFilter.UnsharpMask(radius=1.0, percent=round(sharpen * 100), threshold=0))
    small = small.load()
    cover = mask.resize((cw, ch), Image.Resampling.BOX).load()

    inside = [small[x, y] for y in range(ch) for x in range(cw) if cover[x, y] >= 128]
    inside.sort()
    lo = inside[int(len(inside) * 0.02)] if inside else 0
    hi = inside[int(len(inside) * 0.98)] if inside else 255
    span = max(hi - lo, 1)

    inside_cells = [[cover[x, y] >= 128 for x in range(cw)] for y in range(ch)]
    form = _volume(inside_cells, volume) if volume > 0 else None
    grid = [[0.0] * cols for _ in range(rows)]
    for y in range(ch):
        for x in range(cw):
            if not inside_cells[y][x]:
                continue
            if equalize:
                # Rank within the bust (mid-rank for ties): spreads evenly lit marble over the whole ramp.
                v = (bisect_left(inside, small[x, y]) + bisect_right(inside, small[x, y]) - 1) / 2 / max(len(inside) - 1, 1)
            else:
                v = min(max((small[x, y] - lo) / span, 0.0), 1.0)
            if form is not None:
                v *= form[y][x]
            grid[top + y][left + x] = FLOOR + (1 - FLOOR) * v ** gamma
    return to_layers(grid, tones=tones)


def draw_preview(layers, path, eye=None, zoom=2):
    """The layers drawn as the SVG will draw them, at `zoom`, with a ruler every 10 cells."""
    rows, cols = len(layers[0]), len(layers[0][0])
    pad = 30 * zoom
    img = Image.new('RGB', (cols * CELL_W * zoom + pad * 2, rows * CELL_H * zoom + pad * 2), GROUND)
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', 10 * zoom)
    small = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', 8 * zoom)
    for k, layer in enumerate(layers):
        for r, row in enumerate(layer):
            for c, glyph in enumerate(row):
                if glyph != ' ':
                    draw.text((pad + c * CELL_W * zoom, pad + r * CELL_H * zoom), glyph, fill=TONES[k], font=font)
    for c in range(0, cols, 10):
        draw.text((pad + c * CELL_W * zoom, 4), str(c), fill='#5A5A5A', font=small)
    for r in range(0, rows, 10):
        draw.text((4, pad + r * CELL_H * zoom), str(r), fill='#5A5A5A', font=small)
    if eye is not None:
        x = pad + (eye[0] + 0.5) * CELL_W * zoom
        y = pad + (eye[1] + 0.5) * CELL_H * zoom
        draw.ellipse((x - 6 * zoom, y - 6 * zoom, x + 6 * zoom, y + 6 * zoom), outline='#D97757', width=zoom)
    img.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('photo')
    ap.add_argument('--name', required=True)
    ap.add_argument('--cols', type=int, default=62)
    ap.add_argument('--rows', type=int, default=62)
    ap.add_argument('--align', choices=['left', 'right'], required=True)
    ap.add_argument('--mirror', action='store_true')
    ap.add_argument('--eye', help='COL,ROW of the one visible eye')
    ap.add_argument('--eye-at', help='X,Y of the eye in the source photo, in pixels (sets --eye)')
    ap.add_argument('--source', default='', help='where the photo came from')
    ap.add_argument('--key', type=int, help=f'background match per channel, 0..255 (default {KEY})')
    ap.add_argument('--chroma', type=int, help='key a neutral backdrop: pixels with max-min channel at or below this are background')
    ap.add_argument('--crop', help='x0,y0,x1,y1 as fractions of the photo, applied first')
    ap.add_argument('--equalize', action='store_true', help='spread the bust over the whole ramp by rank')
    ap.add_argument('--sharpen', type=float, default=0.0, help='unsharp mask strength, 0 for none (1.5 is strong)')
    ap.add_argument('--volume', type=float, default=0.0, help='dome shading strength, 0 for none (0.55 reads round)')
    ap.add_argument('--gamma', type=float, default=1.0, help='tone curve; above 1 deepens the shadows')
    ap.add_argument('--tones', type=int, default=3, help='how many grey tone layers (layout.ts TONES must match)')
    ap.add_argument('--out', required=True)
    ap.add_argument('--preview')
    a = ap.parse_args()

    eye = None
    if a.eye:
        col, row = (int(v) for v in a.eye.split(','))
        eye = (col, row)
    crop = tuple(float(v) for v in a.crop.split(',')) if a.crop else None
    photo = Image.open(a.photo)
    if a.eye_at:
        px, py = (int(v) for v in a.eye_at.split(','))
        eye = cell_of(photo, (px, py), a.cols, a.rows, a.align, a.mirror, a.key, a.chroma, crop)
    layers = bust_from_image(photo, a.cols, a.rows, a.align, a.mirror, a.key, a.chroma, crop,
                             a.equalize, a.sharpen, a.volume, a.gamma, a.tones)
    data = {
        'name': a.name,
        'source': a.source,
        'cols': a.cols,
        'rows': a.rows,
        'layers': layers,
        'eye': {'col': eye[0], 'row': eye[1]} if eye else None,
    }
    with open(a.out, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    if a.preview:
        draw_preview(layers, a.preview, eye)


if __name__ == '__main__':
    main()
