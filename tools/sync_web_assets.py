#!/usr/bin/env python3
"""Syncs rendered static layers and eye_pack.bin into web/ for Windows & browser builds."""
import base64
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
WEB = os.path.join(ROOT, "web")
WEB_ASSETS = os.path.join(WEB, "assets")

os.makedirs(WEB_ASSETS, exist_ok=True)

for name in [
    "eye_bg_white.png",
    "eye_bg_base.png",
    "eye_bits_l_0.png", "eye_bits_l_1.png",
    "eye_bits_r_0.png", "eye_bits_r_1.png",
    "eye_bits_t_0.png", "eye_bits_t_1.png",
    "eye_bits_b_0.png", "eye_bits_b_1.png",
]:
    src = os.path.join(ASSETS, name)
    if os.path.exists(src):
        shutil.copy2(src, os.path.join(WEB_ASSETS, name))

static_white = os.path.join(ASSETS, "eye_wallpaper_static_white.png")
if os.path.exists(static_white):
    shutil.copy2(static_white, os.path.join(WEB, "preview.png"))

pack_path = os.path.join(ASSETS, "eye_pack.bin")
with open(pack_path, "rb") as f:
    b64 = base64.b64encode(f.read()).decode("ascii")

out_js = os.path.join(WEB, "eye_pack_data.js")
with open(out_js, "w", encoding="utf-8") as f:
    f.write("// Pre-baked Rattle REY8 binary asset pack (generated from assets/eye_pack.bin)\n")
    f.write(f'window.EYE_PACK_B64 = "{b64}";\n')

print(f"[sync] Updated web/assets/ and {out_js} ({len(b64)} chars)")
