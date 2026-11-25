#!/usr/bin/env python3
"""Downloads the game's photographic assets from Poly Haven (all CC0) and converts them for mobile.

    python3 -I tools/fetch-assets.py            (run from lodos/; then: node tools/pack-models.mjs)
    python3 -I tools/fetch-assets.py --variants (offline: only (re)build the mobile texture variants below)

Output (committed, so builds work offline):
  assets/textures/<slot>/{albedo,normal,arm}.jpg   1024² (arm = AO / roughness / metalness in R/G/B)
  assets/textures/<slot>/{albedo,normal,arm}@512.jpg, @256.jpg   mobile variants (game.assets picks by
                                                    game.quality.textureSize / the size a module asks for)
  assets/sky/<key>.png                              1024x512 RGBM-encoded HDR sky panoramas (decode: rgb * a * 8)
  assets/sky/<key>.json                             { maxValue, sunAzimuth, sunElevation } measured from the HDR
  assets/models-src/<id>/...                        raw glTF + 512² textures (input for tools/pack-models.mjs)
  assets/CREDITS.md
Downloads are cached in ~/.lodos-asset-cache.
"""
import json
import os
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'assets')
CACHE = os.path.expanduser('~/.lodos-asset-cache')
API = 'https://api.polyhaven.com'

# slot -> Poly Haven texture id (first one that exists wins)
TEXTURES = {
    'asphalt': ['asphalt_02', 'asphalt_01'],
    'asphalt_worn': ['worn_asphalt', 'asphalt_05'],
    'sidewalk': ['concrete_pavers_02', 'concrete_pavers', 'hexagonal_concrete_paving'],
    'plaza': ['herringbone_pavement_02', 'brick_pavement_02'],
    'cobble': ['cobblestone_floor_08', 'cobblestone_floor_01', 'cobblestone_02'],
    'concrete': ['concrete_floor_02', 'brushed_concrete'],
    'sand': ['coast_sand_01', 'sand_01'],
    'grass': ['leafy_grass', 'grass_ground', 'sparse_grass'],
    'dirt': ['dry_ground_rocks', 'brown_mud_rocks_01'],
    'rock': ['aerial_rocks_02', 'rock_05'],
    'plaster': ['white_stucco', 'plastered_wall_02', 'painted_plaster_wall'],
    'plaster_old': ['plastered_stone_wall', 'damaged_plaster'],
    'brick': ['brick_wall_001', 'red_brick_03'],
    'roof_tiles': ['clay_roof_tiles_02', 'clay_roof_tiles', 'roof_tiles'],
    'metal_corrugated': ['corrugated_iron_02', 'corrugated_iron'],
    'concrete_wall': ['concrete_block_wall', 'concrete_tile_facade'],
    # building facades (world/buildingAtlas.js SLOTS): weathered, stained Istanbul surfaces
    'facade_plaster': ['painted_plaster_wall', 'plastered_wall_02'],
    'facade_old': ['concrete_wall_003', 'concrete_wall_007'],
    'facade_brick': ['brick_wall_006', 'mixed_brick_wall'],
    'facade_stone': ['large_sandstone_blocks', 'old_stone_wall_02'],
    'facade_wood': ['dark_planks', 'blue_painted_planks'],
}

# time-of-day sky keyframes (hours) -> Poly Haven HDRI id. One location shot through a whole day.
SKIES = [
    ('night', 0.0, ['qwantani_night_puresky']),
    ('dawn', 5.6, ['qwantani_dawn_puresky']),
    ('sunrise', 6.6, ['qwantani_sunrise_puresky']),
    ('morning', 8.5, ['qwantani_morning_puresky', 'qwantani_mid_morning_puresky']),
    ('noon', 12.5, ['qwantani_noon_puresky']),
    ('afternoon', 15.5, ['qwantani_afternoon_puresky', 'qwantani_late_afternoon_puresky']),
    ('late', 17.8, ['qwantani_late_afternoon_puresky']),
    ('sunset', 19.2, ['qwantani_sunset_puresky']),
    ('dusk', 20.1, ['qwantani_dusk_2_puresky', 'qwantani_dusk_1_puresky']),
    ('overcast', -1, ['kloofendal_overcast_puresky']),
]

# props: id -> target triangle count for the packed model
MODELS = {
    'painted_wooden_bench': 700, 'Barrel_01': 900, 'barrel_03': 800, 'old_tyre': 700, 'wooden_crate_01': 600,
    'wooden_crate_02': 600, 'plastic_monobloc_chair_01': 700, 'outdoor_table_chair_set_01': 1800,
    'planter_pot_clay': 500, 'metal_trash_can': 1200, 'street_lamp_02': 1500, 'street_lamp_01': 1800,
    'fire_hydrant': 1000, 'concrete_road_barrier_02': 600, 'utility_box_01': 600, 'exterior_aircon_unit': 800,
    'modular_street_seating': 1800, 'covered_car': 2000, 'WetFloorSign_01': 228, 'trashbag': 500,
    'plastic_crate_02': 600, 'wooden_barrels_01': 2000, 'security_light': 500,
}


def curl(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + '.part'
    subprocess.run(['curl', '-sS', '-fL', '--retry', '3', '-m', '600', '-o', tmp, url], check=True)
    os.replace(tmp, dest)
    return dest


def api(path):
    f = os.path.join(CACHE, 'api', path.strip('/').replace('/', '_') + '.json')
    curl(API + path, f)
    with open(f) as fh:
        return json.load(fh)


def first_existing(ids, catalogue):
    for i in ids:
        if i in catalogue:
            return i
    return None


def save_jpg(src, dst, size, quality=86):
    im = Image.open(src).convert('RGB')
    if im.size[0] != size:
        im = im.resize((size, size), Image.LANCZOS)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    im.save(dst, 'JPEG', quality=quality, optimize=True, progressive=True)


def read_hdr(path):
    """Radiance .hdr (RLE) reader → float32 HxWx3."""
    with open(path, 'rb') as fh:
        data = fh.read()
    pos = 0
    while True:
        end = data.index(b'\n', pos)
        line = data[pos:end]
        pos = end + 1
        if line == b'':
            break
    end = data.index(b'\n', pos)
    dims = data[pos:end].split()
    pos = end + 1
    h, w = int(dims[1]), int(dims[3])
    img = np.zeros((h, w, 4), np.uint8)
    buf = memoryview(data)
    for y in range(h):
        if buf[pos] != 2 or buf[pos + 1] != 2:
            raise ValueError('unsupported (non-RLE) hdr')
        pos += 4
        for c in range(4):
            x = 0
            row = img[y, :, c]
            while x < w:
                n = buf[pos]
                pos += 1
                if n > 128:
                    n -= 128
                    row[x:x + n] = buf[pos]
                    pos += 1
                else:
                    row[x:x + n] = np.frombuffer(buf[pos:pos + n], np.uint8)
                    pos += n
                x += n
    e = img[:, :, 3].astype(np.int32)
    scale = np.where(e == 0, 0.0, np.ldexp(1.0, e - 136)).astype(np.float32)
    return img[:, :, :3].astype(np.float32) * scale[:, :, None]


def encode_rgbm(rgb, max_value):
    """RGBM: rgb = c.rgb * c.a * max_value (linear). Returns uint8 HxWx4."""
    v = np.clip(rgb / max_value, 0, 1)
    m = np.clip(np.max(v, axis=2), 1e-6, 1)
    m = np.ceil(m * 255) / 255
    rgb8 = np.clip(np.round(v / m[:, :, None] * 255), 0, 255).astype(np.uint8)
    a8 = np.clip(np.round(m * 255), 1, 255).astype(np.uint8)
    return np.dstack([rgb8, a8])


def process_sky(key, hdr_path):
    rgb = read_hdr(hdr_path)
    h, w = rgb.shape[:2]
    # brightest region = sun (or moon); measure on a blurred luminance to ignore hot pixels
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    small = Image.fromarray(np.clip(lum / max(lum.max(), 1e-6) * 255, 0, 255).astype(np.uint8)).resize((256, 128), Image.BILINEAR)
    s = np.asarray(small, np.float32)
    sy, sx = np.unravel_index(np.argmax(s), s.shape)
    u, v = (sx + 0.5) / 256, (sy + 0.5) / 128
    sun_az = (u - 0.5) * 2 * np.pi    # equirect: u=0.5 is -Z in three.js (looking forward)
    sun_el = (0.5 - v) * np.pi
    # clamp the sun core so the 8-bit encode keeps sky precision; the dome draws its own sun disc
    sky_max = float(np.percentile(lum, 99.5))
    max_value = max(4.0, min(64.0, sky_max * 4))
    clamped = np.minimum(rgb, max_value)
    resized = np.stack([np.asarray(Image.fromarray(clamped[:, :, c]).resize((1024, 512), Image.BOX), np.float32) for c in range(3)], axis=2)
    rgbm = encode_rgbm(resized, max_value)
    os.makedirs(os.path.join(OUT, 'sky'), exist_ok=True)
    Image.fromarray(rgbm, 'RGBA').save(os.path.join(OUT, 'sky', key + '.png'), optimize=True)
    meta = {'maxValue': round(max_value, 4), 'sunAzimuth': round(float(sun_az), 4), 'sunElevation': round(float(sun_el), 4),
            'meanLuminance': round(float(lum.mean()), 5)}
    with open(os.path.join(OUT, 'sky', key + '.json'), 'w') as fh:
        json.dump(meta, fh)
    return meta


VARIANT_SIZES = (512, 256)


def make_variants(only=None):
    """Half / quarter resolution copies of every texture slot map (decode 4-16x less on phones)."""
    root = os.path.join(OUT, 'textures')
    n = 0
    for slot in sorted(os.listdir(root)):
        if only and slot not in only:
            continue
        for name in ('albedo', 'normal', 'arm'):
            src = os.path.join(root, slot, name + '.jpg')
            if not os.path.exists(src):
                continue
            for size in VARIANT_SIZES:
                save_jpg(src, os.path.join(root, slot, f'{name}@{size}.jpg'), size, 85 if name == 'albedo' else 82)
                n += 1
    print('texture variants:', n)


def fetch_texture(slot, tid):
    files = api('/files/' + tid)
    maps = {'albedo': ('Diffuse', 'diff'), 'normal': ('nor_gl', 'nor_gl'), 'arm': ('arm', 'arm')}
    for name, (key, _) in maps.items():
        entry = files.get(key, {}).get('1k', {}).get('jpg') or files.get(key, {}).get('1k', {}).get('png')
        if not entry:
            print('! missing', key, 'for', tid)
            continue
        src = curl(entry['url'], os.path.join(CACHE, 'tex', tid, os.path.basename(entry['url'])))
        save_jpg(src, os.path.join(OUT, 'textures', slot, name + '.jpg'), 1024, 84 if name == 'albedo' else 80)


def main():
    if '--variants' in sys.argv:
        make_variants()
        return 0
    os.makedirs(CACHE, exist_ok=True)
    tex_cat = api('/assets?t=textures')
    if '--slots' in sys.argv:
        # --slots a,b: download / convert only these texture slots (+ their variants); prints the CREDITS.md lines
        # to add by hand (the full run rewrites CREDITS.md)
        only = sys.argv[sys.argv.index('--slots') + 1].split(',')
        for slot in only:
            tid = first_existing(TEXTURES.get(slot, []), tex_cat)
            if not tid:
                print('! no texture for', slot)
                continue
            fetch_texture(slot, tid)
            print(f'- textures/{slot}: "{tex_cat[tid]["name"]}" (polyhaven.com/a/{tid})')
        make_variants(set(only))
        return 0
    hdr_cat = api('/assets?t=hdris')
    mdl_cat = api('/assets?t=models')
    credits = []

    for slot, ids in TEXTURES.items():
        tid = first_existing(ids, tex_cat)
        if not tid:
            print('! no texture for', slot)
            continue
        fetch_texture(slot, tid)
        credits.append(f'- textures/{slot}: "{tex_cat[tid]["name"]}" (polyhaven.com/a/{tid})')
        print('texture', slot, '<-', tid)

    make_variants()

    for key, hour, ids in SKIES:
        hid = first_existing(ids, hdr_cat)
        if not hid:
            print('! no sky for', key)
            continue
        files = api('/files/' + hid)
        entry = files['hdri']['1k']['hdr']
        src = curl(entry['url'], os.path.join(CACHE, 'hdri', os.path.basename(entry['url'])))
        meta = process_sky(key, src)
        meta['hour'] = hour
        meta['source'] = hid
        with open(os.path.join(OUT, 'sky', key + '.json'), 'w') as fh:
            json.dump(meta, fh)
        credits.append(f'- sky/{key}: "{hdr_cat[hid]["name"]}" (polyhaven.com/a/{hid})')
        print('sky', key, '<-', hid, meta)

    for mid, target in MODELS.items():
        if mid not in mdl_cat:
            print('! no model', mid)
            continue
        files = api('/files/' + mid)
        g = files['gltf']['1k']['gltf']
        dst = os.path.join(OUT, 'models-src', mid)
        os.makedirs(dst, exist_ok=True)
        curl(g['url'], os.path.join(CACHE, 'mdl', mid, os.path.basename(g['url'])))
        shutil.copy(os.path.join(CACHE, 'mdl', mid, os.path.basename(g['url'])), os.path.join(dst, mid + '.gltf'))
        for rel, inc in g.get('include', {}).items():
            cached = curl(inc['url'], os.path.join(CACHE, 'mdl', mid, rel))
            out = os.path.join(dst, rel)
            os.makedirs(os.path.dirname(out), exist_ok=True)
            if rel.lower().endswith(('.jpg', '.png')):
                im = Image.open(cached)
                im = im.convert('RGBA' if im.mode in ('RGBA', 'LA') else 'RGB')
                im = im.resize((512, 512), Image.LANCZOS)
                if rel.lower().endswith('.png'):
                    im.save(out, optimize=True)
                else:
                    im.save(out, 'JPEG', quality=82, optimize=True)
            else:
                shutil.copy(cached, out)
        with open(os.path.join(dst, 'target.json'), 'w') as fh:
            json.dump({'triangles': target, 'name': mdl_cat[mid]['name'], 'dimensions': mdl_cat[mid].get('dimensions')}, fh)
        credits.append(f'- models/{mid}: "{mdl_cat[mid]["name"]}" (polyhaven.com/a/{mid})')
        print('model', mid)

    with open(os.path.join(OUT, 'CREDITS.md'), 'w') as fh:
        fh.write('# Asset credits\n\nAll assets below are from [Poly Haven](https://polyhaven.com) and are released under '
                 '[CC0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain). Thank you, Poly Haven!\n\n')
        fh.write('\n'.join(credits) + '\n')


if __name__ == '__main__':
    sys.exit(main())
