"""Packs surveyed buildings into the files that src/lib/heightTiles.ts reads. Keep the two in step."""
import json, math, os, shutil
from collections import defaultdict

ZOOM = 17
STEPS = 4096


def _x(lng):
    return (lng + 180) / 360 * 2**ZOOM


def _y(lat):
    return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**ZOOM


def tile_of(bounds):
    w, s, e, n = bounds
    return math.floor(_x((w + e) / 2)), math.floor(_y((s + n) / 2))


def _ring(coords, tx, ty):
    steps = []
    for lng, lat in list(coords)[:-1]:
        p = (round((_x(lng) - tx) * STEPS), round((_y(lat) - ty) * STEPS))
        if not steps or p != steps[-1]:
            steps.append(p)
    if len(steps) > 1 and steps[0] == steps[-1]:
        steps.pop()
    if len(steps) < 3:
        return None
    out, px, py = [], 0, 0
    for x, y in steps:
        out += [x - px, y - py]
        px, py = x, y
    return out


def pack(buildings, surveys, folder):
    """
    `buildings`: each a list of pieces stacked or side by side, as (lng/lat Polygon, top m or None, base m, survey index or -1).
    All of a building's pieces go in the tile under the middle of the whole.
    """
    tiles = defaultdict(list)
    for number, pieces in enumerate(buildings):
        b = [p[0].bounds for p in pieces]
        tx, ty = tile_of((min(x[0] for x in b), min(x[1] for x in b), max(x[2] for x in b), max(x[3] for x in b)))
        for polygon, top, base, survey in pieces:
            outer = _ring(polygon.exterior.coords, tx, ty)
            if outer is None:
                continue
            holes = [r for r in (_ring(i.coords, tx, ty) for i in polygon.interiors) if r]
            tiles[tx, ty].append([number, round((top or 0) * 10), round(base * 10), survey, outer, *holes])
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    for (tx, ty), packed in tiles.items():
        with open(f"{folder}/{tx}_{ty}.json", "w") as f:
            json.dump(packed, f, separators=(",", ":"))
    with open(f"{folder}/index.json", "w") as f:
        json.dump({"surveys": [{"name": s} for s in surveys], "tiles": sorted(f"{x}/{y}" for x, y in tiles)}, f, separators=(",", ":"))
    return len(tiles)
