Vendored so the page needs no CDN and no build step.

- `three-bundle.js`: three.js 0.188.0 (MIT) with OrbitControls, and topojson-client (ISC),
  bundled and minified with esbuild. Exports are the names imported in `js/globe.js`.
- `land-110m.json`: world-atlas 2.0.2 (ISC), from Natural Earth (public domain).
- `stars.json`: the 5,044 stars of `stars.6.json` in d3-celestial 0.7.35 (BSD-3-Clause, see `stars.LICENSE`),
  brightest first, as a flat list of right ascension, declination (J2000, degrees), magnitude, B-V colour.
