#!/usr/bin/env python3
"""Builds the detailed military aircraft models from FlightGear models (FGAddon revision 21805 and others, see MODELS).

Like build-aircraft-models.py, which does the second half: one glTF 2.0 file per model, WITHOUT simplifying the shape.
Left out: the landing gear, cockpit, weapons, lights and flames. The size is set to the real length.

One model per run (needs numpy and Pillow); DIR has one folder per model, with the files of the original in it:
  python3 -I scripts/build-military-models.py DIR ID OUTPUT.glb
"""
import importlib.util
import os
import re
import sys

import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))


def sibling(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ac3d = sibling("ac3d", "ac3d.py")
base = sibling("base", "build-aircraft-models.py")

# matched against the name of the object and those of its parents
HIDE = re.compile(
    r"^(roue|axe|piston|verin|HDR|lampe|prop(disc|blur)|temp[AGD]|articule|rotation[HB]|phare)|^UC-(?!.*(Sponson|Housing))"
    r"|gear(?!.*(door|cover|well))|wheel|tyre|tire|strut|oleo|cockpit|\bseat|pilot|\bEject|flame|afterburner|reheat|fastener|mirror|ladder"
    r"|lights?\b|beacon|strobe|navlight|^blah|\bdisk\b|blur|hud|instrument|panel$|boomer|missile|launcher", re.I)
GLASS = re.compile(r"^(vitre|verriere|hublot)|glass|^window", re.I)


def model(folder, file, length, author, textures=None, license="GPL-2.0", hide=None, keep=None, glass=None, extra=None):
    """length: real one (m). author, license: see the notes of the original. textures: of the original -> to use. hide, keep: more objects to leave out, ones to keep anyway.
    glass: more objects that are glass. extra: (file, [places]) more objects, once at each place."""
    return {
        "folder": folder, "file": file, "length": length, "author": author, "license": license, "textures": textures or {}, "extra": extra,
        **{k: re.compile(v, re.I) if v else None for k, v in (("hide", hide), ("keep", keep), ("glass", glass))},
    }


MODELS = {
    "mil-eurofighter": model("eurofighter", "typhoon.ac", 15.96, "Maverick Alex and others", keep=r"^canopy"),
    "mil-tornado": model("Tornado", "Tornado-IDS.ac", 16.72, "Heiko Schulz and others", hide=r"pylon|tank|Hose|guns|brace|^Cylinder|^Plane|^fin\.001"),
    "mil-f15": model("F-15", "f15c.ac", 19.43, "Richard Harrison and others", {"livery.AF80-0007.jpg": "livery.AF84-0044.jpg"},
                     hide=r"^f15d|tank|compass|Wire|Inside|CFT|aim-|mk-|rails|EngineCovers|HighSpeed|convexhull|radio-call|linkage|Ready|Bulb|BackCover|ShootLight", keep=r"^Afterburner"),
    "mil-f16": model("f16", "f16.ac", 15.06, "F-16 authors, see authors.txt of the original", hide=r"Inside|Inner$|RNLAF"),
    "mil-f18": model("f18", "f18.ac", 17.07, "Fabrice Kauffmann", hide=r"Sidewinder|Wheel|Truster|Stick|/cube\d|/cylinder\d|Danger"),
    "mil-f22": model("Lockheed-Martin-FA-22A-Raptor", "Lockheed-Martin-FA-22A-Raptor.ac", 18.92, "Fabrizio Fracaroli",
                     hide=r"screen|console|control", glass=r"^canopy$"),
    # the antennas include the long probe of the prototype
    "mil-f35b": model("F-35B", "F-35B.ac", 15.6, "Petar Jedvaj, Detlef Faber, F-GTUX, Stuart Cassie and Gary Brown", license="GPL-3.0", hide=r"pylons|fuel|^box|^case|^antennas"),
    "mil-a10": model("A-10", "A10-004-015l3.ac", 16.26, "Lee Elliott, Alexis Bory, David Bastien", hide=r"FTank|-int$|Inner|CPT", keep=r"Sponson|WHousing"),
    # its windscreen is called cockpit
    "mil-gripen": model("JAS39-Gripen", "gripen.ac", 14.1, "Emmanuel Baranger", hide=r"portiques", keep=r"^cockpit$", glass=r"^cockpit$"),
    "mil-mirage2000": model("mirage2000", "mirage2000.ac", 14.36, "Fabrice Kauffmann", hide=r"Pilot_|Parachute|Tableau|front_door|(left|right)_door"),
    "mil-b1b": model("B-1B", "b1b.ac", 44.5, "Markus Zojer, Paul Jay Schrenker, Ludovic Brenta, Andreas Spiekermann", hide=r"sniper|rot_|gbu|^axle|landing_spot|^fin|^cp_iso|^bay_|hinge"),
    "mil-b2": model("B-2", "spirit.ac", 21.03, "Markus Zojer", hide=r"chair|ladder|access|valve|^bay|bay_int|^la_light", keep=r"^cockpit_(shield|glass|hatch)"),
    "mil-c130": model("C130", "c130.ac", 29.79, "Emmanuel Baranger, Didier Fabert, Jettoo, Jack Mermod", hide=r"^cables",
                      extra=("Propellers/propeller.ac", [(-5.25, -1.75, z) for z in (-9.82, -4.93, 4.93, 9.82)])),
    "mil-il76": model("IL-76", "il76.ac", 46.59, "Emmanuel Baranger", {"texture.png": "RuAF.png"}),
    "mil-kc135": model("KC135", "KC135.ac", 41.53, "Innis Cunningham, Vivian Meazza, David Culp, Julien Pierru", hide=r"^boom/"),
    "mil-e3": model("E3B", "E3B.ac", 46.61, "Innis Cunningham, Vivian Meazza, David Culp, Julien Pierru", {"E3-1.rgb": "E3-1-nato.rgb", "E3-2.rgb": "E3-2-nato.rgb"}, hide=r"trim|thrarm|revarm|Sphere"),
    "mil-p3": model("P-3C", "P-3.ac", 35.61, "niltondc, Martien van der Plas, David Waggoner, Zorka", {"L-188A.png": "P-3.png"}, hide=r"Shock$|ram$"),
    "mil-atlantic": model("Breguet-Atlantic", "br1150.ac", 31.75, "Emmanuel Baranger, Paolo Amoroso", {"texture.png": "Marine_Nationale.png"}),
    "mil-e2": model("E-2C", "E-2C-model.ac", 17.54, "Alexis Bory, Emmanuel Baranger"),
    "mil-mq9": model("MQ-9", "MQ-9.ac", 11.0, "Petar Jedvaj", hide=r"Hellfire|Scissor|Jaw|BladesFlat"),
    "mil-cn235": model("EADS-HC-144", "hc144.ac", 21.4, "Emmanuel Baranger, Paolo Amoroso"),
    "mil-pc7": model("Pilatus-PC-7", "pc7.ac", 9.78, "Emmanuel Baranger", {"texture.png": "swiss.png"}),
    "mil-pc21": model("PC-21", "PC-21.ac", 11.23, "Petar Jedvaj, Ernest Teuscher, Rob Dosogne, Johan G, Erik Hofman, David Culp and Gary Brown", {"Default.png": "Swiss.png"},
                      license="GPL-3.0", hide=r"hubcap|scissor|lightbox|reflectors|taxibox|^rubber|^radiator|lgbox", keep=r"^lights$", glass=r"^canopy$"),
    "mil-t6": model("Beechcraft-T6-Texan-II", "t6II.ac", 10.16, "Emmanuel Baranger", {"texture.png": "USAF.png"}),
    "mil-mb339": model("Aermacchi-MB-339", "mb339.ac", 10.97, "Emmanuel Baranger, Paolo Amoroso", {"texture.png": "ItAF.png"}, hide=r"smoke"),
    "mil-sf260": model("SIAI-Marchetti-SF.260", "sf260.ac", 7.1, "Emmanuel Baranger", {"texture.png": "70-stormo.png"}, hide=r"^roof$"),
    "mil-hawk": model("HawkT1", "hawkt1.ac", 11.85, "Emmanuel Baranger, OrbitalMartian", {"texture.png": "RAF4FTS.png"},
                      hide=r"smoke|^Frame[LR]|Railing|^Cylinder|^Step|CinderBlock|^Cube|^support"),
    # without the probe
    "mil-alphajet": model("Alphajet", "alphajet.ac", 12.26, "Emmanuel Baranger, Tatsuhiro Nishioka, F-GTUX", {"texture.png": "armee.png"}),
    "mil-t38": model("Northrop-T38-Talon", "t38talon.ac", 14.14, "Emmanuel Baranger", {"texture.png": "training.png"}, hide=r"^tanks"),
}


def load(directory, spec):
    """The triangles in the form of build-aircraft-models.py: y up, nose towards -z."""
    top = os.path.join(directory, spec["folder"], "Models")
    files = {}
    for root, _, names in os.walk(top):
        for n in names:
            files.setdefault(n, os.path.join(root, n))
    sources = [(spec["file"], [(0, 0, 0)])] + ([spec["extra"]] if spec["extra"] else [])
    images, missing, out = {}, set(), []
    for file, places in sources:
        materials, parts = ac3d.read(os.path.join(top, file))
        for p in parts:
            # without the name of the file itself
            path = "/".join(p.parents[1:] + [p.name])
            hidden = any(HIDE.search(n) for n in path.split("/")) or (spec["hide"] and spec["hide"].search(path))
            if hidden and not (spec["keep"] and spec["keep"].search(p.name)):
                continue
            texture = spec["textures"].get(p.texture, p.texture)
            image = None
            if texture in files:
                if texture not in images:
                    with open(files[texture], "rb") as f:
                        images[texture] = f.read()
                image = images[texture]
            elif texture:
                missing.add(f"{texture} ({p.name})")
            glass = bool(GLASS.search(p.name) or (spec["glass"] and spec["glass"].search(p.name)))
            normal = ac3d.normals(p)
            for at, triangles in p.groups.items():
                m = materials[at[0]]
                if m["opacity"] < base.MIN_OPACITY and not glass:
                    continue
                dark = glass or (m["opacity"] < base.GLASS_OPACITY and image is None)
                # a part that lost its texture is a propeller or something else dark
                color = base.GLASS_COLOR if dark else (0.15, 0.15, 0.15) if texture and image is None else m["color"]
                corners = np.array(triangles, float).reshape(-1, 3)
                for place in places:
                    pos = p.vertices[corners[:, 0].astype(int)] + place
                    n = normal[at].reshape(-1, 3)
                    out.append({
                        "name": path,
                        # AC3D: x to the tail, z to the left; here: x to the right, z to the tail (a rotation)
                        "pos": np.stack([-pos[:, 2], pos[:, 1], pos[:, 0]], 1),
                        "normal": np.stack([-n[:, 2], n[:, 1], n[:, 0]], 1),
                        "tri": np.arange(len(pos)).reshape(-1, 3),
                        # AC3D counts v from the bottom
                        "uv": np.stack([corners[:, 1], 1 - corners[:, 2]], 1).astype(np.float32),
                        "image": None if dark else image, "color": color,
                        "opacity": 1.0, "blend": False, "double": at[1],
                    })
    if missing:
        print("missing textures:", ", ".join(sorted(missing)))
    return out


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[2] not in MODELS:
        sys.exit(__doc__)
    spec = MODELS[sys.argv[2]]
    parts = load(sys.argv[1], spec)
    scale = spec["length"] / np.ptp(np.concatenate([p["pos"][:, 2] for p in parts]))
    for p in parts:
        p["pos"] = p["pos"] * scale
    groups, size = base.build(parts)
    written = base.write(groups, sys.argv[3], f"{spec['author']} (FlightGear); {spec['license']}; modified by Orbis (2026)")
    count = sum(len(g["rows"]) for g in groups)
    print(f"{sys.argv[2]}: {count} triangles, {len(groups)} meshes, {written // 1024} KB, scale {scale:.3f}, "
          f"width {size[0]:.2f} height {size[1]:.2f} length {size[2]:.2f} m")
