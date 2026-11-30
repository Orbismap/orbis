#!/usr/bin/env python3
"""Builds the detailed aircraft models from https://github.com/Flightradar24/fr24-3d-models (FlightGear models, GPLv2).

The originals are glTF 1.0, which three.js cannot read. This writes one glTF 2.0 file per model, WITHOUT simplifying the
shape, in the convention of src/pro/planes/glb.ts: metres, y up, nose towards +z, lowest point at y = 0.
  - Parts with the same texture become one mesh (the A380 has 525 parts); parts without a texture share one mesh
    with vertex colours.
  - Glass without a texture becomes opaque and dark (nothing inside is worth seeing), nearly invisible parts,
    triangles without an area and stray ones far outside are left out, textures become WebP (2048 px at most).

One model per run, so that little memory is needed (needs numpy and Pillow):
  python3 -I scripts/build-aircraft-models.py INPUT.glb OUTPUT.glb
This script and the originals (commit dd53267) are the source of the published files, see the GPL.
"""
import base64
import hashlib
import io
import json
import re
import struct
import sys

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = 40_000_000
MAX_TEXTURE = 2048
WEBP_QUALITY = 86
GLASS = re.compile(r"glass|window|windscreen|windshield", re.I)
GLASS_COLOR = (0.09, 0.11, 0.14)
MIN_OPACITY = 0.2
# a see-through part is glass whatever it is called
GLASS_OPACITY = 0.85
# a triangle is stray when the cells of STRAY_CELL_M around it hold at most this many entries (a triangle has one in each cell it is in)
STRAY_CELL_M = 2.0
STRAY_FEW = 24
# a model whose size changes by more than this share has lost something real
MAX_SIZE_CHANGE = 0.1
TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def node_matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"], float).reshape(4, 4).T
    m = np.diag(list(n.get("scale", [1, 1, 1])) + [1.0])
    if "rotation" in n:
        x, y, z, w = n["rotation"]
        r = np.eye(4)
        r[:3, :3] = [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
        m = r @ m
    if "translation" in n:
        t = np.eye(4)
        t[:3, 3] = n["translation"]
        m = t @ m
    return m


def load(path):
    """The triangles of a binary glTF 1.0 file, one entry per primitive, in world space."""
    with open(path, "rb") as f:
        data = f.read()
    magic, version, total, length, _ = struct.unpack_from("<4sIIII", data)
    if magic != b"glTF" or version != 1:
        raise ValueError("not a binary glTF 1.0 file")
    j = json.loads(data[20:20 + length])
    body = memoryview(data)[20 + length:total]
    buffers = {}

    def view(name):
        v = j["bufferViews"][name]
        k = v["buffer"]
        if k not in buffers:
            uri = j["buffers"][k].get("uri", "")
            own = k in ("binary_glTF", "KHR_binary_glTF") or not uri.startswith("data:") or len(uri) < 40
            buffers[k] = body if own else memoryview(base64.b64decode(uri.split(",", 1)[1]))
        return buffers[k][v["byteOffset"]:v["byteOffset"] + v["byteLength"]]

    def accessor(name):
        a = j["accessors"][name]
        t, n, count = np.dtype(TYPES[a["componentType"]]), WIDTH[a["type"]], a["count"]
        size, offset = t.itemsize * n, a.get("byteOffset", 0)
        stride = a.get("byteStride") or size
        if not count:
            return np.zeros((0, n), t)
        v = view(a["bufferView"])
        if offset < 0 or stride < size or offset + stride * (count - 1) + size > len(v):
            raise ValueError(f"accessor {name} is out of range")
        return np.ndarray((count, n), t, v, offset, (stride, t.itemsize)).copy()

    def image(texture):
        i = j["images"][j["textures"][texture]["source"]]
        e = i.get("extensions", {}).get("KHR_binary_glTF")
        return bytes(view(e["bufferView"])) if e else base64.b64decode(i["uri"].split(",", 1)[1])

    parts = []

    def walk(name, parent, trail):
        node = j["nodes"][name]
        world = parent @ node_matrix(node)
        trail = trail + "/" + node.get("name", name)
        rot = world[:3, :3]
        for mesh in node.get("meshes", []):
            for p in j["meshes"][mesh]["primitives"]:
                if p.get("mode", 4) != 4:
                    continue
                at = p["attributes"]
                pos = accessor(at["POSITION"]).astype(float) @ rot.T + world[:3, 3]
                tri = accessor(p["indices"]).reshape(-1, 3).astype(np.int64) if "indices" in p else np.arange(len(pos)).reshape(-1, 3)
                if not len(tri):
                    continue
                uv = next((accessor(at[k]).astype(np.float32) for k in at if k.startswith("TEXCOORD")), None)
                normal = accessor(at["NORMAL"]).astype(float) @ np.linalg.inv(rot) if "NORMAL" in at else None
                # a mirrored part: the same sides stay in front
                if np.linalg.det(rot) < 0:
                    tri = tri[:, [0, 2, 1]]
                m = j["materials"][p["material"]]
                values = m.get("values", {})
                enabled = j["techniques"][m["technique"]].get("states", {}).get("enable", [])
                diffuse = values.get("diffuse", [0.8, 0.8, 0.8, 1])
                parts.append({
                    "name": trail + " " + m.get("name", ""),
                    "pos": pos, "tri": tri, "normal": normal, "uv": uv,
                    "image": image(diffuse) if isinstance(diffuse, str) else None,
                    "color": None if isinstance(diffuse, str) else diffuse[:3],
                    "opacity": float(values.get("transparency", 1)),
                    "blend": 3042 in enabled,
                    # without it (CULL_FACE) both sides show; an inner shell must not show through the skin around it
                    "double": 2884 not in enabled,
                })
        for child in node.get("children", []):
            walk(child, world, trail)

    for root in j["scenes"][j["scene"]]["nodes"]:
        walk(root, np.eye(4), "")
    return parts


def corners(part):
    """One row per triangle corner: position, normal, texture coordinate or linear colour."""
    tri = part["tri"]
    pos = part["pos"][tri]
    flat = np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0])
    keep = np.linalg.norm(flat, axis=1) > 1e-9
    tri, pos, flat = tri[keep], pos[keep], flat[keep]
    normal = part["normal"][tri].copy() if part["normal"] is not None else np.repeat(flat[:, None], 3, 1)
    length = np.linalg.norm(normal, axis=2, keepdims=True)
    normal = np.where(length > 1e-9, normal / np.maximum(length, 1e-9), (flat / np.linalg.norm(flat, axis=1, keepdims=True))[:, None])
    if part["image"] is not None:
        extra = part["uv"][tri]
    else:
        # glTF 1.0 shows its colours as they are (sRGB), glTF 2.0 vertex colours are linear
        c = np.clip(np.array(part["color"], float), 0, 1)
        c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
        extra = np.broadcast_to(c, (len(tri), 3, 3))
    return np.concatenate([pos, normal, extra], axis=2)


def stray(pos):
    """Which triangles (n, 3 corners, xyz) have almost no others around them. Corners, edge and triangle centres count."""
    points = np.concatenate([pos, (pos + pos[:, [1, 2, 0]]) / 2, pos.mean(axis=1, keepdims=True)], axis=1)
    cells = np.floor(points / STRAY_CELL_M).astype(np.int64)
    cells -= cells.min(axis=(0, 1)) - 1
    size = cells.max(axis=(0, 1)) + 2
    if size.prod() > 5_000_000:
        raise ValueError(f"the model is too large: {size * STRAY_CELL_M} m")
    ids = cells @ np.array([size[1] * size[2], size[2], 1])
    own = np.unique(np.stack([np.repeat(np.arange(len(ids)), ids.shape[1]), ids.ravel()], axis=1), axis=0)
    count = np.bincount(own[:, 1], minlength=size.prod()).reshape(size)
    around = sum(np.roll(count, (x, y, z), (0, 1, 2)) for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1)).ravel()
    return around[ids].max(axis=1) <= STRAY_FEW


def build(parts):
    groups = {}
    for p in parts:
        if p["blend"] and p["image"] is None:
            if p["opacity"] < MIN_OPACITY:
                continue
            if p["opacity"] < GLASS_OPACITY or GLASS.search(p["name"]):
                p["color"] = GLASS_COLOR
        if p["image"] is not None and p["uv"] is None:
            p["image"], p["color"] = None, (0.8, 0.8, 0.8)
        blend = p["blend"] and p["image"] is not None
        key = (None if p["image"] is None else hashlib.sha1(p["image"]).digest(), blend, p["double"])
        g = groups.setdefault(key, {"image": p["image"], "blend": blend, "double": p["double"], "rows": []})
        g["rows"].append(corners(p))
    for g in groups.values():
        g["rows"] = np.concatenate(g["rows"])
    every = np.concatenate([g["rows"][:, :, :3] for g in groups.values()])
    before = np.ptp(every.reshape(-1, 3), axis=0)
    keep = ~stray(every)
    after = np.ptp(every[keep].reshape(-1, 3), axis=0)
    if (np.abs(after / before - 1) > MAX_SIZE_CHANGE).any():
        raise ValueError(f"removing stray triangles changes the size from {before} to {after}")
    start = 0
    for g in groups.values():
        n = len(g["rows"])
        g["rows"] = g["rows"][keep[start:start + n]]
        start += n
        # nose from -z to +z: half a turn about y (a rotation, the winding stays)
        for k in (0, 2, 3, 5):
            g["rows"][:, :, k] *= -1
    groups = [g for g in groups.values() if len(g["rows"])]
    low = np.min([g["rows"][:, :, :3].min(axis=(0, 1)) for g in groups], axis=0)
    high = np.max([g["rows"][:, :, :3].max(axis=(0, 1)) for g in groups], axis=0)
    shift = np.array([(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2])
    for g in groups:
        g["rows"][:, :, :3] -= shift
    return groups, high - low


def webp(data):
    im = Image.open(io.BytesIO(data))
    im = im.convert("RGBA" if "A" in im.getbands() or "transparency" in im.info else "RGB")
    if im.mode == "RGBA" and im.getchannel("A").getextrema()[0] == 255:
        im = im.convert("RGB")
    im.thumbnail((MAX_TEXTURE, MAX_TEXTURE), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=WEBP_QUALITY, method=5)
    return out.getvalue(), im.mode == "RGBA"


def write(groups, path, rights="FlightGear authors, Flightradar24; GPL-2.0; modified by Orbis (2026)"):
    body = bytearray()
    out = {
        "asset": {"version": "2.0", "generator": "orbis build-aircraft-models", "copyright": rights},
        "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [], "meshes": [{"primitives": []}],
        "materials": [], "accessors": [], "bufferViews": [],
    }

    def add_view(data, **more):
        while len(body) % 4:
            body.append(0)
        out["bufferViews"].append({"buffer": 0, "byteOffset": len(body), "byteLength": len(data), **more})
        body.extend(data)
        return len(out["bufferViews"]) - 1

    def add_accessor(array, kind, component, target, normalized=False, **more):
        # vertex data has to be aligned to 4 bytes
        stride = {"byteStride": array.shape[1] * array.itemsize} if target == 34962 else {}
        v = add_view(array.tobytes(), target=target, **stride)
        out["accessors"].append({"bufferView": v, "componentType": component, "count": len(array), "type": kind, **({"normalized": True} if normalized else {}), **more})
        return len(out["accessors"]) - 1

    textures = {}
    scale = float(max(np.abs(g["rows"][:, :, :3]).max() for g in groups))
    out["nodes"].append({"mesh": 0, "scale": [scale] * 3})
    for g in groups:
        textured = g["image"] is not None
        rows = g["rows"].reshape(-1, g["rows"].shape[2])
        n = len(rows)
        # positions and normals as small integers (1 mm for the largest aircraft), padded to 4 bytes
        pos = np.zeros((n, 4), np.int16)
        pos[:, :3] = np.round(rows[:, :3] / scale * 32767)
        normal = np.zeros((n, 4), np.int8)
        normal[:, :3] = np.round(rows[:, 3:6] * 127)
        if textured:
            extra = rows[:, 6:8].astype(np.float32)
        else:
            extra = np.full((n, 4), 255, np.uint8)
            extra[:, :3] = np.round(rows[:, 6:9] * 255)
        packed = np.concatenate([a.copy().view(np.uint8).reshape(n, -1) for a in (pos, normal, extra)], axis=1)
        keys = np.ascontiguousarray(packed).view(np.dtype((np.void, packed.shape[1]))).ravel()
        _, first, index = np.unique(keys, return_index=True, return_inverse=True)
        pos, normal, extra = pos[first], normal[first], extra[first]
        index = index.reshape(-1).astype(np.uint16 if len(first) < 65535 else np.uint32).reshape(-1, 1)
        low, high = pos[:, :3].min(0), pos[:, :3].max(0)
        attributes = {
            # min and max of a normalised accessor are the stored integers
            "POSITION": add_accessor(pos, "VEC3", 5122, 34962, True, min=low.tolist(), max=high.tolist()),
            "NORMAL": add_accessor(normal, "VEC3", 5120, 34962, True),
        }
        material = {"doubleSided": g["double"], "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.6}}
        if textured:
            attributes["TEXCOORD_0"] = add_accessor(extra, "VEC2", 5126, 34962)
            if g["image"] not in textures:
                data, alpha = webp(g["image"])
                out.setdefault("images", []).append({"bufferView": add_view(data), "mimeType": "image/webp"})
                out.setdefault("textures", []).append({"extensions": {"EXT_texture_webp": {"source": len(out["images"]) - 1}}})
                textures[g["image"]] = (len(out["textures"]) - 1, alpha)
            texture, alpha = textures[g["image"]]
            material["pbrMetallicRoughness"]["baseColorTexture"] = {"index": texture}
            if g["blend"] and alpha:
                material.update(alphaMode="MASK", alphaCutoff=0.4)
        else:
            attributes["COLOR_0"] = add_accessor(extra, "VEC4", 5121, 34962, True)
        out["materials"].append(material)
        out["meshes"][0]["primitives"].append({
            "attributes": attributes,
            "indices": add_accessor(index, "SCALAR", 5123 if index.dtype == np.uint16 else 5125, 34963),
            "material": len(out["materials"]) - 1,
        })
    if "textures" in out:
        for k in ("extensionsUsed", "extensionsRequired"):
            out[k].append("EXT_texture_webp")
    while len(body) % 4:
        body.append(0)
    out["buffers"] = [{"byteLength": len(body)}]
    text = json.dumps(out, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(body)))
        f.write(struct.pack("<I4s", len(text), b"JSON") + text)
        f.write(struct.pack("<I4s", len(body), b"BIN\0") + body)
    return 28 + len(text) + len(body)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    groups, size = build(load(sys.argv[1]))
    count = sum(len(g["rows"]) for g in groups)
    written = write(groups, sys.argv[2])
    print(f"{sys.argv[2].rsplit('/', 1)[-1]}: {count} triangles, {len(groups)} meshes, {written // 1024} KB, width {size[0]:.2f} height {size[1]:.2f} length {size[2]:.2f} m")
