#!/usr/bin/env -S gjs -m
// Standalone 60 FPS VSync-locked GTK4 Live Preview for the Native Rattle Engine.
// Works on any Linux desktop environment (Wayland or X11).
// Controls: Click Eye = Strain & Nanobots | R = Reset | B = Blink | F11/F = Fullscreen | Esc/Q = Quit

import Gdk from "gi://Gdk?version=4.0";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Graphene from "gi://Graphene";
import Gsk from "gi://Gsk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";

const BG_W = 1920;
const BG_H = 1200;
const DYN_COLS = 332;
const DYN_ROWS = 150;
const DYN_TEX_H = 152;
const DYN_TEX_BYTES = DYN_COLS * DYN_TEX_H * 4;
const DYN_W = DYN_COLS * 4;
const DYN_H = DYN_ROWS * 5;
const DYN_ROW_STRIDE = DYN_W * 4;
const DYN_X_FRAC = 150.0 / BG_W;
const DYN_W_FRAC = 1660.0 / BG_W;

const NANO_COLS = 320;
const NANO_ROWS = 150;
const NANO_TEX_H = 152;
const NANO_TEX_BYTES = NANO_COLS * NANO_TEX_H * 4;
const NANO_W = NANO_COLS * 4;
const NANO_H = NANO_ROWS * 5;
const NANO_ROW_STRIDE = NANO_W * 4;
const SHM_NANO_BASE = DYN_TEX_BYTES * 2;
const SHM_BYTES = SHM_NANO_BASE + NANO_TEX_BYTES * 2;

const OVERSCAN = 1.07;
const SPRING_K = 68.0;
const SPRING_DAMP = 16.5;

const BIT_ZONES = [
    { key: "l", xF: 0.0,  yF: 0.0,  wF: 0.20, hF: 1.0,  period: 3, cLo: 0.08, cHi: 0.50 },
    { key: "r", xF: 0.80, yF: 0.0,  wF: 0.20, hF: 1.0,  period: 4, cLo: 0.08, cHi: 0.50 },
    { key: "t", xF: 0.20, yF: 0.0,  wF: 0.60, hF: 0.16, period: 5, cLo: 0.35, cHi: 0.85 },
    { key: "b", xF: 0.20, yF: 0.84, wF: 0.60, hF: 0.16, period: 7, cLo: 0.35, cHi: 0.85 },
];

function clamp01(v) {
    return v <= 0.0 ? 0.0 : (v >= 1.0 ? 1.0 : v);
}

function encodeAsciiInto(dst, offset, maxLen, str) {
    const n = Math.min(str.length, maxLen - 1);
    for (let i = 0; i < n; i++) dst[offset + i] = str.charCodeAt(i) & 0x7f;
    dst[offset + n] = 0;
}

function decodeCellMapRows(srcArr, dstU32, cols, r0, r1) {
    const fontOff = 151 * cols * 4;
    const srcU32 = new Uint32Array(srcArr.buffer, srcArr.byteOffset, srcArr.byteLength >>> 2);
    const palU32 = srcU32.subarray(150 * cols, 150 * cols + 64);
    const wPx = cols * 4;
    for (let r = r0; r <= r1; r++) {
        const cellRow = r * cols * 4;
        const yBase = r * 5 * wPx;
        for (let c = 0; c < cols; c++) {
            const o = cellRow + c * 4;
            const xBase = c * 4;
            if (srcArr[o + 3] === 0) {
                for (let ry = 0; ry < 5; ry++) {
                    const p = yBase + ry * wPx + xBase;
                    dstU32[p] = 0; dstU32[p + 1] = 0; dstU32[p + 2] = 0; dstU32[p + 3] = 0;
                }
                continue;
            }
            const gidx = srcArr[o] < 96 ? srcArr[o] : 0;
            const fg = palU32[srcArr[o + 1] & 63];
            const bgI = srcArr[o + 2];
            const bg = bgI > 63 ? 0 : palU32[bgI & 63];
            const fo = fontOff + gidx * 4;
            const r01 = srcArr[fo], r23 = srcArr[fo + 1], r4 = srcArr[fo + 2];
            const bits = [r01 & 15, (r01 >>> 4) & 15, r23 & 15, (r23 >>> 4) & 15, r4 & 15];
            for (let ry = 0; ry < 5; ry++) {
                const rb = bits[ry];
                const p = yBase + ry * wPx + xBase;
                dstU32[p]     = (rb & 8) ? fg : bg;
                dstU32[p + 1] = (rb & 4) ? fg : bg;
                dstU32[p + 2] = (rb & 2) ? fg : bg;
                dstU32[p + 3] = (rb & 1) ? fg : bg;
            }
        }
    }
}

const LayeredEyeCanvas = GObject.registerClass(
    class LayeredEyeCanvas extends Gtk.Widget {
        _init(assets) {
            super._init({
                hexpand: true,
                vexpand: true,
                overflow: Gtk.Overflow.HIDDEN,
            });
            this._bgWhiteTex = assets.bgWhiteTex;
            this._bgGlitchTex = assets.bgGlitchTex;
            this._bitTexMap = assets.bitTexMap;
            this._nanoTex = null;
            this._eyeTex = null;
            this._tx = 0.0;
            this._ty = 0.0;
            this._scale = 1.0;
            this._bitTick = 0;
            this._bitLevel = 0.0;
            this._nanoVisible = false;
            this._nanoFull = false;
        }

        updateState(eyeTex, nanoTex, tx, ty, scale, bitTick, bitLevel, nanoVisible, nanoFull) {
            if (eyeTex) this._eyeTex = eyeTex;
            if (nanoTex) this._nanoTex = nanoTex;
            this._tx = tx;
            this._ty = ty;
            this._scale = scale;
            this._bitTick = bitTick;
            this._bitLevel = bitLevel;
            this._nanoVisible = nanoVisible;
            this._nanoFull = nanoFull;
            this.queue_draw();
        }

        vfunc_snapshot(snapshot) {
            const w = this.get_width();
            const h = this.get_height();
            if (w <= 0 || h <= 0) return;

            const ow = w * OVERSCAN * this._scale;
            const oh = h * OVERSCAN * this._scale;
            const sx = ow / BG_W;
            const sy = oh / BG_H;
            const ox = (w - ow) * 0.5 + this._tx * sx;
            const oy = (h - oh) * 0.5 + this._ty * sy;

            const fullRect = new Graphene.Rect({
                origin: new Graphene.Point({ x: ox, y: oy }),
                size: new Graphene.Size({ width: ow, height: oh }),
            });

            const bgTex = this._nanoFull ? this._bgGlitchTex : this._bgWhiteTex;
            if (bgTex) {
                snapshot.append_scaled_texture(bgTex, Gsk.ScalingFilter.NEAREST, fullRect);
            }

            if (this._nanoVisible && !this._nanoFull && this._nanoTex) {
                snapshot.append_scaled_texture(this._nanoTex, Gsk.ScalingFilter.NEAREST, fullRect);
            }

            for (let zi = 0; zi < BIT_ZONES.length; zi++) {
                const z = BIT_ZONES[zi];
                const pair = this._bitTexMap[z.key];
                if (!pair) continue;
                const op = clamp01((this._bitLevel - z.cLo) / (z.cHi - z.cLo));
                if (op <= 0.005) continue;
                const st = Math.floor(this._bitTick + zi * 2) % z.period;
                if (st === 0) continue;
                const tex = pair[(st & 1) === 1 ? 0 : 1];
                const zr = new Graphene.Rect({
                    origin: new Graphene.Point({ x: ox + ow * z.xF, y: oy + oh * z.yF }),
                    size: new Graphene.Size({ width: ow * z.wF, height: oh * z.hF }),
                });
                snapshot.push_opacity(op);
                snapshot.append_scaled_texture(tex, Gsk.ScalingFilter.NEAREST, zr);
                snapshot.pop();
            }

            if (this._eyeTex) {
                const eyeRect = new Graphene.Rect({
                    origin: new Graphene.Point({ x: ox + ow * DYN_X_FRAC, y: oy }),
                    size: new Graphene.Size({ width: ow * DYN_W_FRAC, height: oh }),
                });
                snapshot.append_scaled_texture(this._eyeTex, Gsk.ScalingFilter.NEAREST, eyeRect);
            }
        }
    }
);

const scriptFile = Gio.File.new_for_path(GLib.path_get_dirname(import.meta.url.replace("file://", "")));
const rootDir = scriptFile.get_parent().get_path();
const binPath = GLib.build_filenamev([rootDir, "build", "ascii-eye-rattle"]);
const packPath = GLib.build_filenamev([rootDir, "assets", "eye_pack.bin"]);
const assetsDir = GLib.build_filenamev([rootDir, "assets"]);

if (!GLib.file_test(binPath, GLib.FileTest.IS_EXECUTABLE)) {
    printerr(`error: compiled Rattle binary missing at ${binPath}. Run ./tools/build_rattle.sh first.`);
    imports.system.exit(1);
}

const app = new Gtk.Application({ application_id: "dev.rattle.AsciiEyePreview" });

app.connect("activate", () => {
    const bgWhiteTex = Gdk.Texture.new_from_filename(GLib.build_filenamev([assetsDir, "eye_bg_white.png"]));
    const bgGlitchTex = Gdk.Texture.new_from_filename(GLib.build_filenamev([assetsDir, "eye_bg_base.png"]));
    const bitTexMap = {};
    for (const z of BIT_ZONES) {
        const p0 = GLib.build_filenamev([assetsDir, `eye_bits_${z.key}_0.png`]);
        const p1 = GLib.build_filenamev([assetsDir, `eye_bits_${z.key}_1.png`]);
        if (GLib.file_test(p0, GLib.FileTest.EXISTS) && GLib.file_test(p1, GLib.FileTest.EXISTS)) {
            bitTexMap[z.key] = [Gdk.Texture.new_from_filename(p0), Gdk.Texture.new_from_filename(p1)];
        }
    }

    const shmPath = `/dev/shm/rattle-preview-${GLib.get_user_name()}-${GLib.get_monotonic_time()}.rgba`;
    const shmFile = Gio.File.new_for_path(shmPath);
    const shmStream = shmFile.replace(null, false, Gio.FileCreateFlags.PRIVATE, null);
    shmStream.truncate(SHM_BYTES, null);
    shmStream.close(null);
    const mapped = GLib.MappedFile.new(shmPath, false);
    const allBytes = mapped.get_bytes();

    const eyeRgba = new Uint8Array(DYN_W * DYN_H * 4);
    const eyeU32 = new Uint32Array(eyeRgba.buffer);
    const nanoRgba = new Uint8Array(NANO_W * NANO_H * 4);
    const nanoU32 = new Uint32Array(nanoRgba.buffer);

    const proc = Gio.Subprocess.new(
        [binPath],
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE
    );
    const stdin = proc.get_stdin_pipe();
    const stdout = proc.get_stdout_pipe();

    const initBuf = new Uint8Array(256);
    initBuf[0] = 73; initBuf[1] = 78; initBuf[2] = 73; initBuf[3] = 84;
    initBuf[4] = 0;
    encodeAsciiInto(initBuf, 5, 123, packPath);
    encodeAsciiInto(initBuf, 128, 128, shmPath);
    stdin.write_all(initBuf, null);

    const baseTitle = "ASCII Eye Live Wallpaper (Rattle) — [Click Eye | R Reset | B Blink | F11 Fullscreen]";
    const win = new Gtk.ApplicationWindow({
        application: app,
        title: baseTitle,
        default_width: 1280,
        default_height: 800,
    });

    const canvas = new LayeredEyeCanvas({ bgWhiteTex, bgGlitchTex, bitTexMap });
    win.set_child(canvas);

    let rawNormX = 0.0, rawNormY = 0.0;
    let camX = 0.0, camY = 0.0, velX = 0.0, velY = 0.0;
    let shakePhase = 0.0, tension = 0.0, shake = 0.0, strain = 0.0, stage = 0;
    let nanoVisible = false, nanoFull = false;
    let blinkReq = false, clickReq = false, resetReq = false;
    let inFlight = false, closed = false, forceNext = true, animActive = false;

    const startUs = GLib.get_monotonic_time();
    let lastUs = startUs, lastMoveUs = startUs, lastReqUs = 0;
    let fpsFrames = 0, fpsStartUs = startUs;
    const reqBuf = new Uint8Array(16);
    const reqView = new DataView(reqBuf.buffer);
    const cancellable = new Gio.Cancellable();

    const motion = new Gtk.EventControllerMotion();
    motion.connect("motion", (_ctrl, x, y) => {
        const w = Math.max(1, canvas.get_width());
        const h = Math.max(1, canvas.get_height());
        rawNormX = Math.max(-1, Math.min(1, (x / w) * 2 - 1));
        rawNormY = Math.max(-1, Math.min(1, (y / h) * 2 - 1));
        lastMoveUs = GLib.get_monotonic_time();
    });
    canvas.add_controller(motion);

    const click = new Gtk.GestureClick({ button: 1 });
    click.connect("pressed", (_g, _nPress, x, y) => {
        const w = Math.max(1, canvas.get_width());
        const h = Math.max(1, canvas.get_height());
        const dx = (x / w - 0.51) / 0.34;
        const dy = (y / h - 0.52) / 0.31;
        if (dx * dx + dy * dy <= 1.0) {
            clickReq = true;
            lastMoveUs = GLib.get_monotonic_time();
            shake = Math.min(1.0, Math.max(shake, 0.45 + tension * 0.55));
            shakePhase = 0.0;
        }
    });
    canvas.add_controller(click);

    const keys = new Gtk.EventControllerKey();
    keys.connect("key-pressed", (_ctrl, keyval) => {
        if (keyval === Gdk.KEY_Escape || keyval === Gdk.KEY_q || keyval === Gdk.KEY_Q) {
            win.close(); return true;
        }
        if (keyval === Gdk.KEY_F11 || keyval === Gdk.KEY_f || keyval === Gdk.KEY_F) {
            if (win.is_fullscreen()) win.unfullscreen(); else win.fullscreen();
            return true;
        }
        if (keyval === Gdk.KEY_b || keyval === Gdk.KEY_B) { blinkReq = true; return true; }
        if (keyval === Gdk.KEY_r || keyval === Gdk.KEY_R) { resetReq = true; return true; }
        return false;
    });
    win.add_controller(keys);

    canvas.add_tick_callback(() => {
        if (closed) return GLib.SOURCE_REMOVE;
        const nowUs = GLib.get_monotonic_time();
        const dt = Math.min(0.05, Math.max(0.004, (nowUs - lastUs) / 1_000_000));
        lastUs = nowUs;

        fpsFrames++;
        if (nowUs - fpsStartUs >= 1_000_000) {
            const fps = (fpsFrames * 1_000_000) / (nowUs - fpsStartUs);
            win.set_title(`${baseTitle} | ${fps.toFixed(1)} FPS`);
            fpsFrames = 0;
            fpsStartUs = nowUs;
        }

        const ax = (-rawNormX - camX) * SPRING_K - velX * SPRING_DAMP;
        const ay = (-rawNormY - camY) * SPRING_K - velY * SPRING_DAMP;
        velX += ax * dt; velY += ay * dt;
        camX = Math.max(-1, Math.min(1, camX + velX * dt));
        camY = Math.max(-1, Math.min(1, camY + velY * dt));

        shakePhase += dt * (46.0 + tension * 34.0);
        shake = Math.max(0.0, shake - dt * 2.8);
        const impactAmp = shake * shake * 26.0;
        const impactX = Math.sin(shakePhase * 1.37) * impactAmp;
        const impactY = Math.cos(shakePhase * 1.91) * impactAmp * 0.82;
        const tBase = Math.max(0.0, tension - 0.12);
        const tremorAmp = tBase * tBase * 8.5;
        const tremorX = Math.sin(shakePhase * 2.3) * tremorAmp;
        const tremorY = Math.cos(shakePhase * 2.9) * tremorAmp * 0.75;

        const maxX = (BG_W * (OVERSCAN - 1.0)) * 0.5 - 8;
        const maxY = (BG_H * (OVERSCAN - 1.0)) * 0.5 - 8;
        const ex = camX * maxX * 0.65 + impactX + tremorX;
        const ey = camY * maxY * 0.65 + impactY + tremorY;
        const eyeScale = 1.0 + tension * 0.022 + shake * 0.018;

        const timeMs = Math.floor((nowUs - startUs) / 1000) >>> 0;
        const bitStepMs = tension > 0.55 || stage === 2 ? 85 : (tension > 0.16 ? 120 : 170);
        const bitTick = Math.floor(timeMs / bitStepMs);
        const bitLevel = nanoFull ? 1.0 : strain;

        canvas.updateState(null, null, ex, ey, eyeScale, bitTick, bitLevel, nanoVisible, nanoFull);

        if (inFlight) return GLib.SOURCE_CONTINUE;
        const isMoving = (nowUs - lastMoveUs) < 750_000;
        let minInt = 240_000;
        if (forceNext || clickReq || blinkReq || resetReq || isMoving || animActive || tension >= 0.05 || stage === 2) {
            minInt = 0;
        } else if (stage === 3 || strain > 0.001) {
            minInt = 33_000;
        }
        if (minInt > 0 && (nowUs - lastReqUs) < minInt) return GLib.SOURCE_CONTINUE;
        lastReqUs = nowUs;

        let flags = (forceNext ? 1 : 0) | 64;
        forceNext = false;
        if (blinkReq) { flags |= 2; blinkReq = false; }
        if (clickReq) { flags |= 16; clickReq = false; }
        if (resetReq) { flags |= 32; resetReq = false; }

        reqView.setInt32(0, Math.round(rawNormX * 256), true);
        reqView.setInt32(4, Math.round(rawNormY * 256), true);
        reqView.setUint32(8, timeMs, true);
        reqView.setUint32(12, flags, true);

        inFlight = true;
        stdin.write_all(reqBuf, cancellable);
        stdout.read_bytes_async(48, GLib.PRIORITY_HIGH, cancellable, (os, rRes) => {
            inFlight = false;
            if (closed) return;
            try {
                const rep = os.read_bytes_finish(rRes);
                if (!rep || rep.get_size() < 48) return;
                const arr = rep.toArray();
                const dv = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
                const metaVal = dv.getUint32(0, true);
                const dirty = dv.getUint32(4, true);
                const eyeRows = dv.getUint32(8, true);
                const nanoRows = dv.getUint32(12, true);
                const slot = metaVal & 1;
                const nanoSlot = (metaVal >>> 1) & 1;
                animActive = (metaVal & 4) !== 0;
                const strainQ5 = (metaVal >>> 3) & 31;
                tension = ((metaVal >>> 8) & 255) / 255.0;
                const sQ8 = ((metaVal >>> 16) & 255) / 255.0;
                if (sQ8 > shake) shake = sQ8;
                strain = clamp01(strainQ5 / 31.0);
                stage = (metaVal >>> 24) & 3;
                const nanoDirty = ((metaVal >>> 26) & 1) !== 0;
                nanoVisible = ((metaVal >>> 27) & 1) !== 0;
                nanoFull = ((metaVal >>> 28) & 1) !== 0;
                const palDirty = ((metaVal >>> 29) & 1) !== 0;
                const eyeFull = ((metaVal >>> 30) & 1) !== 0;
                const nanoFullUp = ((metaVal >>> 31) & 1) !== 0;

                let newEyeTex = null;
                let newNanoTex = null;
                if (dirty > 0 || palDirty || eyeFull) {
                    const src = GLib.Bytes.new_from_bytes(allBytes, slot * DYN_TEX_BYTES, DYN_TEX_BYTES).toArray();
                    const r0 = (eyeFull || palDirty) ? 0 : (eyeRows & 0xffff);
                    const r1 = (eyeFull || palDirty) ? (DYN_ROWS - 1) : (eyeRows >>> 16);
                    decodeCellMapRows(src, eyeU32, DYN_COLS, r0, r1);
                    newEyeTex = Gdk.MemoryTexture.new(
                        DYN_W, DYN_H, Gdk.MemoryFormat.R8G8B8A8, new GLib.Bytes(eyeRgba), DYN_ROW_STRIDE
                    );
                }
                if (nanoDirty && !nanoFull) {
                    const src = GLib.Bytes.new_from_bytes(allBytes, SHM_NANO_BASE + nanoSlot * NANO_TEX_BYTES, NANO_TEX_BYTES).toArray();
                    const r0 = nanoFullUp ? 0 : (nanoRows & 0xffff);
                    const r1 = nanoFullUp ? (NANO_ROWS - 1) : (nanoRows >>> 16);
                    decodeCellMapRows(src, nanoU32, NANO_COLS, r0, r1);
                    newNanoTex = Gdk.MemoryTexture.new(
                        NANO_W, NANO_H, Gdk.MemoryFormat.R8G8B8A8, new GLib.Bytes(nanoRgba), NANO_ROW_STRIDE
                    );
                }
                if (newEyeTex || newNanoTex) {
                    canvas.updateState(newEyeTex, newNanoTex, ex, ey, eyeScale, bitTick, nanoFull ? 1.0 : strain, nanoVisible, nanoFull);
                }
            } catch (_) {}
        });
        return GLib.SOURCE_CONTINUE;
    });

    win.connect("close-request", () => {
        closed = true;
        cancellable.cancel();
        try {
            const bye = new Uint8Array(16);
            new DataView(bye.buffer).setInt32(0, -9999, true);
            stdin.write_all(bye, null);
            stdin.close(null);
        } catch (_) {}
        try { proc.force_exit(); } catch (_) {}
        try { GLib.unlink(shmPath); } catch (_) {}
        return false;
    });

    win.present();
});

app.run([]);
