// Satellite details and the pair view.
import { el, svg, mark, position, CLASS, CONTROL, flagged, fmtLon, signed, fmtTime, fmtDate, showTip, hideTip, COLOR } from "./data.js";

const STATUS = { "+": "Operational", P: "Partially operational", B: "Backup", S: "Spare", X: "Extended mission", "-": "Not operational", D: "Decayed", "?": "Unknown" };
const VERDICT = { consistent: "Matches declared status", mismatch: "Differs from declared status", possible_mismatch: "May differ from declared status", not_assessed: "Not assessed" };
export const pairOf = (db, a, b) => db.pairs.find(p => (p.a === a && p.b === b) || (p.a === b && p.b === a));

export function satPanel(app, s) {
  const db = app.db, hist = el("div", {}, el("p", { class: "sub" }, "Loading history…"));
  const near = db.pairs.filter(p => p.a === s.id || p.b === s.id);
  fetch(`data/history/${s.id}.json`).then(r => r.ok ? r.json() : Promise.reject()).then(h => hist.replaceChildren(...history(h)))
    .catch(() => hist.replaceChildren(el("p", { class: "sub" }, "No history stored yet.")));
  return [
    el("button", { class: "close", "aria-label": "Close details", onclick: () => app.select(null) }, "✕"),
    el("h2", {}, s.name),
    el("p", { class: "sub" }, `Catalogue ${s.id}`, s.owner ? ` · ${s.owner}` : "", s.launch ? ` · launched ${s.launch}` : ""),
    el("div", { class: "versus" },
      el("div", {}, el("small", {}, "Declared (SATCAT)"), el("b", {}, STATUS[s.satcat] || "No status given"), s.gcat ? el("small", {}, `GCAT activity code: ${s.gcat}`) : ""),
      el("div", {}, el("small", {}, "Observed orbit"), el("b", {}, mark(s.control), CLASS[s.cls]), el("small", {}, CONTROL[s.control]))),
    el("p", { class: "verdict" }, flagged(s) ? mark(s.control, true) : "", el("b", {}, VERDICT[s.verdict] + ". "), s.note + "."),
    el("p", {}, s.why + "."),
    s.basis === "provisional" ? el("p", { class: "sub" }, "Provisional: judged from recent element sets only. At least 30 days of history are needed for a firm result.") : "",
    el("dl", {},
      ...[["Mean longitude", fmtLon(s.lon)], ["Drift", `${signed(s.drift, 3)}°/day`], ["Inclination", `${s.inc.toFixed(2)}°`], ["Eccentricity", s.ecc.toFixed(5)],
        ["Mean altitude vs GEO", `${signed(s.alt, 0)} km`], ["Orbit epoch", fmtTime(s.epoch + (s.epoch.endsWith("Z") || s.epoch.includes("+") ? "" : "Z"))]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    el("p", {}, el("button", { class: "act", onclick: () => app.focus(s) }, "Centre view here")),
    el("h3", {}, "History"), hist,
    el("h3", {}, "Neighbours in the next 72 h"),
    near.length ? el("table", {}, near.map(p => { const o = db.byId.get(p.a === s.id ? p.b : p.a); return el("tr", {}, el("td", {}, el("button", { class: "link", onclick: () => app.pair(s.id, o.id) }, o.name)), el("td", {}, dist(p))); }))
      : el("p", { class: "sub" }, "None within 100 km in the public catalogue. Some satellites are not listed there."),
    el("p", { class: "sub" }, "Station-keeping shows that orbit control works. It does not show that the payload works."),
  ];
}
export const dist = p => p.min_km == null ? "under 10 km, not resolved" : `${p.min_km} km`;

function history(h) {
  const t0 = Date.parse(h.t0), out = [];
  for (const [key, title, fmt] of [["lon", "Longitude", v => fmtLon(v)], ["drift", "Drift, °/day", v => signed(v, 3)], ["inc", "Inclination, °", v => v.toFixed(2)]]) out.push(chart(h, key, title, fmt, t0));
  out.push(el("p", { class: "sub" }, h.man.length ? `${h.man.length} manoeuvre(s) detected, marked by ticks below each chart. Small electric-propulsion burns are often missed.` : "No manoeuvre detected. Small electric-propulsion burns are often missed."));
  return out;
}
function chart(h, key, title, fmt, t0) {
  const W = 350, H = 104, L = 58, R = 6, T = 20, B = 18, x = h.t, y = h[key];
  const x0 = x[0], x1 = Math.max(x[x.length - 1], x0 + 1); let lo = Math.min(...y), hi = Math.max(...y); const pad = Math.max((hi - lo) * .08, key === "lon" ? .05 : .01);
  lo = key === "inc" ? Math.max(0, lo - pad) : lo - pad; hi += pad;
  const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = v => H - B - (v - lo) / (hi - lo) * (H - T - B);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": `${title} from ${fmtDate(t0 + x0 * 864e5)} to ${fmtDate(t0 + x1 * 864e5)}` });
  const txt = (t, a) => { const e = svg("text", a); e.textContent = t; return e; };
  const st = key === "lon" ? v => fmt(v).replace(/(\.\d)\d/, "$1") : fmt;
  s.append(txt(title, { x: 0, y: 11 }));
  for (const v of [lo + (hi - lo) * .1, hi - (hi - lo) * .1]) s.append(svg("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "#263246" }), txt(hi - lo < 1 && key === "lon" ? fmt(v) : st(v), { x: L - 6, y: Y(v) + 4, "text-anchor": "end" }));
  for (const m of h.man) if ((m[1] === "NS") === (key === "inc") && m[0] >= x0) s.append(svg("line", { x1: X(m[0]), x2: X(m[0]), y1: H - B, y2: H - B + 5, stroke: "#e8edf5", "stroke-width": 1.5 }));
  s.append(txt(fmtDate(t0 + x0 * 864e5), { x: L, y: H - 1 }), txt(fmtDate(t0 + x1 * 864e5), { x: W - R, y: H - 1, "text-anchor": "end" }));
  let d = "", prev = null; x.forEach((v, i) => { d += (prev == null || v - prev > 10 ? "M" : "L") + X(v).toFixed(1) + " " + Y(y[i]).toFixed(1); prev = v; });
  s.append(svg("path", { d, fill: "none", stroke: COLOR.controlled, "stroke-width": 2, "stroke-linejoin": "round" }));
  if (x.length === 1) s.append(svg("circle", { cx: X(x[0]), cy: Y(y[0]), r: 4, fill: COLOR.controlled }));
  const cur = svg("circle", { r: 4, fill: "#fff", visibility: "hidden" }); s.append(cur);
  s.addEventListener("pointermove", e => { const b = s.getBoundingClientRect(), q = (e.clientX - b.left) / b.width * W; let k = 0; x.forEach((v, i) => { if (Math.abs(X(v) - q) < Math.abs(X(x[k]) - q)) k = i; });
    cur.setAttribute("cx", X(x[k])); cur.setAttribute("cy", Y(y[k])); cur.setAttribute("visibility", "visible"); showTip(e.clientX, e.clientY, el("b", {}, fmt(y[k])), fmtDate(t0 + x[k] * 864e5)); });
  s.addEventListener("pointerleave", () => { cur.setAttribute("visibility", "hidden"); hideTip(); });
  return s;
}

// East / north / radial offset of B from A, km, in A's local frame.
function offset(db, a, b, t) {
  const p = position(db, a.i, t), q = position(db, b.i, t), r = Math.hypot(...p), u = p.map(v => v / r), h = Math.hypot(u[0], u[1]);
  const e = [-u[1] / h, u[0] / h, 0], n = [u[1] * e[2] - u[2] * e[1], u[2] * e[0] - u[0] * e[2], u[0] * e[1] - u[1] * e[0]], d = q.map((v, i) => v - p[i]);
  const dot = w => d[0] * w[0] + d[1] * w[1] + d[2] * w[2]; return [dot(e), dot(n), dot(u)];
}
export function pairPanel(app, a, b) {
  const db = app.db, rec = pairOf(db, a.id, b.id), tr = [];
  for (let t = db.start; t <= db.end; t += 6e5) tr.push(offset(db, a, b, t));
  const ext = Math.max(20, ...tr.map(p => Math.max(...p.map(Math.abs)))) * 1.1, ok = Number.isFinite(ext), dots = [];
  const plot = (iy, title, up, dn) => {
    const S = 300, c = S / 2, k = (c - 16) / ext, s = svg("svg", { viewBox: `0 0 350 ${S + 22}`, class: "chart", role: "img", "aria-label": title });
    const txt = (t, x, y, an = "middle") => { const e = svg("text", { x, y, "text-anchor": an }); e.textContent = t; s.append(e); };
    const ox = 25; const step = [5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4].find(v => ext / v < 3.2) || 5e4;
    for (let v = -Math.floor(ext / step) * step; v <= ext; v += step) {
      s.append(svg("line", { x1: ox + c + v * k, x2: ox + c + v * k, y1: 10, y2: S - 10, stroke: v ? "#1f2b3f" : "#40506a" }), svg("line", { x1: ox + 10, x2: ox + S - 10, y1: c - v * k, y2: c - v * k, stroke: v ? "#1f2b3f" : "#40506a" }));
      if (v > 0) txt(`${v}`, ox + c + v * k, c + 13);
    }
    s.append(svg("path", { d: "M" + tr.map(p => `${(ox + c + p[0] * k).toFixed(1)} ${(c - p[iy] * k).toFixed(1)}`).join("L"), fill: "none", stroke: COLOR.controlled, "stroke-width": 2 }));
    const dot = svg("circle", { r: 5, fill: "#fff", stroke: "#141d2c", "stroke-width": 2 }); s.append(dot); dots.push(() => { const p = offset(db, a, b, app.time); dot.setAttribute("cx", ox + c + p[0] * k); dot.setAttribute("cy", c - p[iy] * k); });
    // Opaque and on top: the path inside 10 km is not resolved, so it is not drawn.
    s.append(svg("circle", { cx: ox + c, cy: c, r: Math.max(10 * k, 3), fill: "#3a475c", stroke: "#a3b0c4" }));
    txt(up, ox + c, 8); txt(dn, ox + c, S + 2); txt("West", ox + 4, S + 2, "start"); txt("East, km", ox + S, S + 2, "end");
    return [el("h3", {}, title), s];
  };
  const kids = [
    el("button", { class: "close", "aria-label": "Close details", onclick: () => app.select(null) }, "✕"),
    el("h2", {}, `${b.name} relative to ${a.name}`),
    el("p", { class: "sub" }, "Path over the 72-hour prediction. The white dot follows the time bar."),
    rec ? el("dl", {}, ...[["Closest approach", dist(rec)], ["When", rec.t_min ? fmtTime(rec.t_min) : "Not resolved"], ["Together since", rec.known && rec.since <= db.meta.started ? "Before GATO started" : fmtDate(rec.since)], ["Assessment", rec.expected || rec.reason]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]))
      : el("p", {}, "This pair stays more than 100 km apart in the current prediction."),
    ...(ok ? [...plot(2, "Seen from above the north pole", "Higher", "Lower"), ...plot(1, "Seen from Earth", "North", "South")] : [el("p", {}, "No prediction is available for this pair.")]),
    el("p", { class: "sub" }, `${a.name} is at the centre; the grey disc covers 10 km, inside which public orbits do not resolve distance. Position errors can be several kilometres to tens of kilometres.`),
    el("p", {}, el("button", { class: "link", onclick: () => app.select(a.id) }, a.name), " · ", el("button", { class: "link", onclick: () => app.select(b.id) }, b.name)),
  ];
  return { kids, tick: () => ok && dots.forEach(f => f()) };
}
