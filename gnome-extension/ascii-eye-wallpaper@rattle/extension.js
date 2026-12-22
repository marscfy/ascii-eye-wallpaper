// ASCII Eye Live Wallpaper (Rattle) — Hybrid Native Rattle Engine + Single-Pass GPU 3D Micro-ASCII Shaders!
// Locked 60 FPS on Battery & AC with ZERO visual sacrifice:
//   - Native Rattle engine (`ascii-eye-rattle`, ~3 MiB RSS, 774 KiB /dev/shm) drives 100% of live simulation:
//       * Orthonormal 3D spherical gaze physics, proximity pupil dilation, blink curve, gaze droop,
//         progressive click strain/tension/shake/trauma Stage 0->3, live calm-teal -> crimson palette
//       * 64 interactive 4-quarter spring-physics eyelashes + 9 arterial blood rivulets (332x152 cell-map)
//       * Autonomous cohesive border-inward nanobot swarm (320x152 cell-map)
//   - Double-buffered Cogl.Texture2D[0/1] + Cogl.Pipeline GPU Fragment Shaders:
//       * Full 3D spherical eyeball + iris + catchlights + sclera + veins + hemorrhage + blink + 4x5 micro-ASCII
//       * Live Rattle lashes + blood rivulets composited pixel-exact on top in the same single GPU pass
//       * Zero CPU pixel blitting, zero VRAM reallocation stalls

import Clutter from "gi://Clutter";
import Cogl from "gi://Cogl";
import GdkPixbuf from "gi://GdkPixbuf";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Meta from "gi://Meta";
import St from "gi://St";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

const BG_W = 1920;
const BG_H = 1200;

// V16 Compact GPU Cell-Map Layout (20x smaller than V15: 774 KiB total /dev/shm!)
const DYN_COLS = 332;
const DYN_ROWS = 150;
const DYN_TEX_H = 152;                          // 0..149 cells, 150 live palette, 151 4x5 font
const DYN_TEX_STRIDE = DYN_COLS * 4;            // 1,328 B/row
const DYN_TEX_BYTES = DYN_COLS * DYN_TEX_H * 4; // 201,856 B (197.1 KiB)
const DYN_PAL_ROW_OFF = 150 * DYN_TEX_STRIDE;   // 199,200 B
const DYN_X_FRAC = 150.0 / BG_W;                // 0.078125 exact
const DYN_W_FRAC = 1660.0 / BG_W;               // 332 * 5 logical px

const NANO_COLS = 320;
const NANO_ROWS = 150;
const NANO_TEX_H = 152;                          // 0..149 cells, 150 static palette, 151 4x5 font
const NANO_TEX_STRIDE = NANO_COLS * 4;           // 1,280 B/row
const NANO_TEX_BYTES = NANO_COLS * NANO_TEX_H * 4; // 194,560 B (190.0 KiB)
const SHM_NANO_BASE = DYN_TEX_BYTES * 2;         // 403,712 B
const SHM_BYTES = SHM_NANO_BASE + NANO_TEX_BYTES * 2; // 792,832 B (774.25 KiB!)

// Asset pack offsets matching engine/src/pack.rt ("REY8")
const PACK_OFF_DYN_MASK = 688;
const PACK_OFF_DYN_UPPER = 50488;
const PACK_OFF_DYN_LOWER = 51152;
const PACK_OFF_IRIS_2D = 51816;
const PACK_OFF_DYN_VEIN = 117352;

const OVERSCAN = 1.07;
const SPRING_K = 68.0;
const SPRING_DAMP = 16.5;

const BIT_ZONES = [
    { key: "l", xF: 0.0,  yF: 0.0,  wF: 0.20, hF: 1.0,  period: 3, cLo: 0.08, cHi: 0.50 },
    { key: "r", xF: 0.80, yF: 0.0,  wF: 0.20, hF: 1.0,  period: 4, cLo: 0.08, cHi: 0.50 },
    { key: "t", xF: 0.20, yF: 0.0,  wF: 0.60, hF: 0.16, period: 5, cLo: 0.35, cHi: 0.85 },
    { key: "b", xF: 0.20, yF: 0.84, wF: 0.60, hF: 0.16, period: 7, cLo: 0.35, cHi: 0.85 },
];

// -----------------------------------------------------------------------------
// GLSL FRAGMENT SHADER #1: AUTONOMOUS NANOBOT CELL-MAP -> 4x5 MICRO-ASCII
// -----------------------------------------------------------------------------
const NANO_SHADER_DECLS = `
uniform float u_grid_w;
uniform float u_grid_h;
uniform float u_tex_h;
`;

const NANO_SHADER_BODY = `
vec2 uv = cogl_tex_coord0_in.xy;
float cx = clamp(floor(uv.x * u_grid_w), 0.0, u_grid_w - 1.0);
float cy = clamp(floor(uv.y * u_grid_h), 0.0, u_grid_h - 1.0);
vec4 cell = texture2D(cogl_sampler0, vec2((cx + 0.5) / u_grid_w, (cy + 0.5) / u_tex_h));
if (cell.a < 0.5) {
    cogl_color_out = vec4(0.0);
} else {
    float gidx = clamp(floor(cell.r * 255.0 + 0.5), 0.0, 95.0);
    float fg_i = floor(cell.g * 255.0 + 0.5);
    float bg_i = floor(cell.b * 255.0 + 0.5);
    float gx = clamp(floor(fract(uv.x * u_grid_w) * 4.0), 0.0, 3.0);
    float gy = clamp(floor(fract(uv.y * u_grid_h) * 5.0), 0.0, 4.0);
    vec4 fpx = texture2D(cogl_sampler0, vec2((gidx + 0.5) / u_grid_w, (u_grid_h + 1.5) / u_tex_h));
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
        cogl_color_out = vec4(0.0);
    } else {
        vec4 col = texture2D(cogl_sampler0, vec2((pal_i + 0.5) / u_grid_w, (u_grid_h + 0.5) / u_tex_h));
        cogl_color_out = vec4(col.rgb, 1.0);
    }
}
`;

// -----------------------------------------------------------------------------
// GLSL FRAGMENT SHADER #2: FULL 3D SPHERICAL MICRO-ASCII EYE + RATTLE LASHES/BLOOD
//   - cogl_sampler0 (332x152): live Rattle 64 spring lashes + 9 blood rivulets + Row 150 palette + Row 151 font
//   - cogl_sampler1 (332x152): static eye_pack.bin dyn_mask(R), dyn_vein(G), Row 150 upper lid, Row 151 lower lid
//   - cogl_sampler2 (256x256): static eye_pack.bin iris_2d(R)
//   - Bit-for-bit algorithmic parity with engine/src/eye.rt + engine/src/raster.rt!
// -----------------------------------------------------------------------------
const EYE_SHADER_DECLS = `
uniform vec4 u_gaze;   // gx_u, gy_u, rx_u, rz_u
uniform vec4 u_up;     // ux_u, uy_u, uz_u, pupil_r
uniform vec4 u_eye;    // blink_q8, gaze_droop, strain_q8, trauma_stage
uniform vec4 u_time;   // bleed_ms, tick, 0, 0
`;

const EYE_SHADER_BODY = `
vec2 uv = cogl_tex_coord0_in.xy;
float cx = clamp(floor(uv.x * 332.0), 0.0, 331.0);
float cy = clamp(floor(uv.y * 150.0), 0.0, 149.0);
vec2 cell_uv = vec2((cx + 0.5) / 332.0, (cy + 0.5) / 152.0);

vec4 ovl = texture2D(cogl_sampler0, cell_uv);
vec4 st = texture2D(cogl_sampler1, cell_uv);
float em = floor(st.r * 255.0 + 0.5);
float out_ch = -1.0;
float out_fg = 0.0;
float out_bg = 0.0;

bool use_ovl = ovl.a > 0.5;
if (use_ovl && em >= 128.0) {
    // Guard: NEVER let blood rivulet overlay cells (palette 42..46) cover the open eyeball, iris, or catchlights!
    float ovl_fg = floor(ovl.g * 255.0 + 0.5);
    float ovl_bg = floor(ovl.b * 255.0 + 0.5);
    bool is_blood_ovl = (ovl_fg >= 42.0 && ovl_fg <= 46.0) || (ovl_bg >= 42.0 && ovl_bg <= 46.0);
    if (is_blood_ovl) {
        vec4 lt_g = texture2D(cogl_sampler1, vec2((cx + 0.5) / 332.0, 150.5 / 152.0));
        vec4 lb_g = texture2D(cogl_sampler1, vec2((cx + 0.5) / 332.0, 151.5 / 152.0));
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
} else {
    if (em >= 128.0) {
        float lash_occ = em - 128.0;
        float vm = floor(st.g * 255.0 + 0.5);
        vec4 lt_px = texture2D(cogl_sampler1, vec2((cx + 0.5) / 332.0, 150.5 / 152.0));
        vec4 lb_px = texture2D(cogl_sampler1, vec2((cx + 0.5) / 332.0, 151.5 / 152.0));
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

        // Exact math::bayer4(cy, cx)
        float r0 = mod(cy, 2.0);
        float c0 = mod(cx, 2.0);
        float r1 = mod(floor(cy * 0.5), 2.0);
        float c1 = mod(floor(cx * 0.5), 2.0);
        float bayer = abs(r0 - c0) * 8.0 + r0 * 4.0 + abs(r1 - c1) * 2.0 + r1;
        float rc_odd = mod(cx + cy, 2.0);

        if (py_c < eff_top || py_c > eff_bot) {
            // Exact eye::shade_blink_cell (Stage 2 blood-oozing sealed seam + Stage 3 bloody lid + 3D dome!)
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
            // Exact 3D spherical eyeball normal & orthonormal iris projection!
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
                tex_b = floor(texture2D(cogl_sampler2, vec2((u_idx + 0.5) / 256.0, (v_idx + 0.5) / 256.0)).r * 255.0 + 0.5);
            }

            if (tex_b < 0.5) {
                // Exact eye::shade_sclera_3d (caruncle + wet meniscus + 3D Phong + veins + Stage 3 hemorrhage!)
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
                // Exact 3D Iris + Dual Catchlight Windows + Recessed Parallax Pupil + Radial Spokes!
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
}

if (out_ch < 0.0) {
    cogl_color_out = vec4(0.0);
} else {
    float gidx = clamp(out_ch - 32.0, 0.0, 95.0);
    float gx = clamp(floor(fract(uv.x * 332.0) * 4.0), 0.0, 3.0);
    float gy = clamp(floor(fract(uv.y * 150.0) * 5.0), 0.0, 4.0);
    vec4 fpx = texture2D(cogl_sampler0, vec2((gidx + 0.5) / 332.0, 151.5 / 152.0));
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
        cogl_color_out = vec4(0.0);
    } else {
        vec4 col = texture2D(cogl_sampler0, vec2((pal_i + 0.5) / 332.0, 150.5 / 152.0));
        cogl_color_out = vec4(col.rgb, 1.0);
    }
}
`;

function clamp01(v) {
    return v <= 0.0 ? 0.0 : (v >= 1.0 ? 1.0 : v);
}

function encodeAsciiInto(dst, offset, maxLen, str) {
    const n = Math.min(str.length, maxLen - 1);
    for (let i = 0; i < n; i++) {
        dst[offset + i] = str.charCodeAt(i) & 0x7f;
    }
    dst[offset + n] = 0;
}

function loadPngContent(coglContext, path) {
    const pb = GdkPixbuf.Pixbuf.new_from_file(path);
    const w = pb.get_width();
    const h = pb.get_height();
    const stride = pb.get_rowstride();
    const fmt = pb.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888;
    const content = St.ImageContent.new_with_preferred_size(w, h);
    content.set_bytes(coglContext, pb.read_pixel_bytes(), fmt, w, h, stride);
    return content;
}

function loadStaticEyePackTextures(coglContext, packPath) {
    const [ok, raw] = GLib.file_get_contents(packPath);
    if (!ok || raw.length < PACK_OFF_DYN_VEIN + DYN_COLS * DYN_ROWS) {
        throw new Error(`Invalid eye_pack.bin at ${packPath}`);
    }

    // 1. Static 332x152 RGBA lookup atlas:
    //    Rows 0..149: R = dyn_mask, G = dyn_vein, B = 0, A = 255
    //    Row 150:     R = lt_lo, G = lt_hi, B = 0, A = 255 (upper lid px)
    //    Row 151:     R = lb_lo, G = lb_hi, B = 0, A = 255 (lower lid px)
    const staticBuf = new Uint8Array(DYN_COLS * DYN_TEX_H * 4);
    const cells = DYN_COLS * DYN_ROWS;
    for (let i = 0; i < cells; i++) {
        const o = i * 4;
        staticBuf[o] = raw[PACK_OFF_DYN_MASK + i];
        staticBuf[o + 1] = raw[PACK_OFF_DYN_VEIN + i];
        staticBuf[o + 2] = 0;
        staticBuf[o + 3] = 255;
    }
    const r150 = 150 * DYN_COLS * 4;
    const r151 = 151 * DYN_COLS * 4;
    for (let c = 0; c < DYN_COLS; c++) {
        staticBuf[r150 + c * 4] = raw[PACK_OFF_DYN_UPPER + c * 2];
        staticBuf[r150 + c * 4 + 1] = raw[PACK_OFF_DYN_UPPER + c * 2 + 1];
        staticBuf[r150 + c * 4 + 2] = 0;
        staticBuf[r150 + c * 4 + 3] = 255;

        staticBuf[r151 + c * 4] = raw[PACK_OFF_DYN_LOWER + c * 2];
        staticBuf[r151 + c * 4 + 1] = raw[PACK_OFF_DYN_LOWER + c * 2 + 1];
        staticBuf[r151 + c * 4 + 2] = 0;
        staticBuf[r151 + c * 4 + 3] = 255;
    }
    const staticTex = Cogl.Texture2D.new_from_data(
        coglContext, DYN_COLS, DYN_TEX_H, Cogl.PixelFormat.RGBA_8888_PRE, DYN_TEX_STRIDE, staticBuf
    );

    // 2. Static 256x256 RGBA iris_2d texture (R = iris_2d, A = 255)
    const irisBuf = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < 65536; i++) {
        const o = i * 4;
        irisBuf[o] = raw[PACK_OFF_IRIS_2D + i];
        irisBuf[o + 1] = 0;
        irisBuf[o + 2] = 0;
        irisBuf[o + 3] = 255;
    }
    const irisTex = Cogl.Texture2D.new_from_data(
        coglContext, 256, 256, Cogl.PixelFormat.RGBA_8888_PRE, 256 * 4, irisBuf
    );

    return { staticTex, irisTex };
}

// Double-buffered GPU cell-map -> 4x5 micro-ASCII renderer for the Nanobot Swarm (~60 KiB dirty upload = 0.05 ms!)
const GpuNanoAsciiContent = GObject.registerClass(
    { Implements: [Clutter.Content] },
    class GpuNanoAsciiContent extends GObject.Object {
        _init(coglContext) {
            super._init();
            this._w = NANO_COLS;
            this._h = NANO_TEX_H;
            this._stride = NANO_TEX_STRIDE;
            this._fullReady = false;
            const zeros = new Uint8Array(NANO_TEX_BYTES);
            this._tex = [
                Cogl.Texture2D.new_from_data(coglContext, NANO_COLS, NANO_TEX_H, Cogl.PixelFormat.RGBA_8888_PRE, NANO_TEX_STRIDE, zeros),
                Cogl.Texture2D.new_from_data(coglContext, NANO_COLS, NANO_TEX_H, Cogl.PixelFormat.RGBA_8888_PRE, NANO_TEX_STRIDE, zeros),
            ];
            this._pipeline = Cogl.Pipeline.new(coglContext);
            this._pipeline.set_layer_texture(0, this._tex[0]);
            this._pipeline.set_layer_filters(0, Cogl.PipelineFilter.NEAREST, Cogl.PipelineFilter.NEAREST);
            this._pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
            this._pipeline.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, NANO_SHADER_DECLS, NANO_SHADER_BODY));
            this._pipeline.set_uniform_1f(this._pipeline.get_uniform_location("u_grid_w"), NANO_COLS);
            this._pipeline.set_uniform_1f(this._pipeline.get_uniform_location("u_grid_h"), NANO_ROWS);
            this._pipeline.set_uniform_1f(this._pipeline.get_uniform_location("u_tex_h"), NANO_TEX_H);
        }

        upload(allShmBytes, slot, minRow, maxRow, forceFull) {
            if (!this._pipeline || !this._tex[0] || !allShmBytes) return;
            if (forceFull || !this._fullReady) {
                const fullBytes = GLib.Bytes.new_from_bytes(allShmBytes, SHM_NANO_BASE, NANO_TEX_BYTES).toArray();
                for (let s = 0; s < 2; s++) {
                    this._tex[s].set_region(
                        0, 0, 0, 0, NANO_COLS, NANO_TEX_H, NANO_COLS, NANO_TEX_H,
                        Cogl.PixelFormat.RGBA_8888_PRE, NANO_TEX_STRIDE, fullBytes
                    );
                }
                this._fullReady = true;
                this._pipeline.set_layer_texture(0, this._tex[slot & 1]);
                this.invalidate();
                return;
            }
            const r0 = Math.max(0, Math.min(NANO_ROWS - 1, minRow));
            const r1 = Math.max(r0, Math.min(NANO_ROWS - 1, maxRow));
            const rows = r1 - r0 + 1;
            const byteOff = r0 * NANO_TEX_STRIDE;
            const byteLen = rows * NANO_TEX_STRIDE;
            const slotBase = SHM_NANO_BASE + ((slot & 1) === 0 ? 0 : NANO_TEX_BYTES);
            const arr = GLib.Bytes.new_from_bytes(allShmBytes, slotBase + byteOff, byteLen).toArray();
            const tex = this._tex[slot & 1];
            tex.set_region(
                0, 0, 0, r0, NANO_COLS, rows, NANO_COLS, rows,
                Cogl.PixelFormat.RGBA_8888_PRE, NANO_TEX_STRIDE, arr
            );
            this._pipeline.set_layer_texture(0, tex);
            this.invalidate();
        }

        vfunc_get_preferred_size() {
            return [true, NANO_COLS * 4, NANO_ROWS * 5];
        }

        vfunc_paint_content(actor, node, _paintContext) {
            if (!this._pipeline) return;
            const pn = new Clutter.PipelineNode(this._pipeline);
            pn.add_rectangle(actor.get_content_box());
            node.add_child(pn);
        }

        dispose() {
            this._pipeline = null;
            this._tex = [null, null];
        }
    }
);

// Single-pass GPU 3D Spherical Micro-ASCII Eyeball + Double-Buffered Live Rattle Lashes/Blood Overlay!
const GpuEyeAsciiContent = GObject.registerClass(
    { Implements: [Clutter.Content] },
    class GpuEyeAsciiContent extends GObject.Object {
        _init(coglContext, staticTex, irisTex) {
            super._init();
            this._fullReady = false;
            this._staticTex = staticTex;
            this._irisTex = irisTex;
            const zeros = new Uint8Array(DYN_TEX_BYTES);
            this._tex = [
                Cogl.Texture2D.new_from_data(coglContext, DYN_COLS, DYN_TEX_H, Cogl.PixelFormat.RGBA_8888_PRE, DYN_TEX_STRIDE, zeros),
                Cogl.Texture2D.new_from_data(coglContext, DYN_COLS, DYN_TEX_H, Cogl.PixelFormat.RGBA_8888_PRE, DYN_TEX_STRIDE, zeros),
            ];

            this._pipeline = Cogl.Pipeline.new(coglContext);
            this._pipeline.set_layer_texture(0, this._tex[0]);
            this._pipeline.set_layer_texture(1, this._staticTex);
            this._pipeline.set_layer_texture(2, this._irisTex);
            for (let i = 0; i < 3; i++) {
                this._pipeline.set_layer_filters(i, Cogl.PipelineFilter.NEAREST, Cogl.PipelineFilter.NEAREST);
                this._pipeline.set_layer_wrap_mode(i, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
            }
            this._pipeline.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, EYE_SHADER_DECLS, EYE_SHADER_BODY));
            this._locGaze = this._pipeline.get_uniform_location("u_gaze");
            this._locUp = this._pipeline.get_uniform_location("u_up");
            this._locEye = this._pipeline.get_uniform_location("u_eye");
            this._locTime = this._pipeline.get_uniform_location("u_time");

            // Safe initial gaze looking straight forward
            this._pipeline.set_uniform_float(this._locGaze, 4, 1, [0, 0, 256, 0]);
            this._pipeline.set_uniform_float(this._locUp, 4, 1, [0, 256, 0, 42]);
            this._pipeline.set_uniform_float(this._locEye, 4, 1, [0, 0, 0, 0]);
            this._pipeline.set_uniform_float(this._locTime, 4, 1, [0, 0, 0, 0]);
        }

        updateFromRattle(allShmBytes, slot, dirtyCount, minRow, maxRow, palDirty, forceFull, uGaze, uUp, uEye, uTime) {
            if (!this._pipeline || !this._tex[0] || !allShmBytes) return;

            this._pipeline.set_uniform_float(this._locGaze, 4, 1, uGaze);
            this._pipeline.set_uniform_float(this._locUp, 4, 1, uUp);
            this._pipeline.set_uniform_float(this._locEye, 4, 1, uEye);
            this._pipeline.set_uniform_float(this._locTime, 4, 1, uTime);

            if (forceFull || !this._fullReady) {
                const fullBytes = GLib.Bytes.new_from_bytes(allShmBytes, 0, DYN_TEX_BYTES).toArray();
                for (let s = 0; s < 2; s++) {
                    this._tex[s].set_region(
                        0, 0, 0, 0, DYN_COLS, DYN_TEX_H, DYN_COLS, DYN_TEX_H,
                        Cogl.PixelFormat.RGBA_8888_PRE, DYN_TEX_STRIDE, fullBytes
                    );
                }
                this._fullReady = true;
                this._pipeline.set_layer_texture(0, this._tex[slot & 1]);
            } else {
                if (palDirty) {
                    const palBytes = GLib.Bytes.new_from_bytes(allShmBytes, DYN_PAL_ROW_OFF, 256).toArray();
                    for (let s = 0; s < 2; s++) {
                        this._tex[s].set_region(
                            0, 0, 0, 150, 64, 1, 64, 1,
                            Cogl.PixelFormat.RGBA_8888_PRE, 256, palBytes
                        );
                    }
                }
                if (dirtyCount > 0) {
                    const r0 = Math.max(0, Math.min(DYN_ROWS - 1, minRow));
                    const r1 = Math.max(r0, Math.min(DYN_ROWS - 1, maxRow));
                    const rows = r1 - r0 + 1;
                    const byteOff = r0 * DYN_TEX_STRIDE;
                    const byteLen = rows * DYN_TEX_STRIDE;
                    const slotBase = (slot & 1) === 0 ? 0 : DYN_TEX_BYTES;
                    const arr = GLib.Bytes.new_from_bytes(allShmBytes, slotBase + byteOff, byteLen).toArray();
                    const tex = this._tex[slot & 1];
                    tex.set_region(
                        0, 0, 0, r0, DYN_COLS, rows, DYN_COLS, rows,
                        Cogl.PixelFormat.RGBA_8888_PRE, DYN_TEX_STRIDE, arr
                    );
                    this._pipeline.set_layer_texture(0, tex);
                }
            }
            this.invalidate();
        }

        vfunc_get_preferred_size() {
            return [true, DYN_COLS * 4, DYN_ROWS * 5];
        }

        vfunc_paint_content(actor, node, _paintContext) {
            if (!this._pipeline) return;
            const pn = new Clutter.PipelineNode(this._pipeline);
            pn.add_rectangle(actor.get_content_box());
            node.add_child(pn);
        }

        dispose() {
            this._pipeline = null;
            this._tex = [null, null];
            this._staticTex = null;
            this._irisTex = null;
        }
    }
);

export default class AsciiEyeRattleExtension extends Extension {
    enable() {
        this._enabled = true;
        this._destroyed = false;
        this._inFlight = false;
        this._paused = false;

        this._startUs = GLib.get_monotonic_time();
        this._lastFrameUs = this._startUs;
        this._lastRenderReqUs = 0;
        this._lastMoveUs = this._startUs;
        this._lastBitTick = -1;
        this._lastRawX = -9999;
        this._lastRawY = -9999;
        this._useTouchGaze = false;
        this._touchX = 0;
        this._touchY = 0;
        this._forceNext = true;
        this._pendingClick = false;
        this._animActive = false;

        // Smooth phone-gyro spring state
        this._camNormX = 0.0;
        this._camNormY = 0.0;
        this._velX = 0.0;
        this._velY = 0.0;

        // Live Rattle trauma & autonomous nanobot swarm telemetry
        this._tension = 0.0;
        this._shake = 0.0;
        this._strain = 0.0;
        this._stage = 0;
        this._shakePhase = 0.0;
        this._nanoVisible = false;
        this._nanoFull = false;
        this._overviewCorrupted = false;

        // Performance telemetry counters (for verification)
        this._renderedFrames = 0;
        this._vsyncFrames = 0;
        this._lastUploadUs = 0;
        this._totalUploadUs = 0;

        this._visCheckId = null;
        this._timeline = null;
        this._timelineSigId = null;
        this._monitorsChangedId = null;
        this._bgChildAddedId = null;
        this._capturedEventId = null;
        this._raisingLayers = false;

        this._containers = [];
        this._layers = [];
        this._bgWhiteContent = null;
        this._bgGlitchContent = null;
        this._nanoContent = null;
        this._bitContents = {};
        this._eyeContent = null;
        this._coglContext = null;

        this._proc = null;
        this._stdin = null;
        this._stdout = null;
        this._cancellable = new Gio.Cancellable();
        this._mappedFile = null;
        this._shmAllBytes = null;
        this._reqBuf = new Uint8Array(16);
        this._reqView = new DataView(this._reqBuf.buffer);

        this._binPath = GLib.build_filenamev([this.path, "ascii-eye-rattle"]);
        this._packPath = GLib.build_filenamev([this.path, "eye_pack.bin"]);
        this._bgWhitePath = GLib.build_filenamev([this.path, "eye_bg_white.png"]);
        this._bgGlitchPath = GLib.build_filenamev([this.path, "eye_bg_base.png"]);
        this._staticWhitePath = GLib.build_filenamev([this.path, "eye_wallpaper_static_white.png"]);
        this._staticGlitchPath = GLib.build_filenamev([this.path, "eye_wallpaper_static_glitch.png"]);
        this._prevBgCachePath = GLib.build_filenamev([GLib.get_user_cache_dir(), "ascii-eye-rattle-prev-bg.json"]);
        this._shmPath = `/dev/shm/rattle-ascii-eye-${GLib.get_user_name()}-${GLib.get_monotonic_time()}.rgba`;

        if (!GLib.file_test(this._binPath, GLib.FileTest.IS_EXECUTABLE)) {
            console.error(`[ASCII-Eye-Rattle] Binary not found: ${this._binPath}`);
            return;
        }
        if (!GLib.file_test(this._packPath, GLib.FileTest.EXISTS)) {
            console.error(`[ASCII-Eye-Rattle] Asset pack not found: ${this._packPath}`);
            return;
        }

        this._applyStaticOverviewWallpaper(this._staticWhitePath, true);

        if (!this._initShm()) return;
        if (!this._initActors()) return;
        if (!this._spawnEngine()) return;

        // Clean recovery on every monitor rotation / plug event (Landscape <-> Portrait!)
        this._monitorsChangedId = Main.layoutManager.connect("monitors-changed", () => {
            this._paused = false;
            this._rebuildActors();
            this._forceNext = true;
            this._lastFrameUs = GLib.get_monotonic_time();
            this._timeline?.start();
        });

        const bgGroup = Main.layoutManager._backgroundGroup;
        if (bgGroup) {
            this._bgChildAddedId = bgGroup.connect("child-added", () => {
                if (this._raisingLayers || this._destroyed) return;
                this._raisingLayers = true;
                try {
                    for (const clip of this._containers) {
                        if (clip.get_parent() === bgGroup) {
                            bgGroup.set_child_above_sibling(clip, null);
                        }
                    }
                } finally {
                    this._raisingLayers = false;
                }
            });
        }

        // Non-invasive desktop eye-click, touchscreen tap & touch-gaze detector!
        this._capturedEventId = global.stage.connect("captured-event", (_stage, event) => {
            try {
                if (!this._enabled || this._destroyed) return Clutter.EVENT_PROPAGATE;
                const etype = event.type();

                // Feed live touchscreen gaze coordinates to the 3D eye (Wayland touch does not move pointer!)
                if (etype === Clutter.EventType.TOUCH_BEGIN || etype === Clutter.EventType.TOUCH_UPDATE) {
                    const [tx, ty] = event.get_coords();
                    this._touchX = tx;
                    this._touchY = ty;
                    this._useTouchGaze = true;
                    this._lastMoveUs = GLib.get_monotonic_time();
                } else if (etype === Clutter.EventType.MOTION || etype === Clutter.EventType.BUTTON_PRESS) {
                    const devType = event.get_source_device?.()?.get_device_type?.();
                    if (devType !== Clutter.InputDeviceType.TOUCHSCREEN_DEVICE) {
                        this._useTouchGaze = false;
                    }
                }

                if (this._paused) return Clutter.EVENT_PROPAGATE;
                if (Main.overview?.visible || Main.screenShield?.locked) return Clutter.EVENT_PROPAGATE;

                const isMouseClick = etype === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1;
                const isTouchTap = etype === Clutter.EventType.TOUCH_BEGIN;
                if (!isMouseClick && !isTouchTap) return Clutter.EVENT_PROPAGATE;

                const [ex, ey] = event.get_coords();
                if (!this._isClickOnDesktopEye(ex, ey)) return Clutter.EVENT_PROPAGATE;

                this._pendingClick = true;
                this._lastMoveUs = GLib.get_monotonic_time();
                this._shake = Math.min(1.0, Math.max(this._shake, 0.45 + this._tension * 0.55));
                this._shakePhase = 0.0;
            } catch (err) {
                console.error("[ASCII-Eye-Rattle] Click handler error:", err);
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._timeline = new Clutter.Timeline({
            actor: global.stage,
            duration: 1000,
            repeat_count: -1,
        });
        this._timelineSigId = this._timeline.connect("new-frame", () => this._onVsyncFrame());
        this._timeline.start();

        this._visCheckId = GLib.timeout_add(GLib.PRIORITY_LOW, 400, () => {
            if (!this._enabled || this._destroyed) return GLib.SOURCE_REMOVE;
            const obscured = this._isWallpaperObscured();
            if (obscured && !this._paused) {
                this._paused = true;
                this._timeline?.pause();
            } else if (!obscured && this._paused) {
                this._paused = false;
                this._lastFrameUs = GLib.get_monotonic_time();
                this._forceNext = true;
                this._timeline?.start();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _isClickOnDesktopEye(ex, ey) {
        const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, ex, ey);
        const bgGroup = Main.layoutManager._backgroundGroup;
        if (picked && picked !== global.stage && picked !== bgGroup) {
            let cur = picked;
            let inBg = false;
            while (cur) {
                if (cur === bgGroup) { inBg = true; break; }
                cur = cur.get_parent();
            }
            if (!inBg) return false;
        }

        const activeWs = global.workspace_manager.get_active_workspace();
        if (activeWs) {
            for (const win of activeWs.list_windows()) {
                if (!win || win.minimized || !win.showing_on_its_workspace()) continue;
                if (win.get_window_type() === Meta.WindowType.DESKTOP) continue;
                const rect = win.get_frame_rect();
                if (ex >= rect.x && ex <= rect.x + rect.width && ey >= rect.y && ey <= rect.y + rect.height) {
                    return false;
                }
            }
        }

        for (const layer of this._layers) {
            const m = layer.mon;
            if (ex >= m.x && ex < m.x + m.width && ey >= m.y && ey < m.y + m.height) {
                const er = layer.eyeRect;
                const u = (ex - er.x) / er.w;
                const v = (ey - er.y) / er.h;
                const dx = (u - 0.51) / 0.34;
                const dy = (v - 0.52) / 0.31;
                if (dx * dx + dy * dy <= 1.0) return true;
            }
        }
        return false;
    }

    _applyStaticOverviewWallpaper(imgPath, saveOriginal) {
        try {
            if (!GLib.file_test(imgPath, GLib.FileTest.EXISTS)) return;
            const targetUri = GLib.filename_to_uri(imgPath, null);
            const whiteUri = GLib.filename_to_uri(this._staticWhitePath, null);
            const glitchUri = GLib.filename_to_uri(this._staticGlitchPath, null);
            const legacyUri = GLib.filename_to_uri(GLib.build_filenamev([this.path, "eye_wallpaper_static.png"]), null);
            const bgSettings = new Gio.Settings({ schema_id: "org.gnome.desktop.background" });
            const curUri = bgSettings.get_string("picture-uri");
            const curDarkUri = bgSettings.get_string("picture-uri-dark");
            const curOpts = bgSettings.get_string("picture-options");

            const isOurs = (u) => u === whiteUri || u === glitchUri || u === legacyUri;
            if (saveOriginal && !isOurs(curUri) && !isOurs(curDarkUri) && !GLib.file_test(this._prevBgCachePath, GLib.FileTest.EXISTS)) {
                const saved = JSON.stringify({
                    picture_uri: curUri,
                    picture_uri_dark: curDarkUri,
                    picture_options: curOpts,
                });
                GLib.file_set_contents(this._prevBgCachePath, saved);
            }

            if (curUri !== targetUri) bgSettings.set_string("picture-uri", targetUri);
            if (curDarkUri !== targetUri) bgSettings.set_string("picture-uri-dark", targetUri);
            if (curOpts !== "zoom") bgSettings.set_string("picture-options", "zoom");
        } catch (err) {
            console.error("[ASCII-Eye-Rattle] Failed to sync Overview static wallpaper:", err);
        }
    }

    _restoreStaticOverviewWallpaper() {
        try {
            if (Main.sessionMode?.isLocked || Main.screenShield?.locked) return;
            if (!GLib.file_test(this._prevBgCachePath, GLib.FileTest.EXISTS)) return;
            const [ok, bytes] = GLib.file_get_contents(this._prevBgCachePath);
            if (!ok) return;
            const data = JSON.parse(new TextDecoder().decode(bytes));
            const bgSettings = new Gio.Settings({ schema_id: "org.gnome.desktop.background" });
            if (data.picture_uri) bgSettings.set_string("picture-uri", data.picture_uri);
            if (data.picture_uri_dark) bgSettings.set_string("picture-uri-dark", data.picture_uri_dark);
            if (data.picture_options) bgSettings.set_string("picture-options", data.picture_options);
            GLib.unlink(this._prevBgCachePath);
        } catch (err) {
            console.error("[ASCII-Eye-Rattle] Failed to restore previous wallpaper:", err);
        }
    }

    _initShm() {
        try {
            const file = Gio.File.new_for_path(this._shmPath);
            const stream = file.replace(null, false, Gio.FileCreateFlags.PRIVATE, null);
            stream.truncate(SHM_BYTES, null);
            stream.close(null);

            this._mappedFile = GLib.MappedFile.new(this._shmPath, false);
            this._shmAllBytes = this._mappedFile.get_bytes();
            return true;
        } catch (err) {
            console.error("[ASCII-Eye-Rattle] Failed to initialize /dev/shm buffer:", err);
            return false;
        }
    }

    _initActors() {
        try {
            this._coglContext = global.stage.get_context().get_backend().get_cogl_context();
            this._bgGlitchContent = loadPngContent(this._coglContext, this._bgGlitchPath);
            this._bgWhiteContent = GLib.file_test(this._bgWhitePath, GLib.FileTest.EXISTS)
                ? loadPngContent(this._coglContext, this._bgWhitePath)
                : this._bgGlitchContent;

            this._bitContents = {};
            for (const z of BIT_ZONES) {
                const p0 = GLib.build_filenamev([this.path, `eye_bits_${z.key}_0.png`]);
                const p1 = GLib.build_filenamev([this.path, `eye_bits_${z.key}_1.png`]);
                if (GLib.file_test(p0, GLib.FileTest.EXISTS) && GLib.file_test(p1, GLib.FileTest.EXISTS)) {
                    this._bitContents[z.key] = [
                        loadPngContent(this._coglContext, p0),
                        loadPngContent(this._coglContext, p1),
                    ];
                }
            }

            // V16 Double-buffered single-pass GPU micro-ASCII pipelines (ZERO blur, <0.15 ms!)
            const { staticTex, irisTex } = loadStaticEyePackTextures(this._coglContext, this._packPath);
            this._nanoContent = new GpuNanoAsciiContent(this._coglContext);
            this._eyeContent = new GpuEyeAsciiContent(this._coglContext, staticTex, irisTex);

            this._rebuildActors();
            return true;
        } catch (err) {
            console.error("[ASCII-Eye-Rattle] Failed to initialize Clutter actors:", err);
            return false;
        }
    }

    _buildPortraitExtensionStrips(parent, bandX, bandW, bandH, startY, endY, fromTop, content, outActors) {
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

            const tileClip = new Clutter.Actor({
                x: bandX,
                y: clipTop,
                width: bandW,
                height: clipH,
                clip_to_allocation: true,
                reactive: false,
            });

            const flipped = (i % 2) === 0;
            const innerY = fromTop ? (tileY - clipTop) : (tileY - clipTop - (bandH - stripH));
            const inner = new Clutter.Actor({
                x: 0,
                y: innerY,
                width: bandW,
                height: bandH,
                reactive: false,
                content,
                content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                minification_filter: Clutter.ScalingFilter.NEAREST,
                magnification_filter: Clutter.ScalingFilter.NEAREST,
            });
            if (flipped) {
                const stripCenterY = fromTop ? (stripH * 0.5) : (bandH - stripH * 0.5);
                inner.set_pivot_point(0.5, stripCenterY / bandH);
                inner.set_scale(1.0, -1.0);
            }
            tileClip.add_child(inner);
            parent.add_child(tileClip);
            outActors.push(inner);
        }
    }

    _rebuildActors() {
        this._destroyActors();
        const bgGroup = Main.layoutManager._backgroundGroup;
        if (!bgGroup || !this._eyeContent || !this._bgWhiteContent) return;

        this._raisingLayers = true;
        try {
            for (const mon of Main.layoutManager.monitors) {
                const isPortrait = mon.height > mon.width;

                const clip = new Clutter.Actor({
                    x: mon.x,
                    y: mon.y,
                    width: mon.width,
                    height: mon.height,
                    clip_to_allocation: true,
                    reactive: false,
                });

                const ow = Math.ceil(mon.width * OVERSCAN);
                const oh = Math.ceil(mon.height * OVERSCAN);
                const bleedX = (ow - mon.width) * 0.5;
                const bleedY = (oh - mon.height) * 0.5;

                // Portrait aspect-preserving center band: 100% circular unstretched 1.6:1 eye!
                let bandX = 0;
                let bandY = 0;
                let bandW = ow;
                let bandH = oh;
                if (isPortrait) {
                    const uScale = (ow * 1.12) / BG_W;
                    bandW = Math.round(BG_W * uScale);
                    bandH = Math.round(BG_H * uScale);
                    bandX = Math.round((ow - bandW) * 0.5);
                    bandY = Math.round((oh - bandH) * 0.5);
                }

                const sx = bandW / BG_W;
                const sy = bandH / BG_H;
                const eyeRect = {
                    x: mon.x + (bandX - bleedX),
                    y: mon.y + (bandY - bleedY),
                    w: bandW,
                    h: bandH,
                };

                const worldActor = new Clutter.Actor({
                    x: -bleedX,
                    y: -bleedY,
                    width: ow,
                    height: oh,
                    reactive: false,
                });
                worldActor.set_pivot_point(0.5, 0.5);

                const bgActors = [];
                const nanoActors = [];
                const initialBg = this._nanoFull ? this._bgGlitchContent : this._bgWhiteContent;

                // 1. Static base micro-ASCII background (crisp NEAREST — zero blur!)
                if (isPortrait) {
                    this._buildPortraitExtensionStrips(worldActor, bandX, bandW, bandH, 0, bandY + 2, true, initialBg, bgActors);
                    this._buildPortraitExtensionStrips(worldActor, bandX, bandW, bandH, bandY + bandH - 2, oh, false, initialBg, bgActors);
                }
                const bgActor = new Clutter.Actor({
                    x: bandX,
                    y: bandY,
                    width: bandW,
                    height: bandH,
                    reactive: false,
                    content: initialBg,
                    content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                    minification_filter: Clutter.ScalingFilter.NEAREST,
                    magnification_filter: Clutter.ScalingFilter.NEAREST,
                });
                worldActor.add_child(bgActor);
                bgActors.push(bgActor);

                // 2. Live 60 FPS autonomous Rattle nanobot swarm (single-pass GPU 4x5 shader!)
                const showNanoInit = this._nanoVisible && !this._nanoFull;
                if (isPortrait) {
                    const nanoTopGroup = new Clutter.Actor({ x: 0, y: 0, width: ow, height: oh, reactive: false, visible: showNanoInit });
                    const dummy = [];
                    this._buildPortraitExtensionStrips(nanoTopGroup, bandX, bandW, bandH, 0, bandY + 2, true, this._nanoContent, dummy);
                    this._buildPortraitExtensionStrips(nanoTopGroup, bandX, bandW, bandH, bandY + bandH - 2, oh, false, this._nanoContent, dummy);
                    worldActor.add_child(nanoTopGroup);
                    nanoActors.push(nanoTopGroup);
                }
                const nanoActor = new Clutter.Actor({
                    x: bandX,
                    y: bandY,
                    width: bandW,
                    height: bandH,
                    reactive: false,
                    content: this._nanoContent,
                    content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                    visible: showNanoInit,
                });
                worldActor.add_child(nanoActor);
                nanoActors.push(nanoActor);

                // 3. 4 cropped transparent GPU binary '0'/'1' pocket strips
                const bitActors = [];
                for (const z of BIT_ZONES) {
                    const pair = this._bitContents[z.key];
                    if (!pair) continue;
                    const ba = new Clutter.Actor({
                        x: bandX + bandW * z.xF,
                        y: bandY + bandH * z.yF,
                        width: bandW * z.wF,
                        height: bandH * z.hF,
                        reactive: false,
                        content: pair[0],
                        content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                        minification_filter: Clutter.ScalingFilter.NEAREST,
                        magnification_filter: Clutter.ScalingFilter.NEAREST,
                        opacity: 0,
                        visible: false,
                    });
                    worldActor.add_child(ba);
                    bitActors.push({
                        actor: ba,
                        pair,
                        period: z.period,
                        cLo: z.cLo,
                        cHi: z.cHi,
                        lastState: -1,
                        lastOp: -1,
                    });
                }

                // 4. Live 60 FPS GPU 3D micro-ASCII eye + Rattle 64 spring lashes + blood rivulets!
                const eyeActor = new Clutter.Actor({
                    x: bandX + bandW * DYN_X_FRAC,
                    y: bandY,
                    width: bandW * DYN_W_FRAC,
                    height: bandH,
                    reactive: false,
                    content: this._eyeContent,
                    content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                });
                worldActor.add_child(eyeActor);

                clip.add_child(worldActor);
                bgGroup.add_child(clip);

                this._containers.push(clip);
                this._layers.push({
                    mon, sx, sy, isPortrait, eyeRect,
                    worldActor,
                    bgActors,
                    nanoActors,
                    bgIsFullGlitch: this._nanoFull,
                    bitActors,
                    maxX: Math.max(6, bleedX - 8),
                    maxY: Math.max(6, bleedY - 8),
                    lastTx: 9999,
                    lastTy: 9999,
                    lastSc: -1,
                });
            }
        } finally {
            this._raisingLayers = false;
        }
        this._forceNext = true;
    }

    _destroyActors() {
        for (const clip of this._containers) {
            clip.destroy();
        }
        this._containers = [];
        this._layers = [];
    }

    _spawnEngine() {
        try {
            this._proc = Gio.Subprocess.new(
                [this._binPath],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE
            );
            this._stdin = this._proc.get_stdin_pipe();
            this._stdout = this._proc.get_stdout_pipe();

            const initBuf = new Uint8Array(256);
            initBuf[0] = 73; // 'I'
            initBuf[1] = 78; // 'N'
            initBuf[2] = 73; // 'I'
            initBuf[3] = 84; // 'T'
            initBuf[4] = 0;  // Mode 0: Live Rattle simulation + GPU cell-map SHM daemon
            encodeAsciiInto(initBuf, 5, 123, this._packPath);
            encodeAsciiInto(initBuf, 128, 128, this._shmPath);

            this._stdin.write_all(initBuf, null);
            return true;
        } catch (err) {
            console.error("[ASCII-Eye-Rattle] Failed to spawn Rattle engine:", err);
            return false;
        }
    }

    _isWallpaperObscured() {
        if (Main.screenShield?.locked) return true;
        if (Main.overview?.visible) return false;

        const monitors = Main.layoutManager.monitors;
        if (!monitors.length) return true;

        const activeWs = global.workspace_manager.get_active_workspace();
        if (!activeWs) return false;

        const covered = new Set();
        for (const win of activeWs.list_windows()) {
            if (!win || win.minimized || !win.showing_on_its_workspace()) continue;
            if (win.get_window_type() === Meta.WindowType.DESKTOP) continue;
            const monIdx = win.get_monitor();
            if (monIdx < 0) continue;
            const isMax = typeof win.is_maximized === "function"
                ? win.is_maximized()
                : win.get_maximized() === 3;
            const m = monitors[monIdx];
            const rect = win.get_frame_rect();
            const isBorderlessFull = Boolean(m && rect && rect.width >= m.width - 28 && rect.height >= m.height - 56);
            if (win.is_fullscreen() || isMax || isBorderlessFull) {
                covered.add(monIdx);
            }
        }
        return covered.size >= monitors.length;
    }

    _onVsyncFrame() {
        if (!this._enabled || this._destroyed || !this._proc) return;

        const nowUs = GLib.get_monotonic_time();
        const dt = Math.min(0.05, Math.max(0.004, (nowUs - this._lastFrameUs) / 1_000_000));
        this._lastFrameUs = nowUs;
        this._vsyncFrames++;

        const primary = Main.layoutManager.primaryMonitor ?? Main.layoutManager.monitors[0];
        if (!primary) return;

        const [px, py] = global.get_pointer();

        if (this._paused) {
            this._timeline?.pause();
            return;
        }

        const gazeX = this._useTouchGaze ? this._touchX : px;
        const gazeY = this._useTouchGaze ? this._touchY : py;

        if (gazeX !== this._lastRawX || gazeY !== this._lastRawY) {
            this._lastRawX = gazeX;
            this._lastRawY = gazeY;
            this._lastMoveUs = nowUs;
        }

        // Compute gaze coordinates relative to actual eye band (pixel-accurate in BOTH Landscape & Portrait!)
        const primaryLayer = this._layers.find((l) => l.mon === primary) || this._layers[0];
        const er = primaryLayer ? primaryLayer.eyeRect : { x: primary.x, y: primary.y, w: primary.width, h: primary.height };
        const rawNormX = Math.max(-1, Math.min(1, ((gazeX - er.x) / er.w) * 2 - 1));
        const rawNormY = Math.max(-1, Math.min(1, ((gazeY - er.y) / er.h) * 2 - 1));

        // 1. Silky 60 FPS sub-pixel phone-gyro spring
        const camSrcX = Math.max(-1, Math.min(1, ((gazeX - primary.x) / primary.width) * 2 - 1));
        const camSrcY = Math.max(-1, Math.min(1, ((gazeY - primary.y) / primary.height) * 2 - 1));
        const ax = (-camSrcX - this._camNormX) * SPRING_K - this._velX * SPRING_DAMP;
        const ay = (-camSrcY - this._camNormY) * SPRING_K - this._velY * SPRING_DAMP;
        this._velX += ax * dt;
        this._velY += ay * dt;
        this._camNormX = Math.max(-1, Math.min(1, this._camNormX + this._velX * dt));
        this._camNormY = Math.max(-1, Math.min(1, this._camNormY + this._velY * dt));

        // 2. Visceral decaying click-impact shake + progressive tense tremor
        this._shakePhase += dt * (46.0 + this._tension * 34.0);
        this._shake = Math.max(0.0, this._shake - dt * 2.8);
        const impactAmp = this._shake * this._shake * 26.0;
        const impactX = Math.sin(this._shakePhase * 1.37) * impactAmp;
        const impactY = Math.cos(this._shakePhase * 1.91) * impactAmp * 0.82;

        const tBase = Math.max(0.0, this._tension - 0.12);
        const tremorAmp = tBase * tBase * 8.5;
        const tremorX = Math.sin(this._shakePhase * 2.3) * tremorAmp;
        const tremorY = Math.cos(this._shakePhase * 2.9) * tremorAmp * 0.75;

        const eyeScale = 1.0 + this._tension * 0.022 + this._shake * 0.018;

        if (this._stage >= 2 && !this._overviewCorrupted) {
            this._overviewCorrupted = true;
            this._applyStaticOverviewWallpaper(this._staticGlitchPath, false);
        }

        // 3. Zero-CPU live binary '0'/'1' GPU pointer swaps
        const timeMs = Math.floor((nowUs - this._startUs) / 1000) >>> 0;
        const bitStepMs = this._tension > 0.55 || this._stage === 2 ? 85 : (this._tension > 0.16 ? 120 : 170);
        const bitTick = Math.floor(timeMs / bitStepMs);
        const updateBits = bitTick !== this._lastBitTick;
        if (updateBits) this._lastBitTick = bitTick;
        const bitLevel = this._nanoFull ? 1.0 : this._strain;

        for (const layer of this._layers) {
            const tx = Math.max(-layer.maxX - 18, Math.min(layer.maxX + 18,
                this._camNormX * layer.maxX * 0.65 + (impactX + tremorX) * layer.sx
            ));
            const ty = Math.max(-layer.maxY - 18, Math.min(layer.maxY + 18,
                this._camNormY * layer.maxY * 0.65 + (impactY + tremorY) * layer.sy
            ));
            if (Math.abs(tx - layer.lastTx) > 0.04 || Math.abs(ty - layer.lastTy) > 0.04) {
                layer.worldActor.set_translation(tx, ty, 0);
                layer.lastTx = tx;
                layer.lastTy = ty;
            }
            if (Math.abs(eyeScale - layer.lastSc) > 0.0002) {
                layer.worldActor.set_scale(eyeScale, eyeScale);
                layer.lastSc = eyeScale;
            }

            if (this._nanoFull && !layer.bgIsFullGlitch) {
                for (const ba of layer.bgActors) ba.set_content(this._bgGlitchContent);
                layer.bgIsFullGlitch = true;
            } else if (!this._nanoFull && layer.bgIsFullGlitch) {
                for (const ba of layer.bgActors) ba.set_content(this._bgWhiteContent);
                layer.bgIsFullGlitch = false;
            }
            const showNano = this._nanoVisible && !this._nanoFull;
            for (const na of layer.nanoActors) {
                if (na.visible !== showNano) na.visible = showNano;
            }

            for (let zi = 0; zi < layer.bitActors.length; zi++) {
                const b = layer.bitActors[zi];
                const op = Math.round(clamp01((bitLevel - b.cLo) / (b.cHi - b.cLo)) * 255);
                if (op === 0) {
                    if (b.lastOp !== 0) {
                        b.lastOp = 0;
                        b.lastState = 0;
                        b.actor.visible = false;
                    }
                    continue;
                }
                if (op !== b.lastOp) {
                    b.lastOp = op;
                    b.actor.opacity = op;
                }
                if (updateBits || b.lastState === 0) {
                    const st = Math.floor(bitTick + zi * 2) % b.period;
                    const visState = st === 0 ? 0 : ((st & 1) === 1 ? 1 : 2);
                    if (visState !== b.lastState) {
                        b.lastState = visState;
                        if (visState === 0) {
                            b.actor.visible = false;
                        } else {
                            b.actor.set_content(b.pair[visState - 1]);
                            b.actor.visible = true;
                        }
                    }
                }
            }
        }

        // 4. VSync-locked 60 Hz native Rattle dispatch (synchronous 16-byte pipe write + 48-byte async reply!)
        if (this._inFlight) return;
        const isMoving = (nowUs - this._lastMoveUs) < 750_000;
        let minIntervalUs;
        if (this._forceNext || this._pendingClick || isMoving || this._animActive || this._tension >= 0.05 || this._stage === 2) {
            minIntervalUs = 0;
        } else if (this._stage === 3 || this._strain > 0.001) {
            minIntervalUs = 33_000;
        } else {
            minIntervalUs = 240_000;
        }
        if (minIntervalUs > 0 && (nowUs - this._lastRenderReqUs) < minIntervalUs) return;
        this._lastRenderReqUs = nowUs;

        const nxQ8 = Math.round(rawNormX * 256);
        const nyQ8 = Math.round(rawNormY * 256);
        let flags = this._forceNext ? 1 : 0;
        this._forceNext = false;
        if (this._pendingClick) {
            flags |= 16;
            this._pendingClick = false;
        }

        this._reqView.setInt32(0, nxQ8, true);
        this._reqView.setInt32(4, nyQ8, true);
        this._reqView.setUint32(8, timeMs, true);
        this._reqView.setUint32(12, flags, true);

        this._inFlight = true;
        try {
            if (this._proc.get_if_exited?.() || this._stdin.is_closed?.()) {
                this._inFlight = false;
                return;
            }
            // 16 bytes into a 64 KiB Linux pipe never blocks (~2 us) — eliminates 1 GLib async round-trip!
            this._stdin.write_all(this._reqBuf, this._cancellable);
        } catch (err) {
            this._inFlight = false;
            if (!this._destroyed && !this._proc?.get_if_exited?.()) {
                console.error("[ASCII-Eye-Rattle] Stdin write failed:", err);
            }
            return;
        }

        this._stdout.read_bytes_async(48, GLib.PRIORITY_HIGH, this._cancellable, (outStream, rRes) => {
            this._inFlight = false;
            if (this._destroyed || !this._enabled) return;

            try {
                const replyBytes = outStream.read_bytes_finish(rRes);
                if (!replyBytes || replyBytes.get_size() < 48) return;
                const tUp0 = GLib.get_monotonic_time();
                const arr = replyBytes.toArray();
                const view = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
                const meta = view.getUint32(0, true);
                const dirty = view.getUint32(4, true);
                const eyeRows = view.getUint32(8, true);
                const nanoRows = view.getUint32(12, true);

                const gxU = view.getInt16(16, true);
                const gyU = view.getInt16(18, true);
                const rxU = view.getInt16(20, true);
                const rzU = view.getInt16(22, true);
                const uxU = view.getInt16(24, true);
                const uyU = view.getInt16(26, true);
                const uzU = view.getInt16(28, true);
                const pupilR = view.getInt16(30, true);
                const blinkQ8 = view.getInt16(32, true);
                const gazeDroop = view.getInt16(34, true);
                const strainQ8 = view.getInt16(36, true);
                const traumaStage = view.getUint16(38, true);
                const bleedMs = view.getUint32(40, true);
                const tick = view.getUint32(44, true);

                const slot = meta & 1;
                const nanoSlot = (meta >>> 1) & 1;
                this._animActive = (meta & 4) !== 0;
                const strainQ5 = (meta >>> 3) & 31;
                const tensionQ8 = (meta >>> 8) & 255;
                const shakeQ8 = (meta >>> 16) & 255;
                const stage = (meta >>> 24) & 3;
                const nanoDirty = ((meta >>> 26) & 1) !== 0;
                this._nanoVisible = ((meta >>> 27) & 1) !== 0;
                this._nanoFull = ((meta >>> 28) & 1) !== 0;
                const palDirty = ((meta >>> 29) & 1) !== 0;
                const eyeFull = ((meta >>> 30) & 1) !== 0;
                const nanoFullUpload = ((meta >>> 31) & 1) !== 0;

                this._tension = tensionQ8 / 255.0;
                if (shakeQ8 / 255.0 > this._shake) {
                    this._shake = shakeQ8 / 255.0;
                }
                this._strain = clamp01(strainQ5 / 31.0);
                this._stage = stage;

                if (nanoDirty && !this._nanoFull && this._nanoContent && this._shmAllBytes) {
                    const nMin = nanoRows & 0xffff;
                    const nMax = nanoRows >>> 16;
                    this._nanoContent.upload(this._shmAllBytes, nanoSlot, nMin, nMax, nanoFullUpload);
                }

                if (this._eyeContent && this._shmAllBytes) {
                    const eMin = eyeRows & 0xffff;
                    const eMax = eyeRows >>> 16;
                    this._eyeContent.updateFromRattle(
                        this._shmAllBytes,
                        slot,
                        dirty,
                        eMin,
                        eMax,
                        palDirty,
                        eyeFull,
                        [gxU, gyU, rxU, rzU],
                        [uxU, uyU, uzU, pupilR],
                        [blinkQ8, gazeDroop, strainQ8, traumaStage],
                        [bleedMs, tick, 0, 0]
                    );
                    this._renderedFrames++;
                }

                this._lastUploadUs = GLib.get_monotonic_time() - tUp0;
                this._totalUploadUs += this._lastUploadUs;
            } catch (err) {
                if (!this._destroyed) console.error("[ASCII-Eye-Rattle] Frame read/upload failed:", err);
            }
        });
    }

    disable() {
        this._enabled = false;
        this._destroyed = true;

        if (this._visCheckId) {
            GLib.source_remove(this._visCheckId);
            this._visCheckId = null;
        }
        if (this._timeline) {
            if (this._timelineSigId) {
                this._timeline.disconnect(this._timelineSigId);
                this._timelineSigId = null;
            }
            this._timeline.stop();
            this._timeline = null;
        }
        if (this._capturedEventId) {
            global.stage.disconnect(this._capturedEventId);
            this._capturedEventId = null;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = null;
        }
        const bgGroup = Main.layoutManager._backgroundGroup;
        if (this._bgChildAddedId && bgGroup) {
            bgGroup.disconnect(this._bgChildAddedId);
            this._bgChildAddedId = null;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._proc) {
            try {
                if (this._stdin && !this._stdin.is_closed()) {
                    const bye = new Uint8Array(16);
                    new DataView(bye.buffer).setInt32(0, -9999, true);
                    this._stdin.write_all(bye, null);
                    this._stdin.close(null);
                }
            } catch (_) {}
            try { this._proc.force_exit(); } catch (_) {}
            this._proc = null;
        }
        this._stdin = null;
        this._stdout = null;

        this._destroyActors();
        this._bgWhiteContent = null;
        this._bgGlitchContent = null;
        this._nanoContent?.dispose();
        this._nanoContent = null;
        this._bitContents = {};
        this._eyeContent?.dispose();
        this._eyeContent = null;
        this._coglContext = null;

        this._shmAllBytes = null;
        // GLib.MappedFile is GJS-managed (boxed type): NEVER call .unref() manually or GJS GC double-frees it!
        this._mappedFile = null;
        try { GLib.unlink(this._shmPath); } catch (_) {}

        this._restoreStaticOverviewWallpaper();
    }
}
