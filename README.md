# Parti

Parti is a web app for early massing on Victorian lots. An architect picks a parcel on a map, later sketches a building outline on the ground of the lot, gets a fast 3D massing, and exports it to Rhino. Web only.

## Status

Slices 1–3, App polish 1 and Drafts A and B (sketch, confirm and mass, edge push/pull) are merged. Rhino export is parked. See SPEC.md for the current checklist.

## Run

```
npm install
npm run dev
```

The app is built with base `/parti/` so it matches GitHub Pages at https://kchaisor.github.io/parti/. Local dev is at http://127.0.0.1:5173/parti/.

## Test, typecheck, build

```
npm test
npm run typecheck
npm run build
```

## Data sources

- Vicmap Property parcels: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Property/FeatureServer/0
- Vicmap Address: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Address/FeatureServer/0
- Vicmap Planning zones: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/3
- Vicmap Planning overlays: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/2
- Basemap: OpenFreeMap liberty style, https://tiles.openfreemap.org/styles/liberty

## Attribution

Contains Vicmap data © State of Victoria, CC BY 4.0.

Basemap © OpenStreetMap contributors via OpenFreeMap / OpenMapTiles.
