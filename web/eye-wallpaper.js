// ASCII Eye Live Wallpaper — 60 FPS WebGL2 Cross-Platform Engine (Windows & Linux)
// 1:1 port of the native Rattle simulation + single-pass GLSL 3D micro-ASCII fragment shaders.
// Works natively in Lively Wallpaper, Wallpaper Engine, Hidamari, KDE HTML Wallpaper, and browsers.
"use strict";

(() => {
    const BG_W = 1920;
    const BG_H = 1200;
    const BG_COLS = 480;
    const BG_ROWS = 240;

    const DYN_COLS = 332;
    const DYN_ROWS = 150;
    const DYN_TEX_H = 152;
    const DYN_CELLS = DYN_COLS * DYN_ROWS;
    const DYN_X0_PX = 150;
    const DYN_LOG_CW = 5;
    const DYN_LOG_CH = 8;
    const DYN_X_FRAC = 150.0 / BG_W;
    const DYN_W_FRAC = 1660.0 / BG_W;

    const NANO_COLS = 320;
    const NANO_ROWS = 150;
    const NANO_TEX_H = 152;
    const NANO_CELLS = NANO_COLS * NANO_ROWS;

    // REY8 binary asset pack offsets (matches engine/src/pack.rt)
    const PACK_SIZE = 514672;
    const OFF_PALETTE = 16;
    const OFF_FONT = 208;
    const OFF_DYN_MASK = 688;
    const OFF_DYN_UPPER = 50488;
    const OFF_DYN_LOWER = 51152;
    const OFF_IRIS_2D = 51816;
    const OFF_DYN_VEIN = 117352;
    const OFF_BG_MASK = 167152;
    const OFF_BG_STYLE = 284272;
    const OFF_BG_LUMA = 399472;

    const OVERSCAN = 1.07;
    const SPRING_K = 68.0;
    const SPRING_DAMP = 16.5;

    const BIT_ZONES = [
        { key: "l", xF: 0.0,  yF: 0.0,  wF: 0.20, hF: 1.0,  period: 3, cLo: 0.08, cHi: 0.50 },
        { key: "r", xF: 0.80, yF: 0.0,  wF: 0.20, hF: 1.0,  period: 4, cLo: 0.08, cHi: 0.50 },
        { key: "t", xF: 0.20, yF: 0.0,  wF: 0.60, hF: 0.16, period: 5, cLo: 0.35, cHi: 0.85 },
        { key: "b", xF: 0.20, yF: 0.84, wF: 0.60, hF: 0.16, period: 7, cLo: 0.35, cHi: 0.85 },
    ];

    const CALM_R = [5, 12, 22, 35, 52, 72, 95, 120, 146, 172, 198, 222, 242];
    const CALM_G = [10, 24, 42, 64, 88, 112, 136, 160, 184, 206, 224, 238, 249];
    const CALM_B = [12, 28, 48, 72, 96, 118, 142, 164, 188, 210, 226, 240, 250];

    const BLOOD_S_COL = [71, 96, 127, 151, 181, 208, 245, 272, 288];
    const BLOOD_S_DELAY = [240, 580, 160, 410, 110, 690, 290, 490, 70];
    const BLOOD_S_SPD = [23, 16, 28, 19, 32, 15, 26, 19, 33];
    const BLOOD_S_HALF = [3, 2, 3, 2, 3, 2, 3, 2, 3];

    // -------------------------------------------------------------------------
    // Exact integer helpers matching engine/src/math.rt
    // -------------------------------------------------------------------------
    function clamp01(v) { return v <= 0 ? 0 : (v >= 1 ? 1 : v); }
    function clampI(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
    function absI(x) { return x < 0 ? -x : x; }
    function idiv(a, b) { return (a / b) | 0; }
    function isqrt(n) { return Math.floor(Math.sqrt(n >>> 0)) | 0; }

    function hash32(x) {
        x = (x >>> 0);
        x = (x ^ (x >>> 16)) >>> 0;
        x = Math.imul(x, 0x7FEB352D) >>> 0;
        x = (x ^ (x >>> 15)) >>> 0;
        x = Math.imul(x, 0x846CA68B) >>> 0;
        return (x ^ (x >>> 16)) >>> 0;
    }

    function bayer4(r, c) {
        const x = (r ^ c) >>> 0;
        return (((x & 1) << 3) | ((r & 1) << 2) | (x & 2) | ((r >>> 1) & 1)) >>> 0;
    }

    function packCell(ch, fg, bg) {
        return ((ch & 127) | ((fg & 63) << 7) | ((bg & 63) << 13)) >>> 0;
    }

    function sinDegQ8(deg) {
        while (deg > 180) deg -= 360;
        while (deg < -180) deg += 360;
        const neg = deg < 0;
        const a = neg ? -deg : deg;
        const p = a * (180 - a);
        const den = 40500 - p;
        const v = den > 0 ? idiv(1024 * p, den) : 256;
        const cl = clampI(v, 0, 256);
        return neg ? -cl : cl;
    }

    function cosDegQ8(deg) { return sinDegQ8(deg + 90); }

    const RAMP_DARK = [46, 58, 44, 59, 39, 96, 126, 45, 95, 43, 120, 42, 35, 37, 64, 48];
    const RAMP_BG = [46, 44, 58, 59, 45, 126, 61, 43, 42, 35, 37, 64, 77, 87, 35, 64];
    const RAMP_BAR = [124, 48, 49, 58, 73, 48, 49, 35, 33, 124, 48, 49, 58, 61, 43, 37];

    // -------------------------------------------------------------------------
    // Exact port of engine/src/style.rt & eye::shade_lashes_and_lids (for nanobots)
    // -------------------------------------------------------------------------
    function shadeBarcode(r, c, bgPal) {
        const bh = hash32((Math.imul(c, 733) + Math.imul(r, 41)) >>> 0);
        const stripeOn = (((c * 3 + (bh & 3)) & 3) !== 0);
        const isLight = bgPal === 13 || bgPal === 14 || bgPal === 15;
        if (bgPal === 48 && (bh & 7) > 1) {
            const ch = (bh & 3) === 0 ? 48 : ((bh & 3) === 1 ? 49 : ((bh & 1) ? 124 : 58));
            const fg = (bh & 4) ? 50 : 49;
            return packCell(ch, fg, 48);
        } else if (stripeOn) {
            const ch = RAMP_BAR[(bh >>> 3) & 15];
            let fg = (isLight || (bh & 15) === 0) ? 15 : (bgPal >= 51 ? 54 : 51);
            const bg = (c & 1) === 0 ? 48 : (bgPal >= 52 ? 50 : 48);
            if ((bh & 63) === 0) fg = (bh & 64) ? 56 : 58;
            return packCell(ch, fg, bg);
        } else {
            const bg = bgPal >= 53 ? 54 : (isLight ? 15 : 48);
            return packCell(124, 49, bg);
        }
    }

    function shadeBackground(r, c, bgPal, bgZone, bluma, bayer, h) {
        if (bgZone === 1) return shadeBarcode(r, c, bgPal);
        const val = clampI(bluma + (bayer - 8) * 11, 0, 255);
        const idx = val >>> 4;
        if (bgPal === 48) {
            const ch = (h & 7) === 0
                ? (48 + ((h >>> 3) & 1))
                : RAMP_DARK[(bayer + ((r * 3 + c) & 7)) & 15];
            const fg = (h & 15) === 0 ? 50 : 49;
            return packCell(ch, fg, 48);
        } else if (bgPal >= 56) {
            const ch = (h & 3) === 0 ? (48 + ((h >>> 2) & 1)) : RAMP_BG[idx < 6 ? 6 : idx];
            const bg = bayer < 8 ? 48 : ((bgPal === 56 || bgPal === 58) ? 54 : 15);
            return packCell(ch, bgPal, bg);
        } else if (bgPal === 13 || bgPal === 14 || bgPal === 15) {
            if (bayer < 5 && bluma < 236) {
                const ch = bayer < 2 ? 43 : 58;
                const fg = (h & 3) ? 54 : 56;
                return packCell(ch, fg, 15);
            } else {
                const ch = bayer < 9 ? 46 : (bayer < 13 ? 44 : 39);
                const fg = bayer < 11 ? 11 : 55;
                return packCell(ch, fg, 15);
            }
        } else {
            const ch = RAMP_BG[idx];
            const relR = bgPal >= 48 ? (bgPal - 48) : 2;
            if (bayer < relR * 2) {
                const fg = bgPal < 55 ? bgPal + 1 : 55;
                const bg = bgPal >= 51 ? bgPal - 3 : 48;
                return packCell(ch, fg, bg);
            } else {
                const fg = relR <= 4 ? 49 : 50;
                return packCell(ch, fg, bgPal);
            }
        }
    }

    function shadeLashesAndLids(r, em, bayer) {
        if (em >= 32) {
            const rel = em - 32;
            const dcode = (rel / 24) | 0;
            const lint = rel % 24;
            const lch = dcode === 0 ? 47 : (dcode === 1 ? 92 : (dcode === 2 ? 124 : (r > 127 ? 95 : 45)));
            if (lint >= 18) {
                const ch = (bayer < 6 && lint >= 21) ? 64 : lch;
                const bg = lint >= 20 ? 48 : (bayer < 7 ? 49 : 33);
                return packCell(ch, 48, bg);
            } else if (lint >= 10) {
                const bg = bayer > 7 ? 34 : 33;
                return packCell(lch, 48, bg);
            } else {
                const ch = bayer < 11 ? lch : 58;
                const fg = bayer < 10 ? 48 : 33;
                const bg = bayer > 5 ? 35 : 34;
                return packCell(ch, fg, bg);
            }
        } else {
            const sv = clampI(em * 8 + (bayer - 8) * 6, 0, 255);
            let idx10 = (sv * 10) >>> 8;
            if (idx10 > 9) idx10 = 9;
            const palBg = 32 + idx10;
            const palFg = palBg > 32 ? palBg - 1 : 32;
            let ch;
            if (idx10 >= 8) ch = bayer < 10 ? 46 : 44;
            else if (idx10 >= 6) ch = bayer < 9 ? 58 : 59;
            else if (idx10 >= 4) ch = bayer < 8 ? 59 : 43;
            else if (idx10 >= 2) ch = bayer < 8 ? 43 : 61;
            else ch = bayer < 8 ? 35 : 61;
            return packCell(ch, palFg, palBg);
        }
    }

    function corruptPriorityU8(r, c, em, bgZone, bgPal) {
        if (em >= 1 && em < 128) {
            if (em >= 32) return 250;
            const lh = hash32((Math.imul(r >>> 1, 179) + Math.imul(c >>> 1, 317)) >>> 0) & 31;
            return clampI(208 + em + (lh >>> 1), 205, 248);
        }
        const ax = absI(c - 244);
        const ay = absI(r - 124);
        const nx = idiv(ax * 256, 240);
        const ny = idiv(ay * 256, 130);
        const ed = isqrt(nx * nx + ny * ny);
        const vStrip = hash32((Math.imul(c >>> 2, 733) + Math.imul(r >>> 4, 41)) >>> 0) & 255;
        const hBlock = hash32((Math.imul(r >>> 3, 197) + Math.imul(c >>> 4, 313)) >>> 0) & 255;
        const fine = hash32((Math.imul(r, 911) ^ Math.imul(c, 353)) >>> 0) & 63;
        let score = ed * 3 + idiv(vStrip * 3, 5) + idiv(hBlock * 4, 5) + fine;
        if (bgZone === 1) score += 230;
        else if (bgZone === 2) score += 95;
        else if (bgPal === 48 || bgPal === 54 || bgPal === 53) score += 38;
        return clampI(idiv((1420 - score) * 204, 1020), 0, 204);
    }

    // -------------------------------------------------------------------------
    // Exact port of engine/src/math.rt EyeState + engine/src/eye.rt FrameParams
    // -------------------------------------------------------------------------
    function createEyeState() {
        return {
            gaze_x_q12: 0, gaze_y_q12: 0,
            gaze_x: 0, gaze_y: 0,
            last_target_x: 0, last_target_y: 0,
            blink_q8: 0, blink_phase: 0,
            next_blink_ms: 4200, idle_ms: 0,
            last_time_ms: 0, initialized: 0,
            trauma_stage: 0, strain_q8: 0, tension_q8: 0, shake_q8: 0,
            bleed_ms: 0, since_click_ms: 99999, click_count: 0, bleed_pulse_ms: 0,
            dilate_q12: 0, dilate_q8: 0, dilate_moving: 0, last_dt_ms: 16,
        };
    }

    function stepEyeState(st, targetX, targetY, timeMs, flags) {
        const tx = clampI(targetX, -256, 256);
        const ty = clampI(targetY, -256, 256);
        if (!st.initialized) {
            st.gaze_x_q12 = tx * 16;
            st.gaze_y_q12 = ty * 16;
            st.gaze_x = tx;
            st.gaze_y = ty;
            st.last_target_x = tx;
            st.last_target_y = ty;
            st.last_time_ms = timeMs;
            st.next_blink_ms = timeMs + 4500;
            st.initialized = 1;
        }
        const dtRaw = timeMs >= st.last_time_ms ? (timeMs - st.last_time_ms) : 16;
        const dt = clampI(dtRaw, 1, 100);
        st.last_time_ms = timeMs;
        st.last_dt_ms = dt;

        if (flags & 32) {
            st.trauma_stage = 0;
            st.strain_q8 = 0;
            st.tension_q8 = 0;
            st.shake_q8 = 0;
            st.bleed_ms = 0;
            st.click_count = 0;
            st.bleed_pulse_ms = 0;
            st.blink_phase = 2;
        }

        if (flags & 16) {
            st.click_count++;
            st.since_click_ms = 0;
            if (st.trauma_stage < 2) {
                st.strain_q8 = Math.min(256, st.strain_q8 + 48);
                st.tension_q8 = Math.min(255, st.tension_q8 + 44 + idiv(st.strain_q8, 10));
                st.shake_q8 = Math.min(255, 92 + idiv(st.strain_q8 * 165, 256));
                if (st.strain_q8 >= 256) {
                    st.trauma_stage = 2;
                    st.bleed_ms = 0;
                    st.blink_phase = 3;
                    st.tension_q8 = 255;
                    st.shake_q8 = 255;
                } else {
                    st.trauma_stage = 1;
                    st.blink_phase = 1;
                    if (st.blink_q8 < 56) st.blink_q8 = 56;
                }
            } else if (st.trauma_stage === 2) {
                st.shake_q8 = 255;
                st.tension_q8 = 255;
            } else {
                st.blink_phase = 1;
                if (st.blink_q8 < 64) st.blink_q8 = 64;
                st.tension_q8 = Math.min(255, st.tension_q8 + 48);
                st.shake_q8 = Math.min(255, 136 + idiv(st.tension_q8, 2));
                st.bleed_pulse_ms = 1100;
            }
        } else {
            st.since_click_ms += dt;
        }

        if (st.shake_q8 > 0) {
            const sDec = Math.max(4, idiv(dt * 12, 16));
            st.shake_q8 = Math.max(0, st.shake_q8 - sDec);
        }
        if (st.bleed_pulse_ms > 0) {
            st.bleed_pulse_ms = st.bleed_pulse_ms > dt ? (st.bleed_pulse_ms - dt) : 0;
        }

        if (st.trauma_stage === 2) {
            st.bleed_ms += dt;
            st.tension_q8 = 228 + ((((st.bleed_ms / 60) | 0) & 3) * 7);
            if (st.bleed_ms >= 3600) {
                st.trauma_stage = 3;
                st.blink_phase = 2;
                st.strain_q8 = 256;
                st.shake_q8 = 165;
            }
        } else if (st.trauma_stage === 3) {
            st.bleed_ms += dt;
            if (st.since_click_ms > 1800 && st.tension_q8 > 58) {
                st.tension_q8 = Math.max(58, st.tension_q8 - Math.max(1, idiv(dt, 28)));
            }
        } else if (st.trauma_stage === 1) {
            if (st.since_click_ms > 3500 && st.tension_q8 > 0) {
                st.tension_q8 = Math.max(0, st.tension_q8 - Math.max(1, idiv(dt, 36)));
            }
            if (st.since_click_ms > 8000 && st.strain_q8 > 0) {
                st.strain_q8 = Math.max(0, st.strain_q8 - Math.max(1, idiv(dt, 60)));
                if (st.strain_q8 === 0) st.trauma_stage = 0;
            }
        }

        const speed = absI(tx - st.last_target_x) + absI(ty - st.last_target_y);
        st.last_target_x = tx;
        st.last_target_y = ty;
        if (speed > 2) st.idle_ms = 0; else st.idle_ms += dt;

        const sh = hash32(Math.imul((timeMs / 2200) | 0, 2654435761));
        const microX = st.idle_ms > 1500 ? ((sh & 15) - 8) : 0;
        const microY = st.idle_ms > 1500 ? (((sh >>> 4) & 15) - 8) : 0;

        const alpha = clampI(dt * 4 + 8, 18, 190);
        const wantXQ12 = clampI(tx + microX, -256, 256) * 16;
        const wantYQ12 = clampI(ty + microY, -256, 256) * 16;
        st.gaze_x_q12 += idiv((wantXQ12 - st.gaze_x_q12) * alpha, 256);
        st.gaze_y_q12 += idiv((wantYQ12 - st.gaze_y_q12) * alpha, 256);

        let jx = 0, jy = 0;
        if (st.tension_q8 > 75 && st.trauma_stage !== 2) {
            const jamp = idiv(st.tension_q8 - 70, 36);
            const jh = hash32((Math.imul((timeMs / 34) | 0, 1664525) ^ 0x51F2A3B1) >>> 0);
            jx = idiv(((jh & 7) - 3) * jamp, 3);
            jy = idiv((((jh >>> 3) & 7) - 3) * jamp, 3);
        }
        st.gaze_x = clampI(idiv(st.gaze_x_q12, 16) + jx, -256, 256);
        st.gaze_y = clampI(idiv(st.gaze_y_q12, 16) + jy, -256, 256);

        const pdx = tx - 4;
        const pdy = ty - 6;
        const pdist = isqrt(pdx * pdx + pdy * pdy);
        let wantDilateQ8 = 0;
        if (pdist <= 32) wantDilateQ8 = 256;
        else if (pdist < 156) {
            const prox = 156 - pdist;
            wantDilateQ8 = clampI(idiv(prox * prox * 256, 15376), 0, 256);
        }
        const wantDilateQ12 = wantDilateQ8 * 16;
        const dDiff = wantDilateQ12 - st.dilate_q12;
        if (absI(dDiff) > 12) {
            const dAlpha = dDiff > 0 ? clampI(dt * 3 + 14, 20, 128) : clampI(dt * 2 + 7, 10, 76);
            let stepD = idiv(dDiff * dAlpha, 256);
            if (stepD === 0) stepD = dDiff > 0 ? 1 : -1;
            st.dilate_q12 = clampI(st.dilate_q12 + stepD, 0, 4096);
            st.dilate_moving = 1;
        } else {
            st.dilate_q12 = wantDilateQ12;
            st.dilate_moving = 0;
        }
        st.dilate_q8 = idiv(st.dilate_q12, 16);

        const manualBlink = (flags & 2) !== 0;
        if (st.blink_phase === 3) {
            st.blink_q8 = Math.min(256, st.blink_q8 + idiv(dt * 52, 10) + 16);
        } else if (st.blink_phase === 0) {
            if (manualBlink || timeMs >= st.next_blink_ms) st.blink_phase = 1;
        } else if (st.blink_phase === 1) {
            const speedBoost = idiv(st.tension_q8 * 18, 256);
            st.blink_q8 += idiv(dt * (32 + speedBoost), 10) + 10;
            if (st.blink_q8 >= 256) {
                st.blink_q8 = 256;
                st.blink_phase = 2;
            }
        } else {
            const openRate = (st.trauma_stage === 3 && st.bleed_ms < 4500) ? 10 : 22;
            st.blink_q8 -= idiv(dt * openRate, 10) + 5;
            if (st.blink_q8 <= 0) {
                st.blink_q8 = 0;
                st.blink_phase = 0;
                const rh = hash32((timeMs ^ 0xA5A55A5A) >>> 0);
                st.next_blink_ms = timeMs + 3800 + (rh % 3800);
            }
        }
    }

    function buildFrameParams(st, timeMs) {
        const gx = st.gaze_x;
        const gy = st.gaze_y;
        const gx_u = (((gx * 144 + 262144) >>> 8) - 1024) | 0;
        const gy_u = (((gy * 102 + 262144) >>> 8) - 1024) | 0;
        const g_xy2 = gx_u * gx_u + gy_u * gy_u;
        const gz_u = isqrt(g_xy2 < 61440 ? (65536 - g_xy2) : 4096);
        const r_len = Math.max(1, isqrt(gz_u * gz_u + gx_u * gx_u));
        const rx_u = idiv(gz_u * 256, r_len);
        const rz_u = idiv(-gx_u * 256, r_len);
        const ux_u = (((gy_u * rz_u + 262144) >>> 8) - 1024) | 0;
        const uy_u = (((gz_u * rx_u - gx_u * rz_u + 262144) >>> 8) - 1024) | 0;
        const uz_u = (((-gy_u * rx_u + 262144) >>> 8) - 1024) | 0;

        const stressConstrict = idiv(st.tension_q8 * 13, 256) + (st.trauma_stage === 3 ? 5 : 0);
        const proxDilate = idiv(st.dilate_q8 * 38, 256);
        const pupil_r = clampI(42 + proxDilate - stressConstrict, 29, 80);

        const squintDroop = idiv(st.tension_q8 * 16, 256);
        const rawDroop = (gy > 0 ? idiv(gy * 32, 256) : idiv(gy * 18, 256)) + squintDroop;
        const gaze_droop = idiv(rawDroop, 4) * 4;

        return {
            time_ms: timeMs,
            dt_ms: st.last_dt_ms,
            cursor_x: st.last_target_x,
            cursor_y: st.last_target_y,
            tick: (timeMs / 50) | 0,
            blink_q8: st.blink_q8,
            gx_u, gy_u, gz_u, rx_u, rz_u, ux_u, uy_u, uz_u,
            pupil_r, gaze_droop,
            trauma_stage: st.trauma_stage,
            strain_q8: st.strain_q8,
            tension_q8: st.tension_q8,
            shake_q8: st.shake_q8,
            bleed_ms: st.bleed_ms,
            bleed_pulse_ms: st.bleed_pulse_ms,
        };
    }

    // -------------------------------------------------------------------------
    // Exact port of engine/src/eye.rt blood rivulets + lashes.rt spring lashes
    // -------------------------------------------------------------------------
    function evalBloodRowMeta(si, r, seamR, traumaStage, bleedMs, bleedPulseMs) {
        if (traumaStage < 2 || r < 82 || r < seamR) return 0;
        let active = false;
        let tipR = seamR;
        let baseW = BLOOD_S_HALF[si];
        if (traumaStage === 2) {
            if (bleedMs > BLOOD_S_DELAY[si]) {
                const dtS = bleedMs - BLOOD_S_DELAY[si];
                tipR = Math.min(156, seamR + ((dtS * BLOOD_S_SPD[si]) >>> 10));
                if (r <= tipR) active = true;
            }
        } else {
            const stainLen = (si === 8 || si === 4 || si === 2 || si === 0) ? 22 : 13;
            const pulseExtra = bleedPulseMs > 0 ? 7 : 0;
            let dropR = -10;
            if ((si & 1) === 0) {
                const cyc = (bleedMs + si * 610) & 2047;
                dropR = seamR + ((cyc * 34) >>> 10);
            }
            if (r <= seamR + stainLen + pulseExtra) {
                active = true;
                tipR = seamR + stainLen + pulseExtra;
                baseW = baseW > 2 ? (baseW - 1) : 1;
            } else if (dropR >= seamR && r >= dropR - 9 && r <= dropR) {
                active = true;
                tipR = dropR;
                baseW = 2;
            }
        }
        if (!active) return 0;

        const dy = r - seamR;
        const p1 = ((((dy * 21846) >>> 16) + si * 5) & 15);
        const w1 = (p1 >= 2 && p1 <= 5) ? 1 : ((p1 >= 10 && p1 <= 13) ? -1 : 0);
        const p2 = ((((dy * 10923) >>> 16) + si * 3) & 7);
        const w2 = (p2 === 1 || p2 === 2) ? 1 : ((p2 === 5 || p2 === 6) ? -1 : 0);
        const cx = BLOOD_S_COL[si] + w1 + w2;

        const distTip = tipR - r;
        const funnel = dy < 2 ? 2 : (dy < 4 ? 1 : 0);
        const bead = ((((dy + si * 7) & 7) < 2) && dy > 6) ? 1 : 0;
        let effW = baseW + funnel + bead;
        if (distTip <= 1) effW = Math.max(1, baseW - 1);
        else if (distTip <= 3) effW = baseW + 1;

        const dtC = clampI(distTip, 0, 255);
        const dyC = clampI(dy, 0, 127);
        return (0x80000000 | (cx & 511) | ((effW & 63) << 10) | (dtC << 16) | (dyC << 24)) >>> 0;
    }

    function shadeBloodCellFast(r, c, meta, flowY, bayer) {
        if ((meta & 0x80000000) === 0) return 0;
        const cx = meta & 511;
        const effW = (meta >>> 10) & 63;
        const dx = c - cx;
        const adx = absI(dx);
        if (adx > effW) return 0;
        const distTip = (meta >>> 16) & 255;
        const dy = (meta >>> 24) & 127;
        if (distTip >= 1 && distTip <= 3 && dx === -1) return packCell(42, 15, 46);
        if (adx === effW) return packCell(bayer < 8 ? 124 : 58, 42, 43);
        if (dx === -1 && (flowY <= 1 || flowY === 5)) return packCell(flowY === 0 ? 33 : 124, 46, 45);
        if (adx <= 1 && dy < 5) return packCell(bayer < 7 ? 64 : 35, 43, 42);
        if (adx === 0) return packCell(((r + bayer) & 3) === 0 ? 35 : 124, bayer < 8 ? 45 : 44, 43);
        return packCell(bayer < 7 ? 37 : 59, 44, 42);
    }

    // -------------------------------------------------------------------------
    // Dynamic Eye Overlay Simulator (64 Spring Lashes + 9 Blood Rivulets + Palette)
    // -------------------------------------------------------------------------
    class EyeOverlaySim {
        constructor(pack) {
            this.pack = pack;
            this.texBytes = new Uint8Array(DYN_COLS * DYN_TEX_H * 4);
            this.texU32 = new Uint32Array(this.texBytes.buffer);
            this.prevCells = new Uint32Array(DYN_CELLS);
            this.cellKind = new Uint8Array(DYN_CELLS);
            this.lidsLt = new Int32Array(DYN_COLS);
            this.lidsLb = new Int32Array(DYN_COLS);

            // Base palette
            this.palU32 = new Uint32Array(64);
            for (let i = 0; i < 64; i++) {
                const o = OFF_PALETTE + i * 3;
                this.palU32[i] = (pack[o] | (pack[o + 1] << 8) | (pack[o + 2] << 16) | 0xFF000000) >>> 0;
            }
            this._writeFontRow();
            for (let c = 0; c < DYN_COLS; c++) {
                this.lidsLt[c] = pack[OFF_DYN_UPPER + c * 2] | (pack[OFF_DYN_UPPER + c * 2 + 1] << 8);
                this.lidsLb[c] = pack[OFF_DYN_LOWER + c * 2] | (pack[OFF_DYN_LOWER + c * 2 + 1] << 8);
            }
            for (let i = 0; i < DYN_CELLS; i++) {
                this.cellKind[i] = (pack[OFF_DYN_MASK + i] & 128) ? 1 : 0;
            }
            this.updateIrisPalette(0, 0);

            // 64 spring-physics eyelashes
            this.LASH_COUNT = 64;
            this.UPPER_COUNT = 44;
            this.lashGeom = [];
            this.lashBend = new Int32Array(64);
            this.lashVel = new Int32Array(64);
            this.lashPrevBend = new Int32Array(64);
            this.lashPrevRoot = new Int32Array(64).fill(-9999);
            this._initLashes();

            // Ping-pong active lists for 5 lash groups (q0, q1, q2, q3, lo)
            this.groups = [
                { s0: 0,  s1: 11, bOld: 2,  bNew: 4,  other: 8 | 32, oldList: [], newList: [] },
                { s0: 11, s1: 22, bOld: 8,  bNew: 16, other: 2 | 32, oldList: [], newList: [] },
                { s0: 22, s1: 33, bOld: 2,  bNew: 4,  other: 8 | 32, oldList: [], newList: [] },
                { s0: 33, s1: 44, bOld: 8,  bNew: 16, other: 2 | 32, oldList: [], newList: [] },
            ];
            this.loOldList = [];
            this.loNewList = [];

            this.prevCurPx = 960;
            this.prevCurPy = 600;
            this.cursorInit = false;
            this.prevShake = 0;
            this.prevHideUpper = 0;
            this.prevStrainStep = -1;
            this.prevTraumaStage = 99;
            this.prevBlink = -1;
            this.prevDroop = -999;
            this.prevBleedTick = 999999;
            this.anyMoving = false;
        }

        _writeFontRow() {
            const rowOff = 151 * DYN_COLS;
            for (let g = 0; g < 96; g++) {
                const bf = OFF_FONT + g * 5;
                const b0 = this.pack[bf] & 15;
                const b1 = this.pack[bf + 1] & 15;
                const b2 = this.pack[bf + 2] & 15;
                const b3 = this.pack[bf + 3] & 15;
                const b4 = this.pack[bf + 4] & 15;
                this.texU32[rowOff + g] = ((b0 | (b1 << 4)) | ((b2 | (b3 << 4)) << 8) | (b4 << 16) | 0xFF000000) >>> 0;
            }
        }

        updateIrisPalette(strainQ8, traumaStage) {
            const t = traumaStage >= 2 ? 256 : clampI(strainQ8, 0, 256);
            const invT = 256 - t;
            const rowOff = 150 * DYN_COLS;
            for (let i = 0; i < 64; i++) {
                this.texU32[rowOff + i] = this.palU32[i];
            }
            for (let k = 0; k < 13; k++) {
                const idx = 16 + k;
                const o = OFF_PALETTE + idx * 3;
                const rr = idiv(CALM_R[k] * invT + this.pack[o] * t, 256);
                const gg = idiv(CALM_G[k] * invT + this.pack[o + 1] * t, 256);
                const bb = idiv(CALM_B[k] * invT + this.pack[o + 2] * t, 256);
                const rgba = (rr | (gg << 8) | (bb << 16) | 0xFF000000) >>> 0;
                this.palU32[idx] = rgba;
                this.texU32[rowOff + idx] = rgba;
            }
        }

        _initLashes() {
            for (let s = 0; s < this.LASH_COUNT; s++) {
                const isUpper = s < this.UPPER_COUNT;
                let rootPx;
                if (isUpper) {
                    const baseC = 74 + idiv(s * 340, 43);
                    const jit = (hash32(s * 7919 + 17) & 7) - 3;
                    rootPx = clampI(baseC + jit, 72, 416) * 4 + 2;
                } else {
                    const li = s - this.UPPER_COUNT;
                    const baseC = 102 + idiv(li * 294, 19);
                    const jit = (hash32(li * 6151 + 91) & 7) - 3;
                    rootPx = clampI(baseC + jit, 100, 398) * 4 + 2;
                }
                const hA = hash32(s * 3571 + 131);
                const clumpLean = ((hA & 15) - 7) * 2;
                let angBase;
                if (isUpper) {
                    const t = idiv(s * 1000, 43);
                    angBase = -76 + idiv(t * 124, 1000) + clumpLean;
                } else {
                    const t = idiv((s - this.UPPER_COUNT) * 1000, 19);
                    angBase = -50 + idiv(t * 96, 1000) + idiv(clumpLean, 2);
                }
                const hL = hash32(s * 5381 + 73);
                const vari = (hL & 31) - 14;
                let rawLen;
                if (isUpper) {
                    const t = idiv(s * 1000, 43);
                    const arch = t < 400 ? (255 + idiv(t * 36, 400)) : (291 - idiv((t - 400) * 165, 600));
                    const spk = (s % 3) === 0 ? 28 : ((s % 3) === 1 ? -16 : 8);
                    rawLen = clampI(arch + spk + vari, 100, 315);
                } else {
                    const t = idiv((s - this.UPPER_COUNT) * 1000, 19);
                    const baseLen = 132 - idiv(absI(t - 480) * 54, 500);
                    const spk = (s & 1) === 0 ? 16 : -16;
                    rawLen = clampI(baseLen + spk + idiv(vari, 2), 68, 155);
                }
                let curlPx;
                if (isUpper) {
                    const t = idiv(s * 1000, 43);
                    curlPx = t < 450 ? (-44 + idiv(t * 34, 450)) : (-10 + idiv((t - 450) * 40, 550));
                } else {
                    const t = idiv((s - this.UPPER_COUNT) * 1000, 19);
                    curlPx = -18 + idiv(t * 36, 1000);
                }
                const dynC = clampI(idiv(rootPx - DYN_X0_PX, DYN_LOG_CW), 0, DYN_COLS - 1);
                const lt = this.lidsLt[dynC];
                const lb = this.lidsLb[dynC];
                const dirX0 = sinDegQ8(angBase);
                const dirY0 = isUpper ? -cosDegQ8(angBase) : cosDegQ8(angBase);
                const perpX0 = isUpper ? -dirY0 : dirY0;
                const perpY0 = isUpper ? dirX0 : -dirX0;
                const midDx0 = idiv(dirX0 * rawLen * 50, 25600);
                const midDy0 = idiv(dirY0 * rawLen * 50, 25600);
                this.lashGeom.push({
                    rootPx, angBase, rawLen, curlPx, lt, lb,
                    dirX0, dirY0, perpX0, perpY0, midDx0, midDy0,
                });
            }
        }

        _evalBloodCellAt(lr, lc, traumaStage, bleedMs, bleedPulseMs) {
            for (let si = 0; si < 9; si++) {
                const sc = BLOOD_S_COL[si];
                const c0 = si === 8 ? 281 : (sc - 8);
                if (lc >= c0 && lc <= sc + 8) {
                    const ltC = this.lidsLt[sc];
                    const lbC = this.lidsLb[sc];
                    const seamPx = traumaStage === 2 ? (lbC - idiv(lbC - ltC, 5)) : lbC;
                    const seamR = seamPx >> 3;
                    if (lr >= seamR) {
                        const meta = evalBloodRowMeta(si, lr, seamR, traumaStage, bleedMs, bleedPulseMs);
                        if (meta !== 0) {
                            const flowY = (lr + 128 - ((bleedMs >>> 5) & 127)) & 7;
                            const bc = shadeBloodCellFast(lr, lc, meta, flowY, bayer4(lr, lc));
                            if (bc !== 0) return bc;
                        }
                    }
                }
            }
            return 0;
        }

        _writeCell(idx, ur, cell, dirtyBox) {
            if (cell === this.prevCells[idx]) return 0;
            this.prevCells[idx] = cell;
            if (cell === 0) {
                this.texU32[idx] = 0;
            } else {
                this.texU32[idx] = (((cell & 127) - 32)
                    | (((cell >>> 7) & 63) << 8)
                    | (((cell >>> 13) & 63) << 16)
                    | 0xFF000000) >>> 0;
            }
            if (ur < dirtyBox.minR) dirtyBox.minR = ur;
            if (ur > dirtyBox.maxR) dirtyBox.maxR = ur;
            return 1;
        }

        step(p, forceAll) {
            const strainStep = idiv(p.strain_q8, 12);
            const strainChanged = strainStep !== this.prevStrainStep || p.trauma_stage !== this.prevTraumaStage;
            let palDirty = false;
            if (strainChanged || forceAll) {
                this.updateIrisPalette(p.strain_q8, p.trauma_stage);
                palDirty = true;
            }

            const blinkChanged = forceAll || p.blink_q8 !== this.prevBlink;
            const droopChanged = p.gaze_droop !== this.prevDroop;
            const bleedTick = (p.bleed_ms / 50) | 0;
            const hadBleed = this.prevTraumaStage >= 2;
            const hasBleed = p.trauma_stage >= 2;
            const leftStage2 = this.prevTraumaStage === 2 && p.trauma_stage !== 2;
            const bloodChanged = (hasBleed && (forceAll || bleedTick !== this.prevBleedTick || strainChanged))
                || (hadBleed && !hasBleed)
                || leftStage2;

            if (forceAll) {
                this.prevCells.fill(0);
                this.texU32.fill(0, 0, DYN_CELLS);
                for (let i = 0; i < DYN_CELLS; i++) this.cellKind[i] &= 1;
                for (const g of this.groups) g.oldList.length = 0;
                this.loOldList.length = 0;
            }

            const dirtyBox = { minR: forceAll ? 0 : DYN_ROWS, maxR: forceAll ? (DYN_ROWS - 1) : 0 };
            let dirty = forceAll ? 1 : 0;

            // 1. Surgical arterial blood rivulets (rows 82..149)
            if (bloodChanged) {
                const closedBleed = p.trauma_stage === 2 && p.blink_q8 >= 220;
                for (let r = 82; r < DYN_ROWS; r++) {
                    const rowOff = r * DYN_COLS;
                    const flowY = (r + 128 - ((p.bleed_ms >>> 5) & 127)) & 7;
                    for (let si = 0; si < 9; si++) {
                        const sc = BLOOD_S_COL[si];
                        const ltC = this.lidsLt[sc];
                        const lbC = this.lidsLb[sc];
                        const stage2SeamR = (lbC - (((lbC - ltC) * 52429) >>> 18)) >> 3;
                        const openSeamR = lbC >> 3;
                        const seamR = closedBleed ? stage2SeamR : openSeamR;
                        const visitMinR = (leftStage2 || (!closedBleed && p.trauma_stage === 3)) ? stage2SeamR : seamR;
                        if (r < visitMinR) continue;

                        const bmeta = r >= seamR
                            ? evalBloodRowMeta(si, r, seamR, p.trauma_stage, p.bleed_ms, p.bleed_pulse_ms)
                            : 0;
                        if (bmeta === 0 && closedBleed && !hadBleed) continue;

                        let c0, c1;
                        if (bmeta !== 0) {
                            const cx = bmeta & 511;
                            const ew = ((bmeta >>> 10) & 63) + 2;
                            c0 = Math.max(0, cx - ew);
                            c1 = Math.min(331, cx + ew);
                        } else {
                            c0 = si === 8 ? 282 : (sc - 6);
                            c1 = sc + 6;
                        }
                        for (let bc = c0; bc <= c1; bc++) {
                            const idx = rowOff + bc;
                            const outsideEye = (this.cellKind[idx] & 1) === 0;
                            if (outsideEye || closedBleed) {
                                const bcell = bmeta !== 0 ? shadeBloodCellFast(r, bc, bmeta, flowY, bayer4(r, bc)) : 0;
                                dirty += this._writeCell(idx, r, bcell, dirtyBox);
                            } else {
                                // Clear any stale Stage-2 blood inside the open eye aperture
                                const curV = this.prevCells[idx];
                                if (curV !== 0) {
                                    const fgC = (curV >>> 7) & 63;
                                    const bgC = (curV >>> 13) & 63;
                                    if ((fgC >= 42 && fgC <= 46) || (bgC >= 42 && bgC <= 46)) {
                                        dirty += this._writeCell(idx, r, 0, dirtyBox);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 2. 64 critically-damped spring eyelashes
            const curPx = ((p.cursor_x + 256) * 1920) >>> 9;
            const curPy = ((p.cursor_y + 256) * 1200) >>> 9;
            let curVx = 0, curVy = 0;
            if (this.cursorInit) {
                curVx = clampI(curPx - this.prevCurPx, -160, 160);
                curVy = clampI(curPy - this.prevCurPy, -160, 160);
            }
            this.prevCurPx = curPx;
            this.prevCurPy = curPy;
            this.cursorInit = true;
            const cursorStill = curVx === 0 && curVy === 0;
            const shakeSpike = p.shake_q8 > this.prevShake + 20;
            this.prevShake = p.shake_q8;

            const blinkQ8 = p.blink_q8;
            const blinkBotQ8 = idiv(blinkQ8, 5);
            const gazeDroop = p.gaze_droop;
            const dtMs = clampI(p.dt_ms, 4, 36);
            const hideUpper = (p.trauma_stage === 2 && blinkQ8 >= 220) ? 1 : 0;
            const hideChanged = hideUpper !== this.prevHideUpper;
            this.prevHideUpper = hideUpper;
            const noBlink = blinkQ8 === 0;

            const baseUpDirty = forceAll || blinkChanged || droopChanged || hideChanged;
            const qDirty = [baseUpDirty, baseUpDirty, baseUpDirty, baseUpDirty];
            let loDirty = forceAll || blinkChanged || bloodChanged;
            let anyMoving = false;

            for (let i = 0; i < this.LASH_COUNT; i++) {
                const isUpper = i < this.UPPER_COUNT;
                const g = this.lashGeom[i];
                let rootPy;
                if (noBlink) {
                    rootPy = isUpper ? (g.lt + gazeDroop - 10) : (g.lb + 8);
                } else {
                    const span = g.lb - g.lt;
                    rootPy = isUpper
                        ? (g.lt + gazeDroop + ((span * blinkQ8) >>> 8) - 10)
                        : (g.lb - ((span * blinkBotQ8) >>> 8) + 8);
                }
                let bend = this.lashBend[i];
                let vel = this.lashVel[i];
                const dmx = g.rootPx + g.midDx0 - curPx;
                const dmy = rootPy + g.midDy0 - curPy;
                const am = absI(dmx) + absI(dmy);

                let extForce = 0;
                if (am < 320) {
                    const tipX = g.rootPx + g.midDx0 + (((g.midDx0 * 184 + 16777216) >>> 8) - 65536);
                    const tipY = rootPy + g.midDy0 + (((g.midDy0 * 184 + 16777216) >>> 8) - 65536);
                    const at = absI(tipX - curPx) + absI(tipY - curPy);
                    const minD = am < at ? am : at;
                    if (minD < 165) {
                        const prox = 165 - minD;
                        const vTang = (((curVx * g.perpX0 + curVy * g.perpY0 + 16777216) >>> 8) - 65536);
                        const sweepF = clampI(idiv(vTang * prox * 155, 165), -8500, 8500);
                        const sideProj = (((dmx * g.perpX0 + dmy * g.perpY0 + 16777216) >>> 8) - 65536);
                        const partW = clampI(sideProj, -28, 28);
                        const partF = idiv(partW * prox * prox, 480);
                        extForce = sweepF + partF;
                    }
                }
                if (shakeSpike) {
                    vel += ((i & 1) === 0 ? 1 : -1) * (3800 + p.tension_q8 * 16);
                }
                if (p.tension_q8 > 75 && p.trauma_stage !== 2) {
                    const th = hash32(Math.imul(((p.time_ms / 50) | 0) + i * 19, 2654435761));
                    extForce += ((th & 7) - 3) * (p.tension_q8 - 70) * 2;
                }
                if (extForce !== 0 || bend !== 0 || vel !== 0) {
                    const bTerm = (((bend * 26 + 16777216) >>> 8) - 65536);
                    const vTerm = (((vel * 58 + 16777216) >>> 8) - 65536);
                    const accRaw = extForce - bTerm - vTerm;
                    const acc = clampI(accRaw, -36000, 36000);
                    vel = clampI(vel + (((acc * dtMs + 16777216) >>> 4) - 1048576), -26000, 26000);
                    bend = clampI(bend + (((vel * dtMs + 16777216) >>> 6) - 262144), -35840, 35840);
                    if (extForce === 0 && absI(bend) < 64 && absI(vel) < 64) {
                        bend = 0; vel = 0;
                    } else if (cursorStill && absI(accRaw) < 16 && absI(vel) < 48) {
                        vel = 0;
                    } else {
                        anyMoving = true;
                    }
                }
                const bendStep = (((bend + 16777216) >>> 8) - 65536);
                if (bendStep !== this.lashPrevBend[i] || rootPy !== this.lashPrevRoot[i]) {
                    if (i < 11) qDirty[0] = true;
                    else if (i < 22) qDirty[1] = true;
                    else if (i < 33) qDirty[2] = true;
                    else if (i < 44) qDirty[3] = true;
                    else loDirty = true;
                    this.lashPrevBend[i] = bendStep;
                    this.lashPrevRoot[i] = rootPy;
                }
                this.lashBend[i] = bend;
                this.lashVel[i] = vel;
            }
            this.anyMoving = anyMoving;

            // Rasterize dirty lower lashes
            if (loDirty) {
                const newList = this.loNewList;
                newList.length = 0;
                for (let s = this.UPPER_COUNT; s < this.LASH_COUNT; s++) {
                    const g = this.lashGeom[s];
                    const rootPy = this.lashPrevRoot[s];
                    const totalCurve = g.curlPx + this.lashPrevBend[s];
                    const steps = clampI((g.rawLen * 9363) >>> 16, 8, 34);
                    const du = idiv(256, steps);
                    const dxLen = g.dirX0 * g.rawLen;
                    const dyLen = g.dirY0 * g.rawLen;
                    const pxCrv = g.perpX0 * totalCurve;
                    const pyCrv = g.perpY0 * totalCurve;
                    let prevGr = -999, prevGc = -999, u = du;
                    for (let st = 1; st <= steps; st++, u += du) {
                        const uu = st === steps ? 256 : u;
                        const u2 = (uu * uu) >>> 8;
                        const px = g.rootPx + (((dxLen * uu + 67108864) >>> 16) - 1024) + (((pxCrv * u2 + 67108864) >>> 16) - 1024);
                        const py = rootPy + (((dyLen * uu + 67108864) >>> 16) - 1024) + (((pyCrv * u2 + 67108864) >>> 16) - 1024);
                        const gcRel = px - DYN_X0_PX;
                        const gc = gcRel >= 0 ? ((gcRel * 52429) >>> 18) : -1;
                        const gr = py >= 0 ? (py >>> 3) : -1;
                        if (gr === prevGr && gc === prevGc) continue;
                        prevGr = gr; prevGc = gc;
                        if (gr < 0 || gr >= DYN_ROWS) continue;
                        const tx = dxLen + (((pxCrv * uu + 134217728) >>> 7) - 1048576);
                        const ty = dyLen + (((pyCrv * uu + 134217728) >>> 7) - 1048576);
                        const atx = absI(tx), aty = absI(ty);
                        const dirCh = aty > atx * 2 ? 124 : (atx > aty * 2 ? 95 : ((tx > 0) === (ty > 0) ? 92 : 47));
                        const wLo = uu < 96 ? -1 : 0;
                        const rowOff = gr * DYN_COLS;
                        for (let wOff = wLo; wOff <= 0; wOff++) {
                            const cc = gc + wOff;
                            if (cc < 0 || cc >= DYN_COLS) continue;
                            const idx = rowOff + cc;
                            const kv = this.cellKind[idx];
                            if (kv & 1) continue;
                            let lcell;
                            if (uu < 168) {
                                const ch = ((gr + cc) & 1) === 0 ? 64 : (uu < 88 ? 35 : dirCh);
                                lcell = packCell(ch, 49, 48);
                            } else if (uu < 224) {
                                const ch = ((gr + cc) & 3) === 0 ? 88 : dirCh;
                                lcell = packCell(ch, 48, 49);
                            } else {
                                lcell = packCell(dirCh, 50, 48);
                            }
                            if ((kv & 64) === 0) {
                                this.cellKind[idx] = kv | 64;
                                newList.push((gr << 9) | cc);
                            }
                            dirty += this._writeCell(idx, gr, lcell, dirtyBox);
                        }
                    }
                }
                for (let oi = 0; oi < this.loOldList.length; oi++) {
                    const prc = this.loOldList[oi];
                    const lr = prc >>> 9, lc = prc & 511;
                    const idx = lr * DYN_COLS + lc;
                    const kv = this.cellKind[idx];
                    this.cellKind[idx] = kv & ~32;
                    if ((kv & (64 | 2 | 8 | 1)) === 0) {
                        const desired = (p.trauma_stage >= 2 && lr >= 82)
                            ? this._evalBloodCellAt(lr, lc, p.trauma_stage, p.bleed_ms, p.bleed_pulse_ms)
                            : 0;
                        dirty += this._writeCell(idx, lr, desired, dirtyBox);
                    }
                }
                for (let ni = 0; ni < newList.length; ni++) {
                    const prc = newList[ni];
                    const idx = (prc >>> 9) * DYN_COLS + (prc & 511);
                    this.cellKind[idx] = (this.cellKind[idx] & ~64) | 32;
                }
                const tmp = this.loOldList;
                this.loOldList = newList;
                this.loNewList = tmp;
            }

            // Rasterize dirty upper lash quarters
            for (let qi = 0; qi < 4; qi++) {
                if (!qDirty[qi]) continue;
                const grp = this.groups[qi];
                const newList = grp.newList;
                newList.length = 0;
                if (!hideUpper) {
                    for (let s = grp.s0; s < grp.s1; s++) {
                        const g = this.lashGeom[s];
                        const rootPy = this.lashPrevRoot[s];
                        const totalCurve = g.curlPx + this.lashPrevBend[s];
                        let dirX, dirY, perpX, perpY;
                        if (noBlink) {
                            dirX = g.dirX0; dirY = g.dirY0; perpX = g.perpX0; perpY = g.perpY0;
                        } else {
                            const bFlat = g.angBase < 0 ? idiv(-blinkQ8, 10) : idiv(blinkQ8, 10);
                            const angEff = g.angBase + bFlat;
                            dirX = sinDegQ8(angEff);
                            dirY = -cosDegQ8(angEff);
                            perpX = -dirY;
                            perpY = dirX;
                        }
                        const len = blinkQ8 > 40 ? ((g.rawLen * (256 - ((blinkQ8 * 120) >>> 8))) >> 8) : g.rawLen;
                        const steps = clampI(len >>> 3, 8, 38);
                        const du = idiv(256, steps);
                        const dxLen = dirX * len;
                        const dyLen = dirY * len;
                        const pxCrv = perpX * totalCurve;
                        const pyCrv = perpY * totalCurve;
                        let prevGr = -999, prevGc = -999, u = du;
                        for (let st = 1; st <= steps; st++, u += du) {
                            const uu = st === steps ? 256 : u;
                            const u2 = (uu * uu) >>> 8;
                            const px = g.rootPx + (((dxLen * uu + 67108864) >>> 16) - 1024) + (((pxCrv * u2 + 67108864) >>> 16) - 1024);
                            const py = rootPy + (((dyLen * uu + 67108864) >>> 16) - 1024) + (((pyCrv * u2 + 67108864) >>> 16) - 1024);
                            const gcRel = px - DYN_X0_PX;
                            const gc = gcRel >= 0 ? ((gcRel * 52429) >>> 18) : -1;
                            const gr = py >= 0 ? (py >>> 3) : -1;
                            if (gr === prevGr && gc === prevGc) continue;
                            prevGr = gr; prevGc = gc;
                            if (gr < 0 || gr >= DYN_ROWS) continue;
                            const tx = dxLen + (((pxCrv * uu + 134217728) >>> 7) - 1048576);
                            const ty = dyLen + (((pyCrv * uu + 134217728) >>> 7) - 1048576);
                            const atx = absI(tx), aty = absI(ty);
                            const dirCh = aty > atx * 2 ? 124 : (atx > aty * 2 ? 45 : ((tx > 0) === (ty > 0) ? 92 : 47));
                            const wLo = uu < 168 ? -1 : 0;
                            const wHi = uu < 68 ? 1 : 0;
                            const rowOff = gr * DYN_COLS;
                            for (let wOff = wLo; wOff <= wHi; wOff++) {
                                const cc = gc + wOff;
                                if (cc < 0 || cc >= DYN_COLS) continue;
                                const idx = rowOff + cc;
                                const kv = this.cellKind[idx];
                                let canDraw;
                                if ((kv & 1) === 0) canDraw = true;
                                else if (blinkQ8 > 16) {
                                    const clt = this.lidsLt[cc], clb = this.lidsLb[cc];
                                    const ceffTop = clt + gazeDroop + (((clb - clt) * blinkQ8) >>> 8);
                                    canDraw = (gr * 8 + 4) <= (ceffTop + 12);
                                } else canDraw = false;
                                if (!canDraw) continue;
                                let lcell;
                                if (uu < 168) {
                                    const ch = ((gr + cc) & 1) === 0 ? 64 : (uu < 88 ? 35 : dirCh);
                                    lcell = packCell(ch, 49, 48);
                                } else if (uu < 224) {
                                    const ch = ((gr + cc) & 3) === 0 ? 88 : dirCh;
                                    lcell = packCell(ch, 48, 49);
                                } else {
                                    lcell = packCell(dirCh, 50, 48);
                                }
                                if ((kv & grp.bNew) === 0) {
                                    this.cellKind[idx] = kv | grp.bNew;
                                    newList.push((gr << 9) | cc);
                                }
                                dirty += this._writeCell(idx, gr, lcell, dirtyBox);
                            }
                        }
                    }
                }
                for (let oi = 0; oi < grp.oldList.length; oi++) {
                    const prc = grp.oldList[oi];
                    const lr = prc >>> 9, lc = prc & 511;
                    const idx = lr * DYN_COLS + lc;
                    const kv = this.cellKind[idx];
                    this.cellKind[idx] = kv & ~grp.bOld;
                    if ((kv & grp.bNew) === 0 && (kv & grp.other) === 0) {
                        dirty += this._writeCell(idx, lr, 0, dirtyBox);
                    }
                }
                for (let ni = 0; ni < newList.length; ni++) {
                    const prc = newList[ni];
                    const idx = (prc >>> 9) * DYN_COLS + (prc & 511);
                    this.cellKind[idx] = (this.cellKind[idx] & ~grp.bNew) | grp.bOld;
                }
                const tmp = grp.oldList;
                grp.oldList = newList;
                grp.newList = tmp;
            }

            this.prevStrainStep = strainStep;
            this.prevTraumaStage = p.trauma_stage;
            this.prevBlink = p.blink_q8;
            this.prevDroop = p.gaze_droop;
            this.prevBleedTick = bleedTick;

            return { dirty, palDirty, minR: dirtyBox.minR, maxR: dirtyBox.maxR };
        }
    }

    // -------------------------------------------------------------------------
    // Autonomous Border-Inward Nanobot Swarm Simulator (exact port of nanobots.rt)
    // -------------------------------------------------------------------------
    class NanoSwarmSim {
        constructor(pack) {
            this.MAX_BOTS = 68;
            this.texBytes = new Uint8Array(NANO_COLS * NANO_TEX_H * 4);
            this.texU32 = new Uint32Array(this.texBytes.buffer);
            this.target = new Uint32Array(NANO_CELLS);
            this.prev = new Uint32Array(NANO_CELLS);
            this.state = new Uint8Array(NANO_CELLS);
            this.prio = new Uint8Array(NANO_CELLS);
            this.bots = new Int32Array(this.MAX_BOTS * 8);
            this.ovlOld = [];
            this.ovlNew = [];

            // Row 150: static brutalist palette
            const palRow = 150 * NANO_COLS;
            for (let i = 0; i < 64; i++) {
                const o = OFF_PALETTE + i * 3;
                this.texU32[palRow + i] = (pack[o] | (pack[o + 1] << 8) | (pack[o + 2] << 16) | 0xFF000000) >>> 0;
            }
            // Row 151: packed 4x5 96-glyph font
            const fontRow = 151 * NANO_COLS;
            for (let g = 0; g < 96; g++) {
                const bf = OFF_FONT + g * 5;
                const b0 = pack[bf] & 15, b1 = pack[bf + 1] & 15;
                const b2 = pack[bf + 2] & 15, b3 = pack[bf + 3] & 15, b4 = pack[bf + 4] & 15;
                this.texU32[fontRow + g] = ((b0 | (b1 << 4)) | ((b2 | (b3 << 4)) << 8) | (b4 << 16) | 0xFF000000) >>> 0;
            }

            let totalEdible = 0;
            for (let nr = 0; nr < NANO_ROWS; nr++) {
                const bgR = idiv(nr * BG_ROWS, NANO_ROWS);
                const rowOff = nr * NANO_COLS;
                for (let nc = 0; nc < NANO_COLS; nc++) {
                    const idx = rowOff + nc;
                    const bgC = idiv(nc * BG_COLS, NANO_COLS);
                    const em = pack[OFF_BG_MASK + bgR * BG_COLS + bgC];
                    const bayer = bayer4(nr, nc);
                    if (em & 128) {
                        this.target[idx] = 0;
                        this.prio[idx] = 255;
                    } else {
                        const bgCell = pack[OFF_BG_STYLE + bgR * BG_COLS + bgC];
                        const bgPal = bgCell & 63;
                        const bgZone = (bgCell >>> 6) & 3;
                        let cell;
                        if (em >= 1) {
                            cell = shadeLashesAndLids(bgR, em, bayer);
                        } else {
                            const bluma = pack[OFF_BG_LUMA + bgR * BG_COLS + bgC];
                            const h = hash32((Math.imul(bgR, 197) + Math.imul(bgC, 313)) >>> 0);
                            cell = shadeBackground(bgR, bgC, bgPal, bgZone, bluma, bayer, h);
                        }
                        this.target[idx] = cell;
                        this.prio[idx] = corruptPriorityU8(bgR, bgC, em, bgZone, bgPal);
                        totalEdible++;
                    }
                }
            }

            this.rng = 0x9E3779B9;
            this.totalEdible = totalEdible;
            this.eatenCount = 0;
            this.scanIdx = 0;
            this.prevStrain = 0;
            this.prevStage = 0;
            this.patrolTick = 0;
            this.active = false;
            this.visible = false;
            this.full = false;
        }

        _rand() {
            let x = this.rng >>> 0;
            x = (x ^ (x << 13)) >>> 0;
            x = (x ^ (x >>> 17)) >>> 0;
            x = (x ^ (x << 5)) >>> 0;
            if (x === 0) x = 0xA5A55A5A;
            this.rng = x;
            return x;
        }

        reset() {
            this.prev.fill(0);
            this.state.fill(0);
            this.bots.fill(0);
            this.texU32.fill(0, 0, NANO_CELLS);
            this.ovlOld.length = 0;
            this.eatenCount = 0;
            this.prevStrain = 0;
            this.prevStage = 0;
            this.active = false;
            this.visible = false;
            this.full = false;
        }

        forceFullGlitch() {
            this.reset();
            this.eatenCount = this.totalEdible;
            this.full = true;
            this.visible = false;
            this.active = false;
            this.prevStage = 3;
            this.prevStrain = 256;
        }

        _isInvadeFrontier(x, y) {
            if (x === 0 || x === 319 || y === 0 || y === 149) return true;
            const row = y * 320 + x;
            return ((this.state[row - 1] | this.state[row + 1] | this.state[row - 320] | this.state[row + 320]) & 1) !== 0;
        }

        _isRetreatFrontier(x, y) {
            if (x <= 0 || x >= 319 || y <= 0 || y >= 149) return false;
            const row = y * 320 + x;
            return (this.state[row - 1] & 1) === 0 || (this.state[row + 1] & 1) === 0
                || (this.state[row - 320] & 1) === 0 || (this.state[row + 320] & 1) === 0;
        }

        _findEdibleFrontier(quotaPrio, allowBorderFb, maxProbes) {
            let borderFb = -1;
            let idx = this.scanIdx;
            for (let p = 0; p < maxProbes; p++) {
                idx += 197;
                if (idx >= 48000) idx -= 48000;
                if ((this.state[idx] & 1) === 0) {
                    const pr = this.prio[idx];
                    if (pr <= quotaPrio && pr < 255) {
                        const y = (idx / 320) | 0;
                        const x = idx - y * 320;
                        if (this._isInvadeFrontier(x, y)) {
                            this.scanIdx = idx;
                            return idx;
                        }
                        if (allowBorderFb && borderFb < 0 && (x < 20 || x > 299 || y < 12 || y > 137)) {
                            borderFb = idx;
                        }
                    }
                }
            }
            this.scanIdx = idx;
            return borderFb;
        }

        _findRetreatSpawn(quotaPrio, maxProbes) {
            let fallback = -1;
            let idx = this.scanIdx;
            for (let p = 0; p < maxProbes; p++) {
                idx += 197;
                if (idx >= 48000) idx -= 48000;
                if (this.state[idx] & 1) {
                    const pr = this.prio[idx];
                    if (pr > quotaPrio || quotaPrio === 0) {
                        const y = (idx / 320) | 0;
                        const x = idx - y * 320;
                        if (this._isRetreatFrontier(x, y)) {
                            this.scanIdx = idx;
                            return idx;
                        }
                        if (fallback < 0) fallback = idx;
                    }
                }
            }
            this.scanIdx = idx;
            return fallback;
        }

        _findPatrolSpawn() {
            let idx = this.scanIdx;
            for (let p = 0; p < 44; p++) {
                idx += 197;
                if (idx >= 48000) idx -= 48000;
                if (this.state[idx] & 1) {
                    const y = (idx / 320) | 0;
                    const x = idx - y * 320;
                    if (this._isRetreatFrontier(x, y)) {
                        this.scanIdx = idx;
                        return idx;
                    }
                }
            }
            this.scanIdx = idx;
            return -1;
        }

        _blit(idx, ur, desired, dirtyBox) {
            if (desired === this.prev[idx]) return 0;
            this.prev[idx] = desired;
            if (desired === 0) {
                this.texU32[idx] = 0;
            } else {
                this.texU32[idx] = (((desired & 127) - 32)
                    | (((desired >>> 7) & 63) << 8)
                    | (((desired >>> 13) & 63) << 16)
                    | 0xFF000000) >>> 0;
            }
            if (ur < dirtyBox.minR) dirtyBox.minR = ur;
            if (ur > dirtyBox.maxR) dirtyBox.maxR = ur;
            return 1;
        }

        step(p, resetReq) {
            const dirtyBox = { minR: NANO_ROWS, maxR: 0 };
            if (resetReq) {
                this.reset();
                return { dirty: 1, minR: 0, maxR: NANO_ROWS - 1, fullUpload: true };
            }
            if (this.full && p.trauma_stage >= 2) {
                this.active = false;
                this.visible = false;
                return { dirty: 0, minR: 0, maxR: 0, fullUpload: false };
            }
            if (p.strain_q8 === 0 && p.trauma_stage === 0 && this.eatenCount === 0 && this.ovlOld.length === 0) {
                this.active = false;
                this.visible = false;
                this.full = false;
                this.prevStrain = 0;
                this.prevStage = 0;
                return { dirty: 0, minR: 0, maxR: 0, fullUpload: false };
            }

            const overdrive = p.trauma_stage >= 2;
            const quotaPrio = overdrive ? 254 : (p.strain_q8 <= 0 ? 0 : clampI(idiv(p.strain_q8 * 244, 256), 1, 238));
            const strainRose = p.strain_q8 > this.prevStrain || (overdrive && this.prevStage < 2);
            const retreating = !overdrive && p.strain_q8 < this.prevStrain;
            this.prevStrain = p.strain_q8;
            this.prevStage = p.trauma_stage;

            let targetBots;
            if (overdrive) targetBots = this.MAX_BOTS;
            else if (p.strain_q8 === 0 && this.eatenCount > 0) targetBots = 48;
            else if (retreating) targetBots = 44;
            else targetBots = Math.min(this.MAX_BOTS, 38 + idiv(p.strain_q8 * 28, 256));

            let spawnBudget = strainRose ? 6 : 4;
            const dx4 = [1, 0, -1, 0];
            const dy4 = [0, 1, 0, -1];
            let dirty = 0, ate = 0, erased = 0, invaders = 0, retreaters = 0;
            this.patrolTick++;
            const patrolStep = (this.patrolTick & 1) === 0;

            for (let bi = 0; bi < this.MAX_BOTS; bi++) {
                const o = bi * 8;
                let bx = this.bots[o], by = this.bots[o + 1];
                let px = this.bots[o + 2], py = this.bots[o + 3];
                let tx = this.bots[o + 4], ty = this.bots[o + 5];
                let dir = this.bots[o + 6];
                const fl = this.bots[o + 7];
                let mode = fl & 3;
                let ckind = (fl >>> 8) & 15;

                if (strainRose && (mode === 2 || mode === 3)) mode = 0;

                if (mode === 0 && bi < targetBots && spawnBudget > 0) {
                    spawnBudget--;
                    if (p.strain_q8 === 0 || retreating) {
                        const sp = this._findRetreatSpawn(quotaPrio, 24);
                        if (sp >= 0) {
                            by = (sp / 320) | 0; bx = sp - by * 320;
                            px = bx; py = by; tx = bx; ty = by;
                            dir = this._rand() & 3;
                            mode = 3;
                        }
                    } else {
                        const sp = this._findEdibleFrontier(quotaPrio, strainRose, 24);
                        if (sp >= 0) {
                            by = (sp / 320) | 0; bx = sp - by * 320;
                            px = bx; py = by; tx = bx; ty = by;
                            const r = this._rand();
                            dir = bx < 52 ? 0 : (bx > 268 ? 2 : (by < 36 ? 1 : (by > 114 ? 3 : (r & 3))));
                            ckind = (r >>> 4) & 15;
                            mode = 1;
                        } else if (bi < 14 && this.eatenCount > 80 && !overdrive) {
                            const pp = this._findPatrolSpawn();
                            if (pp >= 0) {
                                by = (pp / 320) | 0; bx = pp - by * 320;
                                px = bx; py = by; tx = bx; ty = by;
                                dir = this._rand() & 3;
                                mode = 2;
                            }
                        }
                    }
                }

                if ((retreating || p.strain_q8 === 0) && (mode === 1 || mode === 2)) {
                    if (bi < targetBots && spawnBudget > 0) {
                        spawnBudget--;
                        const sp = this._findRetreatSpawn(quotaPrio, 24);
                        if (sp >= 0) {
                            by = (sp / 320) | 0; bx = sp - by * 320;
                            px = bx; py = by; tx = bx; ty = by;
                            mode = 3;
                        } else mode = 0;
                    } else mode = 0;
                }

                if (mode === 1) {
                    invaders++;
                    for (let stI = 0; stI < 2 && mode === 1; stI++) {
                        const r = this._rand();
                        const curIdx = by * 320 + bx;
                        if ((this.state[curIdx] & 1) === 0 && this.prio[curIdx] <= quotaPrio && this.prio[curIdx] < 255) {
                            this.state[curIdx] |= 1;
                            this.eatenCount++;
                            ate++;
                            dirty += this._blit(curIdx, by, this.target[curIdx], dirtyBox);
                        }
                        let bestDir = -1, bestScore = -9999;
                        for (let dt = 0; dt < 4; dt++) {
                            const d = (dir + dt) & 3;
                            const nx = bx + dx4[d], ny = by + dy4[d];
                            if (nx >= 0 && nx < 320 && ny >= 0 && ny < 150) {
                                const nidx = ny * 320 + nx;
                                const npr = this.prio[nidx];
                                if ((this.state[nidx] & 1) === 0 && npr <= quotaPrio && npr < 255) {
                                    const sc = 655 - npr + ((r >>> (d * 3)) & 31);
                                    if (sc > bestScore) { bestScore = sc; bestDir = d; }
                                }
                            }
                        }
                        if (bestDir >= 0) {
                            tx = px; ty = py; px = bx; py = by;
                            bx += dx4[bestDir]; by += dy4[bestDir]; dir = bestDir;
                        } else if (spawnBudget > 0) {
                            spawnBudget--;
                            const sp = this._findEdibleFrontier(quotaPrio, false, 24);
                            if (sp >= 0) {
                                by = (sp / 320) | 0; bx = sp - by * 320;
                                px = bx; py = by; tx = bx; ty = by;
                            } else if (bi < 14 && !overdrive && this.eatenCount > 60) mode = 2;
                            else mode = 0;
                        } else mode = 0;
                    }
                } else if (mode === 2) {
                    if (patrolStep) {
                        const r = this._rand();
                        let moved = false;
                        for (let dt = 0; dt < 4; dt++) {
                            const d = (dir + dt + (r & 1)) & 3;
                            const nx = bx + dx4[d], ny = by + dy4[d];
                            if (nx >= 1 && nx < 319 && ny >= 1 && ny < 149) {
                                const nidx = ny * 320 + nx;
                                if ((this.state[nidx] & 1) && this._isRetreatFrontier(nx, ny)) {
                                    tx = px; ty = py; px = bx; py = by;
                                    bx = nx; by = ny; dir = d; moved = true; break;
                                }
                            }
                        }
                        if (!moved) mode = 0;
                    }
                } else if (mode === 3) {
                    retreaters++;
                    for (let stI = 0; stI < 2 && mode === 3; stI++) {
                        const r = this._rand();
                        let bestDir = -1, bestScore = -9999;
                        for (let dt = 0; dt < 4; dt++) {
                            const d = (dir + dt) & 3;
                            const nx = bx + dx4[d], ny = by + dy4[d];
                            if (nx >= 0 && nx < 320 && ny >= 0 && ny < 150) {
                                const nidx = ny * 320 + nx;
                                const npr = this.prio[nidx];
                                if ((this.state[nidx] & 1) && (npr > quotaPrio || quotaPrio === 0)) {
                                    const sc = 400 + npr + ((r >>> (d * 3)) & 31);
                                    if (sc > bestScore) { bestScore = sc; bestDir = d; }
                                }
                            }
                        }
                        const curIdx = by * 320 + bx;
                        if ((this.state[curIdx] & 1) && (this.prio[curIdx] > quotaPrio || quotaPrio === 0)) {
                            this.state[curIdx] &= 254;
                            if (this.eatenCount > 0) this.eatenCount--;
                            erased++;
                            dirty += this._blit(curIdx, by, 0, dirtyBox);
                        }
                        if (bestDir >= 0) {
                            tx = px; ty = py; px = bx; py = by;
                            bx += dx4[bestDir]; by += dy4[bestDir]; dir = bestDir;
                        } else if (spawnBudget > 0) {
                            spawnBudget--;
                            const sp = this._findRetreatSpawn(quotaPrio, 24);
                            if (sp >= 0) {
                                by = (sp / 320) | 0; bx = sp - by * 320;
                                px = bx; py = by; tx = bx; ty = by;
                            } else mode = 0;
                        } else mode = 0;
                    }
                }

                this.bots[o] = bx; this.bots[o + 1] = by;
                this.bots[o + 2] = px; this.bots[o + 3] = py;
                this.bots[o + 4] = tx; this.bots[o + 5] = ty;
                this.bots[o + 6] = dir;
                this.bots[o + 7] = (mode & 3) | ((ckind & 15) << 8);
            }

            if (overdrive && this.eatenCount < this.totalEdible && this.eatenCount * 100 >= this.totalEdible * 94) {
                let idx = this.scanIdx;
                for (let sw = 0; sw < 680 && this.eatenCount < this.totalEdible; sw++) {
                    idx++;
                    if (idx >= 48000) idx = 0;
                    if ((this.state[idx] & 1) === 0 && this.prio[idx] < 255) {
                        this.state[idx] |= 1;
                        this.eatenCount++;
                        dirty += this._blit(idx, (idx / 320) | 0, this.target[idx], dirtyBox);
                    }
                }
                this.scanIdx = idx;
            }

            if (!overdrive && p.strain_q8 === 0 && this.eatenCount > 0 && this.eatenCount < 480) {
                for (let idx = 0; idx < NANO_CELLS && this.eatenCount > 0; idx++) {
                    if (this.state[idx] & 1) {
                        this.state[idx] &= 254;
                        this.eatenCount--;
                        dirty += this._blit(idx, (idx / 320) | 0, 0, dirtyBox);
                    }
                }
            }

            // Glowing 3-segment frontier nanobots
            const newOvl = this.ovlNew;
            newOvl.length = 0;
            const tickCh = (p.time_ms >>> 6) & 3;
            const HEAD_CHS = [64, 88, 35, 42];
            if (!overdrive || this.eatenCount < this.totalEdible) {
                for (let bi = 0; bi < this.MAX_BOTS; bi++) {
                    const o = bi * 8;
                    const fl = this.bots[o + 7];
                    const mode = fl & 3;
                    if (mode === 0) continue;
                    const bx = this.bots[o], by = this.bots[o + 1];
                    const px = this.bots[o + 2], py = this.bots[o + 3];
                    const tx = this.bots[o + 4], ty = this.bots[o + 5];
                    const ckind = (fl >>> 8) & 15;
                    const headCh = HEAD_CHS[(bi + tickCh) & 3];
                    let hc, bc, tc;
                    if (mode === 3) {
                        hc = packCell(headCh, 15, 63); bc = packCell(43, 13, 11); tc = packCell(58, 11, 14);
                    } else if (ckind === 0) {
                        hc = packCell(headCh, 60, 48); bc = packCell(43, 60, 49); tc = packCell(58, 51, 48);
                    } else if (ckind === 1) {
                        hc = packCell(headCh, 56, 48); bc = packCell(43, 57, 49); tc = packCell(58, 51, 48);
                    } else if (ckind <= 6) {
                        hc = packCell(headCh, 15, 54); bc = packCell(43, 55, 48); tc = packCell(58, 52, 48);
                    } else {
                        hc = packCell(headCh, 54, 48); bc = packCell(120, 53, 49); tc = packCell(58, 50, 48);
                    }
                    const sxArr = [tx, px, bx], syArr = [ty, py, by], scArr = [tc, bc, hc];
                    for (let si = 0; si < 3; si++) {
                        const sx = sxArr[si], sy = syArr[si];
                        if (sx >= 0 && sx < 320 && sy >= 0 && sy < 150) {
                            const sidx = sy * 320 + sx;
                            if (this.prio[sidx] < 255) {
                                if ((this.state[sidx] & 4) === 0 && newOvl.length < 768) {
                                    this.state[sidx] |= 4;
                                    newOvl.push((sy << 9) | sx);
                                }
                                dirty += this._blit(sidx, sy, scArr[si], dirtyBox);
                            }
                        }
                    }
                }
            }

            for (let oi = 0; oi < this.ovlOld.length; oi++) {
                const prc = this.ovlOld[oi];
                const lr = prc >>> 9, lc = prc & 511;
                const idx = lr * 320 + lc;
                const sv = this.state[idx];
                this.state[idx] = sv & 253;
                if ((sv & 4) === 0) {
                    const desired = (sv & 1) ? this.target[idx] : 0;
                    dirty += this._blit(idx, lr, desired, dirtyBox);
                }
            }
            for (let ni = 0; ni < newOvl.length; ni++) {
                const prc = newOvl[ni];
                const idx = (prc >>> 9) * 320 + (prc & 511);
                this.state[idx] = (this.state[idx] & 251) | 2;
            }
            const tmp = this.ovlOld;
            this.ovlOld = newOvl;
            this.ovlNew = tmp;

            if (overdrive && this.eatenCount >= this.totalEdible) {
                this.full = true;
                this.active = false;
                this.visible = false;
            } else {
                this.full = false;
                this.visible = this.eatenCount > 0 || this.ovlOld.length > 0;
                this.active = overdrive || ate > 0 || erased > 0 || invaders > 0 || retreaters > 0 || this.ovlOld.length > 0;
            }

            return { dirty, minR: dirtyBox.minR, maxR: dirtyBox.maxR, fullUpload: false };
        }
    }

    // -------------------------------------------------------------------------
    // WebGL2 Single-Pass Micro-ASCII Shaders (bit-exact parity with extension.js)
    // -------------------------------------------------------------------------
    const VERT_SRC = `#version 300 es
    in vec2 a_pos;
    out vec2 v_uv;
    void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
        v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
    }`;

    const NANO_FRAG_SRC = `#version 300 es
    precision highp float;
    uniform sampler2D u_tex;
    in vec2 v_uv;
    out vec4 outColor;
    void main() {
        vec2 uv = v_uv;
        float cx = clamp(floor(uv.x * 320.0), 0.0, 319.0);
        float cy = clamp(floor(uv.y * 150.0), 0.0, 149.0);
        vec4 cell = texture(u_tex, vec2((cx + 0.5) / 320.0, (cy + 0.5) / 152.0));
        if (cell.a < 0.5) {
            outColor = vec4(0.0);
            return;
        }
        float gidx = clamp(floor(cell.r * 255.0 + 0.5), 0.0, 95.0);
        float fg_i = floor(cell.g * 255.0 + 0.5);
        float bg_i = floor(cell.b * 255.0 + 0.5);
        float gx = clamp(floor(fract(uv.x * 320.0) * 4.0), 0.0, 3.0);
        float gy = clamp(floor(fract(uv.y * 150.0) * 5.0), 0.0, 4.0);
        vec4 fpx = texture(u_tex, vec2((gidx + 0.5) / 320.0, 151.5 / 152.0));
        float r01 = floor(fpx.r * 255.0 + 0.5);
        float r23 = floor(fpx.g * 255.0 + 0.5);
        float r4  = floor(fpx.b * 255.0 + 0.5);
        float row_bits = (gy < 0.5) ? mod(r01, 16.0)
            : (gy < 1.5) ? floor(r01 / 16.0)
            : (gy < 2.5) ? mod(r23, 16.0)
            : (gy < 3.5) ? floor(r23 / 16.0)
            : mod(r4, 16.0);
        float bit_val = mod(floor(row_bits / exp2(3.0 - gx)), 2.0);
        float pal_i = (bit_val > 0.5) ? fg_i : bg_i;
        if (pal_i > 63.5) {
            outColor = vec4(0.0);
        } else {
            vec4 col = texture(u_tex, vec2((pal_i + 0.5) / 320.0, 150.5 / 152.0));
            outColor = vec4(col.rgb, 1.0);
        }
    }`;

    const EYE_FRAG_SRC = `#version 300 es
    precision highp float;
    uniform sampler2D u_ovl;
    uniform sampler2D u_static;
    uniform sampler2D u_iris;
    uniform vec4 u_gaze;
    uniform vec4 u_up;
    uniform vec4 u_eye;
    uniform vec4 u_time;
    in vec2 v_uv;
    out vec4 outColor;
    void main() {
        vec2 uv = v_uv;
        float cx = clamp(floor(uv.x * 332.0), 0.0, 331.0);
        float cy = clamp(floor(uv.y * 150.0), 0.0, 149.0);
        vec2 cell_uv = vec2((cx + 0.5) / 332.0, (cy + 0.5) / 152.0);

        vec4 ovl = texture(u_ovl, cell_uv);
        vec4 st = texture(u_static, cell_uv);
        float em = floor(st.r * 255.0 + 0.5);
        float out_ch = -1.0;
        float out_fg = 0.0;
        float out_bg = 0.0;

        bool use_ovl = ovl.a > 0.5;
        if (use_ovl && em >= 128.0) {
            float ovl_fg = floor(ovl.g * 255.0 + 0.5);
            float ovl_bg = floor(ovl.b * 255.0 + 0.5);
            bool is_blood_ovl = (ovl_fg >= 42.0 && ovl_fg <= 46.0) || (ovl_bg >= 42.0 && ovl_bg <= 46.0);
            if (is_blood_ovl) {
                vec4 lt_g = texture(u_static, vec2((cx + 0.5) / 332.0, 150.5 / 152.0));
                vec4 lb_g = texture(u_static, vec2((cx + 0.5) / 332.0, 151.5 / 152.0));
                float lt_v = floor(lt_g.r * 255.0 + 0.5) + floor(lt_g.g * 255.0 + 0.5) * 256.0;
                float lb_v = floor(lb_g.r * 255.0 + 0.5) + floor(lb_g.g * 255.0 + 0.5) * 256.0;
                float py_v = cy * 8.0 + 4.0;
                float sp_v = lb_v - lt_v;
                float et_v = lt_v + u_eye.y + floor(sp_v * u_eye.x / 256.0);
                float eb_v = lb_v - floor(sp_v * floor(u_eye.x / 5.0) / 256.0);
                if (py_v >= et_v && py_v <= eb_v) {
                    use_ovl = false;
                }
            }
        }

        if (use_ovl) {
            out_ch = floor(ovl.r * 255.0 + 0.5) + 32.0;
            out_fg = floor(ovl.g * 255.0 + 0.5);
            out_bg = floor(ovl.b * 255.0 + 0.5);
        } else if (em >= 128.0) {
            float lash_occ = em - 128.0;
            float vm = floor(st.g * 255.0 + 0.5);
            vec4 lt_px = texture(u_static, vec2((cx + 0.5) / 332.0, 150.5 / 152.0));
            vec4 lb_px = texture(u_static, vec2((cx + 0.5) / 332.0, 151.5 / 152.0));
            float lt = floor(lt_px.r * 255.0 + 0.5) + floor(lt_px.g * 255.0 + 0.5) * 256.0;
            float lb = floor(lb_px.r * 255.0 + 0.5) + floor(lb_px.g * 255.0 + 0.5) * 256.0;

            float px_c = 150.0 + cx * 5.0 + 2.0;
            float py_c = cy * 8.0 + 4.0;
            float blink_q8 = u_eye.x;
            float gaze_droop = u_eye.y;
            float strain_q8 = u_eye.z;
            float trauma_stage = u_eye.w;
            float bleed_ms = u_time.x;

            float span = lb - lt;
            float blink_bot = floor(blink_q8 / 5.0);
            float eff_top = lt + gaze_droop + floor(span * blink_q8 / 256.0);
            float eff_bot = lb - floor(span * blink_bot / 256.0);
            float top_dist = py_c - eff_top;
            float bot_dist = eff_bot - py_c;

            float r0 = mod(cy, 2.0);
            float c0 = mod(cx, 2.0);
            float r1 = mod(floor(cy * 0.5), 2.0);
            float c1 = mod(floor(cx * 0.5), 2.0);
            float bayer = abs(r0 - c0) * 8.0 + r0 * 4.0 + abs(r1 - c1) * 2.0 + r1;
            float rc_odd = mod(cx + cy, 2.0);

            if (py_c < eff_top || py_c > eff_bot) {
                float dist_seam = py_c - eff_bot;
                float ad_seam = abs(dist_seam);
                bool is_curtain = (top_dist >= -22.0 && top_dist <= 22.0) || (dist_seam >= -14.0 && dist_seam <= 14.0);
                bool handled_blink = false;
                if (trauma_stage > 1.5 && trauma_stage < 2.5 && blink_q8 >= 230.0) {
                    float wave = mod(floor(cx * 13.0 + floor(bleed_ms / 90.0)) + floor(cx / 4.0), 8.0);
                    float ooze_band = (bleed_ms > 200.0) ? (11.0 + wave) : 7.0;
                    if (dist_seam >= -9.0 && dist_seam <= ooze_band) {
                        handled_blink = true;
                        if (ad_seam <= 4.0) {
                            out_ch = (rc_odd < 0.5) ? 64.0 : 35.0;
                            out_fg = (bayer < 7.0) ? 48.0 : 42.0;
                            out_bg = 42.0;
                        } else if (dist_seam > 4.0) {
                            out_ch = (bayer < 6.0) ? 35.0 : ((bayer < 11.0) ? 126.0 : 37.0);
                            out_fg = (bayer < 5.0) ? 46.0 : 45.0;
                            out_bg = (dist_seam <= 10.0) ? 43.0 : 44.0;
                        } else {
                            out_ch = (px_c < 816.0) ? 92.0 : ((px_c > 1104.0) ? 47.0 : 86.0);
                            out_fg = 48.0;
                            out_bg = 42.0;
                        }
                    }
                }
                if (!handled_blink) {
                    if (is_curtain) {
                        if (trauma_stage > 2.5) {
                            float flow = mod(floor(bleed_ms / 70.0) + cx, 4.0);
                            out_ch = (flow < 0.5) ? 64.0 : ((mod(flow, 2.0) < 0.5) ? 35.0 : 126.0);
                            out_fg = (bayer < 6.0) ? 45.0 : 44.0;
                            out_bg = (bayer < 9.0) ? 43.0 : 42.0;
                        } else if (blink_q8 > 24.0) {
                            out_ch = (px_c < 816.0) ? 92.0 : ((px_c > 1104.0) ? 47.0 : 86.0);
                            out_fg = 48.0;
                            out_bg = (bayer < 9.0) ? 34.0 : 36.0;
                        } else {
                            out_ch = (rc_odd < 0.5) ? 64.0 : 35.0;
                            out_fg = 48.0;
                            out_bg = (bayer < 9.0) ? 32.0 : 33.0;
                        }
                    } else {
                        float sx = px_c - 978.0;
                        float sy = py_c - 620.0;
                        float dome = 228.0 - abs(sx) * 145.0 / 590.0 - abs(sy) * 105.0 / 360.0;
                        if (ad_seam < 38.0) dome -= (38.0 - ad_seam) * 2.0;
                        dome = max(0.0, dome);
                        float lv = clamp(floor(32.0 + (dome + (bayer - 8.0) * 6.0) / 26.0), 32.0, 40.0);
                        out_ch = (ad_seam < 24.0 && rc_odd < 0.5) ? 95.0 : ((rc_odd > 0.5) ? 61.0 : 45.0);
                        out_fg = max(32.0, lv - 1.0);
                        out_bg = lv;
                    }
                }
            } else {
                float sx = px_c - 978.0;
                float sy = py_c - 620.0;
                float s_xy2 = sx * sx + sy * sy;
                float sz = (s_xy2 >= 341044.0) ? 84.0 : sqrt(348100.0 - s_xy2);
                float nx = sx * 256.0 / 590.0;
                float ny = sy * 256.0 / 590.0;
                float nz = sz * 256.0 / 590.0;

                float gx_u = u_gaze.x;
                float gy_u = u_gaze.y;
                float u_idx = floor((nx * u_gaze.z + nz * u_gaze.w) / 256.0 + 128.0);
                float v_idx = floor((nx * u_up.x + ny * u_up.y + nz * u_up.z) / 256.0 + 128.0);

                float tex_b = 0.0;
                if (u_idx >= 0.0 && u_idx < 256.0 && v_idx >= 0.0 && v_idx < 256.0) {
                    tex_b = floor(texture(u_iris, vec2((u_idx + 0.5) / 256.0, (v_idx + 0.5) / 256.0)).r * 255.0 + 0.5);
                }

                if (tex_b < 0.5) {
                    bool bloody = trauma_stage > 2.5;
                    bool done_sclera = false;
                    if (px_c > 1576.0 && abs(py_c - 696.0) < 68.0) {
                        float cdx = px_c - 1648.0;
                        float cdy = py_c - 696.0;
                        float cr = cdx * cdx + cdy * cdy;
                        done_sclera = true;
                        if (cr < 3600.0) {
                            if (abs(cdx + 12.0) <= 9.0 && abs(cdy + 10.0) <= 9.0) {
                                out_ch = 42.0; out_fg = 15.0; out_bg = bloody ? 46.0 : 45.0;
                            } else if (cr < 1600.0) {
                                out_ch = (bayer < 8.0) ? 43.0 : 35.0;
                                out_fg = bloody ? 45.0 : ((bayer < 9.0) ? 44.0 : 45.0);
                                out_bg = (bayer < 8.0) ? 43.0 : 42.0;
                            } else {
                                out_ch = (px_c < 1596.0) ? 40.0 : ((bayer < 8.0) ? 35.0 : 58.0);
                                out_fg = (bayer < 9.0) ? 43.0 : 42.0;
                                out_bg = (bayer < 8.0) ? 42.0 : 1.0;
                            }
                        } else {
                            out_ch = 35.0; out_fg = 2.0; out_bg = 1.0;
                        }
                    }

                    float asx = abs(sx);
                    if (!done_sclera && bot_dist >= 2.0 && bot_dist <= (bloody ? 20.0 : 13.0) && asx < 435.0 && bayer > 2.0) {
                        done_sclera = true;
                        out_ch = (mod(cx, 2.0) > 0.5) ? 126.0 : 61.0;
                        if (bloody) {
                            out_fg = (bayer > 10.0) ? 46.0 : 45.0;
                            out_bg = (bot_dist <= 9.0) ? 43.0 : 44.0;
                        } else if (strain_q8 > 110.0) {
                            out_fg = (bayer > 9.0) ? 46.0 : 45.0;
                            out_bg = (strain_q8 > 180.0) ? 44.0 : 47.0;
                        } else {
                            out_fg = (bayer > 9.0) ? 63.0 : 15.0;
                            out_bg = (asx < 260.0) ? 13.0 : 10.0;
                        }
                    }

                    if (!done_sclera) {
                        float ndotl = max(0.0, (nx * -116.0 + ny * -134.0 + nz * 184.0) / 256.0);
                        float diffuse = 34.0 + ndotl * 212.0 / 256.0;
                        float inv_z = 256.0 - nz;
                        float limb_ao = (inv_z * 165.0) / 256.0 + (inv_z * inv_z * 115.0) / 65536.0;
                        float h_raw = (nx * -82.0 + ny * -92.0 + nz * 224.0) / 256.0;
                        float spec_s = (h_raw > 224.0) ? (h_raw - 224.0) * 3.0 : 0.0;
                        float lid_sh = 0.0;
                        if (top_dist < 136.0) {
                            float ts = 136.0 - top_dist;
                            lid_sh = (ts * ts * 208.0) / 18496.0 + (ts * 38.0) / 136.0;
                        }
                        if (bot_dist < 56.0) {
                            float bs = 56.0 - bot_dist;
                            lid_sh = max(lid_sh, (bs * bs * 102.0) / 3136.0);
                        }
                        lid_sh += (lash_occ * 115.0) / 128.0;
                        float sclera_luma = clamp(diffuse + spec_s - limb_ao - lid_sh + 18.0, 0.0, 255.0);

                        float vp = mod(vm, 32.0);
                        float hem = floor(vm / 32.0);

                        if (bloody && sclera_luma > 28.0) {
                            float h_dith = hem * 3.0 + ((bayer < 7.0) ? 1.0 : 0.0);
                            if (h_dith >= 10.0) {
                                done_sclera = true;
                                float bl = sclera_luma + (bayer - 8.0) * 6.0;
                                if (bl > 195.0) {
                                    out_ch = (bayer < 5.0) ? 42.0 : ((bayer < 11.0) ? 35.0 : 126.0);
                                    out_fg = (bayer < 5.0) ? 46.0 : 45.0; out_bg = 44.0;
                                } else if (bl > 125.0) {
                                    out_ch = (bayer < 8.0) ? 35.0 : 37.0; out_fg = 44.0; out_bg = 43.0;
                                } else if (bl > 65.0) {
                                    out_ch = (bayer < 8.0) ? 37.0 : 61.0; out_fg = 43.0; out_bg = 42.0;
                                } else {
                                    out_ch = 64.0; out_fg = 42.0; out_bg = 0.0;
                                }
                            } else if (h_dith >= 6.0) {
                                float bl = sclera_luma + (bayer - 8.0) * 5.0;
                                if (bl > 155.0) {
                                    done_sclera = true;
                                    out_ch = (bayer < 8.0) ? 43.0 : 126.0; out_fg = 44.0; out_bg = 47.0;
                                } else if (bl > 85.0) {
                                    done_sclera = true;
                                    out_ch = 59.0; out_fg = 43.0; out_bg = 42.0;
                                }
                            }
                        }

                        if (!done_sclera) {
                            float vis_thresh = bloody ? 2.0 : (30.0 - floor(strain_q8 * 28.0 / 256.0));
                            if (vp > 0.5 && vp >= vis_thresh && sclera_luma > 34.0) {
                                done_sclera = true;
                                float strength = vp - vis_thresh;
                                out_ch = (strength >= 9.0) ? ((bayer < 7.0) ? 35.0 : 126.0)
                                    : ((sx > 0.0) ? ((bayer < 9.0) ? 126.0 : 47.0) : ((bayer < 9.0) ? 45.0 : 92.0));
                                out_fg = (sclera_luma > 145.0) ? ((strength >= 6.0 || bloody) ? 45.0 : 44.0)
                                    : ((sclera_luma > 75.0) ? 43.0 : 42.0);
                                out_bg = bloody ? ((sclera_luma > 130.0) ? 47.0 : 42.0)
                                    : ((strain_q8 > 140.0 && sclera_luma > 150.0) ? 47.0 : clamp(floor(sclera_luma / 16.0), 2.0, 13.0));
                            }
                        }

                        if (!done_sclera && (bloody || strain_q8 > 125.0) && sclera_luma > 135.0) {
                            float blush_ch = bloody ? 11.0 : floor((strain_q8 - 125.0) / 14.0);
                            if ((bayer + hem) < blush_ch + 5.0) {
                                done_sclera = true;
                                out_ch = (bayer < 8.0) ? 58.0 : 46.0;
                                out_fg = bloody ? 44.0 : 45.0;
                                out_bg = 47.0;
                            }
                        }

                        if (!done_sclera) {
                            float sd = clamp(sclera_luma + (bayer - 8.0) * 5.0, 0.0, 255.0);
                            float lvl = floor(sd / 16.0);
                            if (lvl >= 14.0) { out_ch = (mod(bayer, 2.0) < 0.5) ? 46.0 : 44.0; out_fg = lvl - 2.0; out_bg = lvl; }
                            else if (lvl >= 11.0) { out_ch = (bayer < 8.0) ? 46.0 : 58.0; out_fg = lvl - 1.0; out_bg = lvl; }
                            else if (lvl >= 8.0)  { out_ch = (bayer < 8.0) ? 58.0 : 59.0; out_fg = lvl - 1.0; out_bg = lvl; }
                            else if (lvl >= 5.0)  { out_ch = (bayer < 7.0) ? 59.0 : 43.0; out_fg = lvl - 1.0; out_bg = lvl; }
                            else if (lvl >= 3.0)  { out_ch = (bayer < 8.0) ? 61.0 : 42.0; out_fg = lvl - 1.0; out_bg = lvl; }
                            else if (lvl >= 1.0)  { out_ch = (bayer < 8.0) ? 35.0 : 37.0; out_fg = lvl - 1.0; out_bg = lvl; }
                            else { out_ch = (bayer < 7.0) ? 64.0 : 35.0; out_fg = (bayer < 6.0) ? 50.0 : 1.0; out_bg = 0.0; }
                        }
                    }
                } else {
                    float gx_win = floor(gx_u * 44.0 / 256.0);
                    float gy_win = floor(gy_u * 44.0 / 256.0);
                    float gx_g3 = floor(gx_u * 26.0 / 256.0);
                    float gy_g3 = floor(gy_u * 26.0 / 256.0);
                    bool hit_sp = false;

                    if (top_dist > 16.0 && bot_dist > 12.0) {
                        float wx = u_idx - 100.0 - gx_win;
                        float wy1 = v_idx - 96.0 - gy_win;
                        float wy2 = v_idx - 132.0 - gy_win;
                        float awx = abs(wx);
                        float awy1 = abs(wy1);
                        float awx2 = abs(wx - 3.0);
                        float awy2 = abs(wy2);
                        if (awx2 <= 14.0 && awy2 <= 10.0 && (awx2 + awy2) <= 21.0) {
                            out_ch = (awx2 <= 7.0) ? 64.0 : 35.0;
                            out_fg = 15.0;
                            out_bg = (rc_odd > 0.5) ? 15.0 : 63.0;
                            hit_sp = true;
                        } else if (awx <= 16.0 && awy1 <= 11.0 && (awx + awy1) <= 24.0) {
                            out_ch = (rc_odd < 0.5) ? 35.0 : 37.0;
                            out_fg = 15.0;
                            out_bg = 63.0;
                            hit_sp = true;
                        }
                    }
                    if (!hit_sp && top_dist > 18.0 && bot_dist > 14.0) {
                        float g3 = abs(u_idx - 182.0 - gx_g3) + abs(v_idx - 174.0 - gy_g3);
                        if (g3 <= 8.0) {
                            out_ch = (g3 <= 4.0) ? 42.0 : 43.0;
                            out_fg = 15.0;
                            out_bg = (g3 <= 5.0) ? 31.0 : 28.0;
                            hit_sp = true;
                        }
                    }

                    if (!hit_sp) {
                        float pup_r = u_up.w;
                        float pup_r2 = pup_r * pup_r;
                        float lip_r = pup_r - 7.0;
                        float u_pup = (u_idx - 128.0) - floor((nx - gx_u) * 34.0 / 256.0);
                        float v_pup = (v_idx - 128.0) - floor((ny - gy_u) * 34.0 / 256.0);
                        float pup_sq = u_pup * u_pup + v_pup * v_pup;
                        if (pup_sq < pup_r2) {
                            if (pup_sq >= lip_r * lip_r) {
                                out_ch = (bayer < 8.0) ? 35.0 : 58.0;
                                out_fg = (rc_odd > 0.5) ? 18.0 : 17.0;
                                out_bg = 16.0;
                            } else {
                                float d_idx = mod(floor(pup_sq / 128.0) + floor(bayer / 4.0), 16.0);
                                out_ch = (d_idx < 4.0) ? 46.0 : ((d_idx < 8.0) ? 58.0 : ((d_idx < 12.0) ? 59.0 : 43.0));
                                out_fg = (bayer < 7.0) ? 17.0 : 16.0;
                                out_bg = 48.0;
                            }
                        } else {
                            float stage3_b = (trauma_stage > 2.5) ? 14.0 : 0.0;
                            float t = min(255.0, mod(tex_b, 64.0) * 4.0 + stage3_b);
                            float limb_m = 135.0 + nz * 120.0 / 256.0;
                            t = t * limb_m / 256.0;
                            if (top_dist < 118.0) {
                                float td = max(0.0, top_dist);
                                float sh_f = max(14.0, (td * 2102.0) / 1024.0 + 12.0);
                                t = t * sh_f / 256.0;
                                if (lash_occ > 0.5) t = max(6.0, t - lash_occ);
                            }
                            float vd = clamp(t + (bayer - 8.0) * 5.0, 0.0, 255.0);
                            bool lo = (bayer < 8.0);
                            float sc = floor(tex_b / 64.0);
                            float spoke = (sc < 0.5) ? 45.0 : ((sc < 1.5) ? 124.0 : ((sc < 2.5) ? 92.0 : 47.0));
                            if (vd > 236.0) {
                                out_ch = lo ? 35.0 : 42.0; out_fg = (vd > 248.0) ? 15.0 : 28.0; out_bg = lo ? 27.0 : 26.0;
                            } else if (vd > 208.0) {
                                out_ch = lo ? spoke : 42.0; out_fg = lo ? 28.0 : 27.0; out_bg = lo ? 25.0 : 24.0;
                            } else if (vd > 176.0) {
                                out_ch = lo ? spoke : 43.0; out_fg = lo ? 26.0 : 25.0; out_bg = lo ? 23.0 : 22.0;
                            } else if (vd > 144.0) {
                                out_ch = lo ? spoke : 43.0; out_fg = lo ? 24.0 : 23.0; out_bg = lo ? 22.0 : 21.0;
                            } else if (vd > 112.0) {
                                out_ch = lo ? 43.0 : spoke; out_fg = lo ? 22.0 : 21.0; out_bg = lo ? 20.0 : 19.0;
                            } else if (vd > 82.0) {
                                out_ch = lo ? 58.0 : spoke; out_fg = lo ? 20.0 : 19.0; out_bg = lo ? 19.0 : 18.0;
                            } else if (vd > 52.0) {
                                out_ch = lo ? 59.0 : 58.0; out_fg = lo ? 19.0 : 18.0; out_bg = lo ? 18.0 : 17.0;
                            } else if (vd > 26.0) {
                                out_ch = lo ? 35.0 : 59.0; out_fg = lo ? 18.0 : 17.0; out_bg = lo ? 17.0 : 16.0;
                            } else {
                                out_ch = lo ? 64.0 : 35.0; out_fg = lo ? 17.0 : 49.0; out_bg = lo ? 16.0 : 48.0;
                            }
                        }
                    }
                }
            }
        }

        if (out_ch < 0.0) {
            outColor = vec4(0.0);
        } else {
            float gidx = clamp(out_ch - 32.0, 0.0, 95.0);
            float gx = clamp(floor(fract(uv.x * 332.0) * 4.0), 0.0, 3.0);
            float gy = clamp(floor(fract(uv.y * 150.0) * 5.0), 0.0, 4.0);
            vec4 fpx = texture(u_ovl, vec2((gidx + 0.5) / 332.0, 151.5 / 152.0));
            float r01 = floor(fpx.r * 255.0 + 0.5);
            float r23 = floor(fpx.g * 255.0 + 0.5);
            float r4  = floor(fpx.b * 255.0 + 0.5);
            float row_bits = (gy < 0.5) ? mod(r01, 16.0)
                : (gy < 1.5) ? floor(r01 / 16.0)
                : (gy < 2.5) ? mod(r23, 16.0)
                : (gy < 3.5) ? floor(r23 / 16.0)
                : mod(r4, 16.0);
            float bit_val = mod(floor(row_bits / exp2(3.0 - gx)), 2.0);
            float pal_i = (bit_val > 0.5) ? out_fg : out_bg;
            if (pal_i > 63.5) {
                outColor = vec4(0.0);
            } else {
                vec4 col = texture(u_ovl, vec2((pal_i + 0.5) / 332.0, 150.5 / 152.0));
                outColor = vec4(col.rgb, 1.0);
            }
        }
    }`;

    function compileShader(gl, type, src) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            throw new Error("Shader compile error: " + gl.getShaderInfoLog(sh));
        }
        return sh;
    }

    function createProgram(gl, vsSrc, fsSrc) {
        const prog = gl.createProgram();
        gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
        gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error("Program link error: " + gl.getProgramInfoLog(prog));
        }
        return prog;
    }

    function createNearestTex(gl, unit, w, h, data) {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return tex;
    }

    function bindFullscreenQuad(gl, prog) {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, "a_pos");
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        return vao;
    }

    function buildStaticPackBuffers(pack) {
        const staticBuf = new Uint8Array(DYN_COLS * DYN_TEX_H * 4);
        for (let i = 0; i < DYN_CELLS; i++) {
            const o = i * 4;
            staticBuf[o] = pack[OFF_DYN_MASK + i];
            staticBuf[o + 1] = pack[OFF_DYN_VEIN + i];
            staticBuf[o + 2] = 0;
            staticBuf[o + 3] = 255;
        }
        const r150 = 150 * DYN_COLS * 4;
        const r151 = 151 * DYN_COLS * 4;
        for (let c = 0; c < DYN_COLS; c++) {
            staticBuf[r150 + c * 4] = pack[OFF_DYN_UPPER + c * 2];
            staticBuf[r150 + c * 4 + 1] = pack[OFF_DYN_UPPER + c * 2 + 1];
            staticBuf[r150 + c * 4 + 3] = 255;
            staticBuf[r151 + c * 4] = pack[OFF_DYN_LOWER + c * 2];
            staticBuf[r151 + c * 4 + 1] = pack[OFF_DYN_LOWER + c * 2 + 1];
            staticBuf[r151 + c * 4 + 3] = 255;
        }
        const irisBuf = new Uint8Array(256 * 256 * 4);
        for (let i = 0; i < 65536; i++) {
            const o = i * 4;
            irisBuf[o] = pack[OFF_IRIS_2D + i];
            irisBuf[o + 3] = 255;
        }
        return { staticBuf, irisBuf };
    }

    async function loadAssetPack() {
        if (typeof window.EYE_PACK_B64 === "string" && window.EYE_PACK_B64.length > 0) {
            const bin = atob(window.EYE_PACK_B64);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return arr;
        }
        const resp = await fetch("assets/eye_pack.bin");
        if (!resp.ok) throw new Error("Failed to load assets/eye_pack.bin");
        return new Uint8Array(await resp.arrayBuffer());
    }

    // -------------------------------------------------------------------------
    // Main Live Wallpaper Runtime
    // -------------------------------------------------------------------------
    async function boot() {
        const pack = await loadAssetPack();
        if (pack.length < PACK_SIZE || pack[0] !== 82 || pack[1] !== 69 || pack[2] !== 89 || pack[3] !== 56) {
            throw new Error("Invalid REY8 eye_pack.bin");
        }

        const eyeState = createEyeState();
        const eyeSim = new EyeOverlaySim(pack);
        const nanoSim = new NanoSwarmSim(pack);
        const { staticBuf, irisBuf } = buildStaticPackBuffers(pack);

        const worldEl = document.getElementById("world");
        const cfg = {
            parallaxStrength: 0.65,
            clickTrauma: true,
            lowPower: false,
        };

        // Preload static PNG layers (zero WebGL CORS taint even on file://!)
        const bgWhiteUrl = "assets/eye_bg_white.png";
        const bgGlitchUrl = "assets/eye_bg_base.png";
        const bitUrls = {};
        for (const z of BIT_ZONES) {
            bitUrls[z.key] = [`assets/eye_bits_${z.key}_0.png`, `assets/eye_bits_${z.key}_1.png`];
        }

        // Create WebGL2 contexts for nanobot swarm + 3D micro-ASCII eye
        const nanoCanvas = document.createElement("canvas");
        nanoCanvas.className = "px-layer";
        const nanoGl = nanoCanvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false });
        const eyeCanvas = document.createElement("canvas");
        eyeCanvas.className = "px-layer";
        const eyeGl = eyeCanvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false });
        if (!nanoGl || !eyeGl) {
            throw new Error("WebGL2 is required to render the ASCII Eye Live Wallpaper.");
        }

        const nanoProg = createProgram(nanoGl, VERT_SRC, NANO_FRAG_SRC);
        const nanoVao = bindFullscreenQuad(nanoGl, nanoProg);
        const nanoTex = createNearestTex(nanoGl, 0, NANO_COLS, NANO_TEX_H, nanoSim.texBytes);
        nanoGl.useProgram(nanoProg);
        nanoGl.uniform1i(nanoGl.getUniformLocation(nanoProg, "u_tex"), 0);

        const eyeProg = createProgram(eyeGl, VERT_SRC, EYE_FRAG_SRC);
        const eyeVao = bindFullscreenQuad(eyeGl, eyeProg);
        const eyeOvlTex = createNearestTex(eyeGl, 0, DYN_COLS, DYN_TEX_H, eyeSim.texBytes);
        const eyeStaticTex = createNearestTex(eyeGl, 1, DYN_COLS, DYN_TEX_H, staticBuf);
        const eyeIrisTex = createNearestTex(eyeGl, 2, 256, 256, irisBuf);
        eyeGl.useProgram(eyeProg);
        eyeGl.uniform1i(eyeGl.getUniformLocation(eyeProg, "u_ovl"), 0);
        eyeGl.uniform1i(eyeGl.getUniformLocation(eyeProg, "u_static"), 1);
        eyeGl.uniform1i(eyeGl.getUniformLocation(eyeProg, "u_iris"), 2);
        const locGaze = eyeGl.getUniformLocation(eyeProg, "u_gaze");
        const locUp = eyeGl.getUniformLocation(eyeProg, "u_up");
        const locEye = eyeGl.getUniformLocation(eyeProg, "u_eye");
        const locTime = eyeGl.getUniformLocation(eyeProg, "u_time");

        // Layout state
        let layout = null;
        let bgImgs = [];
        let bitEls = [];
        let bgIsFullGlitch = false;

        function buildExtStrips(parent, bandX, bandW, bandH, startY, endY, fromTop, imgSrc, outImgs) {
            const stripH = Math.max(40, Math.round(bandH * 0.068));
            const spanH = Math.max(0, endY - startY);
            if (spanH <= 0) return;
            const count = Math.ceil(spanH / stripH);
            for (let i = 0; i < count; i++) {
                const tileY = fromTop ? (endY - (i + 1) * stripH) : (startY + i * stripH);
                const clipTop = Math.max(startY, tileY);
                const clipBot = Math.min(endY, tileY + stripH);
                const clipH = clipBot - clipTop;
                if (clipH <= 0) continue;

                const clip = document.createElement("div");
                clip.className = "ext-strip";
                clip.style.left = `${bandX}px`;
                clip.style.top = `${clipTop}px`;
                clip.style.width = `${bandW}px`;
                clip.style.height = `${clipH}px`;

                const img = document.createElement("img");
                img.src = imgSrc;
                img.style.left = "0px";
                img.style.top = `${fromTop ? (tileY - clipTop) : (tileY - clipTop - (bandH - stripH))}px`;
                img.style.width = `${bandW}px`;
                img.style.height = `${bandH}px`;
                if ((i % 2) === 0) {
                    const cy = fromTop ? (stripH * 0.5) : (bandH - stripH * 0.5);
                    img.style.transformOrigin = `50% ${(cy / bandH) * 100}%`;
                    img.style.transform = "scaleY(-1)";
                }
                clip.appendChild(img);
                parent.appendChild(clip);
                outImgs.push(img);
            }
        }

        function buildSideStrips(parent, bandY, bandW, bandH, startX, endX, fromLeft, imgSrc, outImgs) {
            const stripW = Math.max(48, Math.round(bandW * 0.08));
            const spanW = Math.max(0, endX - startX);
            if (spanW <= 0) return;
            const count = Math.ceil(spanW / stripW);
            for (let i = 0; i < count; i++) {
                const tileX = fromLeft ? (endX - (i + 1) * stripW) : (startX + i * stripW);
                const clipLeft = Math.max(startX, tileX);
                const clipRight = Math.min(endX, tileX + stripW);
                const clipW = clipRight - clipLeft;
                if (clipW <= 0) continue;

                const clip = document.createElement("div");
                clip.className = "ext-strip";
                clip.style.left = `${clipLeft}px`;
                clip.style.top = `${bandY}px`;
                clip.style.width = `${clipW}px`;
                clip.style.height = `${bandH}px`;

                const img = document.createElement("img");
                img.src = imgSrc;
                img.style.top = "0px";
                img.style.left = `${fromLeft ? (tileX - clipLeft) : (tileX - clipLeft - (bandW - stripW))}px`;
                img.style.width = `${bandW}px`;
                img.style.height = `${bandH}px`;
                if ((i % 2) === 0) {
                    const cx = fromLeft ? (stripW * 0.5) : (bandW - stripW * 0.5);
                    img.style.transformOrigin = `${(cx / bandW) * 100}% 50%`;
                    img.style.transform = "scaleX(-1)";
                }
                clip.appendChild(img);
                parent.appendChild(clip);
                outImgs.push(img);
            }
        }

        function rebuildLayout() {
            const vw = Math.max(1, window.innerWidth);
            const vh = Math.max(1, window.innerHeight);
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const ow = Math.ceil(vw * OVERSCAN);
            const oh = Math.ceil(vh * OVERSCAN);
            const bleedX = (ow - vw) * 0.5;
            const bleedY = (oh - vh) * 0.5;
            const isPortrait = vh > vw;
            const isUltrawide = (vw / vh) > 1.85;

            let bandX = 0, bandY = 0, bandW = ow, bandH = oh;
            if (isPortrait) {
                const uScale = (ow * 1.12) / BG_W;
                bandW = Math.round(BG_W * uScale);
                bandH = Math.round(BG_H * uScale);
                bandX = Math.round((ow - bandW) * 0.5);
                bandY = Math.round((oh - bandH) * 0.5);
            } else if (isUltrawide) {
                const uScale = oh / BG_H;
                bandW = Math.round(BG_W * uScale);
                bandH = oh;
                bandX = Math.round((ow - bandW) * 0.5);
                bandY = 0;
            } else {
                const uScale = Math.max(ow / BG_W, oh / BG_H);
                bandW = Math.round(BG_W * uScale);
                bandH = Math.round(BG_H * uScale);
                bandX = Math.round((ow - bandW) * 0.5);
                bandY = Math.round((oh - bandH) * 0.5);
            }

            worldEl.innerHTML = "";
            worldEl.style.left = `${-bleedX}px`;
            worldEl.style.top = `${-bleedY}px`;
            worldEl.style.width = `${ow}px`;
            worldEl.style.height = `${oh}px`;

            bgImgs = [];
            bitEls = [];
            const curBgSrc = nanoSim.full ? bgGlitchUrl : bgWhiteUrl;
            bgIsFullGlitch = nanoSim.full;

            if (isPortrait) {
                buildExtStrips(worldEl, bandX, bandW, bandH, 0, bandY + 2, true, curBgSrc, bgImgs);
                buildExtStrips(worldEl, bandX, bandW, bandH, bandY + bandH - 2, oh, false, curBgSrc, bgImgs);
            } else if (isUltrawide) {
                buildSideStrips(worldEl, bandY, bandW, bandH, 0, bandX + 2, true, curBgSrc, bgImgs);
                buildSideStrips(worldEl, bandY, bandW, bandH, bandX + bandW - 2, ow, false, curBgSrc, bgImgs);
            }

            const bgMain = document.createElement("img");
            bgMain.className = "px-layer";
            bgMain.src = curBgSrc;
            bgMain.style.left = `${bandX}px`;
            bgMain.style.top = `${bandY}px`;
            bgMain.style.width = `${bandW}px`;
            bgMain.style.height = `${bandH}px`;
            worldEl.appendChild(bgMain);
            bgImgs.push(bgMain);

            // Nanobot canvas
            nanoCanvas.style.left = `${bandX}px`;
            nanoCanvas.style.top = `${bandY}px`;
            nanoCanvas.style.width = `${bandW}px`;
            nanoCanvas.style.height = `${bandH}px`;
            nanoCanvas.width = Math.min(2560, Math.max(NANO_COLS * 4, Math.round(bandW * dpr)));
            nanoCanvas.height = Math.min(1600, Math.max(NANO_ROWS * 5, Math.round(bandH * dpr)));
            nanoCanvas.style.display = (nanoSim.visible && !nanoSim.full) ? "block" : "none";
            nanoGl.viewport(0, 0, nanoCanvas.width, nanoCanvas.height);
            worldEl.appendChild(nanoCanvas);

            // Binary '0'/'1' pocket strips
            for (const z of BIT_ZONES) {
                const img = document.createElement("img");
                img.className = "px-layer";
                img.src = bitUrls[z.key][0];
                img.style.left = `${bandX + bandW * z.xF}px`;
                img.style.top = `${bandY + bandH * z.yF}px`;
                img.style.width = `${bandW * z.wF}px`;
                img.style.height = `${bandH * z.hF}px`;
                img.style.opacity = "0";
                img.style.display = "none";
                worldEl.appendChild(img);
                bitEls.push({ el: img, urls: bitUrls[z.key], z, lastState: -1, lastOp: -1 });
            }

            // 3D Micro-ASCII Eye + 64 Spring Lashes + Blood canvas
            const eyeW = bandW * DYN_W_FRAC;
            eyeCanvas.style.left = `${bandX + bandW * DYN_X_FRAC}px`;
            eyeCanvas.style.top = `${bandY}px`;
            eyeCanvas.style.width = `${eyeW}px`;
            eyeCanvas.style.height = `${bandH}px`;
            eyeCanvas.width = Math.min(2560, Math.max(DYN_COLS * 4, Math.round(eyeW * dpr)));
            eyeCanvas.height = Math.min(1600, Math.max(DYN_ROWS * 5, Math.round(bandH * dpr)));
            eyeGl.viewport(0, 0, eyeCanvas.width, eyeCanvas.height);
            worldEl.appendChild(eyeCanvas);

            layout = {
                vw, vh, sx: bandW / BG_W, sy: bandH / BG_H,
                eyeRect: { x: bandX - bleedX, y: bandY - bleedY, w: bandW, h: bandH },
                maxX: Math.max(6, bleedX - 8),
                maxY: Math.max(6, bleedY - 8),
            };
        }

        rebuildLayout();
        window.addEventListener("resize", rebuildLayout);

        // Input state
        let ptrX = window.innerWidth * 0.5;
        let ptrY = window.innerHeight * 0.5;
        let camNormX = 0, camNormY = 0, velX = 0, velY = 0;
        let shake = 0, shakePhase = 0;
        let pendingClicks = 0, pendingBlink = false, pendingReset = false;
        let forceNext = true;
        let lastBitTick = -1;

        function isPointOnEye(x, y) {
            if (!layout) return false;
            const er = layout.eyeRect;
            const u = (x - er.x) / er.w;
            const v = (y - er.y) / er.h;
            const dx = (u - 0.51) / 0.34;
            const dy = (v - 0.52) / 0.31;
            return (dx * dx + dy * dy) <= 1.0;
        }

        function triggerEyeClick() {
            if (!cfg.clickTrauma) return;
            pendingClicks = Math.min(8, pendingClicks + 1);
            const tNorm = eyeState.tension_q8 / 255.0;
            shake = Math.min(1.0, Math.max(shake, 0.45 + tNorm * 0.55));
            shakePhase = 0.0;
        }

        function setVisualMode(glitchMode) {
            if (glitchMode) {
                eyeState.trauma_stage = 3;
                eyeState.strain_q8 = 256;
                eyeState.tension_q8 = 64;
                eyeState.bleed_ms = 5000;
                eyeState.blink_phase = 0;
                eyeState.blink_q8 = 0;
                nanoSim.forceFullGlitch();
                forceNext = true;
            } else {
                pendingReset = true;
                forceNext = true;
            }
        }

        window.addEventListener("pointermove", (e) => { ptrX = e.clientX; ptrY = e.clientY; }, { passive: true });
        window.addEventListener("mousemove", (e) => { ptrX = e.clientX; ptrY = e.clientY; }, { passive: true });
        window.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 && e.pointerType === "mouse") return;
            ptrX = e.clientX; ptrY = e.clientY;
            if (isPointOnEye(ptrX, ptrY)) triggerEyeClick();
        });
        window.addEventListener("keydown", (e) => {
            if (e.key === "r" || e.key === "R") { pendingReset = true; forceNext = true; }
            else if (e.key === "b" || e.key === "B") { pendingBlink = true; }
        });

        // Lively Wallpaper custom properties hook
        window.livelyPropertyListener = (name, val) => {
            if (name === "parallax") cfg.parallaxStrength = clamp01(Number(val) / 100.0);
            else if (name === "clickTrauma") cfg.clickTrauma = Boolean(val);
            else if (name === "lowPower") cfg.lowPower = Boolean(val);
            else if (name === "startStage") setVisualMode(Number(val) === 1);
            else if (name === "resetEye") setVisualMode(false);
        };

        // Wallpaper Engine custom properties hook
        window.wallpaperPropertyListener = {
            applyUserProperties(props) {
                if (props.parallax) cfg.parallaxStrength = clamp01(Number(props.parallax.value) / 100.0);
                if (props.clicktrauma) cfg.clickTrauma = Boolean(props.clicktrauma.value);
                if (props.lowpower) cfg.lowPower = Boolean(props.lowpower.value);
                if (props.startstage) setVisualMode(props.startstage.value === "glitch");
            },
        };

        const startPerf = performance.now();
        const lowPowerFrameMs = 1000 / 30;
        let nextLowPowerFrame = null;
        let lastPerf = startPerf;
        let frameCount = 0;

        function renderFrame(nowPerf) {
            if (document.hidden) {
                lastPerf = nowPerf;
                nextLowPowerFrame = null;
                requestAnimationFrame(renderFrame);
                return;
            }
            if (cfg.lowPower) {
                // Keep the 30 Hz cadence across display refreshes without replaying missed frames.
                if (nextLowPowerFrame !== null && nowPerf + 0.1 < nextLowPowerFrame) {
                    requestAnimationFrame(renderFrame);
                    return;
                }
                if (nextLowPowerFrame === null || nowPerf - nextLowPowerFrame >= lowPowerFrameMs) {
                    nextLowPowerFrame = nowPerf;
                }
                nextLowPowerFrame += lowPowerFrameMs;
            } else {
                nextLowPowerFrame = null;
            }
            const dt = Math.min(0.05, Math.max(0.004, (nowPerf - lastPerf) / 1000.0));
            lastPerf = nowPerf;
            const timeMs = Math.floor(nowPerf - startPerf) >>> 0;

            const er = layout.eyeRect;
            const rawNormX = Math.max(-1, Math.min(1, ((ptrX - er.x) / er.w) * 2 - 1));
            const rawNormY = Math.max(-1, Math.min(1, ((ptrY - er.y) / er.h) * 2 - 1));
            const camSrcX = Math.max(-1, Math.min(1, (ptrX / layout.vw) * 2 - 1));
            const camSrcY = Math.max(-1, Math.min(1, (ptrY / layout.vh) * 2 - 1));

            let flags = forceNext ? 1 : 0;
            const doForce = forceNext;
            forceNext = false;
            if (pendingBlink) { flags |= 2; pendingBlink = false; }
            if (pendingClicks > 0) { flags |= 16; pendingClicks--; }
            const doReset = pendingReset;
            if (pendingReset) { flags |= 32; pendingReset = false; }

            stepEyeState(eyeState, Math.round(rawNormX * 256), Math.round(rawNormY * 256), timeMs, flags);
            const params = buildFrameParams(eyeState, timeMs);

            const eyeRes = eyeSim.step(params, doForce);
            const nanoRes = nanoSim.step(params, doReset);

            const tension = eyeState.tension_q8 / 255.0;
            const strain = clamp01(eyeState.strain_q8 / 256.0);
            const stage = eyeState.trauma_stage;
            const shakeFromSim = eyeState.shake_q8 / 255.0;
            if (shakeFromSim > shake) shake = shakeFromSim;

            // Smooth phone-gyro spring + decaying click shake + progressive tremor
            const ax = (-camSrcX - camNormX) * SPRING_K - velX * SPRING_DAMP;
            const ay = (-camSrcY - camNormY) * SPRING_K - velY * SPRING_DAMP;
            velX += ax * dt;
            velY += ay * dt;
            camNormX = Math.max(-1, Math.min(1, camNormX + velX * dt));
            camNormY = Math.max(-1, Math.min(1, camNormY + velY * dt));

            shakePhase += dt * (46.0 + tension * 34.0);
            shake = Math.max(0.0, shake - dt * 2.8);
            const impactAmp = shake * shake * 26.0;
            const impactX = Math.sin(shakePhase * 1.37) * impactAmp;
            const impactY = Math.cos(shakePhase * 1.91) * impactAmp * 0.82;
            const tBase = Math.max(0.0, tension - 0.12);
            const tremorAmp = tBase * tBase * 8.5;
            const tremorX = Math.sin(shakePhase * 2.3) * tremorAmp;
            const tremorY = Math.cos(shakePhase * 2.9) * tremorAmp * 0.75;

            const tx = Math.max(-layout.maxX - 18, Math.min(layout.maxX + 18,
                camNormX * layout.maxX * cfg.parallaxStrength + (impactX + tremorX) * layout.sx
            ));
            const ty = Math.max(-layout.maxY - 18, Math.min(layout.maxY + 18,
                camNormY * layout.maxY * cfg.parallaxStrength + (impactY + tremorY) * layout.sy
            ));
            const eyeScale = 1.0 + tension * 0.022 + shake * 0.018;
            worldEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${eyeScale.toFixed(4)})`;

            // Swap static background when nanobots finish 100% takeover
            if (nanoSim.full && !bgIsFullGlitch) {
                for (const im of bgImgs) im.src = bgGlitchUrl;
                bgIsFullGlitch = true;
            } else if (!nanoSim.full && bgIsFullGlitch) {
                for (const im of bgImgs) im.src = bgWhiteUrl;
                bgIsFullGlitch = false;
            }

            // Nanobot WebGL2 layer update
            const showNano = nanoSim.visible && !nanoSim.full;
            const wantDisp = showNano ? "block" : "none";
            if (nanoCanvas.style.display !== wantDisp) nanoCanvas.style.display = wantDisp;
            if (showNano && (nanoRes.dirty > 0 || nanoRes.fullUpload || doForce)) {
                nanoGl.activeTexture(nanoGl.TEXTURE0);
                nanoGl.bindTexture(nanoGl.TEXTURE_2D, nanoTex);
                if (nanoRes.fullUpload || doForce) {
                    nanoGl.texSubImage2D(nanoGl.TEXTURE_2D, 0, 0, 0, NANO_COLS, NANO_TEX_H, nanoGl.RGBA, nanoGl.UNSIGNED_BYTE, nanoSim.texBytes);
                } else {
                    const r0 = Math.max(0, Math.min(NANO_ROWS - 1, nanoRes.minR));
                    const r1 = Math.max(r0, Math.min(NANO_ROWS - 1, nanoRes.maxR));
                    const rows = r1 - r0 + 1;
                    const sub = nanoSim.texBytes.subarray(r0 * NANO_COLS * 4, (r1 + 1) * NANO_COLS * 4);
                    nanoGl.texSubImage2D(nanoGl.TEXTURE_2D, 0, 0, r0, NANO_COLS, rows, nanoGl.RGBA, nanoGl.UNSIGNED_BYTE, sub);
                }
                nanoGl.useProgram(nanoProg);
                nanoGl.bindVertexArray(nanoVao);
                nanoGl.clearColor(0, 0, 0, 0);
                nanoGl.clear(nanoGl.COLOR_BUFFER_BIT);
                nanoGl.drawArrays(nanoGl.TRIANGLE_STRIP, 0, 4);
            }

            // Binary '0'/'1' pocket swaps
            const bitStepMs = (tension > 0.55 || stage === 2) ? 85 : (tension > 0.16 ? 120 : 170);
            const bitTick = Math.floor(timeMs / bitStepMs);
            const updateBits = bitTick !== lastBitTick;
            if (updateBits) lastBitTick = bitTick;
            const bitLevel = nanoSim.full ? 1.0 : strain;
            for (let zi = 0; zi < bitEls.length; zi++) {
                const b = bitEls[zi];
                const op = clamp01((bitLevel - b.z.cLo) / (b.z.cHi - b.z.cLo));
                const opQ = Math.round(op * 100);
                if (opQ === 0) {
                    if (b.lastOp !== 0) {
                        b.lastOp = 0; b.lastState = 0; b.el.style.display = "none";
                    }
                    continue;
                }
                if (opQ !== b.lastOp) {
                    b.lastOp = opQ;
                    b.el.style.opacity = (opQ / 100).toFixed(2);
                }
                if (updateBits || b.lastState === 0) {
                    const st = Math.floor(bitTick + zi * 2) % b.z.period;
                    const visState = st === 0 ? 0 : ((st & 1) === 1 ? 1 : 2);
                    if (visState !== b.lastState) {
                        b.lastState = visState;
                        if (visState === 0) {
                            b.el.style.display = "none";
                        } else {
                            b.el.src = b.urls[visState - 1];
                            b.el.style.display = "block";
                        }
                    }
                }
            }

            // Eye WebGL2 upload + single-pass 3D micro-ASCII render
            eyeGl.activeTexture(eyeGl.TEXTURE0);
            eyeGl.bindTexture(eyeGl.TEXTURE_2D, eyeOvlTex);
            if (doForce) {
                eyeGl.texSubImage2D(eyeGl.TEXTURE_2D, 0, 0, 0, DYN_COLS, DYN_TEX_H, eyeGl.RGBA, eyeGl.UNSIGNED_BYTE, eyeSim.texBytes);
            } else {
                if (eyeRes.palDirty) {
                    const palSub = eyeSim.texBytes.subarray(150 * DYN_COLS * 4, 150 * DYN_COLS * 4 + 64 * 4);
                    eyeGl.texSubImage2D(eyeGl.TEXTURE_2D, 0, 0, 150, 64, 1, eyeGl.RGBA, eyeGl.UNSIGNED_BYTE, palSub);
                }
                if (eyeRes.dirty > 0 && eyeRes.minR <= eyeRes.maxR) {
                    const r0 = Math.max(0, Math.min(DYN_ROWS - 1, eyeRes.minR));
                    const r1 = Math.max(r0, Math.min(DYN_ROWS - 1, eyeRes.maxR));
                    const rows = r1 - r0 + 1;
                    const sub = eyeSim.texBytes.subarray(r0 * DYN_COLS * 4, (r1 + 1) * DYN_COLS * 4);
                    eyeGl.texSubImage2D(eyeGl.TEXTURE_2D, 0, 0, r0, DYN_COLS, rows, eyeGl.RGBA, eyeGl.UNSIGNED_BYTE, sub);
                }
            }

            eyeGl.useProgram(eyeProg);
            eyeGl.bindVertexArray(eyeVao);
            eyeGl.uniform4f(locGaze, params.gx_u, params.gy_u, params.rx_u, params.rz_u);
            eyeGl.uniform4f(locUp, params.ux_u, params.uy_u, params.uz_u, params.pupil_r);
            eyeGl.uniform4f(locEye, params.blink_q8, params.gaze_droop, params.strain_q8, params.trauma_stage);
            eyeGl.uniform4f(locTime, params.bleed_ms, params.tick, 0.0, 0.0);
            eyeGl.clearColor(0, 0, 0, 0);
            eyeGl.clear(eyeGl.COLOR_BUFFER_BIT);
            eyeGl.drawArrays(eyeGl.TRIANGLE_STRIP, 0, 4);

            frameCount++;
            requestAnimationFrame(renderFrame);
        }

        // Read-only telemetry & test helper
        window.__asciiEye = {
            getState: () => ({
                stage: eyeState.trauma_stage,
                strain: eyeState.strain_q8,
                tension: eyeState.tension_q8,
                blink: eyeState.blink_q8,
                eaten: nanoSim.eatenCount,
                totalEdible: nanoSim.totalEdible,
                nanoVisible: nanoSim.visible,
                nanoFull: nanoSim.full,
                frames: frameCount,
            }),
            clickEye: triggerEyeClick,
            reset: () => setVisualMode(false),
            setGlitch: () => setVisualMode(true),
        };

        requestAnimationFrame(renderFrame);
    }

    boot().catch((err) => {
        console.error("[ASCII-Eye]", err);
    });
})();
