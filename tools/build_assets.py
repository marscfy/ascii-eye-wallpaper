#!/usr/bin/env python3
"""
Builds the V11 ultra-fast 60 FPS binary asset pack `assets/eye_pack.bin` ("REY7"):
  - Crisp 4x5 micro-ASCII pixel font (96 glyphs x 5 rows = 480 B; all 96 glyphs fit cleanly in 5 rows!)
  - 64-color palette (sculpted 3D sclera, concave caustic iris, 3D lids, Image 2 collage, arterial blood)
  - 256x256 pre-baked photorealistic 3D iris texture (pre-caustic + pre-spoke)
  - Cropped Dynamic Eye Layer (virtual 320x150 grid, cropped cols 24..304 => 280x150 cells = 1120x750 RGBA = 3.20 MiB!):
      * dyn_eye_mask[42000], dyn_upper_lid_px[280], dyn_lower_lid_px[280], dyn_vein_map[42000]
      * Gives 2.74x smaller GPU uploads + 2.0x fewer iris cells while preserving ultra-fine micro-ASCII!
  - Full Native 480x200 (1920x1200) Still Background & Sculpted Eyelids (rendered once to static GPU PNGs!):
      * bg_eye_mask[96000], bg_upper_lid_px[480], bg_lower_lid_px[480], bg_style_bg[96000], bg_style_luma[96000]
      * Zero per-frame CPU or GPU texture upload for the still background & live binary '0'/'1' pocket flips!
"""
import os
import sys
import math
import struct
import argparse
import numpy as np
from PIL import Image

BG_COLS = 480
BG_ROWS = 240
BG_CELL_W = 4
BG_CELL_H = 5
IMG_W = BG_COLS * BG_CELL_W   # 1920
IMG_H = BG_ROWS * BG_CELL_H   # 1200

DYN_VIRT_COLS = 384
DYN_VIRT_ROWS = 150
DYN_C0 = 30
DYN_COLS = 332                # cols 30..361 -> logical x = 150..1810 (1660 px = 1.25x of 1328!)
DYN_ROWS = 150                # rows 0..149  -> logical y = 0..1200   (1200 px = 1.60x of 750!)
DYN_LOG_CW = 5                # 384 * 5 = 1920 exact
DYN_LOG_CH = 8                # 150 * 8 = 1200 exact

EYE_SRC = None
STYLE_SRC = None

PALETTE = [
    # 0..15: 16-step sculptural 3D spherical sclera & orbital ambient occlusion ramp
    ( 12,   3,   6),  #  0
    ( 26,   9,  14),  #  1
    ( 44,  18,  25),  #  2
    ( 64,  33,  42),  #  3
    ( 84,  50,  60),  #  4
    (106,  72,  82),  #  5
    (128,  96, 106),  #  6
    (150, 122, 130),  #  7
    (172, 148, 155),  #  8
    (192, 174, 180),  #  9
    (210, 196, 201),  # 10
    (225, 215, 219),  # 11
    (237, 230, 234),  # 12
    (246, 242, 246),  # 13
    (252, 250, 255),  # 14
    (255, 255, 255),  # 15

    # 16..31: 16-step deep 3D concave crimson/ruby/ember iris & subsurface caustic + spectral glints
    (  8,   1,   3),  # 16
    ( 24,   2,   6),  # 17
    ( 48,   4,  10),  # 18
    ( 76,   6,  14),  # 19
    (108,   8,  18),  # 20
    (142,  11,  22),  # 21
    (178,  15,  26),  # 22
    (214,  22,  32),  # 23
    (244,  42,  42),  # 24
    (255,  78,  64),  # 25
    (255, 124,  98),  # 26
    (255, 174, 148),  # 27
    (255, 220, 204),  # 28
    ( 38, 114, 128),  # 29
    ( 88, 182, 196),  # 30
    (176, 238, 248),  # 31

    # 32..47: 16-step 3D sculpted eyelid skin, crease, wet shelf, caruncle, & rich blood/vein tones
    ( 18,   4,   8),  # 32
    ( 38,  13,  20),  # 33
    ( 64,  28,  36),  # 34
    ( 94,  52,  62),  # 35
    (126,  82,  92),  # 36
    (158, 118, 126),  # 37
    (188, 156, 163),  # 38
    (214, 190, 196),  # 39
    (234, 218, 222),  # 40
    (248, 238, 242),  # 41
    ( 88,   8,  16),  # 42
    (148,  12,  22),  # 43
    (208,  18,  28),  # 44
    (252,  52,  58),  # 45
    (255, 138, 136),  # 46
    (236, 174, 178),  # 47

    # 48..63: 16-step brutalist Image 2 crimson/black/white/chromatic glitch collage
    (  0,   0,   0),  # 48
    ( 24,   2,   5),  # 49
    ( 60,   3,   8),  # 50
    (116,   4,  10),  # 51
    (176,   6,  14),  # 52
    (224,   8,  16),  # 53
    (255,  10,  18),  # 54
    (255,  78,  72),  # 55
    (255,   0, 198),  # 56
    (255,  88, 236),  # 57
    (255, 238,   0),  # 58
    (255, 166,   0),  # 59
    (  0, 255, 218),  # 60
    ( 68, 255, 114),  # 61
    (148,  28, 255),  # 62
    (216, 248, 255),  # 63
]
assert len(PALETTE) == 64

GLYPH_4X5 = {
    ' ': ["....","....","....","....","...."],
    '.': ["....","....","....","....",".#.."],
    ',': ["....","....","....",".#..","#..."],
    '\'':[".#..",".#..","....","....","...."],
    '`': ["#...",".#..","....","....","...."],
    ':': ["....",".#..","....",".#..","...."],
    ';': ["....",".#..","....",".#..","#..."],
    '-': ["....","....","###.","....","...."],
    '_': ["....","....","....","....","####"],
    '~': ["....",".#.#","#.#.","....","...."],
    '=': ["....","###.","....","###.","...."],
    '+': ["....",".#..","###.",".#..","...."],
    '*': ["#.#.",".#..","#.#.","....","...."],
    '!': [".#..",".#..",".#..","....",".#.."],
    '|': [".#..",".#..",".#..",".#..",".#.."],
    '/': ["..#.","..#.",".#..","#...","#..."],
    '\\':["#...","#...",".#..","..#.","..#."],
    '^': [".#..","#.#.","....","....","...."],
    'v': ["....","....","#.#.",".#..","...."],
    'x': ["....","#.#.",".#..","#.#.","...."],
    'X': ["#.#.","#.#.",".#..","#.#.","#.#."],
    'o': ["....","###.","#.#.","###.","...."],
    'O': ["###.","#.#.","#.#.","#.#.","###."],
    '0': ["###.","#.#.","#.#.","#.#.","###."],
    '8': ["###.","#.#.","###.","#.#.","###."],
    '#': ["#.#.","####","#.#.","####","#.#."],
    '%': ["#.#.","..#.",".#..","#...","#.#."],
    '@': ["####","#.##","#.##","#...","####"],
    '&': [".##.","#.#.",".##.","#.#.",".##."],
    '$': [".###","#...",".###","...#","###."],
    '?': ["###.","..#.",".#..","....",".#.."],
    '(': ["..#.",".#..",".#..",".#..","..#."],
    ')': ["#...",".#..",".#..",".#..","#..."],
    '[': ["##..","#...","#...","#...","##.."],
    ']': [".##.","..#.","..#.","..#.",".##."],
    '{': [".##.",".#..","#...",".#..",".##."],
    '}': ["##..",".#..","..#.",".#..","##.."],
    '<': ["..#.",".#..","#...",".#..","..#."],
    '>': ["#...",".#..","..#.",".#..","#..."],
    '"': ["#.#.","#.#.","....","....","...."],
    'M': ["#.#.","####","#.#.","#.#.","#.#."],
    'W': ["#.#.","#.#.","#.#.","####","#.#."],
    'N': ["###.","#.#.","#.#.","#.#.","#.#."],
    'H': ["#.#.","#.#.","###.","#.#.","#.#."],
    'V': ["#.#.","#.#.","#.#.",".#..",".#.."],
    'A': [".#..","#.#.","###.","#.#.","#.#."],
    'I': ["###.",".#..",".#..",".#..","###."],
    'T': ["###.",".#..",".#..",".#..",".#.."],
    'L': ["#...","#...","#...","#...","###."],
    'Z': ["###.","..#.",".#..","#...","###."],
    'S': [".##.","#...",".#..","..#.","##.."],
    'C': [".##.","#...","#...","#...",".##."],
    'G': [".##.","#...","#.##","#.#.",".##."],
    'B': ["##..","#.#.","##..","#.#.","##.."],
    'D': ["##..","#.#.","#.#.","#.#.","##.."],
    'E': ["###.","#...","##..","#...","###."],
    'F': ["###.","#...","##..","#...","#..."],
    'K': ["#.#.","#.#.","##..","#.#.","#.#."],
    'P': ["##..","#.#.","##..","#...","#..."],
    'Q': ["###.","#.#.","#.#.",".##.","..#."],
    'R': ["##..","#.#.","##..","#.#.","#.#."],
    'U': ["#.#.","#.#.","#.#.","#.#.","###."],
    'Y': ["#.#.","#.#.",".#..",".#..",".#.."],
    'J': ["..#.","..#.","..#.","#.#.",".#.."],
    '1': [".#..","##..",".#..",".#..","###."],
    '2': ["##..","..#.",".#..","#...","###."],
    '3': ["##..","..#.",".##.","..#.","##.."],
    '4': ["#.#.","#.#.","###.","..#.","..#."],
    '5': ["###.","#...","##..","..#.","##.."],
    '6': [".##.","#...","###.","#.#.","###."],
    '7': ["###.","..#.",".#..",".#..",".#.."],
    '9': ["###.","#.#.","###.","..#.","##.."],
}

def bayer4(r, c):
    x = r ^ c
    return ((x & 1) << 3) | ((r & 1) << 2) | (x & 2) | ((r >> 1) & 1)

def build_font_4x5():
    out = bytearray()
    for code in range(32, 128):
        ch = chr(code)
        rows = GLYPH_4X5.get(ch) or GLYPH_4X5.get(ch.upper()) or GLYPH_4X5['#']
        for r in range(5):
            pat = rows[r]
            byte = 0
            for x in range(4):
                if pat[x] == '#':
                    byte |= (1 << (3 - x))
            out.append(byte)
    assert len(out) == 96 * 5
    return bytes(out)

def nearest_palette(rgb, allowed_indices):
    r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    best_i = allowed_indices[0]
    best_d = 10**9
    for i in allowed_indices:
        pr, pg, pb = PALETTE[i]
        dr, dg, db = r - pr, g - pg, b - pb
        d = dr*dr*3 + dg*dg*4 + db*db*2
        if d < best_d:
            best_d = d
            best_i = i
    return best_i

def build_iris_2d_lut(raw_lum, src_w, src_h):
    icx, icy = 352.0, 260.0
    iris_r_q8 = 124.0
    yy, xx = np.mgrid[0:256, 0:256].astype(np.float32)
    ug = xx - 128.0
    vg = yy - 128.0
    rad = np.hypot(ug, vg)
    ang = np.arctan2(vg, ug)
    r_n = rad / iris_r_q8

    rad_src = 56.0 + np.clip(r_n, 0.0, 1.0) * 106.0
    sy_dir = np.sin(ang)
    sx_dir = np.cos(ang)
    clean_sy = np.where(sy_dir < -0.25, -sy_dir, sy_dir)
    sx = np.clip(np.round(icx + sx_dir * rad_src).astype(np.int32), 0, src_w - 1)
    sy = np.clip(np.round(icy + clean_sy * rad_src).astype(np.int32), 0, src_h - 1)
    sampled = raw_lum[sy, sx]
    sx_m = np.clip(np.round(icx - sx_dir * rad_src).astype(np.int32), 0, src_w - 1)
    sy_m = np.clip(np.round(icy + np.abs(sy_dir) * rad_src).astype(np.int32), 0, src_h - 1)
    sampled = np.where(sampled > 175.0, raw_lum[sy_m, sx_m], sampled)
    mask_in = (r_n <= 1.0) & (r_n >= 0.25)
    p5, p95 = np.percentile(sampled[mask_in], [6, 94])
    img_norm = np.clip((sampled - p5) / max(1.0, p95 - p5), 0.0, 1.0)

    twist1 = 0.22 * np.sin(r_n * 11.0 + np.cos(ang * 5.0))
    twist2 = 0.14 * np.cos(r_n * 17.0 - np.sin(ang * 9.0))
    spokes = (
        0.46
        + 0.21 * np.sin(ang * 29.0 + twist1 * 5.0 + 0.5)
        + 0.17 * np.cos(ang * 47.0 - twist2 * 6.0 - 1.1)
        + 0.14 * np.sin(ang * 73.0 + r_n * 6.5)
        + 0.11 * np.cos(ang * 17.0 + 2.1)
        + 0.08 * np.sin(ang * 109.0 - r_n * 4.0)
    )

    col_r = 0.49 + 0.045 * np.sin(ang * 7.0 + 0.6) + 0.025 * np.cos(ang * 15.0 - 0.8) + 0.014 * np.sin(ang * 23.0)
    col_crest = np.exp(-0.5 * ((r_n - col_r) / 0.042) ** 2) * 84.0
    col_shadow = np.exp(-0.5 * ((r_n - (col_r + 0.055)) / 0.035) ** 2) * 42.0

    crypt_a = np.maximum(0.0, np.sin(ang * 11.0 + 0.7) * np.sin((r_n - 0.48) * 14.0))
    crypt_b = np.maximum(0.0, np.cos(ang * 17.0 - 1.3) * np.sin((r_n - 0.56) * 18.0))
    crypts = np.where((r_n >= 0.45) & (r_n <= 0.84), (crypt_a * 64.0 + crypt_b * 42.0), 0.0)

    furrows = (
        np.exp(-0.5 * ((r_n - 0.72) / 0.017) ** 2) * 40.0
        + np.exp(-0.5 * ((r_n - 0.815) / 0.016) ** 2) * 44.0
    )

    val = (img_norm * 0.46 + spokes * 0.54) * 208.0 + col_crest - col_shadow - crypts - furrows
    limbus_t = np.clip((r_n - 0.83) / 0.17, 0.0, 1.0)
    val *= (1.0 - 0.92 * (limbus_t ** 1.35))

    caustic = (ug * 205.0 + vg * 225.0) / 256.0
    val = np.where(
        caustic > 0.0,
        np.minimum(255.0, val + (caustic * 138.0) / 128.0 + 16.0),
        np.where(
            caustic < -10.0,
            np.maximum(8.0, val + (caustic * 82.0) / 128.0),
            np.minimum(255.0, val + 8.0),
        ),
    )

    au = np.abs(ug)
    av = np.abs(vg)
    spoke_code = np.where(
        au > av * 2.0, 0,
        np.where(av > au * 2.0, 1, np.where((ug > 0.0) == (vg > 0.0), 2, 3))
    ).astype(np.uint8)
    luma6 = np.clip(np.round(val / 4.0), 1, 63).astype(np.uint8)
    packed = (spoke_code << 6) | luma6
    iris_u8 = np.where(r_n <= 1.0, packed, 0).astype(np.uint8)
    return iris_u8

def build_fractal_vein_map_dyn(dyn_mask, dyn_upper_px, dyn_lower_px):
    """Build branching sclera blood-vessel & subconjunctival hemorrhage map on the cropped 280x150 dynamic grid!"""
    rng = np.random.default_rng(20261221)
    vein_prio = np.zeros((DYN_ROWS, DYN_COLS), dtype=np.float32)

    cx_c = (978.0 / DYN_LOG_CW) - DYN_C0
    cy_r = 620.0 / DYN_LOG_CH

    def draw_branch(x, y, ang, length, prio, thickness, depth):
        steps = int(length * 2.2)
        for s in range(steps):
            t = s / max(1, steps)
            ang += float(rng.normal(0.0, 0.16 if depth == 0 else 0.24))
            to_c = math.atan2((cy_r - y) * 1.35, (cx_c - x))
            diff = math.atan2(math.sin(to_c - ang), math.cos(to_c - ang))
            ang += diff * (0.045 if depth == 0 else 0.025)

            x += math.cos(ang) * 0.62
            y += math.sin(ang) * 0.44
            ic, ir = int(round(x)), int(round(y))
            if ir < 12 or ir >= DYN_ROWS - 10 or ic < 4 or ic >= DYN_COLS - 4:
                break
            if (dyn_mask[ir, ic] & 0x80) == 0:
                if s > 8:
                    break
                continue

            cur_p = max(1.0, prio - t * (10.5 if depth == 0 else 7.5))
            rad = int(math.ceil(thickness))
            for dr in range(-rad, rad + 1):
                for dc in range(-rad, rad + 1):
                    rr, cc = ir + dr, ic + dc
                    if 0 <= rr < DYN_ROWS and 0 <= cc < DYN_COLS and (dyn_mask[rr, cc] & 0x80):
                        dist = math.hypot(dc * 0.85, dr * 1.15)
                        if dist <= thickness:
                            p_val = cur_p * (1.0 - 0.18 * dist)
                            if p_val > vein_prio[rr, cc]:
                                vein_prio[rr, cc] = p_val

            if depth < 2 and s > 6 and (s % (12 if depth == 0 else 9)) == 0:
                side = 1.0 if rng.random() < 0.5 else -1.0
                split_ang = ang + side * float(rng.uniform(0.32, 0.72))
                draw_branch(x, y, split_ang, length * float(rng.uniform(0.45, 0.68)),
                            max(2.0, cur_p - 2.5), max(0.7, thickness * 0.68), depth + 1)

    # 1. Left outer corner arterial trunks
    for i in range(13):
        ry = (84.0 + i * 5.2 + float(rng.uniform(-2.0, 2.0))) * (DYN_ROWS / 200.0)
        rx = (102.0 + abs(ry * (200.0 / DYN_ROWS) - 114.0) * 0.85) * (DYN_VIRT_COLS / BG_COLS) - DYN_C0
        base_ang = math.atan2((cy_r - ry) * 0.65, 80.0) + float(rng.uniform(-0.35, 0.35))
        draw_branch(rx, ry, base_ang, float(rng.uniform(72.0, 138.0)),
                    30.0 - (i % 4) * 2.5, float(rng.uniform(1.10, 1.65)), 0)

    # 2. Right inner tear-duct trunks
    for i in range(13):
        ry = (86.0 + i * 5.0 + float(rng.uniform(-2.0, 2.0))) * (DYN_ROWS / 200.0)
        rx = (416.0 - abs(ry * (200.0 / DYN_ROWS) - 114.0) * 0.75) * (DYN_VIRT_COLS / BG_COLS) - DYN_C0
        base_ang = math.atan2((cy_r - ry) * 0.65, -80.0) + float(rng.uniform(-0.35, 0.35))
        draw_branch(rx, ry, base_ang, float(rng.uniform(72.0, 140.0)),
                    30.5 - (i % 4) * 2.5, float(rng.uniform(1.10, 1.65)), 0)

    # 3. Lower waterline & upper lid vessels
    for i in range(14):
        c_full = int(round((138 + i * 19 + int(rng.integers(-5, 6))) * (DYN_VIRT_COLS / BG_COLS)))
        c0 = c_full - DYN_C0
        if 0 <= c0 < DYN_COLS:
            if dyn_lower_px[c0] != 0xFFFF:
                r0 = dyn_lower_px[c0] / DYN_LOG_CH - 1.2
                draw_branch(float(c0), r0, -math.pi * 0.5 + float(rng.uniform(-0.45, 0.45)),
                            float(rng.uniform(44.0, 88.0)), 25.0 - (i % 3) * 3.0, float(rng.uniform(0.95, 1.45)), 0)
            if dyn_upper_px[c0] != 0xFFFF:
                r1 = dyn_upper_px[c0] / DYN_LOG_CH + 1.5
                draw_branch(float(c0), r1, math.pi * 0.5 + float(rng.uniform(-0.45, 0.45)),
                            float(rng.uniform(36.0, 74.0)), 23.0 - (i % 3) * 3.0, float(rng.uniform(0.90, 1.35)), 0)

    # 4. Organic subconjunctival hemorrhage blotches
    yy, xx = np.mgrid[0:DYN_ROWS, 0:DYN_COLS].astype(np.float32)
    xx_bg = (xx + DYN_C0) * (BG_COLS / DYN_VIRT_COLS)
    yy_bg = yy * (BG_ROWS / DYN_ROWS)
    blotch = (
        0.52
        + 0.22 * np.sin(xx_bg * 0.048 + np.cos(yy_bg * 0.075) * 2.1)
        + 0.18 * np.cos(yy_bg * 0.095 - np.sin(xx_bg * 0.062) * 1.9)
        + 0.14 * np.sin((xx_bg + yy_bg * 1.4) * 0.11 + 1.3)
        + 0.10 * np.cos((xx_bg * 0.16 - yy_bg * 0.14))
    )
    vein_map = np.zeros((DYN_ROWS, DYN_COLS), dtype=np.uint8)
    for r in range(DYN_ROWS):
        py = r * DYN_LOG_CH + 4.0
        for c in range(DYN_COLS):
            if (dyn_mask[r, c] & 0x80) == 0:
                continue
            vp = int(np.clip(round(vein_prio[r, c]), 0, 31))
            lb = float(dyn_lower_px[c])
            lt = float(dyn_upper_px[c])
            bot_d = max(0.0, lb - py)
            top_d = max(0.0, py - lt)
            px = (c + DYN_C0) * DYN_LOG_CW + 3.0
            corner_prox = np.clip((abs(px - 978.0) - 180.0) / 360.0, 0.0, 1.0)
            bot_pool = math.exp(-bot_d / 115.0) * 1.05
            top_pool = math.exp(-top_d / 72.0) * 0.55
            vein_bleed = (vp / 31.0) * 0.65
            h_raw = (bot_pool + corner_prox * 0.85 + top_pool + vein_bleed) * float(blotch[r, c])
            hem = int(np.clip(round(h_raw * 6.2), 0, 7))
            vein_map[r, c] = ((hem & 0x07) << 5) | (vp & 0x1F)

    return vein_map

def build_eye_maps():
    im = Image.open(EYE_SRC).convert("RGB")
    raw = np.array(im, dtype=np.float32)
    src_h, src_w, _ = raw.shape
    lum = 0.299*raw[:,:,0] + 0.587*raw[:,:,1] + 0.114*raw[:,:,2]

    iris_2d = build_iris_2d_lut(lum, src_w, src_h)

    eye_w_px = 1510.0
    eye_h_px = eye_w_px * (src_h / src_w)
    eye_x0 = (IMG_W - eye_w_px) * 0.5 + 22.0
    eye_y0 = (IMG_H - eye_h_px) * 0.5 + 20.0

    u_left, u_right = 0.145, 0.936
    v_left, v_right = 0.618, 0.612

    def lid_bounds_uv(u):
        if u <= u_left or u >= u_right:
            return None
        t = (u - u_left) / (u_right - u_left)
        s = math.sin(math.pi * t)
        base_v = v_left * (1.0 - t) + v_right * t
        upper_arch = 0.415 * (s ** 0.77) * (1.0 + 0.08 * math.sin(2.0 * math.pi * t - 0.4))
        lower_arch = 0.222 * (s ** 0.84) * (1.0 - 0.05 * (t - 0.5))
        return (base_v - upper_arch, base_v + lower_arch)

    # ---- A. FULL NATIVE 480x200 STATIC BACKGROUND + SCULPTED EYELID MASK ----
    gy, gx = np.gradient(lum)
    bg_eye_mask = np.zeros((BG_ROWS, BG_COLS), dtype=np.uint8)
    bg_upper_lid_px = np.full(BG_COLS, 0xFFFF, dtype=np.uint16)
    bg_lower_lid_px = np.full(BG_COLS, 0xFFFF, dtype=np.uint16)

    for c in range(BG_COLS):
        px = (c + 0.5) * BG_CELL_W
        u = (px - eye_x0) / eye_w_px
        b = lid_bounds_uv(u)
        if b is not None:
            bg_upper_lid_px[c] = int(np.clip(round(eye_y0 + b[0] * eye_h_px), 0, IMG_H - 1))
            bg_lower_lid_px[c] = int(np.clip(round(eye_y0 + b[1] * eye_h_px), 0, IMG_H - 1))

    for r in range(BG_ROWS):
        py = (r + 0.5) * BG_CELL_H
        v = (py - eye_y0) / eye_h_px
        if v < 0.0 or v >= 1.0:
            continue
        sy0 = max(0, int((v - 0.5 * BG_CELL_H / eye_h_px) * src_h))
        sy1 = min(src_h, int((v + 0.5 * BG_CELL_H / eye_h_px) * src_h) + 1)

        for c in range(BG_COLS):
            px = (c + 0.5) * BG_CELL_W
            u = (px - eye_x0) / eye_w_px
            if u < 0.0 or u >= 1.0:
                continue
            sx0 = max(0, int((u - 0.5 * BG_CELL_W / eye_w_px) * src_w))
            sx1 = min(src_w, int((u + 0.5 * BG_CELL_W / eye_w_px) * src_w) + 1)
            patch = lum[sy0:sy1, sx0:sx1]
            p_dark = float(np.percentile(patch, 14))
            p_mean = float(patch.mean())

            b = lid_bounds_uv(u)
            inside = (b is not None) and (v >= b[0]) and (v <= b[1])

            if inside:
                dist_top = v - b[0]
                lash_occ = 0
                if dist_top < 0.068 and p_dark < 120.0:
                    lash_occ = int(np.clip(round((120.0 - p_dark) * 1.15 * (1.0 - dist_top / 0.068)), 0, 127))
                bg_eye_mask[r, c] = 0x80 | (lash_occ & 0x7F)
            else:
                du = (u - 0.52) / 0.54
                dv = (v - 0.50) / 0.54
                rad2 = du*du + dv*dv
                if rad2 > 1.08:
                    continue

                lash_strength = max(0.0, (162.0 - p_dark) / 146.0)
                if v < 0.56:
                    lash_strength = min(1.0, lash_strength * 1.44)
                edge_fade = max(0.0, min(1.0, (1.08 - rad2) * 3.8))
                lash_int = int(np.clip(round(lash_strength * edge_fade * 31.0), 0, 31))

                u_c = max(u_left + 0.002, min(u_right - 0.002, u))
                b_c = lid_bounds_uv(u_c)
                du_out = (u_left - u) if u < u_left else ((u - u_right) if u > u_right else 0.0)
                near_lash_rim = False
                if b_c is not None and du_out < 0.024:
                    d_ab = b_c[0] - v
                    d_bl = v - b_c[1]
                    if (0.0 <= d_ab < 0.044) or (0.0 <= d_bl < 0.018):
                        near_lash_rim = True

                if lash_int >= 9 and near_lash_rim:
                    mgx = float(gx[sy0:sy1, sx0:sx1].mean())
                    mgy = float(gy[sy0:sy1, sx0:sx1].mean())
                    mag = math.hypot(mgx, mgy)
                    if mag > 5.0:
                        deg = math.degrees(math.atan2(mgx, -mgy))
                        if deg < -90.0: deg += 180.0
                        if deg > 90.0: deg -= 180.0
                        if -22.0 <= deg <= 22.0: dcode = 3
                        elif 22.0 < deg < 68.0: dcode = 1
                        elif -68.0 < deg < -22.0: dcode = 0
                        else: dcode = 2
                    else:
                        dx = u - 0.50
                        dcode = 1 if dx < -0.14 else (0 if dx > 0.14 else 2)
                    li24 = int(np.clip(round(((lash_int - 9) / 22.0) * 23.0), 0, 23))
                    bg_eye_mask[r, c] = 32 + dcode * 24 + li24
                else:
                    if b_c is not None and du_out < 0.075:
                        d_above = b_c[0] - v
                        d_below = v - b_c[1]
                        t_arc = (u_c - u_left) / (u_right - u_left)
                        corner_ao = 0.52 + 0.48 * math.sin(math.pi * max(0.0, min(1.0, t_arc)))
                        key_x = 1.0 - 0.30 * (t_arc - 0.35)
                        skin_tone = (p_mean / 255.0) * 0.45 + 0.55
                        b_dith = bayer4(r, c) / 16.0
                        side_fade = max(0.0, 1.0 - du_out / 0.072)

                        if 0.0 < d_above < 0.23 and r >= 6:
                            crease = math.exp(-0.5 * ((d_above - 0.122) / 0.023) ** 2)
                            lid_bulge = math.exp(-0.5 * ((d_above - 0.052) / 0.042) ** 2)
                            brow_lit = math.exp(-0.5 * ((d_above - 0.188) / 0.045) ** 2)
                            root_sh = math.exp(-0.5 * (d_above / 0.018) ** 2) * 0.42
                            top_fade = max(0.0, min(1.0, (0.23 - d_above) / 0.075)) * max(0.0, min(1.0, (r - 6) / 18.0))
                            feather = side_fade * top_fade
                            if feather > b_dith * 0.85 + 0.05:
                                shade = (0.58 * skin_tone + 0.38 * lid_bulge + 0.26 * brow_lit - 0.74 * crease - root_sh) * corner_ao * key_x
                                bg_eye_mask[r, c] = int(np.clip(round(shade * 30.0) + 1, 1, 31))
                        elif 0.0 < d_below < 0.165 and r <= BG_ROWS - 6:
                            if d_below < 0.025 and du_out == 0.0:
                                shelf = 0.84 + 0.16 * (1.0 - abs(d_below - 0.012) / 0.014)
                                shade = shelf * corner_ao * key_x
                                bot_fade = 1.0
                            else:
                                rim_drop = math.exp(-0.5 * ((d_below - 0.042) / 0.018) ** 2) * 0.36
                                bag_lit = math.exp(-0.5 * ((d_below - 0.095) / 0.042) ** 2) * 0.25
                                trough = math.exp(-0.5 * ((d_below - 0.145) / 0.025) ** 2) * 0.32
                                shade = (0.62 * skin_tone + bag_lit - rim_drop - trough) * corner_ao * key_x
                                bot_fade = max(0.0, min(1.0, (0.165 - d_below) / 0.062)) * max(0.0, min(1.0, (BG_ROWS - 6 - r) / 16.0))
                            feather = side_fade * bot_fade
                            if feather > b_dith * 0.85 + 0.05:
                                bg_eye_mask[r, c] = int(np.clip(round(shade * 30.0) + 1, 1, 31))
                        elif du_out > 0.0 and b_c[0] <= v <= b_c[1]:
                            feather = side_fade * 0.75
                            if feather > b_dith * 0.85 + 0.08:
                                shade = (0.34 * skin_tone) * key_x
                                bg_eye_mask[r, c] = int(np.clip(round(shade * 30.0) + 1, 1, 31))

    # ---- B. CROPPED 280x150 DYNAMIC EYE APERTURE + LID BOUNDS + FRACTAL VEIN MAP ----
    dyn_eye_mask = np.zeros((DYN_ROWS, DYN_COLS), dtype=np.uint8)
    dyn_upper_lid_px = np.full(DYN_COLS, 0xFFFF, dtype=np.uint16)
    dyn_lower_lid_px = np.full(DYN_COLS, 0xFFFF, dtype=np.uint16)

    for dc in range(DYN_COLS):
        px = (dc + DYN_C0 + 0.5) * DYN_LOG_CW
        u = (px - eye_x0) / eye_w_px
        b = lid_bounds_uv(u)
        if b is not None:
            dyn_upper_lid_px[dc] = int(np.clip(round(eye_y0 + b[0] * eye_h_px), 0, IMG_H - 1))
            dyn_lower_lid_px[dc] = int(np.clip(round(eye_y0 + b[1] * eye_h_px), 0, IMG_H - 1))

    for dr in range(DYN_ROWS):
        py = (dr + 0.5) * DYN_LOG_CH
        v = (py - eye_y0) / eye_h_px
        if v < 0.0 or v >= 1.0:
            continue
        sy0 = max(0, int((v - 0.5 * DYN_LOG_CH / eye_h_px) * src_h))
        sy1 = min(src_h, int((v + 0.5 * DYN_LOG_CH / eye_h_px) * src_h) + 1)
        for dc in range(DYN_COLS):
            px = (dc + DYN_C0 + 0.5) * DYN_LOG_CW
            u = (px - eye_x0) / eye_w_px
            if u < 0.0 or u >= 1.0:
                continue
            b = lid_bounds_uv(u)
            if b is not None and (v >= b[0]) and (v <= b[1]):
                sx0 = max(0, int((u - 0.5 * DYN_LOG_CW / eye_w_px) * src_w))
                sx1 = min(src_w, int((u + 0.5 * DYN_LOG_CW / eye_w_px) * src_w) + 1)
                patch = lum[sy0:sy1, sx0:sx1]
                p_dark = float(np.percentile(patch, 14))
                dist_top = v - b[0]
                lash_occ = 0
                if dist_top < 0.068 and p_dark < 120.0:
                    lash_occ = int(np.clip(round((120.0 - p_dark) * 1.15 * (1.0 - dist_top / 0.068)), 0, 127))
                dyn_eye_mask[dr, dc] = 0x80 | (lash_occ & 0x7F)

    dyn_vein_map = build_fractal_vein_map_dyn(dyn_eye_mask, dyn_upper_lid_px, dyn_lower_lid_px)
    return (
        dyn_eye_mask, dyn_upper_lid_px, dyn_lower_lid_px, iris_2d, dyn_vein_map,
        bg_eye_mask, bg_upper_lid_px, bg_lower_lid_px,
    )

def build_style_bg():
    im = Image.open(STYLE_SRC).convert("RGB")
    src = np.array(im, dtype=np.float32)
    sh, sw, _ = src.shape

    bg = np.zeros((BG_ROWS, BG_COLS), dtype=np.uint8)
    bg_luma = np.zeros((BG_ROWS, BG_COLS), dtype=np.uint8)
    allowed_base = [48, 49, 50, 51, 52, 53, 54, 55, 13, 14, 15]

    for r in range(BG_ROWS):
        v = (r + 0.5) / BG_ROWS
        sy = int(np.clip(v * sh, 0, sh - 1))
        for c in range(BG_COLS):
            u = (c + 0.5) / BG_COLS
            if u < 0.15:
                su_norm = u * (0.24 / 0.15)
            elif u > 0.89:
                su_norm = 0.89 + (u - 0.89)
            else:
                su_norm = 0.24 + (u - 0.15) * ((0.89 - 0.24) / (0.89 - 0.15))
            sx = int(np.clip(su_norm * sw, 0, sw - 1))

            if 205 <= sy <= 348 and 58 <= sx <= 272:
                sy_s = max(0, sy - 148)
            elif 340 <= sy <= 595 and 515 <= sx <= 682:
                sy_s = max(0, sy - 260)
            else:
                sy_s = sy

            y0, y1 = max(0, sy_s - 1), min(sh, sy_s + 2)
            x0, x1 = max(0, sx - 1), min(sw, sx + 2)
            patch = src[y0:y1, x0:x1]
            mean_rgb = patch.mean(axis=(0, 1))
            r_c, g_c, b_c = patch[:,:,0], patch[:,:,1], patch[:,:,2]
            sat_cyan = np.max(np.minimum(g_c, b_c) - r_c)
            sat_mag = np.max(np.minimum(r_c, b_c) - g_c)
            sat_yel = np.max(np.minimum(r_c, g_c) - b_c)

            zone = 0
            if sat_mag > 58:
                pal = 56 if sat_mag < 125 else 57
                zone = 2
            elif sat_cyan > 40:
                pal = 60 if sat_cyan < 95 else 61
                zone = 2
            elif sat_yel > 68:
                pal = 58 if sat_yel > 118 else 59
                zone = 2
            else:
                pal = nearest_palette(mean_rgb, allowed_base)
                if pal == 48 and (
                    (24 <= r <= 96 and 322 <= c <= 372)
                    or (146 <= r <= 194 and 292 <= c <= 378)
                    or (10 <= r <= 68 and 156 <= c <= 232)
                    or (115 <= r <= 185 and 46 <= c <= 125)
                ):
                    zone = 2

            if c < 46 or c >= 442:
                zone = 1

            l = 0.299*mean_rgb[0] + 0.587*mean_rgb[1] + 0.114*mean_rgb[2]
            bg[r, c] = ((zone & 0x03) << 6) | (pal & 0x3F)
            bg_luma[r, c] = int(np.clip(l, 0, 255))

    return bg, bg_luma

def build_pack(out_path):
    font = build_font_4x5()
    (
        dyn_mask, dyn_upper, dyn_lower, iris_2d, dyn_vein,
        bg_mask, bg_upper, bg_lower,
    ) = build_eye_maps()
    bg_style, bg_luma = build_style_bg()

    # Exact V15 "REY8" binary layout (514,672 bytes = 502.6 KiB):
    buf = bytearray()
    buf += struct.pack("<4sHHHHI", b"REY8", DYN_COLS, DYN_ROWS, BG_COLS, BG_ROWS, DYN_C0)
    for r, g, b in PALETTE:
        buf += bytes([r, g, b])
    buf += font
    buf += dyn_mask.tobytes()
    buf += struct.pack("<" + "H"*DYN_COLS, *dyn_upper.tolist())
    buf += struct.pack("<" + "H"*DYN_COLS, *dyn_lower.tolist())
    buf += iris_2d.tobytes()
    buf += dyn_vein.tobytes()
    buf += bg_mask.tobytes()
    buf += struct.pack("<" + "H"*BG_COLS, *bg_upper.tolist())
    buf += struct.pack("<" + "H"*BG_COLS, *bg_lower.tolist())
    buf += bg_style.tobytes()
    buf += bg_luma.tobytes()
    assert len(buf) == 514672, f"Unexpected pack size: {len(buf)}"

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(buf)
    ap_cells = int(np.count_nonzero(dyn_mask & 0x80))
    print(f"Wrote {out_path}: {len(buf)} bytes ({len(buf)/1024:.1f} KiB), dyn aperture cells={ap_cells}")

if __name__ == "__main__":
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser(description="Build binary REY8 asset pack (assets/eye_pack.bin) from custom eye and style reference images.")
    parser.add_argument("--eye", required=True, help="Path to source eye reference image (PNG/JPG)")
    parser.add_argument("--style", required=True, help="Path to source glitch style reference image (PNG/JPG)")
    parser.add_argument("--out", default=os.path.join(root, "assets", "eye_pack.bin"), help="Output path for eye_pack.bin")
    args = parser.parse_args()
    EYE_SRC = args.eye
    STYLE_SRC = args.style
    build_pack(args.out)
