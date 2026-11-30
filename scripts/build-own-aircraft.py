#!/usr/bin/env python3
"""Builds the A400M and the C-17 from scratch: shapes from the published main dimensions, with a texture drawn here.

There is no free model of them whose origin is clear. No national markings, as both fly for many countries. The second
half is done by build-aircraft-models.py. Needs numpy and Pillow:
  python3 -I scripts/build-own-aircraft.py mil-a400m|mil-c17 OUTPUT.glb
"""
import importlib.util
import io
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("base", os.path.join(HERE, "build-aircraft-models.py"))
assert spec and spec.loader
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

# The texture: the fuselage above (u along it, v around it from the belly), below the wing and tail (u along the span, v around the chord)
SIZE = 2048
RING = 40
DARK = (0.06, 0.06, 0.07)
METAL = (0.32, 0.33, 0.34)

# Axes: x to the right, y up, z from the nose (0) to the tail, metres. Stations of a body: z, middle y, half width, half height.
AIRCRAFT = {
    "mil-a400m": {
        "length": 45.1, "paint": (142, 150, 156), "belly": (156, 163, 168),
        "body": [(0, -0.75, 0.02, 0.02), (0.35, -0.7, 0.62, 0.58), (1.2, -0.55, 1.25, 1.12), (2.6, -0.28, 1.95, 1.78), (4.2, -0.06, 2.48, 2.45),
                 (6.2, 0, 2.8, 2.8), (9, 0, 2.82, 2.82), (28, 0, 2.82, 2.82), (32, 0.36, 2.66, 2.46), (36, 1.0, 2.15, 1.86),
                 (40, 1.68, 1.4, 1.2), (43.5, 2.22, 0.66, 0.6), (45.1, 2.45, 0.1, 0.12)],
        "sponson": (2.75, -1.95, [(13.2, 0.05), (14.6, 0.62), (17, 0.92), (22, 0.95), (25, 0.66), (27.2, 0.05)], 1.05),
        # span position, front edge z, chord, y, thickness
        "wing": [(0, 14.9, 7.3, 2.75, 0.15), (2.4, 15.2, 7.0, 2.75, 0.15), (11.6, 17.15, 5.0, 2.2, 0.13), (20.6, 19.35, 2.75, 1.62, 0.12), (21.2, 19.75, 2.1, 1.58, 0.1)],
        "fairing": [(12.6, 2.1, 0.1, 0.1), (14.5, 2.45, 1.8, 0.75), (18, 2.6, 2.2, 0.85), (22, 2.5, 2.1, 0.78), (26.5, 2.0, 0.1, 0.1)],
        # height, front edge z, chord, thickness
        "fin": [(1.9, 33.2, 9.2, 0.12), (4.5, 35.5, 7.6, 0.12), (10.6, 39.4, 5.3, 0.11)],
        "tail": [(0, 39.2, 5.0, 10.7, 0.11), (8.6, 42.5, 2.4, 10.75, 0.1), (9.1, 43.0, 1.7, 10.75, 0.08)],
        "bullet": (10.7, [(38.6, 0.02), (39.6, 0.34), (42, 0.42), (44, 0.3), (45.1, 0.02)]),
        "props": {"at": [(5.6, 12.9, 2.1), (11.4, 14.0, 1.75)], "radius": 2.665, "blades": 8},
        "windows": [(0.052, 0.076), (0.079, 0.094)],
        "door": (0.205, 0.235),
    },
    "mil-c17": {
        "length": 53.04, "paint": (134, 141, 147), "belly": (146, 153, 158),
        "body": [(0, -0.85, 0.02, 0.02), (0.4, -0.8, 0.8, 0.72), (1.5, -0.58, 1.65, 1.5), (3.2, -0.25, 2.5, 2.4), (5.2, -0.02, 3.14, 3.14),
                 (7.6, 0, 3.4, 3.4), (10, 0, 3.43, 3.43), (33, 0, 3.43, 3.43), (37.5, 0.5, 3.22, 2.96), (42, 1.25, 2.56, 2.2),
                 (46.5, 2.0, 1.7, 1.42), (50.5, 2.65, 0.85, 0.75), (53.04, 3.0, 0.12, 0.14)],
        "sponson": (3.25, -2.3, [(19, 0.05), (20.6, 0.8), (23, 1.1), (29, 1.12), (32, 0.8), (34.4, 0.05)], 1.1),
        "wing": [(0, 15.8, 12.6, 3.3, 0.14), (3.2, 17.3, 11.3, 3.3, 0.14), (12.5, 22.1, 7.2, 2.6, 0.12), (24.2, 28.2, 3.3, 1.75, 0.11)],
        "winglet": [(24.2, 28.2, 3.3, 1.75), (24.75, 29.2, 2.6, 2.4), (25.88, 31.2, 1.3, 4.5)],
        "fairing": [(14.2, 2.6, 0.1, 0.1), (17, 3.0, 2.2, 0.85), (22, 3.2, 2.7, 1.0), (28, 3.05, 2.6, 0.9), (34, 2.4, 0.1, 0.1)],
        "fin": [(2.4, 37.6, 11.2, 0.12), (4.8, 40.0, 9.2, 0.12), (11.8, 45.3, 6.7, 0.11)],
        "tail": [(0, 45.6, 6.3, 11.9, 0.11), (9.4, 50.1, 2.7, 11.75, 0.1), (9.9, 50.6, 2.1, 11.72, 0.08)],
        "bullet": (11.9, [(44.6, 0.02), (45.8, 0.36), (48.5, 0.46), (51.5, 0.3), (52.9, 0.02)]),
        "jets": {"at": [(7.75, 14.9, 0.75), (14.2, 18.2, 0.2)], "radius": 1.32, "length": 6.6},
        "windows": [(0.045, 0.068), (0.071, 0.086)],
        "door": (0.125, 0.146),
    },
}


def smooth(stations, n):
    """Monotone cubic curves (Fritsch-Carlson) through the stations, sampled at n places and at the stations themselves."""
    s = np.array(stations, float)
    x, y = s[:, 0], s[:, 1:]
    h = np.diff(x)[:, None]
    d = np.diff(y, axis=0) / h
    m = np.zeros_like(y)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        same = d[i - 1] * d[i] > 0
        w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
        with np.errstate(divide="ignore", invalid="ignore"):
            m[i] = np.where(same, (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]), 0)
    at = np.unique(np.concatenate([x, np.linspace(x[0], x[-1], n)]))
    k = np.clip(np.searchsorted(x, at, side="right") - 1, 0, len(x) - 2)
    t = ((at - x[k]) / h[k, 0])[:, None]
    out = ((1 + 2 * t) * (1 - t) ** 2 * y[k] + t * (1 - t) ** 2 * h[k] * m[k] + t ** 2 * (3 - 2 * t) * y[k + 1] + t ** 2 * (t - 1) * h[k] * m[k + 1])
    return np.column_stack([at, out])


def surface(grid, uv=None, color=None, crease=False):
    """A part from a grid of points (rows, columns, xyz), turned so that its front is outside."""
    rows, columns = grid.shape[:2]
    a = (np.arange(rows - 1)[:, None] * columns + np.arange(columns - 1)).ravel()
    tri = np.concatenate([np.stack([a, a + 1, a + columns], 1), np.stack([a + 1, a + columns + 1, a + columns], 1)])
    pos = grid.reshape(-1, 3)
    # the volume it encloses, seen from its middle, is negative when it is inside out
    p = pos[tri] - pos.mean(axis=0)
    if np.einsum("ij,ij->", p[:, 0], np.cross(p[:, 1], p[:, 2])) < 0:
        tri = tri[:, ::-1]
    normal = None
    if not crease:
        # points at the same place (the seam, the tips) share their normal
        area = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
        _, same = np.unique(np.round(pos, 4), axis=0, return_inverse=True)
        same = same.reshape(-1)
        total = np.zeros((same.max() + 1, 3))
        for c in range(3):
            np.add.at(total, same[tri[:, c]], area)
        normal = total[same]
    return {"name": "", "pos": pos, "tri": tri, "normal": normal, "uv": uv, "color": color, "textured": uv is not None}


def ring(n=RING):
    # from the belly up the right side, over the top and back
    a = np.linspace(0, 2 * np.pi, n + 1)
    return np.sin(a), -np.cos(a)


def body(stations, x=0.0, n=44, textured=None, color=None):
    s = smooth(stations, n)
    c, d = ring()
    grid = np.stack([x + s[:, 2:3] * c, s[:, 1:2] + s[:, 3:4] * d, np.repeat(s[:, :1], len(c), 1)], 2)
    uv = None
    if textured:
        u = np.repeat(s[:, :1] / textured, len(c), 1)
        v = np.repeat(np.linspace(0, 1, len(c))[None], len(s), 0) * 0.5
        uv = np.stack([u, v], 2).reshape(-1, 2).astype(np.float32)
    return surface(grid, uv, color)


def section(thickness, camber=0.015, n=18):
    """An airfoil (chord 1): from the rear edge over the top to the front edge and back below."""
    t = (1 - np.cos(np.linspace(0, np.pi, n))) / 2
    half = 5 * thickness * (0.2969 * np.sqrt(t) - 0.126 * t - 0.3516 * t ** 2 + 0.2843 * t ** 3 - 0.1036 * t ** 4)
    line = camber * 4 * t * (1 - t)
    return np.concatenate([t[::-1], t[1:]]), np.concatenate([(line + half)[::-1], (line - half)[1:]])


def wing(stations, side, v0, v1, upright=False, camber=0.015):
    """Stations: span, front edge z, chord, y, thickness. Upright: a fin, with the height as its span."""
    rows, uv = [], []
    end = stations[-1][0]
    fine = []
    for a, b in zip(stations, stations[1:]):
        fine += [tuple(np.array(a) + (np.array(b) - np.array(a)) * k / 6) for k in range(6)]
    fine.append(stations[-1])
    for span, z, chord, y, thickness in fine:
        t, h = section(thickness, 0 if upright else camber)
        if upright:
            rows.append(np.stack([h * chord, np.full_like(t, span), z + t * chord], 1))
        else:
            rows.append(np.stack([np.full_like(t, side * span), y + h * chord, z + t * chord], 1))
        uv.append(np.stack([np.full_like(t, 0.01 + 0.98 * (span - stations[0][0]) / (end - stations[0][0])), v0 + (v1 - v0) * np.linspace(0.01, 0.99, len(t))], 1))
    # close the tip
    tip = rows[-1].copy()
    tip[:] = rows[-1].mean(axis=0)
    rows.append(tip)
    uv.append(uv[-1])
    return surface(np.array(rows), np.array(uv).reshape(-1, 2).astype(np.float32))


def disc(x, y, z, radius, color, n=32):
    a = np.linspace(0, 2 * np.pi, n + 1)
    rim = np.stack([x + radius * np.cos(a), y + radius * np.sin(a), np.full(n + 1, z)], 1)
    middle = np.repeat([[x, y, z]], n + 1, 0)
    part = surface(np.array([middle, rim]), color=color, crease=True)
    part["double"] = True
    return part


def blade(x, y, z, radius, angle, turn):
    """One curved propeller blade; turn: 1 or -1, the side it bends and twists to."""
    rows = []
    for f in np.linspace(0.13, 1, 14):
        chord = 0.2 + 0.36 * np.sin(np.pi * min(1, f * 1.02) ** 1.2) + (0.06 if f < 0.95 else 0)
        pitch = np.radians(68 - 40 * f)
        sweep = turn * 0.5 * max(0.0, f - 0.45) ** 1.6
        t, h = section(0.1, 0.02, 7)
        along, off = (t - 0.4) * chord, h * chord
        tangent = turn * (along * np.cos(pitch) - off * np.sin(pitch)) + sweep * radius * 0.5
        axial = along * np.sin(pitch) + off * np.cos(pitch)
        r = f * radius
        ca, sa = np.cos(angle), np.sin(angle)
        rows.append(np.stack([x + r * ca - tangent * sa, y + r * sa + tangent * ca, z + axial], 1))
    return surface(np.array(rows), color=DARK)


def texture(a):
    im = Image.new("RGB", (SIZE, SIZE), a["paint"])
    d = ImageDraw.Draw(im)
    half = SIZE // 2
    dark = tuple(int(c * 0.72) for c in a["paint"])
    faint = tuple(int(c * 0.86) for c in a["paint"])
    glass = (22, 27, 33)

    def X(u):
        return int(u * SIZE)

    def Y(v):
        return int(v * half)

    # the belly is at both edges of the fuselage's half
    d.rectangle([0, 0, SIZE, Y(0.17)], fill=a["belly"])
    d.rectangle([0, Y(0.83), SIZE, half - 1], fill=a["belly"])
    for u in np.arange(0.11, 0.97, 0.0285):
        d.line([X(u), 0, X(u), half - 1], fill=faint, width=2)
    for v in (0.12, 0.25, 0.36, 0.44, 0.56, 0.64, 0.75, 0.88):
        d.line([X(0.1), Y(v), X(0.97), Y(v)], fill=faint, width=2)
    # the radar cover
    d.line([X(0.031), 0, X(0.031), half - 1], fill=dark, width=4)
    for mirror in (False, True):
        def box(u0, u1, v0, v1, mirror=mirror, **kw):
            v0, v1 = (1 - v1, 1 - v0) if mirror else (v0, v1)
            d.rounded_rectangle([X(u0), Y(v0), X(u1), Y(v1)], radius=5, **kw)

        # the windscreen, from the side to the middle of the top, and the lower windows
        (w0, w1), (s0, s1) = a["windows"]
        box(w0, w1, 0.405, 0.447, fill=glass)
        box(w0, w1, 0.453, 0.496, fill=glass)
        box(w0 + 0.004, w1, 0.352, 0.398, fill=glass)
        box(s0, s1, 0.352, 0.395, fill=glass)
        box(s0, s1, 0.402, 0.435, fill=glass)
        # the crew door, the rear side door and two small windows
        d0, d1 = a["door"]
        box(d0, d1, 0.2, 0.335, outline=dark, width=4)
        box(0.6, 0.625, 0.2, 0.335, outline=dark, width=4)
        for u in ((d0 + d1) / 2, 0.6125, 0.36, 0.5):
            box(u - 0.003, u + 0.003, 0.288, 0.306, fill=glass)
    # the cargo ramp below the rear
    for v in (0.1, 0.9):
        d.line([X(0.64), Y(v), X(0.86), Y(v)], fill=dark, width=4)
    for u in (0.64, 0.75, 0.86):
        d.line([X(u), 0, X(u), Y(0.1)], fill=dark, width=4)
        d.line([X(u), Y(0.9), X(u), half - 1], fill=dark, width=4)

    # wing, tailplane and fin: the rear edge is at both edges of the strip, the front edge in the middle
    def strip(v0, v1, flaps):
        def S(v):
            return int((v0 + (v1 - v0) * v) * SIZE)
        d.rectangle([0, S(0.46), SIZE, S(0.54)], fill=tuple(int(c * 0.9) for c in a["paint"]))
        for u in np.arange(0.06, 1, 0.075):
            d.line([X(u), S(0), X(u), S(1)], fill=faint, width=2)
        for v in (0.3, 0.7):
            d.line([0, S(v), SIZE, S(v)], fill=faint, width=2)
        for u0, u1 in flaps:
            for e0, e1 in ((0.0, 0.2), (0.8, 1.0)):
                d.rectangle([X(u0), S(e0), X(u1), S(e1)], outline=dark, width=4)

    strip(0.5, 0.72, [(0.12, 0.4), (0.41, 0.7), (0.72, 0.95)])
    strip(0.72, 0.86, [(0.05, 0.95)])
    strip(0.86, 1.0, [(0.08, 0.5), (0.51, 0.97)])
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def make(a):
    paint = tuple(c / 255 for c in a["paint"])
    parts = [body(a["body"], textured=a["length"]), body(a["fairing"], color=paint)]
    x, y, shape, flat = a["sponson"]
    for side in (-1, 1):
        parts.append(body([(z, y, r * flat, r) for z, r in shape], side * x, color=paint))
        parts.append(wing(a["wing"], side, 0.5, 0.72))
        parts.append(wing(a["tail"], side, 0.72, 0.86, camber=0))
        if "winglet" in a:
            rows = []
            for span, z, chord, high in a["winglet"]:
                t, h = section(0.08, 0)
                rows.append(np.stack([side * (span - h * chord * 0.9), high + h * chord * 0.3, z + t * chord], 1))
            rows.append(np.repeat(rows[-1].mean(axis=0)[None], len(rows[-1]), 0))
            parts.append(surface(np.array(rows), color=paint))
        props = a.get("props")
        for k, (sx, z, high) in enumerate(props["at"] if props else []):
            parts.append(body([(z, high, 0.36, 0.36), (z + 0.15, high, 0.52, 0.56), (z + 1.2, high, 0.66, 0.82), (z + 3.4, high + 0.05, 0.72, 0.9),
                               (z + 5.8, high + 0.1, 0.6, 0.66), (z + 7.4, high + 0.1, 0.1, 0.12)], side * sx, 30, color=paint))
            parts.append(body([(z - 0.95, high, 0.02, 0.02), (z - 0.7, high, 0.22, 0.22), (z - 0.3, high, 0.36, 0.36), (z + 0.1, high, 0.42, 0.42)], side * sx, 12, color=DARK))
            # the air intake below the spinner
            parts.append(disc(side * sx, high - 0.62, z + 0.13, 0.2, DARK))
            # the two propellers of a wing turn towards each other
            turn = side * (1 if k == 0 else -1)
            for b in range(props["blades"]):
                parts.append(blade(side * sx, high, z - 0.3, props["radius"], 2 * np.pi * b / props["blades"] + 0.2, turn))
        jets = a.get("jets")
        for sx, z, high in jets["at"] if jets else []:
            r, n = jets["radius"], jets["length"]
            parts.append(body([(z, high, r * 0.86, r * 0.86), (z + 0.12, high, r * 0.95, r * 0.95), (z + 0.9, high, r, r), (z + n * 0.45, high, r * 0.98, r * 0.98),
                               (z + n * 0.7, high, r * 0.78, r * 0.78)], side * sx, 30, color=paint))
            parts.append(body([(z + n * 0.68, high, r * 0.6, r * 0.6), (z + n * 0.86, high, r * 0.5, r * 0.5), (z + n, high, r * 0.3, r * 0.3)], side * sx, 14, color=METAL))
            parts.append(disc(side * sx, high, z + 0.06, r * 0.84, DARK))
            parts.append(disc(side * sx, high, z + n * 0.7, r * 0.78, DARK))
            parts.append(body([(z + n, high, r * 0.3, r * 0.3), (z + n + 0.5, high, 0.02, 0.02)], side * sx, 4, color=DARK))
            # the fan's hub
            parts.append(body([(z - 0.12, high, 0.02, 0.02), (z + 0.1, high, 0.3, 0.3)], side * sx, 5, color=METAL))
            # the pylon, from the top of the engine to the front and lower side of the wing
            w = np.array(a["wing"])
            edge, deep, top = (np.interp(sx, w[:, 0], w[:, c]) for c in (1, 2, 3))
            rows = []
            for high2, front, back in ((high + r * 0.7, z + 0.9, z + n * 0.8), (top - 0.1, edge - 0.3, edge + deep * 0.55)):
                t, h = section(0.07, 0)
                rows.append(np.stack([side * sx + h * (back - front), np.full_like(t, high2), front + t * (back - front)], 1))
            parts.append(surface(np.array(rows), color=paint))
    parts.append(wing([(h, z, c, 0, t) for h, z, c, t in a["fin"]], 1, 0.86, 1.0, upright=True))
    high, shape = a["bullet"]
    parts.append(body([(z, high, r, r) for z, r in shape], 0, 24, color=paint))
    picture = texture(a)
    for p in parts:
        p.update(image=picture if p["textured"] else None, opacity=1.0, blend=False)
        # the pylons and blades are open at their ends
        p.setdefault("double", False)
    return parts


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in AIRCRAFT:
        sys.exit(__doc__)
    groups, size = base.build(make(AIRCRAFT[sys.argv[1]]))
    written = base.write(groups, sys.argv[2], "Orbis (2026)")
    print(f"{sys.argv[1]}: {sum(len(g['rows']) for g in groups)} triangles, {len(groups)} meshes, {written // 1024} KB, "
          f"width {size[0]:.2f} height {size[1]:.2f} length {size[2]:.2f} m")
