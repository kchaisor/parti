# Parti

Parti is a web app for early massing on Victorian lots. An architect picks a parcel on a map, later sketches a building outline on the ground of the lot, gets a fast 3D massing, and exports it to Rhino. Web only.

## Status

Slice 1 is built: full-screen map, Vicmap Address search, hoverable Vicmap Property parcels, click to zoom and tilt, and Vicmap Planning zone and overlay codes on click. Drawing, setbacks, massing and Rhino export are later slices. See SPEC.md.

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
