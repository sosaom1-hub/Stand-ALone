"""Build frontend/src/lib/th-geo.ts from Natural Earth (public domain): Thailand outline + province centroids.

Usage (one-time; the data is not kept in the repo):
  download ne_50m_admin_0_countries.geojson and ne_10m_admin_1_states_provinces.geojson (v5.1.2,
  github.com/nvkelso/natural-earth-vector, folder geojson) into DIR as admin0_50m.geojson / admin1_10m.geojson, then
  python3 -I scripts/gen-th-geo.py DIR frontend/src/lib/th-geo.ts
"""
import json, math, sys

data_dir, out = sys.argv[1], sys.argv[2]
LON0, LAT1, K = 97.3, 20.5, 100.0
CX = math.cos(math.radians(13.0))
proj = lambda lon, lat: (round((lon - LON0) * CX * K, 1), round((LAT1 - lat) * K, 1))

def dp(pts, tol):
    if len(pts) < 3: return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1; n = math.hypot(dx, dy) or 1e-12
    i, dmax = 0, 0.0
    for k in range(1, len(pts) - 1):
        d = abs(dy * pts[k][0] - dx * pts[k][1] + x2 * y1 - y2 * x1) / n
        if d > dmax: i, dmax = k, d
    if dmax <= tol: return [pts[0], pts[-1]]
    return dp(pts[:i + 1], tol)[:-1] + dp(pts[i:], tol)

def area(r): return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2

a0 = json.load(open(f"{data_dir}/admin0_50m.geojson"))
th = next(f for f in a0["features"] if f["properties"]["ADM0_A3"] == "THA")
g = th["geometry"]; polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
paths = []
for poly in polys:
    ring = poly[0]
    if area(ring) < 0.01: continue  # tiny islands
    m = len(ring) // 2  # a closed ring starts where it ends: simplify its two halves
    s = dp(ring[:m + 1], 0.03)[:-1] + dp(ring[m:], 0.03)
    pts = [proj(lon, lat) for lon, lat in s]
    paths.append("M" + "L".join(f"{x:g} {y:g}" for x, y in pts) + "Z")
d = "".join(paths)

a1 = json.load(open(f"{data_dir}/admin1_10m.geojson"))
cent = {}
for f in a1["features"]:
    p = f["properties"]
    if p.get("adm0_a3") != "THA": continue
    code = (p.get("iso_3166_2") or "").replace("TH-", "")
    if len(code) == 2 and code.isdigit():
        cent[code] = (round(p["latitude"], 2), round(p["longitude"], 2))
W, H = proj(105.7, 5.6)
lines = [
    "/**",
    " * Thailand for the sites map (SPEC §38.5, ST.2) - generated once, do not edit by hand.",
    " * Source: Natural Earth 1:50m admin-0 (outline) and 1:10m admin-1 (province centroids), v5.1.2, public domain",
    " * (naturalearthdata.com). Outline simplified (Douglas-Peucker 0.03°), projected equirectangular at 13°N.",
    " */",
    f"export const LON0 = {LON0}, LAT1 = {LAT1}, SCALE = {K}, COS = Math.cos((13 * Math.PI) / 180);",
    f"export const VIEW = {{ w: {W}, h: {H} }};",
    "/** map coordinates (the outline's) of a point */",
    "export const project = (lat: number, lon: number): [number, number] => [(lon - LON0) * COS * SCALE, (LAT1 - lat) * SCALE];",
    f'export const OUTLINE = "{d}";',
    "/** lat/lon of each province's middle, by its 2-digit code (กรมการปกครอง) */",
    "export const CENTROIDS: Readonly<Record<string, readonly [number, number]>> = {",
]
items = [f'"{c}": [{la}, {lo}]' for c, (la, lo) in sorted(cent.items())]
for k in range(0, len(items), 6): lines.append("  " + ", ".join(items[k:k + 6]) + ",")
lines.append("};")
open(out, "w").write("\n".join(lines) + "\n")
print(len(cent), "provinces,", len(paths), "rings,", len(d), "chars of path", W, H)
