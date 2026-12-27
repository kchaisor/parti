"""
Makes public/heights from the City of Melbourne's building survey.

python3 pipeline/build_heights.py melbourne.json.gz overture.parquet public/heights

melbourne.json.gz comes from fetch_surveys.py. overture.parquet holds Overture Maps buildings for the same area. Their
outlines, which are OpenStreetMap's and Microsoft's, fill in what the survey has no building for, with no height unless
OpenStreetMap has one. Microsoft's estimated heights are left out.
"""
import collections, gzip, json, math, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely.geometry import shape
from height_tiles import pack, tile_of

SURVEY = "City of Melbourne 2018 to 2023"
BUILDINGS = {"Structure", "Toilet", "Public Toilet"}
LEAST_M2 = 4
# Storeys to metres as the basemap does it, so a building is no taller here than one street over.
STOREY_M = 3.66
M2_PER_DEG2 = 111_195**2 * math.cos(math.radians(37.81))


def parts(geometry):
    geometry = shapely.make_valid(geometry)
    return [g for g in getattr(geometry, "geoms", [geometry]) if g.geom_type == "Polygon" and g.area * M2_PER_DEG2 > LEAST_M2]


def main(survey_file, overture_file, folder):
    structures, everything = collections.defaultdict(list), []
    for r in json.load(gzip.open(survey_file)):
        for g in parts(shape(r["g"])) if r["g"] else []:
            everything.append(g)
            top = r["footprint_max_elevation"] - r["structure_min_elevation"]
            base = r["footprint_min_elevation"] - r["structure_min_elevation"]
            if r["footprint_type"] in BUILDINGS and top - base > 0:
                structures[r["structure_id"]].append((g, top, base, 0))
    surveyed = list(structures.values())
    covered = set()
    for pieces in surveyed:
        covered.add(tile_of(shapely.total_bounds([p[0] for p in pieces])))

    tree, fill, with_height = shapely.STRtree(everything), [], 0
    table = pq.read_table(overture_file)
    outlines = shapely.from_wkb(table["geometry"].to_numpy(zero_copy_only=False))
    for outline, sources, height, floors in zip(outlines, *(table[c].to_pylist() for c in ("sources", "height", "num_floors"))):
        if tile_of(outline.bounds) not in covered:
            continue
        whole = shapely.make_valid(outline)
        near = tree.query(whole, predicate="intersects")
        if len(near) and shapely.union_all([everything[i] for i in near]).intersection(whole).area > 0.3 * whole.area:
            continue
        guessed = any("Microsoft" in s["dataset"] for s in sources if s["property"].endswith("height")) or "Microsoft" in sources[0]["dataset"]
        known = height if height and not guessed else floors * STOREY_M if floors else None
        with_height += known is not None
        pieces = [(g, known, 0, -1) for g in parts(outline)]
        if pieces:
            fill.append(pieces)
    tiles = pack(surveyed + fill, [SURVEY], folder)
    print(f"{len(surveyed)} surveyed buildings, {len(fill)} others ({with_height} with a height), {tiles} tiles")


main(*sys.argv[1:])
