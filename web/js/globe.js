import * as T from "../vendor/three-bundle.js";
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
  g.stroke(); g.beginPath();
  for (const f of land.features || [land]) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) { ring.forEach(([a, b], i) => i ? g.lineTo(X(a), Y(b)) : g.moveTo(X(a), Y(b))); g.closePath(); }
  }
  g.fillStyle = "#5d7f6b"; g.fill("evenodd");
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}

// Low-precision direction to the Sun in Earth-fixed axes (about 0.5 deg)
function sun(ms) {
  const d = ms / 864e5 + 2440587.5 - 2451545, r = Math.PI / 180, q = (280.46 + .9856474 * d) * r, m = (357.528 + .9856003 * d) * r;
  const l = q + (1.915 * Math.sin(m) + .02 * Math.sin(2 * m)) * r, e = 23.439 * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l)), lon = ra - (280.46061837 + 360.98564736629 * d) % 360 * r;
  return [Math.cos(dec) * Math.cos(lon), Math.sin(dec), -Math.cos(dec) * Math.sin(lon)];
}

export async function createGlobe(app) {
  const box = document.getElementById("globe"), db = app.db, P = [0, 0, 0];
  const ren = new T.WebGLRenderer({ antialias: true, alpha: true }); ren.setPixelRatio(Math.min(devicePixelRatio, 2)); box.append(ren.domElement);
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(40, 1, .05, 200), ctl = new T.OrbitControls(cam, ren.domElement);
  ctl.enableDamping = true; ctl.minDistance = 1.5; ctl.maxDistance = 45; ctl.enablePan = false;
  const light = new T.DirectionalLight(0xffffff, 2.6); scene.add(light, new T.AmbientLight(0xffffff, 1.7));
  scene.add(new T.Mesh(new T.SphereGeometry(1, 96, 64), new T.MeshLambertMaterial({ map: await earthTexture() })));
  const ring = new Float32Array(361 * 3); for (let i = 0; i <= 360; i++) put([42164.17 * Math.cos(i * Math.PI / 180), 42164.17 * Math.sin(i * Math.PI / 180), 0], ring, i * 3);
  const geo = a => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(a, 3)); return g; };
  scene.add(new T.Line(geo(ring), new T.LineBasicMaterial({ color: 0x3a4a63 })));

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

  function resize() { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; ren.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 62 : 40; cam.updateProjectionMatrix(); }
  new ResizeObserver(resize).observe(box); resize(); cam.position.set(9.5, 6.5, -11.3);

  function draw() {
    for (const s of db.sats) { position(db, s.i, app.time, P); const bad = P[0] !== P[0] || !app.visible(s); kind[s.i] = bad ? -1 : s.id === app.selected ? 2 : flagged(s) ? 1 : 0; put(bad ? [0, 0, 0] : P, xyz, s.i * 3); }
    g.attributes.position.needsUpdate = g.attributes.kind.needsUpdate = true;
    if (trailFor !== app.selected) {
      trailFor = app.selected; const s = db.byId.get(trailFor); trail.visible = !!s;
      if (s) { for (let i = 0; i < 289; i++) put(position(db, s.i, db.start + i * 9e5, P), trailA, i * 3); trail.geometry.attributes.position.needsUpdate = true; }
    }
    light.position.set(...sun(app.time)); ctl.update(); ren.render(scene, cam);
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
