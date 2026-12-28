"""
Downloads the City of Melbourne survey, keeping only what build_heights.py needs.

python3 pipeline/fetch_surveys.py <folder>
"""
import gzip, json, os, sys, urllib.request

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
URL = "https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/2023-building-footprints/exports/geojson"
KEEP = ("structure_id", "footprint_type", "footprint_max_elevation", "footprint_min_elevation", "structure_max_elevation",
        "structure_min_elevation", "footprint_extrusion", "structure_extrusion", "date_captured")
request = urllib.request.Request(URL, headers={"User-Agent": "parti-height-survey-download"})
with urllib.request.urlopen(request, timeout=300) as r:
    features = json.loads(r.read())["features"]


def rounded(c):
    return [rounded(x) for x in c] if isinstance(c[0], list) else [round(c[0], 7), round(c[1], 7)]


rows = [{"g": {"type": f["geometry"]["type"], "coordinates": rounded(f["geometry"]["coordinates"])} if f["geometry"] else None,
         **{k: f["properties"].get(k) for k in KEEP}} for f in features]
with gzip.open(f"{OUT}/melbourne.json.gz", "wt") as f:
    json.dump(rows, f, separators=(",", ":"))
print(len(rows))
