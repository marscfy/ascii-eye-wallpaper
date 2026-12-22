# ASCII Eye Live Wallpaper

A lightweight, 60 FPS interactive 3D micro-ASCII eye live wallpaper for **Linux** and **Windows**.

Powered by a zero-libc native engine written in [Anthropic's Rattle](https://github.com/anthropics/rattle) (`core_rt/` + `engine/`) with single-pass GPU fragment shaders for Linux, plus a 1:1 WebGL2 port (`web/`) using the exact same pre-baked binary asset pack (`eye_pack.bin`) and GLSL shaders for Windows and cross-desktop setups.

<p align="center">
  <img src="media/demo_tracking.gif" alt="3D Cursor Tracking, Spring Eyelashes & Proximity Pupil Dilation" width="720" />
  <br />
  <sub><em>3D spherical cursor tracking, gyro-style parallax, 64 interactive spring eyelashes, and biological proximity pupil dilation.</em></sub>
</p>

## Interactive Stages

| Click Strain & Border-Inward Nanobot Swarm | Bleeding Collapse → Bloodshot Crimson Mode |
| :---: | :---: |
| ![Click Strain & Nanobots](media/demo_nanobots.gif) | ![Stage 2 Bleeding to Stage 3 Crimson](media/demo_trauma.gif) |
| Clicking the eye triggers blinks, impact shake, creeping red sclera veins, and unleashes 68 autonomous nanobots crawling inward from the borders. | Repeated clicks clamp the sculpted 3D lid shut while 9 arterial blood rivulets pour down, before opening into a bloodshot crimson state. |

## Features

- **3D Spherical Cursor Tracking & Proximity Dilation**: Orthonormal 3D sphere projection tracks your pointer (and touchscreen taps) smoothly, with dual window catchlights, recessed parallax pupil, radial iris spokes, and biological proximity pupil dilation.
- **64 Interactive Spring-Physics Eyelashes**: Critically-damped mascara lash strands bend, part, and spring back as your cursor sweeps across them.
- **Smooth Gyro-Style Parallax**: Spring-damped subtle camera motion tied to cursor position.
- **Progressive Click Trauma & Autonomous Nanobot Swarm**:
  - Starts on a calm textured white micro-ASCII canvas with a cold grey-teal iris.
  - Clicking the eye triggers a blink, impact shake, progressive tension tremor, and creeping sclera blood vessels while a 68-bot autonomous nanobot swarm crawls inward from the screen borders, consuming the white canvas into a crimson/black/chromatic glitch collage with live flipping binary `0`/`1` pockets.
  - Clicking repeatedly clamps the eye shut while 9 arterial blood rivulets pour down (Stage 2), before prying back open in a bloodshot crimson state (Stage 3).
- **Multi-Orientation & Low Overhead**: Preserves circular eyeball geometry across 16:10, 16:9, ultrawide, and portrait monitors, and automatically pauses rendering when obscured by fullscreen/maximized windows or hidden.

---

## Installation — Windows (10 / 11)

No compilation or Python installation required. The `web/` directory is completely self-contained and works offline (even over `file://`).

### Option 1: Lively Wallpaper (Recommended, Free & Open Source)

1. Install **Lively Wallpaper** from the Microsoft Store, [rocksdanister.com/lively](https://www.rocksdanister.com/lively/), or via `winget`:
   ```powershell
   winget install --id rocksdanister.LivelyWallpaper -e
   ```
2. Clone or download this repository:
   ```powershell
   git clone https://github.com/marscfy/ascii-eye-wallpaper.git
   cd ascii-eye-wallpaper
   ```
3. Run the Windows setup script to package and apply the wallpaper:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\install_windows.ps1
   ```
   - Or manually open **Lively Wallpaper** → click **`+` (Add Wallpaper)** → browse to `web\index.html` (or drag-and-drop `build\ascii-eye-wallpaper-windows.zip`).
4. *(Optional)* Enable desktop click interaction in **Lively Settings → Wallpaper → Mouse / Keyboard Input** so clicking the eye triggers blinks, nanobots, and trauma stages.
5. Customize parallax strength, default visual mode, or reset the eye anytime from Lively's **Customize Wallpaper** panel.

### Option 2: Wallpaper Engine (Steam)

1. Clone or download this repository.
2. Open **Wallpaper Engine** → **Wallpaper Editor** → **Open Wallpaper** (or **Open from File**).
3. Select `web\index.html` (the included `web\project.json` provides title, preview, and user properties automatically).
4. Save and apply the wallpaper.

### Instant Preview (Windows)

Double-click `web\index.html` (or run `.\windows\install_windows.ps1 -Preview`) to test it directly in your browser.
- **Left-click eye**: Blink, strain, shake, and unleash the nanobot swarm
- **`B`**: Manual blink
- **`R`**: Reset back to Calm White

---

## Installation — Linux

### Option 1: Native Rattle Engine + GNOME Shell Extension (GNOME 46–51, Wayland & X11)

The GNOME Shell extension runs the native x86-64 Rattle binary (`ascii-eye-rattle`) over a 774 KiB `/dev/shm` double buffer paired with single-pass Cogl GLSL fragment shaders.

#### Prerequisites
- `git`, `python3` with `Pillow` (`PIL`), `gnome-extensions` CLI
- Rust (`cargo`) to build Anthropic's Rattle compiler (`AnTT`) once

#### Build & Install Steps

1. Clone this repository:
   ```bash
   git clone https://github.com/marscfy/ascii-eye-wallpaper.git
   cd ascii-eye-wallpaper
   ```
2. Clone and build [Anthropic's Rattle](https://github.com/anthropics/rattle) toolchain:
   ```bash
   git clone https://github.com/anthropics/rattle rattle-src
   cargo build --release --manifest-path rattle-src/antt/Cargo.toml
   ```
   *(If you already have a Rattle checkout elsewhere, pass `RATTLE_DIR=/path/to/rattle` in the next step.)*
3. Compile the native x86-64 Rattle engine (`build/ascii-eye-rattle`):
   ```bash
   ./tools/build_rattle.sh
   ```
4. Render static layers, bundle, install, and enable the GNOME Shell extension:
   ```bash
   ./tools/install_wallpaper.sh
   ```
5. On Wayland, log out and log back in once so GNOME Shell loads the newly installed extension.

#### Disable / Uninstall (GNOME)
```bash
gnome-extensions disable ascii-eye-wallpaper@rattle
gnome-extensions uninstall ascii-eye-wallpaper@rattle
```

### Option 2: Any Linux Desktop (KDE Plasma, Hyprland, Sway, Xfce, etc.)

- **WebGL2 Desktop Wallpaper (No compilation needed)**: Load `web/index.html` using [Hidamari](https://github.com/jeffshee/hidamari) (Webpage mode), KDE Plasma's HTML/Web Wallpaper plugin, or `linux-wallpaperengine`.
- **Standalone Native Rattle GTK4 Window** *(requires `./tools/build_rattle.sh` + `gjs` & GTK4)*:
  ```bash
  ./tools/preview_live.js
  ```
  Controls: Click eye = Strain & Nanobots | `R` = Reset | `B` = Blink | `F11`/`F` = Fullscreen | `Esc`/`Q` = Quit.
- **24-bit Truecolor ANSI Terminal Preview** *(requires `./tools/build_rattle.sh`)*:
  ```bash
  python3 tools/preview_terminal.py
  ```

---

## Project Structure

```text
.
├── core_rt/src/lib.rt                        # Minimal #![no_std] Rattle core runtime & x86-64 syscalls
├── engine/
│   ├── BUILD.bazel                           # Bazel Rattle binary target
│   ├── specs/Lib.antt & proofs/Lib.antt      # Formal AnTT specification & proof modules
│   └── src/
│       ├── main.rt                           # Engine entry point & /dev/shm IPC daemon
│       ├── math.rt                           # Fixed-point math, Bayer dithering & trauma state machine
│       ├── eye.rt                            # 3D spherical eyeball, sclera, iris & blood rivulets
│       ├── style.rt                          # Calm white paper & brutalist glitch collage shaders
│       ├── lashes.rt                         # 64 critically-damped spring-physics eyelashes
│       ├── nanobots.rt                       # 68-bot border-inward autonomous nanobot swarm
│       ├── raster.rt                         # GPU cell-map & static PNG/PPM rasterizer
│       └── pack.rt                           # Binary REY8 asset pack reader
├── gnome-extension/ascii-eye-wallpaper@rattle/
│   ├── metadata.json                         # GNOME Shell 46-51 extension metadata
│   └── extension.js                          # Cogl GLSL fragment shaders & live wallpaper controller
├── web/
│   ├── index.html                            # Self-contained Windows / cross-platform wallpaper entry
│   ├── eye-wallpaper.js                      # 1:1 WebGL2 shader + JS simulation runtime
│   ├── eye_pack_data.js                      # Base64-packed REY8 asset data (zero-CORS file:// support)
│   ├── LivelyInfo.json & LivelyProperties.json  # Lively Wallpaper manifest & settings
│   ├── project.json                          # Wallpaper Engine manifest & user properties
│   ├── preview.png                           # Wallpaper thumbnail
│   └── assets/                               # Pre-rendered micro-ASCII background & binary layers
├── windows/
│   └── install_windows.ps1                   # Windows packaging & Lively Wallpaper setup script
├── media/                                    # Animated README showcase GIFs
├── assets/                                   # Pre-baked eye_pack.bin & Rattle-rendered PNG layers
└── tools/
    ├── build_rattle.sh                       # Compiles core_rt + engine -> build/ascii-eye-rattle
    ├── install_wallpaper.sh                  # Renders layers & installs GNOME Shell extension
    ├── build_assets.py                       # Optional: regenerate eye_pack.bin from custom images
    ├── sync_web_assets.py                    # Syncs assets/ into web/ after custom asset builds
    ├── preview_live.js                       # Standalone GTK4 live preview (native Rattle engine)
    └── preview_terminal.py                   # 24-bit ANSI terminal preview (native Rattle engine)
```

## Optional: Building Custom Assets

Pre-baked `assets/eye_pack.bin` and static layers are already included so you don't need source images. If you want to bake your own eye + glitch background textures:

```bash
python3 tools/build_assets.py --eye path/to/eye.png --style path/to/glitch.png
./tools/install_wallpaper.sh
python3 tools/sync_web_assets.py
```

## License

MIT License — see [LICENSE](LICENSE).
