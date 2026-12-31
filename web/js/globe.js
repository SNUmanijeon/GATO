import * as T from "../vendor/three-bundle.js";
import { unwrap, gmst, sun, moon } from "./geo.js";
import { position, COLOR, FLAG, flagged, showTip, hideTip, satTip } from "./data.js";

const K = 1 / 6378.137; // scene unit = Earth radius. Earth-fixed axes: (x, y, z) -> (x, z, -y)
const put = (p, a, o) => { a[o] = p[0] * K; a[o + 1] = p[2] * K; a[o + 2] = -p[1] * K; };

async function earthTexture() {
  const topo = await (await fetch("vendor/land-110m.json")).json(), land = T.feature(topo, topo.objects.land);
  const c = document.createElement("canvas"); c.width = 2048; c.height = 1024;
  const g = c.getContext("2d"), X = l => (l + 180) / 360 * 2048, Y = l => (90 - l) / 180 * 1024;
  g.fillStyle = "#17304f"; g.fillRect(0, 0, 2048, 1024);
  g.strokeStyle = "#22426a"; g.lineWidth = 1; g.beginPath();
  for (let l = -180; l <= 180; l += 30) { g.moveTo(X(l), 0); g.lineTo(X(l), 1024); }
  for (let l = -60; l <= 60; l += 30) { g.moveTo(0, Y(l)); g.lineTo(2048, Y(l)); }
  g.stroke(); g.fillStyle = "#5d7f6b";
  for (const f of land.features || [land]) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    // Outlines may run past the map's edge, so each polygon is drawn three times, 360 deg apart.
    for (const poly of polys) {
      g.beginPath();
      for (const ring of poly.map(unwrap)) for (const o of [-360, 0, 360]) { ring.forEach(([a, b], i) => i ? g.lineTo(X(a + o), Y(b)) : g.moveTo(X(a + o), Y(b))); g.closePath(); }
      g.fill("evenodd");
    }
  }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}

// Sun, Moon, stars and an equatorial grid, all in the Earth-fixed frame like the satellites.
// The Moon has its true distance and size, but is never drawn smaller than MIN_MOON_PX in radius. Sun and stars sit on a far sphere centred on the camera.
const MIN_MOON_PX = 5, FAR = 900, scenic = (p, k = 1) => new T.Vector3(p[0] * k, p[2] * k, -p[1] * k);
const skyDot = (attrs, frag) => new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { px: { value: 1 }, disc: { value: 4 } }, vertexShader: attrs, fragmentShader: frag });

async function starField() {
  const d = await (await fetch("vendor/stars.json")).json(), n = d.length / 4, xyz = new Float32Array(n * 3), tint = new Float32Array(n * 3), mag = new Float32Array(n), R = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const [ra, dec, m, bv] = d.slice(i * 4, i * 4 + 4), c = Math.cos(dec * R), w = Math.min(Math.max((bv + .2) / 1.8, 0), 1); // B-V colour: 0 blue, 1 orange
    xyz.set([FAR * c * Math.cos(ra * R), FAR * Math.sin(dec * R), -FAR * c * Math.sin(ra * R)], i * 3); tint.set([.72 + .28 * Math.min(1, w * 2), .84 + .1 * Math.sin(w * Math.PI) - .1 * w, 1 - .42 * w], i * 3); mag[i] = m;
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(xyz, 3)); g.setAttribute("tint", new T.BufferAttribute(tint, 3)); g.setAttribute("mag", new T.BufferAttribute(mag, 1));
  return new T.Points(g, skyDot(`attribute vec3 tint; attribute float mag; varying vec4 c; uniform float px;
    void main() { float b = clamp((6.5 - mag) / 7., 0., 1.); c = vec4(tint, .4 + .6 * b); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = px * (1.7 + 4.2 * b * b); }`,
  `varying vec4 c; void main() { float r = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(c.rgb, c.a * (1. - smoothstep(.55, 1., r))); }`));
}

const GRID_KM = [10000, 20000, 30000, 40000, 50000], edge = (6378.137 + 50000) * K, GEO = 42164.17 * K; // rings by altitude
function equatorGrid() {
  const a = [], at = (r, d) => [r * Math.cos(d * Math.PI / 180), 0, -r * Math.sin(d * Math.PI / 180)];
  for (const h of GRID_KM) { const r = (6378.137 + h) * K; for (let d = 0; d < 360; d += 2) a.push(...at(r, d), ...at(r, d + 2)); }
  for (let d = 0; d < 360; d += 10) a.push(...at(d % 30 ? GEO - .12 : 1, d), ...at(d % 30 ? GEO + .12 : edge, d));
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(a), 3));
  const m = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x5f7ea8, transparent: true, opacity: .38, depthWrite: false })); m.renderOrder = -1; return m;
}

export async function createGlobe(app) {
  const box = document.getElementById("globe"), db = app.db, P = [0, 0, 0];
  const ren = new T.WebGLRenderer({ antialias: true, alpha: true }); ren.setPixelRatio(Math.min(devicePixelRatio, 2)); box.append(ren.domElement);
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(40, 1, .1, 2000), ctl = new T.OrbitControls(cam, ren.domElement);
  ctl.enableDamping = true; ctl.minDistance = 1.5; ctl.maxDistance = 45; ctl.enablePan = false;
  const light = new T.DirectionalLight(0xffffff, 2.6); scene.add(light, new T.AmbientLight(0xffffff, 1.7));
  scene.add(new T.Mesh(new T.SphereGeometry(1, 96, 64), new T.MeshLambertMaterial({ map: await earthTexture() })));
  const ring = new Float32Array(361 * 3); for (let i = 0; i <= 360; i++) put([42164.17 * Math.cos(i * Math.PI / 180), 42164.17 * Math.sin(i * Math.PI / 180), 0], ring, i * 3);
  const geo = a => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(a, 3)); return g; };
  scene.add(new T.Line(geo(ring), new T.LineBasicMaterial({ color: 0x6f8db5 })));

  const n = db.sats.length, xyz = new Float32Array(n * 3), col = new Float32Array(n * 3), kind = new Float32Array(n), shape = new Float32Array(n), g = geo(xyz);
  g.setAttribute("tint", new T.BufferAttribute(col, 3)); g.setAttribute("kind", new T.BufferAttribute(kind, 1)); g.setAttribute("shape", new T.BufferAttribute(shape, 1));
  db.sats.forEach((s, i) => { const c = new T.Color(COLOR[s.control]).convertLinearToSRGB(); col.set([c.r, c.g, c.b], i * 3); shape[i] = s.control === "controlled" ? 0 : s.control === "uncontrolled" ? 1 : 2; });
  const flag = new T.Color(FLAG).convertLinearToSRGB(), dpr = ren.getPixelRatio();
  const pts = new T.Points(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { px: { value: dpr }, flag: { value: flag } },
    vertexShader: `attribute vec3 tint; attribute float kind, shape; varying vec3 c; varying float k, sh, size; uniform float px;
      void main() { c = tint; k = kind; sh = shape; size = kind > 1.5 ? 22. : kind > .5 ? 19. : 11.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = kind < 0. ? 0. : px * size; }`,
    // circle = controlled, triangle = uncontrolled, hollow ring = uncertain; outer ring = flagged or selected
    fragmentShader: `varying vec3 c; varying float k, sh, size; uniform vec3 flag;
      void main() { vec2 p = (gl_PointCoord - .5) * size; float r = length(p);
        float d = sh < .5 ? r - 3.6 : sh < 1.5 ? max(p.y - 3., .866 * abs(p.x) - .5 * p.y - 2.4) : abs(r - 3.) - .9;
        float m = 1. - smoothstep(-.5, .5, d), w = k > 1.5 ? 9.2 : 7.6;
        float ring = k > .5 ? 1. - smoothstep(.4, 1.2, abs(r - w)) : 0., a = max(m, ring);
        if (a < .02) discard; gl_FragColor = vec4(m > ring ? c : k > 1.5 ? vec3(1.) : flag, a); }` }));
  pts.frustumCulled = false; scene.add(pts);
  const trailA = new Float32Array(289 * 3), trail = new T.Line(geo(trailA), new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .75 })); trail.frustumCulled = false; trail.visible = false; scene.add(trail);
  let trailFor = null;

  const grid = equatorGrid(), sky = new T.Scene(); scene.add(grid, sky);
  const moonBall = new T.Mesh(new T.SphereGeometry(1737.4 * K, 32, 16), new T.MeshLambertMaterial({ color: 0xc9ccd2 })); scene.add(moonBall);
  const sunDot = new T.Points(geo(new Float32Array(3)), skyDot(`uniform float px, disc; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = px * disc * 12.; }`,
    `void main() { float r = length(gl_PointCoord - .5) * 12.; float core = 1. - smoothstep(.85, 1.1, r), glow = .5 * pow(max(0., 1. - r / 6.), 2.5); gl_FragColor = vec4(mix(vec3(1., .82, .45), vec3(1., .97, .86), core), max(core, glow)); }`));
  sunDot.frustumCulled = false; sunDot.renderOrder = -2; sky.add(sunDot); sunDot.material.uniforms.px.value = dpr;
  let stars = null;
  starField().then(s => { stars = s; s.material.uniforms.px.value = dpr; s.renderOrder = -3; s.frustumCulled = false; sky.add(s); }, e => console.error("Stars not loaded:", e));

  // Labels are page text placed over the canvas
  const labels = [], label = (text, cls, pos) => { const e = document.createElement("span"); e.className = `lab ${cls}`; e.textContent = text; box.append(e); labels.push({ e, pos, cls }); return pos; };
  const flat = (r, d) => new T.Vector3(r * Math.cos(d * Math.PI / 180), 0, -r * Math.sin(d * Math.PI / 180));
  // Earlier labels win where two would overlap
  const sunAt = label("Sun", "body", new T.Vector3()), moonAt = label("Moon", "body", new T.Vector3());
  for (let d = -150; d <= 180; d += 30) label(d === 0 || d === 180 ? `${d}°` : `${Math.abs(d)}° ${d < 0 ? "W" : "E"}`, "grid", flat(edge + .35, d));
  for (const h of GRID_KM) if (h !== 40000) label(`${h.toLocaleString("en")} km`, "grid alt", flat((6378.137 + h) * K, 15));
  label("GEO 35,786 km", "grid alt", flat(GEO, 15));
  const w = new T.Vector3(), ray = new T.Vector3();
  const behindEarth = p => { ray.copy(p).sub(cam.position); const L = ray.length(); ray.divideScalar(L); const t = -cam.position.dot(ray); return t > 0 && t < L && cam.position.lengthSq() - t * t < 1; };
  function placeLabels() {
    const W = box.clientWidth, H = box.clientHeight;
    const taken = [];
    for (const { e, pos, cls } of labels) {
      w.copy(pos).project(cam);
      const on = w.z < 1 && Math.abs(w.x) < 1.05 && Math.abs(w.y) < 1.05 && (cls === "body" || grid.visible) && !behindEarth(pos);
      const x = (w.x + 1) / 2 * W, y = (1 - w.y) / 2 * H, clear = on && !taken.some(q => Math.abs(q[0] - x) < 62 && Math.abs(q[1] - y) < 13);
      e.hidden = !clear; if (clear) { taken.push([x, y]); e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; }
    }
  }
  const gridBox = document.getElementById("sky-grid"), starBox = document.getElementById("sky-stars");
  // Stand on the far side of the Earth, a little above the line, so the body appears over the Earth
  const face = p => { const L = cam.position.length(), d = p.normalize(), lat = Math.min(1.45, Math.asin(-d.y) + .3), lon = Math.atan2(-d.z, -d.x); cam.position.set(L * Math.cos(lat) * Math.cos(lon), L * Math.sin(lat), L * Math.cos(lat) * Math.sin(lon)); };
  document.getElementById("face-sun").onclick = () => face(scenic(sun(app.time)));
  document.getElementById("face-moon").onclick = () => face(scenic(moon(app.time)));

  function resize() { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; ren.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 62 : 40; cam.updateProjectionMatrix(); }
  new ResizeObserver(resize).observe(box); resize(); cam.position.set(9.5, 6.5, -11.3);

  function draw() {
    for (const s of db.sats) { position(db, s.i, app.time, P); const bad = P[0] !== P[0] || !app.visible(s); kind[s.i] = bad ? -1 : s.id === app.selected ? 2 : flagged(s) ? 1 : 0; put(bad ? [0, 0, 0] : P, xyz, s.i * 3); }
    g.attributes.position.needsUpdate = g.attributes.kind.needsUpdate = true;
    if (trailFor !== app.selected) {
      trailFor = app.selected; const s = db.byId.get(trailFor); trail.visible = !!s;
      if (s) { for (let i = 0; i < 289; i++) put(position(db, s.i, db.start + i * 9e5, P), trailA, i * 3); trail.geometry.attributes.position.needsUpdate = true; }
    }
    ctl.update(); cam.updateMatrixWorld();
    const toSun = scenic(sun(app.time)); light.position.copy(toSun); moonBall.position.copy(scenic(moon(app.time))); moonAt.copy(moonBall.position);
    moonBall.scale.setScalar(Math.max(1, MIN_MOON_PX * 2 * Math.tan(cam.fov * Math.PI / 360) * moonAt.distanceTo(cam.position) / box.clientHeight / (1737.4 * K)));
    sky.position.copy(cam.position); sunDot.position.copy(toSun).multiplyScalar(FAR); sunAt.copy(sunDot.position).add(cam.position);
    sunDot.material.uniforms.disc.value = Math.max(4, Math.tan(.267 * Math.PI / 180) / Math.tan(cam.fov * Math.PI / 360) * box.clientHeight / 2);
    if (stars) { stars.rotation.y = -gmst(app.time) * Math.PI / 180; stars.visible = starBox.checked; }
    grid.visible = gridBox.checked; ren.render(scene, cam); placeLabels();
  }
  const v = new T.Vector3();
  function near(e) {
    const r = ren.domElement.getBoundingClientRect(); let b = null, best = 16 * 16;
    for (const s of db.sats) {
      if (kind[s.i] < 0) continue; v.fromArray(xyz, s.i * 3);
      const o = cam.position, d = v.clone().sub(o), L = d.length(); d.divideScalar(L); // hidden behind Earth?
      const tc = -o.dot(d); if (tc > 0 && tc < L && o.lengthSq() - tc * tc < 1) continue;
      v.project(cam); if (v.z > 1) continue;
      const q = ((v.x + 1) / 2 * r.width + r.left - e.clientX) ** 2 + ((1 - v.y) / 2 * r.height + r.top - e.clientY) ** 2; if (q < best) { best = q; b = s; }
    }
    return b;
  }
  let sx, sy; const c = ren.domElement;
  c.addEventListener("pointerdown", e => { sx = e.clientX; sy = e.clientY; hideTip(); });
  c.addEventListener("pointerup", e => { if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) { const s = near(e); app.select(s ? s.id : null); } });
  c.addEventListener("pointermove", e => { if (e.buttons) return; const s = near(e); s ? showTip(e.clientX, e.clientY, ...satTip(s, position(db, s.i, app.time, P))) : hideTip(); });
  c.addEventListener("pointerleave", hideTip);
  return { draw, focus(s) { position(db, s.i, app.time, P); const a = [0, 0, 0]; put(P, a, 0); const L = cam.position.length(); cam.position.set(a[0], a[1], a[2]).normalize().multiplyScalar(L); cam.position.y += L * .3; } };
}
