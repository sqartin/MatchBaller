#!/usr/bin/env python3
"""Builds the vegetation texture atlas from photographed CC0 leaves (ambientCG leaf sets) and CC0 bark (Poly Haven).

    python3 -I tools/bake-tree-textures.py        (run from lodos/; then: node tools/bake-trees.mjs)
    python3 -I tools/bake-tree-textures.py --impostors <raw.png>   (called by bake-trees.mjs)

Single leaves are cut out of the ambientCG "Leaf Set" photo atlases (opacity → connected components) and arranged
into leafy twig sprays (one card per species), pine needle tufts are drawn, the palm frond is built from photographed
grass blades along a rachis. Bark tiles are the Poly Haven diffuse maps. Output (committed):
  assets/trees/atlas.png      1024² RGBA, 4×4 cells of 256²  (layout = CELLS below; must match src/world/treeModels.js)
  assets/trees/atlas@512.png  mobile variant
Downloads are cached in ~/.lodos-asset-cache (zip / jpg); only the colour + opacity maps are used.
"""
import io
import json
import math
import os
import random
import subprocess
import zipfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'assets', 'trees')
CACHE = os.path.expanduser('~/.lodos-asset-cache')
CELL = 256          # atlas cell (final)
WORK = 512          # cards are composed at 2× and downsampled (antialiasing)

LEAFSETS = {'oak': 'LeafSet016', 'beech': 'LeafSet001', 'plane': 'LeafSet010', 'olive': 'LeafSet013', 'shrub': 'LeafSet002',
            'cypress': 'LeafSet019', 'palm': 'Foliage008', 'grass': 'Foliage006'}
BARKS = {'oak': 'bark_brown_02', 'beech': 'tree_bark_03', 'plane': 'japanese_zelkova_bark', 'olive': 'bark_willow',
         'pine': 'pine_bark', 'palm': 'palm_bark'}
# bark brightness (the photos are shot in shade; Lambert + AO darken them further)
BARK_GRADE = {'oak': (1.25, 1.22, 1.18), 'beech': (1.1, 1.1, 1.1), 'plane': (1.15, 1.15, 1.12), 'olive': (1.6, 1.55, 1.5), 'pine': (1.25, 1.2, 1.15), 'palm': (1.8, 1.7, 1.55)}
# atlas cells (col, row, w, h) in 256 units
CELLS = {'oak': (0, 0), 'beech': (1, 0), 'plane': (2, 0), 'olive': (3, 0), 'pine': (0, 1), 'cypress': (1, 1), 'shrub': (2, 1),
         'grass': (3, 1), 'palm': (0, 2, 2, 1), 'bark_oak': (2, 2), 'bark_beech': (3, 2), 'bark_plane': (0, 3), 'bark_olive': (1, 3),
         'bark_pine': (2, 3), 'bark_palm': (3, 3)}


def curl(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    subprocess.run(['curl', '-sS', '-fL', '--retry', '3', '-m', '600', '-o', dest + '.part', url], check=True)
    os.replace(dest + '.part', dest)
    return dest


def acg(asset_id):
    """ambientCG 1K-PNG atlas → (colour RGB, opacity L) PIL images."""
    z = curl(f'https://ambientcg.com/get?file={asset_id}_1K-PNG.zip', os.path.join(CACHE, 'acg', asset_id + '_1K-PNG.zip'))
    with zipfile.ZipFile(z) as zf:
        names = zf.namelist()
        col = next(n for n in names if n.endswith('_Color.png'))
        op = next(n for n in names if n.endswith('_Opacity.png'))
        return Image.open(io.BytesIO(zf.read(col))).convert('RGB'), Image.open(io.BytesIO(zf.read(op))).convert('L')


def polyhaven_diffuse(asset_id):
    meta = os.path.join(CACHE, 'api', f'files_{asset_id}.json')
    curl(f'https://api.polyhaven.com/files/{asset_id}', meta)
    with open(meta) as fh:
        url = json.load(fh)['Diffuse']['1k']['jpg']['url']
    return Image.open(curl(url, os.path.join(CACHE, 'bark', asset_id + '.jpg'))).convert('RGB')


def components(alpha, min_px=400):
    """Connected opaque regions of an L image (4-neighbour flood fill on a 256² mask) → full-res boxes."""
    w, h = alpha.size
    s = 256
    m = np.array(alpha.resize((s, s), Image.BILINEAR)) > 40
    seen = np.zeros_like(m)
    boxes = []
    for y in range(s):
        for x in range(s):
            if not m[y, x] or seen[y, x]:
                continue
            stack = [(y, x)]
            seen[y, x] = True
            x0 = x1 = x
            y0 = y1 = y
            n = 0
            while stack:
                cy, cx = stack.pop()
                n += 1
                x0, x1, y0, y1 = min(x0, cx), max(x1, cx), min(y0, cy), max(y1, cy)
                for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                    if 0 <= ny < s and 0 <= nx < s and m[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
            if n * (w / s) * (h / s) >= min_px:
                k = w / s
                boxes.append((max(0, int(x0 * k) - 2), max(0, int(y0 * k) - 2), min(w, int((x1 + 1) * k) + 2), min(h, int((y1 + 1) * k) + 2)))
    return boxes


def cut_leaves(asset_id):
    col, op = acg(asset_id)
    out = []
    for b in components(op):
        leaf = col.crop(b).convert('RGBA')
        leaf.putalpha(op.crop(b))
        out.append(leaf)
    return out


def grade(im, mul, sat=1.0):
    """Colour grade an RGBA image: per-channel multiply + saturation."""
    a = np.asarray(im).astype(np.float32)
    rgb = a[..., :3] / 255.0
    lum = (rgb * [0.299, 0.587, 0.114]).sum(-1, keepdims=True)
    rgb = lum + (rgb - lum) * sat
    rgb = np.clip(rgb * np.array(mul, np.float32), 0, 1)
    a[..., :3] = rgb * 255
    return Image.fromarray(a.astype(np.uint8), 'RGBA')


def paste_rot(canvas, leaf, x, y, ang, size, shade):
    """Paste a leaf whose stem (bottom centre) sits at (x, y), pointing along `ang` (radians, 0 = up), longest side = size."""
    w, h = leaf.size
    k = size / max(w, h)
    lf = leaf.resize((max(2, int(w * k)), max(2, int(h * k))), Image.LANCZOS)
    if shade != 1:
        lf = grade(lf, (shade, shade, shade))
    # leaf images are upright (stem at the bottom); rotate about the stem
    W, H = lf.size
    pad = Image.new('RGBA', (W, H * 2), (0, 0, 0, 0))
    pad.paste(lf, (0, 0))
    r = pad.rotate(-math.degrees(ang), resample=Image.BICUBIC, expand=True)
    canvas.alpha_composite(r, (int(x - r.size[0] / 2), int(y - r.size[1] / 2)))


def twig_spray(leaves, rng, n_leaves, leaf_size, twig_col=(92, 74, 52), spread=1.0, droop=0.0, upright=True, lean_out=1.0, fill=0.16):
    """Leafy spray card (WORK²): a stem from the bottom centre with side twigs and sub-twigs, leaves clustered along
    them (filling most of the card, like a small branch seen from the side); back leaves darker."""
    S = WORK
    cv = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(cv)
    base = (S * 0.5, S * 0.985)
    twigs = []
    main = [base, (S * 0.5 + rng.uniform(-25, 25), S * 0.55), (S * 0.5 + rng.uniform(-40, 40), S * 0.1)]
    twigs.append(main)
    for i in range(rng.randint(6, 8)):
        t = rng.uniform(0.2, 0.85)
        p0 = (main[0][0] + (main[2][0] - main[0][0]) * t, main[0][1] + (main[2][1] - main[0][1]) * t)
        side = -1 if i % 2 else 1
        ang = side * rng.uniform(0.55, 1.15) * spread
        L = rng.uniform(0.28, 0.45) * S * (1.1 - 0.4 * t)
        p1 = (p0[0] + math.sin(ang) * L * 0.55, p0[1] - math.cos(ang) * L * 0.55 + droop * L * 0.2)
        p2 = (p0[0] + math.sin(ang * 0.8) * L, p0[1] - math.cos(ang * 0.8) * L + droop * L * 0.5)
        twigs.append([p0, p1, p2])
    for tw in twigs:
        d.line(tw, fill=twig_col + (255,), width=5 if tw is main else 3, joint='curve')
    spots = []
    for _ in range(n_leaves):
        tw = rng.choice(twigs)
        t = rng.uniform(0.2 if tw is main else 0.05, 1.0)
        seg = 0 if t < 0.5 else 1
        u = (t - 0.5 * seg) * 2
        a, b = tw[seg], tw[seg + 1]
        dirx, diry = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(dirx, diry) or 1
        off = rng.gauss(0, fill * S * 0.5)
        x = a[0] + dirx * u - diry / ln * off
        y = a[1] + diry * u + dirx / ln * off
        twang = math.atan2(dirx, -diry)
        ang = twang + (1 if off > 0 else -1) * rng.uniform(0.3, 1.2) * lean_out + rng.gauss(0, 0.35)
        if upright:
            ang *= 0.85
        spots.append((rng.random(), x, y, ang, leaf_size * rng.uniform(0.7, 1.2), rng.choice(leaves)))
    spots.sort(key=lambda s: s[0])
    for depth, x, y, ang, size, leaf in spots:
        paste_rot(cv, leaf, x, y, ang, size, 0.55 + 0.55 * depth)
    return cv


def needle_tufts(rng, green=((66, 96, 46), (118, 142, 70))):
    """Stone / Turkish pine needle tufts (WORK²): twigs ending in dense balls of long needles."""
    S = WORK
    cv = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(cv)
    tufts = [(rng.uniform(0.2, 0.8) * S, rng.uniform(0.14, 0.72) * S, rng.random()) for _ in range(16)]
    tufts.sort(key=lambda t: t[2])
    for cx, cy, depth in tufts:
        d.line([(S * 0.5, S * 0.98), (S * 0.5 + (cx - S * 0.5) * 0.5, (cy + S) * 0.5), (cx, cy)], fill=(84, 62, 44, 255), width=4, joint='curve')
    for cx, cy, depth in tufts:
        shade = 0.55 + 0.55 * depth
        R = rng.uniform(0.09, 0.13) * S
        for k in range(260):
            a = rng.uniform(-math.pi, math.pi)
            r = R * rng.uniform(0.55, 1.0)
            x1 = cx + math.sin(a) * r
            y1 = cy - math.cos(a) * r * 0.85 - R * 0.15
            m = rng.random()
            c0, c1 = green
            col = tuple(int(min(255, (c0[j] + (c1[j] - c0[j]) * m) * shade)) for j in range(3))
            d.line([(cx + rng.uniform(-4, 4), cy + rng.uniform(-4, 4)), (x1, y1)], fill=col + (255,), width=2)
    return cv


def palm_frond(leaflets, rng):
    """Date palm frond card (2·WORK × WORK): a curved rachis left → right with photographed blades on both sides."""
    W, H = WORK * 2, WORK
    cv = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(cv)
    pts = [(12 + t * (W - 30), H * 0.5 + math.sin(t * 2.2) * -10 + t * t * 36) for t in [i / 30 for i in range(31)]]
    items = []
    for i in range(1, 30):
        t = i / 30
        x, y = pts[i]
        L = (0.2 + 0.3 * math.sin(min(1, t * 1.25) * math.pi * 0.9)) * H * (1.0 - 0.45 * t * t)
        for side in (-1, 1):
            for rep in range(3):
                ang = math.pi / 2 - side * (0.8 + rng.uniform(-0.15, 0.2)) + (rep - 1) * 0.12
                items.append((rng.random(), x + rng.uniform(-6, 6), y, ang, L * rng.uniform(0.85, 1.1)))
    items.sort(key=lambda s: s[0])
    for depth, x, y, ang, L in items:
        lf = rng.choice(leaflets)
        paste_rot(cv, lf, x, y, ang, L, 0.65 + 0.45 * depth)
    d.line(pts, fill=(120, 112, 70, 255), width=6)
    return cv


def grass_tuft(blades, rng):
    S = WORK
    cv = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    items = [(rng.random(), rng.uniform(0.3, 0.7) * S, rng.uniform(-0.55, 0.55), rng.uniform(0.55, 0.95) * S) for _ in range(46)]
    items.sort(key=lambda s: s[0])
    for depth, x, ang, L in items:
        paste_rot(cv, rng.choice(blades), x, S * 0.99, ang, L, 0.6 + 0.5 * depth)
    return cv


def bleed(im):
    """Fill the RGB of transparent texels with the nearby opaque colour (no dark fringes when mip-mapped)."""
    a = np.asarray(im).astype(np.float32)
    alpha = a[..., 3:4] / 255.0
    acc = np.zeros_like(a[..., :3])
    wsum = np.zeros_like(alpha)
    for r in (2, 6, 16, 48, 128):
        blur_c = np.asarray(Image.fromarray(np.clip(a[..., :3] * alpha, 0, 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(r))).astype(np.float32)
        blur_a = np.asarray(Image.fromarray((alpha[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(r))).astype(np.float32)[..., None] / 255.0
        need = (wsum < 1e-3) & (blur_a > 1e-3)
        acc = np.where(need, blur_c / np.maximum(blur_a, 1e-3), acc)
        wsum = np.where(need, 1.0, wsum)
    rgb = np.where(alpha > 0.5, a[..., :3], np.where(wsum > 0, acc, a[..., :3]))
    out = np.concatenate([rgb, a[..., 3:4]], -1)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGBA')


def main():
    rng = random.Random(1907)
    os.makedirs(OUT, exist_ok=True)
    atlas = Image.new('RGBA', (CELL * 4, CELL * 4), (0, 0, 0, 0))
    cards = {}
    # broadleaf sprays: (leafset, colour grade, saturation, leaves, leaf size)
    spec = {
        'oak': ((0.55, 0.7, 0.42), 1.0, 380, 46),
        'beech': ((0.8, 0.98, 0.62), 1.2, 420, 46),
        'plane': ((0.82, 0.92, 0.72), 1.0, 170, 70),
        'olive': ((0.86, 0.92, 0.86), 0.5, 520, 44),
        'shrub': ((0.7, 0.88, 0.62), 1.1, 340, 44),
    }
    for k, (mul, sat, n, size) in spec.items():
        leaves = [grade(lf, mul, sat) for lf in cut_leaves(LEAFSETS[k])]
        cards[k] = twig_spray(leaves, rng, n, size, upright=k != 'olive', spread=1.15 if k == 'plane' else 1.0)
    cyp = [grade(lf, (0.72, 0.85, 0.7), 0.9) for lf in cut_leaves(LEAFSETS['cypress'])]
    cards['cypress'] = twig_spray(cyp, rng, 110, 150, twig_col=(70, 56, 40), spread=0.7, lean_out=0.5, fill=0.12)
    cards['pine'] = needle_tufts(rng)
    blades = cut_leaves(LEAFSETS['palm'])
    # Foliage008 blades lie horizontally: stand them up (stem at the bottom)
    blades = [grade(b.rotate(90, expand=True), (0.85, 0.95, 0.7), 0.9) for b in blades]
    cards['palm'] = palm_frond(blades, rng)
    gb = [grade(b, (0.9, 1.0, 0.8), 1.0) for b in cut_leaves(LEAFSETS['grass'])]
    cards['grass'] = grass_tuft(gb, rng)
    for k, card in cards.items():
        c = CELLS[k]
        w, h = (c[2], c[3]) if len(c) > 2 else (1, 1)
        im = card.resize((CELL * w - 4, CELL * h - 4), Image.LANCZOS)
        atlas.alpha_composite(im, (c[0] * CELL + 2, c[1] * CELL + 2))
    atlas = bleed(atlas)
    for k, pid in BARKS.items():
        c = CELLS['bark_' + k]
        b = polyhaven_diffuse(pid).resize((CELL, CELL), Image.LANCZOS).convert('RGBA')
        b = grade(b, BARK_GRADE.get(k, (1.2, 1.2, 1.2)), 1.0)
        atlas.paste(b, (c[0] * CELL, c[1] * CELL))
    atlas.save(os.path.join(OUT, 'atlas.png'), optimize=True)
    atlas.resize((CELL * 2, CELL * 2), Image.LANCZOS).save(os.path.join(OUT, 'atlas@512.png'), optimize=True)
    print('atlas', os.path.getsize(os.path.join(OUT, 'atlas.png')) // 1024, 'KB')


def impostors(raw):
    """tools/bake-trees.mjs hands over the 2048² render: downsample to 1024² (+@512), bleed colours under the alpha."""
    im = Image.open(raw).convert('RGBA')
    big = bleed(im)
    full = big.resize((im.size[0] // 2, im.size[1] // 2), Image.LANCZOS)
    full.save(os.path.join(OUT, 'impostors.png'), optimize=True)
    full.resize((im.size[0] // 4, im.size[1] // 4), Image.LANCZOS).save(os.path.join(OUT, 'impostors@512.png'), optimize=True)
    os.remove(raw)


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 2 and sys.argv[1] == '--impostors':
        impostors(sys.argv[2])
    else:
        main()
