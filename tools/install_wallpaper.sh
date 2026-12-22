#!/bin/bash
# Packs, installs, and enables the GNOME Shell ASCII Eye Live Wallpaper extension.
# Renders all static GPU layers & Overview snapshots natively from `build/ascii-eye-rattle`,
# bundles the self-contained wallpaper-only extension zip, and enables it via `gnome-extensions`.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
UUID="ascii-eye-wallpaper@rattle"
SRC_EXT="$ROOT/gnome-extension/$UUID"
BIN="$ROOT/build/ascii-eye-rattle"
PACK="$ROOT/assets/eye_pack.bin"
ASSETS_DIR="$ROOT/assets"
BUNDLE="$ROOT/build/${UUID}.shell-extension.zip"

if [ ! -x "$BIN" ]; then
    echo "error: compiled Rattle binary missing at $BIN. Run ./tools/build_rattle.sh first." >&2
    exit 1
fi
if [ ! -f "$PACK" ]; then
    echo "error: asset pack missing at $PACK." >&2
    exit 1
fi

# Render static GPU background layers & Overview snapshots natively from the Rattle binary:
python3 - "$BIN" "$PACK" "$ASSETS_DIR" <<'EOF'
import io, os, sys, struct, subprocess
from PIL import Image

bin_path, pack_path, assets_dir = sys.argv[1:4]

def make_init(mode, shm_path=""):
    buf = bytearray(256)
    buf[0:4] = b"INIT"
    buf[4] = mode
    pb = pack_path.encode() + b"\x00"
    buf[5:5+len(pb)] = pb
    if shm_path:
        sb = shm_path.encode() + b"\x00"
        buf[128:128+len(sb)] = sb
    return bytes(buf)

# 1. Mode 5: Full 1920x1200 (480x240 @ 4x5) calm textured white ASCII canvas + alabaster 3D eyelids
p5 = subprocess.Popen([bin_path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
raw5, err5 = p5.communicate(make_init(5), timeout=30)
if p5.returncode != 0 or not raw5.startswith(b"P6\n1920 1200\n255\n"):
    raise RuntimeError(f"Rattle mode 5 failed: rc={p5.returncode}, len={len(raw5)}, err={err5}")
bg_white = Image.open(io.BytesIO(raw5)).convert("RGB")
bg_white_path = os.path.join(assets_dir, "eye_bg_white.png")
bg_white.save(bg_white_path, optimize=True)
print(f"[install] Mode 5 -> {bg_white_path} ({os.path.getsize(bg_white_path)//1024} KiB)")

# 2. Mode 3: Full 1920x1200 (480x240 @ 4x5) brutalist glitch collage + dark sculpted 3D eyelids
p3 = subprocess.Popen([bin_path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
raw3, err3 = p3.communicate(make_init(3), timeout=30)
if p3.returncode != 0 or not raw3.startswith(b"P6\n1920 1200\n255\n"):
    raise RuntimeError(f"Rattle mode 3 failed: rc={p3.returncode}, len={len(raw3)}, err={err3}")
bg_glitch = Image.open(io.BytesIO(raw3)).convert("RGB")
bg_glitch_path = os.path.join(assets_dir, "eye_bg_base.png")
bg_glitch.save(bg_glitch_path, optimize=True)
print(f"[install] Mode 3 -> {bg_glitch_path} ({os.path.getsize(bg_glitch_path)//1024} KiB)")

# 3. Mode 4: Two distinct binary '0'/'1' pocket variations, cropped into 4 zero-upload overlay zones
ZONES = {
    "l": (0,    0,    384,  1200),
    "r": (1536, 0,    1920, 1200),
    "t": (384,  0,    1536, 192),
    "b": (384,  1008, 1536, 1200),
}
for fi, seed in enumerate((17, 53)):
    p4 = subprocess.Popen([bin_path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    inp4 = make_init(4) + struct.pack("<iiII", 0, 0, seed, 0)
    raw4, err4 = p4.communicate(inp4, timeout=30)
    if p4.returncode != 0 or len(raw4) != 1920 * 1200 * 4:
        raise RuntimeError(f"Rattle mode 4 (seed={seed}) failed: rc={p4.returncode}, len={len(raw4)}, err={err4}")
    bits_full = Image.frombytes("RGBA", (1920, 1200), raw4)
    for zname, box in ZONES.items():
        zpath = os.path.join(assets_dir, f"eye_bits_{zname}_{fi}.png")
        bits_full.crop(box).save(zpath, optimize=True)

# 4. Mode 0 (flags | 64 full CPU cell-map): Render static Overview snapshots natively from Rattle
shm_tmp = f"/dev/shm/rattle-install-static-{os.getpid()}.rgba"
DYN_COLS, DYN_ROWS, DYN_TEX_H = 332, 150, 152
DYN_TEX_BYTES = DYN_COLS * DYN_TEX_H * 4
NANO_TEX_BYTES = 320 * 152 * 4

def decode_cellmap_rgba(raw_bytes):
    mv = memoryview(raw_bytes)
    pal_off = 150 * DYN_COLS * 4
    pal = [bytes(mv[pal_off + i*4 : pal_off + i*4 + 4]) for i in range(64)]
    font_off = 151 * DYN_COLS * 4
    glyph_rows = []
    for g in range(96):
        r01 = mv[font_off + g*4]
        r23 = mv[font_off + g*4 + 1]
        r4  = mv[font_off + g*4 + 2]
        glyph_rows.append((r01 & 15, (r01 >> 4) & 15, r23 & 15, (r23 >> 4) & 15, r4 & 15))
    out = bytearray(DYN_COLS * 4 * DYN_ROWS * 5 * 4)
    row_stride = DYN_COLS * 4 * 4
    zero4 = b"\x00\x00\x00\x00"
    for r in range(DYN_ROWS):
        c_row_off = r * DYN_COLS * 4
        y_base = r * 5 * row_stride
        for c in range(DYN_COLS):
            o = c_row_off + c * 4
            if mv[o + 3] == 0:
                continue
            gidx = mv[o]
            fg = pal[mv[o + 1] & 63]
            bg_i = mv[o + 2]
            bg = zero4 if bg_i > 63 else pal[bg_i & 63]
            bits5 = glyph_rows[gidx if gidx < 96 else 0]
            x_off = c * 16
            for ry in range(5):
                rb = bits5[ry]
                p = y_base + ry * row_stride + x_off
                out[p:p+4]     = fg if (rb & 8) else bg
                out[p+4:p+8]   = fg if (rb & 4) else bg
                out[p+8:p+12]  = fg if (rb & 2) else bg
                out[p+12:p+16] = fg if (rb & 1) else bg
    return Image.frombytes("RGBA", (DYN_COLS * 4, DYN_ROWS * 5), bytes(out))

try:
    with open(shm_tmp, "wb") as f:
        f.truncate(DYN_TEX_BYTES * 2 + NANO_TEX_BYTES * 2)

    p0 = subprocess.Popen([bin_path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    p0.stdin.write(make_init(0, shm_tmp))

    def step_req(cx, cy, t_ms, flags):
        p0.stdin.write(struct.pack("<iiII", cx, cy, t_ms, flags))
        p0.stdin.flush()
        rep = p0.stdout.read(48)
        if len(rep) < 48:
            raise RuntimeError(f"Short Rattle reply: {len(rep)}")
        meta, dirty, _, _ = struct.unpack("<IIII", rep[:16])
        return meta, dirty, (meta >> 3) & 31

    # Calm white snapshot (frame 0, strain=0 -> cold grey-teal iris)
    meta, dirty, strain = step_req(0, 0, 1000, 1 | 64)
    slot = meta & 1
    with open(shm_tmp, "rb") as f:
        f.seek(slot * DYN_TEX_BYTES)
        dyn_white = decode_cellmap_rgba(f.read(DYN_TEX_BYTES)).resize((1660, 1200), Image.NEAREST)
    comp_white = bg_white.convert("RGBA")
    comp_white.alpha_composite(dyn_white, (150, 0))
    static_white_path = os.path.join(assets_dir, "eye_wallpaper_static_white.png")
    comp_white.convert("RGB").save(static_white_path, optimize=True)
    print(f"[install] Overview White  -> {static_white_path} ({os.path.getsize(static_white_path)//1024} KiB)")

    # Advance 6 clicks + bleed-out (3.6s) + open reveal -> Stage 3 bloody crimson eye
    t = 1050
    for _ in range(6):
        step_req(0, 0, t, 16); t += 50
    for _ in range(45):
        step_req(0, 0, t, 0); t += 90
    for _ in range(25):
        meta, dirty, strain = step_req(0, 0, t, 0); t += 32
    meta, dirty, strain = step_req(0, 0, t, 1 | 64)
    slot = meta & 1
    with open(shm_tmp, "rb") as f:
        f.seek(slot * DYN_TEX_BYTES)
        dyn_bloody = decode_cellmap_rgba(f.read(DYN_TEX_BYTES)).resize((1660, 1200), Image.NEAREST)
    comp_glitch = bg_glitch.convert("RGBA")
    comp_glitch.alpha_composite(dyn_bloody, (150, 0))
    static_glitch_path = os.path.join(assets_dir, "eye_wallpaper_static_glitch.png")
    comp_glitch.convert("RGB").save(static_glitch_path, optimize=True)
    comp_white.convert("RGB").save(os.path.join(assets_dir, "eye_wallpaper_static.png"), optimize=True)
    print(f"[install] Overview Glitch -> {static_glitch_path} ({os.path.getsize(static_glitch_path)//1024} KiB, stage={(meta>>24)&3})")

    p0.stdin.write(struct.pack("<iiII", -9999, 0, 0, 0))
    p0.stdin.flush()
    p0.wait(timeout=10)
finally:
    if os.path.exists(shm_tmp):
        os.unlink(shm_tmp)
EOF

TMP_STAGE=$(mktemp -d)
trap 'rm -rf "$TMP_STAGE"' EXIT
cp -f "$SRC_EXT/metadata.json" "$SRC_EXT/extension.js" "$TMP_STAGE/"
cp -f "$BIN" "$TMP_STAGE/ascii-eye-rattle"
cp -f "$PACK" "$TMP_STAGE/eye_pack.bin"
cp -f "$ASSETS_DIR/eye_bg_white.png" "$TMP_STAGE/"
cp -f "$ASSETS_DIR/eye_bg_base.png" "$TMP_STAGE/"
cp -f "$ASSETS_DIR/eye_wallpaper_static_white.png" "$TMP_STAGE/"
cp -f "$ASSETS_DIR/eye_wallpaper_static_glitch.png" "$TMP_STAGE/"
cp -f "$ASSETS_DIR/eye_wallpaper_static.png" "$TMP_STAGE/"
cp -f "$ASSETS_DIR/eye_bits_"*.png "$TMP_STAGE/"
chmod 755 "$TMP_STAGE/ascii-eye-rattle"

(cd "$TMP_STAGE" && python3 -c "
import zipfile, os
with zipfile.ZipFile('$BUNDLE', 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk('.'):
        dirs.sort()
        for fn in sorted(files):
            rel = os.path.relpath(os.path.join(root, fn), '.')
            info = zipfile.ZipInfo(rel)
            st = os.stat(rel)
            info.external_attr = (st.st_mode & 0xFFFF) << 16
            with open(rel, 'rb') as f:
                zf.writestr(info, f.read())
")

echo "[install] Built self-contained extension bundle: $BUNDLE ($(du -h "$BUNDLE" | cut -f1))"
gnome-extensions install --force "$BUNDLE"
chmod 755 "$HOME/.local/share/gnome-shell/extensions/$UUID/ascii-eye-rattle"
sleep 0.5
gnome-extensions enable "$UUID" 2>&1 || true
gnome-extensions info "$UUID" 2>&1 || true
