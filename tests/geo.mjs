// Land outlines close properly; Sun and Moon agree with PyEphem 4.2.1 (tests/sky_reference.json:
// time, Sun lon/lat, Moon lon/lat in Earth-fixed degrees, Moon distance in Earth radii).
import { readFileSync } from "node:fs";
import { unwrap, sun, moon } from "../web/js/geo.js";
import { feature } from "../web/vendor/three-bundle.js";
const read = f => JSON.parse(readFileSync(new URL(f, import.meta.url)));
let bad = 0; const check = (ok, text) => { console.log(ok ? "ok  " : "FAIL", text); if (!ok) bad++; };

const topo = read("../web/vendor/land-110m.json"), land = feature(topo, topo.objects.land);
const rings = land.features.flatMap(f => f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat());
let jump = 0, open = 0, polar = 0;
for (const r of rings) {
  const u = unwrap(r); if (u.length > r.length) polar++;
  u.forEach((p, i) => { const q = u[(i + 1) % u.length]; if (Math.abs(p[1]) < 90 && Math.abs(q[1]) < 90) { const d = Math.abs(p[0] - q[0]); if (i + 1 < u.length) jump = Math.max(jump, d); else open = Math.max(open, d); } });
}
check(jump < 180 && open < 1e-6, `${rings.length} outlines: largest step ${jump.toFixed(1)} deg, largest gap ${open.toFixed(3)} deg`);
check(polar === 1, `${polar} outline closed at a pole (Antarctica)`);

const angle = (v, lon, lat) => { const R = Math.PI / 180, n = Math.hypot(...v), c = Math.cos(lat * R);
  return Math.acos(Math.min(1, (v[0] * c * Math.cos(lon * R) + v[1] * c * Math.sin(lon * R) + v[2] * Math.sin(lat * R)) / n)) / R; };
let s = 0, m = 0, d = 0;
for (const [t, a, b, c, e, r] of read("sky_reference.json")) { s = Math.max(s, angle(sun(t), a, b)); m = Math.max(m, angle(moon(t), c, e)); d = Math.max(d, Math.abs(Math.hypot(...moon(t)) - r)); }
check(s < .05, `Sun direction: worst ${s.toFixed(3)} deg`);
check(m < .5, `Moon direction: worst ${m.toFixed(3)} deg`);
check(d < .5, `Moon distance: worst ${d.toFixed(2)} Earth radii`);
process.exit(bad ? 1 : 0);
