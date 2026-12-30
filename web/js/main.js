import { load, flagged, el, mark, CONTROL, fmtTime } from "./data.js";
import { createBelt } from "./belt.js";
import { satPanel, pairPanel } from "./panel.js";
import * as lists from "./lists.js";

const $ = id => document.getElementById(id), show = new Set(Object.keys(CONTROL));
// "Active" is the declared status. Flagged satellites stay in view whatever they are declared.
const inScope = s => ({ active: s.isPayload && (s.declared === "active" || flagged(s)), payloads: s.isPayload, all: true })[$("scope").value];
const app = { time: Date.now(), selected: null, visible: s => s.id === app.selected || (inScope(s) && show.has(s.control) && (!$("flagged").checked || flagged(s))) };
let view = "belt", belt, globe, live = true, playing = false, tick = null, dirty = true;
const VIEWS = ["belt", "globe", "approaches", "status", "list", "about"], TEXT = { approaches: lists.approaches, status: lists.status, list: lists.list, about: lists.about };

app.select = id => {
  const s = id == null ? null : app.db.byId.get(id); app.selected = s ? s.id : null; tick = null; $("panel").hidden = !s;
  if (s) { $("panel").replaceChildren(...satPanel(app, s)); $("panel").scrollTop = 0; }
  history.replaceState(null, "", `#${view}${s ? "/" + s.id : ""}`); dirty = true;
};
app.pair = (a, b) => {
  const p = pairPanel(app, app.db.byId.get(a), app.db.byId.get(b)); app.selected = a; tick = p.tick; tick();
  $("panel").hidden = false; $("panel").replaceChildren(...p.kids); $("panel").scrollTop = 0; dirty = true;
  history.replaceState(null, "", `#${view}/${a}+${b}`);
};
app.focus = s => { if (view !== "globe" && view !== "belt") location.hash = `belt/${s.id}`; setTimeout(() => (view === "globe" ? globe : belt)?.focus(s), 60); };

async function route() {
  const [v, sel] = location.hash.slice(1).split("/"); view = VIEWS.includes(v) ? v : "belt";
  document.querySelectorAll(".view").forEach(e => e.classList.toggle("on", e.id === `v-${view}`));
  document.querySelectorAll("nav a").forEach(e => { const on = e.hash === `#${view}`; e.classList.toggle("on", on); on ? e.setAttribute("aria-current", "page") : e.removeAttribute("aria-current"); });
  $("filters").hidden = !["belt", "globe", "list"].includes(view);
  TEXT[view]?.(app, $(`v-${view}`));
  if (sel) { const [a, b] = sel.split("+").map(Number); if (b && app.db.byId.has(a) && app.db.byId.has(b)) app.pair(a, b); else if (a !== app.selected || $("panel").hidden) app.select(a); }
  if (view === "globe" && !globe) try { globe = await (await import("./globe.js")).createGlobe(app); } catch (e) { console.error(e); $("globe").replaceChildren(el("p", { class: "empty", style: "padding:16px" }, "The 3D view needs WebGL, which this browser did not provide. The Belt view shows the same satellites.")); }
  dirty = true;
}

function banners() {
  const { meta } = app.db, age = (Date.now() - Date.parse(meta.generated)) / 3.6e6, stale = age > meta.stale_hours, b = [];
  if (meta.simulated) b.push(el("p", {}, "Simulated data. These satellites are fictional and only show how the page works."));
  if (stale) b.push(el("p", {}, `Data is ${Math.round(age)} hours old. The last update did not arrive, so treat everything here as out of date.`));
  for (const w of meta.warnings) b.push(el("p", {}, w));
  if (Date.parse(meta.learning_until) > Date.parse(meta.generated)) b.push(el("p", { class: "info" }, `Collecting history since ${meta.started.slice(0, 10)}. Many results are provisional until 30 days of orbits are stored.`));
  $("banners").replaceChildren(...b); document.body.classList.toggle("stale", stale);
  $("asof").textContent = `Data as of ${fmtTime(meta.generated)}`;
}

const setTime = t => { app.time = Math.min(Math.max(t, app.db.start), app.db.end); };
let last = 0, lastDraw = 0;
function frame(now) {
  const dt = Math.min(now - last, 100); last = now;
  if (playing) { setTime(app.time + dt * 3600); dirty = true; if (app.time >= app.db.end) { playing = false; } }
  else if (live && now - lastDraw > 1000) { setTime(Date.now()); dirty = true; }
  if (dirty || view === "globe") {
    if (view === "belt" && dirty) belt.draw(); if (view === "globe") globe?.draw();
    if (dirty) { tick?.(); $("time").value = (app.time - app.db.start) / 3.6e6; $("clock").textContent = fmtTime(app.time); $("live").classList.toggle("on", live); $("play").textContent = playing ? "Pause" : "Play"; lastDraw = now; }
    dirty = false;
  }
  requestAnimationFrame(frame);
}

function controls() {
  const counts = {};
  const refresh = () => { for (const k in counts) counts[k].textContent = app.db.sats.filter(s => inScope(s) && s.control === k).length; dirty = true; if (view === "list") lists.list(app, $("v-list")); };
  for (const k of Object.keys(CONTROL)) {
    const b = el("button", { "aria-pressed": "true", onclick: () => { show.has(k) ? show.delete(k) : show.add(k); b.setAttribute("aria-pressed", show.has(k)); refresh(); } }, mark(k), CONTROL[k], counts[k] = el("small"));
    $("legend").append(b);
  }
  $("scope").onchange = $("flagged").onchange = refresh; refresh();
  $("names").append(...app.db.sats.map(s => el("option", { value: s.name }, `${s.id}`)));
  $("search").onchange = e => { const q = e.target.value.trim().toLowerCase(); if (!q) return; const s = app.db.sats.find(s => s.name.toLowerCase() === q || `${s.id}` === q) || app.db.sats.find(s => s.name.toLowerCase().includes(q));
    if (s) { app.select(s.id); app.focus(s); } e.target.setCustomValidity(s ? "" : "No satellite matches"); e.target.reportValidity(); };
  $("search").oninput = e => e.target.setCustomValidity("");
  $("time").oninput = e => { live = playing = false; setTime(app.db.start + e.target.value * 3.6e6); dirty = true; };
  $("live").onclick = () => { live = true; playing = false; setTime(Date.now()); dirty = true; };
  $("play").onclick = () => { playing = !playing; live = false; if (playing && app.time >= app.db.end) setTime(app.db.start); dirty = true; };
  addEventListener("keydown", e => { if (e.key === "Escape") app.select(null); });
}

try {
  app.db = await load(); setTime(Date.now()); banners(); setInterval(banners, 6e4);
  $("n-app").textContent = app.db.pairs.filter(p => p.level > 0).length || ""; $("n-flag").textContent = app.db.sats.filter(flagged).length || "";
  controls(); belt = createBelt(app); addEventListener("hashchange", route); await route(); requestAnimationFrame(frame);
} catch (e) { console.error(e); $("asof").textContent = ""; $("banners").replaceChildren(el("p", {}, `The data could not be loaded (${e.message}). Try again in a few minutes.`)); }
