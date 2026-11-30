"""Reads AC3D files (.ac), the model format of FlightGear, for build-military-models.py."""
import math
import os
import shlex

import numpy as np


class Part:
    """One object of the file: its corners in FlightGear's AC3D axes (x to the tail, y up, z to the left)."""

    def __init__(self, name, parents, texture):
        self.name, self.parents, self.texture = name, parents, texture
        self.groups = {}  # (material, two-sided) -> list of triangles, each three (vertex, u, v)
        self.vertices = np.zeros((0, 3))
        self.crease = 61.0
        self.smooth = {}  # the same keys -> whether each triangle is smooth


def inside(p, a, b, c):
    def side(u, v):
        return (v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0])
    return side(a, b) >= 0 and side(b, c) >= 0 and side(c, a) >= 0


def triangulate(points):
    """Ear clipping of a flat polygon (n, 3): index triples in the order of the polygon."""
    n = len(points)
    if n == 3:
        return [(0, 1, 2)]
    following = np.roll(points, -1, axis=0)
    normal = np.cross(points - points[0], following - points[0]).sum(axis=0)
    axis = int(np.abs(normal).argmax())
    if abs(normal[axis]) < 1e-12:
        return []
    flat = np.delete(points, axis, axis=1)
    # dropping the axis must keep the polygon counter-clockwise
    if (normal[axis] < 0) != (axis == 1):
        flat = flat[:, ::-1]
    flat = flat.tolist()
    left, out = list(range(n)), []
    while len(left) > 3:
        for k in range(len(left)):
            i, j, m = left[k - 1], left[k], left[(k + 1) % len(left)]
            a, b, c = flat[i], flat[j], flat[m]
            if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0:
                continue
            if any(inside(flat[o], a, b, c) and flat[o] not in (a, b, c) for o in left if o not in (i, j, m)):
                continue
            out.append((i, j, m))
            del left[k]
            break
        else:
            # not a simple polygon: the rest as a fan
            break
    out.extend((left[0], left[k], left[k + 1]) for k in range(1, len(left) - 1))
    return out


def read(path):
    """(materials, parts) of an AC3D file."""
    with open(path, encoding="latin-1") as f:
        if not f.readline().startswith("AC3D"):
            raise ValueError("not an AC3D file")
        materials, parts = [], []

        def obj(parents, rot, loc):
            name, texture, repeat, offset = "", None, (1.0, 1.0), (0.0, 0.0)
            own_rot, own_loc, crease = np.eye(3), np.zeros(3), 61.0
            part = None
            while True:
                line = f.readline()
                if not line:
                    raise ValueError("unexpected end of the file")
                word, _, rest = line.strip().partition(" ")
                if word == "name":
                    name = rest.strip().strip('"')
                elif word == "data":
                    size = int(rest)
                    f.read(size)
                    f.readline()
                elif word == "texture":
                    # the name may be followed by "base"
                    texture = os.path.basename((shlex.split(rest.replace("\\", "/")) or [""])[0]) or None
                elif word == "texrep":
                    repeat = tuple(map(float, rest.split()[:2]))
                elif word == "texoff":
                    offset = tuple(map(float, rest.split()[:2]))
                elif word == "rot":
                    # the rows of the file are the columns of the matrix
                    own_rot = np.array(list(map(float, rest.split())), float).reshape(3, 3).T
                elif word == "loc":
                    own_loc = np.array(list(map(float, rest.split())), float)
                elif word == "crease":
                    crease = float(rest)
                elif word == "numvert":
                    points = np.array([f.readline().split()[:3] for _ in range(int(rest))], float).reshape(-1, 3)
                    part = Part(name, parents, texture)
                    part.crease = crease
                    part.vertices = points @ (rot @ own_rot).T + rot @ own_loc + loc
                elif word == "numsurf":
                    for _ in range(int(rest)):
                        flags, material, refs = 0, 0, []
                        while True:
                            key, _, value = f.readline().strip().partition(" ")
                            if key == "SURF":
                                flags = int(value, 16)
                            elif key == "mat":
                                material = int(value)
                            elif key == "refs":
                                for _ in range(int(value)):
                                    i, u, v = f.readline().split()[:3]
                                    refs.append((int(i), float(u) * repeat[0] + offset[0], float(v) * repeat[1] + offset[1]))
                                break
                            elif not key:
                                raise ValueError("broken surface")
                        # 1 and 2 are lines
                        if flags & 15 or len(refs) < 3 or part is None:
                            continue
                        at = (material, bool(flags & 32))
                        for t in triangulate(part.vertices[[r[0] for r in refs]]):
                            part.groups.setdefault(at, []).append([refs[k] for k in t])
                            part.smooth.setdefault(at, []).append(bool(flags & 16))
                elif word == "kids":
                    if part is not None and part.groups:
                        part.name, part.texture = name, texture
                        parts.append(part)
                    for _ in range(int(rest)):
                        if not f.readline().startswith("OBJECT"):
                            raise ValueError("object expected")
                        obj(parents + [name], rot @ own_rot, rot @ own_loc + loc)
                    return

        while True:
            line = f.readline()
            if not line:
                return materials, parts
            if line.startswith("MATERIAL"):
                words = shlex.split(line)
                materials.append({
                    "name": words[1],
                    "color": [float(x) for x in words[words.index("rgb") + 1:][:3]],
                    "opacity": 1 - float(words[words.index("trans") + 1]),
                })
            elif line.startswith("OBJECT"):
                obj([], np.eye(3), np.zeros(3))


def normals(part):
    """One normal per triangle corner for each group: smooth up to the crease angle, across all groups of the object."""
    keys = list(part.groups)
    tri = np.concatenate([np.array([[c[0] for c in t] for t in part.groups[k]]) for k in keys])
    smooth = np.concatenate([np.array(part.smooth[k]) for k in keys])
    points = part.vertices[tri]
    area = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
    unit = area / np.maximum(np.linalg.norm(area, axis=1, keepdims=True), 1e-12)
    out = np.repeat(unit[:, None], 3, axis=1)
    # vertices at the same place belong together
    _, same = np.unique(np.round(part.vertices, 5), axis=0, return_inverse=True)
    same = same.reshape(-1)[tri]
    limit = math.cos(math.radians(part.crease))
    around = {}
    for t, row in enumerate(same.tolist()):
        if smooth[t]:
            for c, v in enumerate(row):
                around.setdefault(v, []).append((t, c))
    for users in around.values():
        ids = np.array([t for t, _ in users])
        if len(ids) > 400:
            continue
        near = unit[ids] @ unit[ids].T >= limit
        total = near @ area[ids]
        for row, (t, c) in enumerate(users):
            out[t, c] = total[row]
    length = np.linalg.norm(out, axis=2, keepdims=True)
    out = np.where(length > 1e-12, out / np.maximum(length, 1e-12), unit[:, None])
    result, start = {}, 0
    for k in keys:
        n = len(part.groups[k])
        result[k] = out[start:start + n]
        start += n
    return result
