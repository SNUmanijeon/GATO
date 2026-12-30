// Loads the exported files and interpolates hourly Earth-fixed positions.
export const R_GEO = 42164.17;
export const CLASS = {
  station_kept: "Station-kept", inclined_controlled: "Inclined, controlled", relocating: "Relocating",
  librating: "Librating", drifting: "Drifting", graveyard: "Graveyard", unknown: "Unknown",
};
export const CONTROL = { controlled: "Controlled", uncontrolled: "Uncontrolled", uncertain: "Uncertain" };
export const COLOR = { controlled: "#338ced", uncontrolled: "#e76624", uncertain: "#8a96a8" };
export const FLAG = "#fbb315";
export const flagged = s => s.verdict === "mismatch" || s.verdict === "possible_mismatch";

export async function load() {
  const get = async (f, kind) => {
    const r = await fetch(`data/${f}`, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
    return r[kind]();
  };
  const [meta, sats, pairs, buf] = await Promise.all(
    [get("meta.json", "json"), get("sats.json", "json"), get("alerts.json", "json"), get("positions.bin", "arrayBuffer")]);
  const pos = new Float32Array(buf);
  if (pos.length !== sats.length * meta.samples * 3) throw new Error("Position file does not match the catalogue");
  const byId = new Map(sats.map((s, i) => [s.id, Object.assign(s, { i, isPayload: s.type === "PAY" || s.type === "PAYLOAD" })]));
  const t0 = Date.parse(meta.t0);
  return { meta, sats, pairs, pos, byId, t0, start: t0 + 3.6e6, end: Date.parse(meta.window_end) };
}

// Four-point cubic. out = [x, y, z] km, Earth-fixed; NaN when there is no prediction.
export function position(db, i, ms, out = [0, 0, 0]) {
  const n = db.meta.samples, u = (ms - db.t0) / (db.meta.step_s * 1000);
  const k = Math.min(Math.max(Math.floor(u), 1), n - 3), f = u - k;
  const a = -f * (f - 1) * (f - 2) / 6, b = (f + 1) * (f - 1) * (f - 2) / 2;
  const c = -(f + 1) * f * (f - 2) / 2, d = (f + 1) * f * (f - 1) / 6;
  const p = (i * n + k - 1) * 3, q = db.pos;
  for (let j = 0; j < 3; j++) out[j] = a * q[p + j] + b * q[p + 3 + j] + c * q[p + 6 + j] + d * q[p + 9 + j];
  return out;
}
export const lonOf = p => Math.atan2(p[1], p[0]) * 180 / Math.PI;
export const latOf = p => Math.atan2(p[2], Math.hypot(p[0], p[1])) * 180 / Math.PI;
export const fmtLon = l => { l = ((l + 180) % 360 + 360) % 360 - 180; return `${Math.abs(l).toFixed(2)}° ${l < 0 ? "W" : "E"}`; };
export const signed = (x, d = 2) => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(d);
export const fmtDate = t => new Date(t).toISOString().slice(0, 10);
export const fmtTime = t => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";

// Text always goes in as text nodes: names come from outside catalogues.
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith("on") ? e.addEventListener(k.slice(2), v) : k === "class" ? e.className = v : e.setAttribute(k, v);
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}
export function svg(tag, props = {}, ...kids) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids.flat());
  return e;
}
// Shape as well as colour: circle, triangle, hollow ring.
export function mark(control, isFlag) {
  const c = COLOR[control], s = svg("svg", { width: 14, height: 14, viewBox: "-7 -7 14 14", class: "mark", "aria-hidden": "true" });
  if (control === "controlled") s.append(svg("circle", { r: 4, fill: c }));
  else if (control === "uncontrolled") s.append(svg("path", { d: "M0-5 4.800 3.600H-4.800z", fill: c }));
  else s.append(svg("circle", { r: 3.4, fill: "none", stroke: c, "stroke-width": 1.8 }));
  if (isFlag) s.append(svg("circle", { r: 6.2, fill: "none", stroke: FLAG, "stroke-width": 1.4 }));
  return s;
}
const tip = document.getElementById("tip");
export function showTip(x, y, ...kids) {
  tip.replaceChildren(...kids); tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(4, x + 14 + w > innerWidth ? x - w - 14 : x + 14) + "px";
  tip.style.top = Math.max(4, Math.min(y + 14, innerHeight - h - 8)) + "px";
}
export const hideTip = () => { tip.hidden = true; };
export function satTip(s, p) {
  return [el("b", {}, s.name), el("div", {}, mark(s.control, flagged(s)), CLASS[s.cls]),
    el("div", {}, `${fmtLon(lonOf(p))}, drift ${signed(s.drift)}°/day`), flagged(s) ? el("div", {}, "Differs from declared status") : ""];
}
