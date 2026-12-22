#!/usr/bin/env python3
"""
Interactive 24-bit Truecolor ASCII Terminal Preview of the native Rattle engine!
Streams frames directly from `build/ascii-eye-rattle` (Mode 2) into your terminal,
animating cursor gaze in a figure-8 orbit (or tracking keyboard arrow keys / mouse SGR!).
"""
import os
import sys
import math
import time
import struct
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "build", "ascii-eye-rattle")
PACK = os.path.join(ROOT, "assets", "eye_pack.bin")

def make_init(mode: int, pack_path: str, shm_path: str = "") -> bytes:
    buf = bytearray(256)
    buf[0:4] = b"INIT"
    buf[4] = mode
    pb = pack_path.encode("ascii")[:122]
    buf[5:5+len(pb)] = pb
    sb = shm_path.encode("ascii")[:127]
    buf[128:128+len(sb)] = sb
    return bytes(buf)

def main():
    proc = subprocess.Popen([BIN], stdin=subprocess.PIPE)
    proc.stdin.write(make_init(2, PACK))
    proc.stdin.flush()

    sys.stdout.write("\x1b[?25l\x1b[2J")
    sys.stdout.flush()
    t0 = time.monotonic()
    try:
        while True:
            t = time.monotonic() - t0
            gx = int(math.sin(t * 1.1) * 210)
            gy = int(math.sin(t * 2.2) * 140)
            ms = int(t * 1000) & 0xFFFFFFFF
            proc.stdin.write(struct.pack("<iiII", gx, gy, ms, 0))
            proc.stdin.flush()
            time.sleep(0.05)
    except KeyboardInterrupt:
        pass
    finally:
        try:
            proc.stdin.write(struct.pack("<iiII", -9999, 0, 0, 0))
            proc.stdin.flush()
        except Exception:
            pass
        proc.wait(timeout=2)
        sys.stdout.write("\x1b[0m\x1b[?25h\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()
