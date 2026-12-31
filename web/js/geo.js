// Geometry with no dependencies: land outlines, sidereal time, low-precision Sun and Moon.
const R = Math.PI / 180, sin = d => Math.sin(d * R), cos = d => Math.cos(d * R);

// Make a ring's longitudes continuous. The source joins outlines across 180 deg, so neighbouring points can
// differ by 360 there. A ring that goes right round the Earth (Antarctica) is closed along the nearer pole.
export function unwrap(ring) {
  const out = []; let last = null;
  for (const [lon, lat] of ring) { last = last === null ? lon : last + ((lon - last + 180) % 360 + 360) % 360 - 180; out.push([last, lat]); }
  if (Math.abs(out.at(-1)[0] - out[0][0]) > 180) {
    const pole = out.reduce((s, p) => s + p[1], 0) < 0 ? -90 : 90;
    out.push([out.at(-1)[0], pole], [out[0][0], pole]);
  }
  return out;
}

const days = ms => ms / 864e5 - 10957.5; // since J2000
export const gmst = ms => (280.46061837 + 360.98564736629 * days(ms)) % 360; // degrees

// Ecliptic longitude, latitude (deg) and distance -> Earth-fixed x, y, z
function fixed(ms, lon, lat, r) {
  const e = 23.439 - 3.56e-7 * days(ms), x = cos(lat) * cos(lon), a = cos(lat) * sin(lon), b = sin(lat);
  const y = cos(e) * a - sin(e) * b, z = sin(e) * a + cos(e) * b, g = gmst(ms);
  return [r * (x * cos(g) + y * sin(g)), r * (y * cos(g) - x * sin(g)), r * z];
}
// Astronomical Almanac low-precision series. Sun: unit vector. Moon: Earth radii.
export function sun(ms) {
  const d = days(ms), m = 357.528 + .9856003 * d;
  return fixed(ms, 280.46 + .9856474 * d + 1.915 * sin(m) + .02 * sin(2 * m), 0, 1);
}
export function moon(ms) {
  const t = days(ms) / 36525;
  const lon = 218.32 + 481267.881 * t + 6.29 * sin(135 + 477198.87 * t) - 1.27 * sin(259.3 - 413335.36 * t) + .66 * sin(235.7 + 890534.22 * t)
    + .21 * sin(269.9 + 954397.74 * t) - .19 * sin(357.5 + 35999.05 * t) - .11 * sin(186.5 + 966404.03 * t);
  const lat = 5.13 * sin(93.3 + 483202.02 * t) + .28 * sin(228.2 + 960400.89 * t) - .28 * sin(318.3 + 6003.15 * t) - .17 * sin(217.6 - 407332.21 * t);
  const par = .9508 + .0518 * cos(135 + 477198.87 * t) + .0095 * cos(259.3 - 413335.36 * t) + .0078 * cos(235.7 + 890534.22 * t) + .0028 * cos(269.9 + 954397.74 * t);
  return fixed(ms, lon, lat, 1 / sin(par));
}
