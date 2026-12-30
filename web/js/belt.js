import { position, lonOf, latOf, COLOR, FLAG, flagged, showTip, hideTip, satTip } from "./data.js";

const M = { l: 58, r: 18, t: 14, b: 42 };
const LIN = 0.1, MAXD = 12; // drift axis: linear to 0.1 deg/day, logarithmic beyond
const symlog = v => Math.sign(v) * Math.log10(1 + Math.abs(v) / LIN) / Math.log10(1 + MAXD / LIN);
const MODES = {
  drift: { label: "Drift rate, °/day (+ eastward, compressed scale)", get: s => s.drift, f: v => (symlog(Math.max(-MAXD, Math.min(MAXD, v))) + 1) / 2, ticks: [-10, -3, -1, -.3, -.1, 0, .1, .3, 1, 3, 10] },
  inc: { label: "Orbit inclination, °", get: s => s.inc, f: (v, m) => v / m, ticks: null },
  lat: { label: "Latitude now, °", get: (s, p) => latOf(p), f: (v, m) => (v / m + 1) / 2, ticks: null },
};

export function createBelt(app) {
  const cv = document.getElementById("belt"), g = cv.getContext("2d"), P = [0, 0, 0];
  let mode = "drift", c = 0, span = 360, W, H, pts = [], hover = null;
  const px = lon => { const d = ((lon - c + 180) % 360 + 360) % 360 - 180; return M.l + (d / span + .5) * (W - M.l - M.r); };
  const py = f => H - M.b - f * (H - M.t - M.b);

  function draw() {
    const db = app.db, dpr = devicePixelRatio || 1;
    W = cv.clientWidth; H = cv.clientHeight;
    if (!W) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const m = MODES[mode], vis = db.sats.filter(app.visible);
    const top = Math.max(16, ...vis.map(s => s.inc)), ymax = Math.ceil(top / 5) * 5;
    let ticks = m.ticks;
    if (!ticks) { const st = ymax > 40 ? 20 : ymax > 20 ? 10 : 5; ticks = []; for (let v = mode === "lat" ? -Math.floor(ymax / st) * st : 0; v <= ymax; v += st) ticks.push(v); }
    g.font = "12px system-ui, sans-serif"; g.lineWidth = 1;
    g.textAlign = "right"; g.textBaseline = "middle";
    for (const v of ticks) {
      const y = Math.round(py(m.f(v, ymax))) + .5;
      g.strokeStyle = v === 0 ? "#40506a" : "#1c2739"; g.beginPath(); g.moveTo(M.l, y); g.lineTo(W - M.r, y); g.stroke();
      g.fillStyle = "#a3b0c4"; g.fillText(v < 0 ? "−" + -v : (mode === "drift" && v > 0 ? "+" : "") + v, M.l - 8, y);
    }
    g.textAlign = "center"; g.textBaseline = "top";
    const steps = [.05, .1, .2, .5, 1, 2, 5, 10, 30, 60], st = steps.find(x => (W - M.l - M.r) * x / span > 62) || 60;
    for (let k = Math.ceil((c - span / 2) / st); k * st <= c + span / 2 + 1e-9; k++) {
      const l = k * st, x = M.l + ((l - c) / span + .5) * (W - M.l - M.r), n = ((l + 180) % 360 + 360) % 360 - 180, t = Math.abs(n);
      g.strokeStyle = "#1c2739"; g.beginPath(); g.moveTo(x, M.t); g.lineTo(x, H - M.b); g.stroke();
      g.fillStyle = "#a3b0c4"; g.fillText(+t.toFixed(2) + "°" + (t < 1e-9 || t > 179.999 ? "" : n < 0 ? "W" : "E"), x, H - M.b + 7);
    }
    g.textAlign = "left"; g.fillText(m.label, M.l + 6, M.t); g.textAlign = "right"; g.fillText("Longitude", W - M.r, H - 16);

    pts = []; g.save(); g.beginPath(); g.rect(M.l - 6, M.t - 6, W - M.l - M.r + 12, H - M.t - M.b + 12); g.clip();
    const r = span < 40 ? 5 : 4;
    for (const s of vis) {
      position(db, s.i, app.time, P);
      if (!(P[0] === P[0])) continue;
      const x = px(lonOf(P)), y = py(m.f(m.get(s, P), ymax));
      if (x < M.l - 8 || x > W - M.r + 8) continue;
      pts.push([x, y, s]);
    }
    for (const [x, y, s] of pts) {
      g.beginPath();
      if (s.control === "uncertain") { g.arc(x, y, r - .8, 0, 7); g.strokeStyle = COLOR.uncertain; g.lineWidth = 1.6; g.stroke(); }
      else {
        if (s.control === "controlled") g.arc(x, y, r, 0, 7);
        else { g.moveTo(x, y - r - 1); g.lineTo(x + r + .6, y + r - .4); g.lineTo(x - r - .6, y + r - .4); g.closePath(); }
        g.fillStyle = COLOR[s.control]; g.globalAlpha = .88; g.fill(); g.globalAlpha = 1;
        g.strokeStyle = "#0d1420"; g.lineWidth = 1; g.stroke();
      }
    }
    for (const [x, y, s] of pts) if (flagged(s)) { g.beginPath(); g.arc(x, y, r + 4, 0, 7); g.strokeStyle = FLAG; g.lineWidth = 1.6; g.stroke(); }
    const sel = pts.find(p => p[2].id === app.selected);
    if (sel) {
      g.beginPath(); g.arc(sel[0], sel[1], r + 7, 0, 7); g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke();
      g.font = "600 13px system-ui, sans-serif"; g.textBaseline = "bottom";
      const right = sel[0] > W - 170; g.textAlign = right ? "right" : "left";
      const tx = sel[0] + (right ? -14 : 14), ty = sel[1] - 8;
      g.lineWidth = 4; g.strokeStyle = "#0d1420"; g.strokeText(sel[2].name, tx, ty); g.fillStyle = "#fff"; g.fillText(sel[2].name, tx, ty);
    }
    g.restore();
  }

  const near = (x, y) => { let b = null, d = 18 * 18; for (const p of pts) { const q = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (q < d) { d = q; b = p; } } return b; };
  const zoom = (k, at = .5) => { const l = c + (at - .5) * span; span = Math.min(360, Math.max(.4, span * k)); c = span === 360 ? 0 : l - (at - .5) * span; draw(); };
  const down = new Map(); let moved = 0, pinch = 0;
  cv.addEventListener("wheel", e => { e.preventDefault(); zoom(Math.exp(e.deltaY * .0015), (e.offsetX - M.l) / (W - M.l - M.r)); }, { passive: false });
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); down.set(e.pointerId, e.offsetX); moved = pinch = 0; });
  cv.addEventListener("pointermove", e => {
    if (down.has(e.pointerId)) {
      const dx = e.offsetX - down.get(e.pointerId); down.set(e.pointerId, e.offsetX);
      if (down.size === 2) { const [a, b] = down.values(), d = Math.max(Math.abs(a - b), 10); if (pinch) zoom(pinch / d, ((a + b) / 2 - M.l) / (W - M.l - M.r)); pinch = d; moved = 9; return; }
      moved += Math.abs(dx); if (span < 360) c -= dx / (W - M.l - M.r) * span; hideTip(); return draw();
    }
    hover = near(e.offsetX, e.offsetY);
    if (hover) { position(app.db, hover[2].i, app.time, P); showTip(e.clientX, e.clientY, ...satTip(hover[2], P)); } else hideTip();
  });
  const up = e => { if (down.delete(e.pointerId) && e.type === "pointerup" && moved < 5) { const p = near(e.offsetX, e.offsetY); hideTip(); app.select(p ? p[2].id : null); } };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.addEventListener("pointerleave", hideTip);
  cv.addEventListener("keydown", e => { const k = { ArrowLeft: -.1, ArrowRight: .1 }[e.key]; if (k && span < 360) { c += k * span; draw(); } else if (e.key === "+" || e.key === "=") zoom(.6); else if (e.key === "-") zoom(1.67); });
  document.getElementById("zin").onclick = () => zoom(.5);
  document.getElementById("zout").onclick = () => zoom(2);
  document.getElementById("zreset").onclick = () => { c = 0; span = 360; draw(); };
  const btns = [...document.querySelectorAll("#ymode button")];
  btns.forEach(b => { b.classList.toggle("on", b.dataset.y === mode); b.onclick = () => { mode = b.dataset.y; btns.forEach(q => q.classList.toggle("on", q === b)); draw(); }; });
  new ResizeObserver(draw).observe(cv);
  return { draw, focus(s) { position(app.db, s.i, app.time, P); c = lonOf(P); span = Math.min(span, 30); draw(); } };
}
