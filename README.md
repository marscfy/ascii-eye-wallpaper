# ASCII Eye Live Wallpaper

An interactive ASCII eye live wallpaper for Linux and Windows. Built in [Rattle](https://github.com/anthropics/rattle) for Linux, with a WebGL2 version in `web/` for Windows and other desktops.

**[Try the live browser demo](https://marscfy.github.io/ascii-eye-wallpaper/)** (move your mouse, brush the lashes, click the eye, press `R` to reset).

<p align="center">
  <img src="media/demo_tracking.gif" alt="Cursor tracking, eyelashes, and pupil dilation" width="700" />
</p>

| Clicking and nanobots | Bleeding and bloodshot mode |
| :---: | :---: |
| ![Click strain and nanobot swarm](media/demo_nanobots.gif) | ![Bleeding lid opening into bloodshot eye](media/demo_trauma.gif) |

## What it does

- Follows your cursor and shifts the background slightly as you move the mouse.
- Lashes bend when you brush past them, and the pupil dilates when the cursor gets close.
- Clicking the eye makes it blink and shake while nanobots creep in from the edges, replacing the white background with a red glitch collage.
- Clicking it enough forces the eye shut while blood drips out, then opens back up bloodshot.
- Pauses automatically when a fullscreen or maximized window covers the desktop.

## Windows

You do not need to compile anything on Windows. Everything runs offline from the `web/` folder.

### Lively Wallpaper (free)

1. Install [Lively Wallpaper](https://www.rocksdanister.com/lively/) from the Microsoft Store or with `winget`:
   ```powershell
   winget install --id rocksdanister.LivelyWallpaper -e
   ```
2. Download `ascii-eye-wallpaper-windows.zip` from the [latest release](https://github.com/marscfy/ascii-eye-wallpaper/releases/latest) and drag it straight into Lively Wallpaper.
   - Or clone the repo and run `powershell -ExecutionPolicy Bypass -File .\windows\install_windows.ps1` (or pick `web\index.html` manually in Lively).
3. Turn on mouse input in Lively's wallpaper settings if you want desktop clicks to trigger the eye effects.

### Wallpaper Engine

1. Clone or download this repo.
2. In Wallpaper Engine, open the Wallpaper Editor, pick Open from File, and select `web\index.html`.
3. Save and apply it.

### Quick browser preview

Open `web\index.html` in a browser (or run `.\windows\install_windows.ps1 -Preview`). Click the eye to trigger the effects, press `B` to blink, or press `R` to reset to white.

## Linux

### GNOME (46 to 51)

You need `git`, `python3` with `Pillow`, `gnome-extensions`, and Rust (`cargo`) to compile Rattle once.

1. Clone this repo and build [Rattle](https://github.com/anthropics/rattle):
   ```bash
   git clone https://github.com/marscfy/ascii-eye-wallpaper.git
   cd ascii-eye-wallpaper
   git clone https://github.com/anthropics/rattle rattle-src
   cargo build --release --manifest-path rattle-src/antt/Cargo.toml
   ```
   If you already have Rattle cloned elsewhere, pass `RATTLE_DIR=/path/to/rattle` in the next step.
2. Build the engine and install the extension:
   ```bash
   ./tools/build_rattle.sh
   ./tools/install_wallpaper.sh
   ```
3. On Wayland, log out and back in once so GNOME loads the extension.

To remove it later:
```bash
gnome-extensions disable ascii-eye-wallpaper@rattle
gnome-extensions uninstall ascii-eye-wallpaper@rattle
```

### Other Linux desktops

Load `web/index.html` with [Hidamari](https://github.com/jeffshee/hidamari), KDE's HTML wallpaper plugin, or `linux-wallpaperengine`.

If you built the native engine above, you can also test it in a window (`./tools/preview_live.js`) or in a terminal (`python3 tools/preview_terminal.py`).

## License

MIT. See [LICENSE](LICENSE).

---

<sub>AI tools were used to assist in making this project.</sub>
