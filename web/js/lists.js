import { el, mark, CLASS, CONTROL, flagged, fmtLon, signed, fmtDate, fmtTime } from "./data.js";
import { dist } from "./panel.js";

const LEVEL = ["Neighbour", "1 · New neighbour", "2 · Approach", "3 · Sustained proximity"];
const table = (heads, rows) => el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, heads.map(h => el("th", {}, h)))), el("tbody", {}, rows)));

export function approaches(app, box) {
  const { db } = app, { meta } = db, hot = db.pairs.filter(p => p.level > 0), sat = id => db.byId.get(id);
  const learning = Date.parse(meta.learning_until) > Date.parse(meta.generated);
  const row = p => el("tr", {}, el("td", { class: "level" }, LEVEL[p.level]),
    el("td", {}, el("button", { class: "link", onclick: () => app.pair(p.a, p.b) }, `${sat(p.a).name} and ${sat(p.b).name}`)),
    el("td", {}, dist(p)), el("td", {}, p.known && p.since <= meta.started ? "Before start" : fmtDate(p.since)), el("td", {}, p.expected || p.reason));
  const rest = db.pairs.filter(p => !p.level), cross = p => sat(p.a).owner !== sat(p.b).owner && !p.expected && sat(p.a).isPayload && sat(p.b).isPayload;
  const slow = rest.filter(p => cross(p) && p.dwell_h >= 24), other = rest.filter(p => !slow.includes(p));
  const heads = ["Level", "Pair", "Closest in 72 h", "Since", "Reason"];
  box.replaceChildren(
    el("h1", {}, "Approaches"),
    el("p", {}, "Pairs that were not close before and came within 100 km. A pair leaves this list once it is more than 150 km apart. Select a pair to see how the two move relative to each other."),
    learning ? el("p", {}, `GATO is still learning which satellites normally sit together. Warnings begin on ${fmtDate(meta.learning_until)}. Until then, every close pair counts as an existing neighbour.`) : "",
    hot.length ? table(heads, hot.map(row)) : el("p", { class: "empty" }, "No new approach at the moment."),
    meta.publish_max_level < 3 ? el("p", { class: "sub" }, `Pairs above level ${meta.publish_max_level} are shown at level ${meta.publish_max_level} until a person has reviewed them.`) : "",
    el("h2", {}, `Existing neighbours with different owners (${slow.length})`),
    el("p", {}, "These raise no warning. A close pair that began before GATO started is listed here, so look here for older cases."),
    slow.length ? table(heads, slow.map(row)) : el("p", { class: "empty" }, "None."),
    el("details", {}, el("summary", {}, `Fleets, passing objects and debris (${other.length})`), other.length ? table(heads, other.map(row)) : ""),
    el("p", { class: "sub" }, "This is a screening aid built from public orbits, not a safety service. Classified satellites are missing from the public catalogue, so an empty list does not prove that nothing is near."));
}

export function status(app, box) {
  const { db } = app, by = v => db.sats.filter(s => s.verdict === v);
  const row = s => el("tr", {}, el("td", {}, el("button", { class: "link", onclick: () => app.select(s.id) }, s.name)), el("td", {}, s.owner), el("td", {}, s.declared === "active" ? "Active" : "Inactive"),
    el("td", {}, mark(s.control, true), CLASS[s.cls]), el("td", {}, s.why));
  const heads = ["Satellite", "Owner", "Declared", "Observed", "Evidence"], a = by("mismatch"), b = by("possible_mismatch"), ok = by("consistent").length;
  box.replaceChildren(
    el("h1", {}, "Status flags"),
    el("p", {}, `Satellites whose orbit does not behave as their catalogue status suggests. ${ok} other payloads match, and ${db.sats.filter(s => s.isPayload && s.verdict === "not_assessed").length} cannot be assessed.`),
    el("p", {}, "Expect many of these to be false. Real catalogue errors are rare, so even a good classifier flags more wrong cases than right ones. Open the evidence before drawing a conclusion."),
    el("h2", {}, `Supported by at least 30 days of history (${a.length})`), a.length ? table(heads, a.map(row)) : el("p", { class: "empty" }, "None."),
    el("h2", {}, `Provisional, from the latest orbit only (${b.length})`), b.length ? table(heads, b.map(row)) : el("p", { class: "empty" }, "None."));
}

let sort = ["name", 1];
export function list(app, box) {
  const cols = [["name", "Satellite"], ["id", "Number"], ["owner", "Owner"], ["declared", "Declared"], ["cls", "Observed"], ["lon", "Longitude"], ["drift", "Drift, °/day"], ["inc", "Inclination, °"], ["alt", "Altitude vs GEO, km"]];
  const rows = app.db.sats.filter(app.visible).sort((a, b) => (a[sort[0]] > b[sort[0]] ? 1 : a[sort[0]] < b[sort[0]] ? -1 : 0) * sort[1]);
  box.replaceChildren(el("h1", {}, "Catalogue"), el("p", {}, `${rows.length} objects match the filters above. The list starts with satellites declared active; use Show to include retired satellites and debris.`),
    el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, cols.map(([k, h]) => el("th", { "aria-sort": sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none" }, el("button", { onclick: () => { sort = [k, sort[0] === k ? -sort[1] : 1]; list(app, box); } }, h + (sort[0] === k ? (sort[1] > 0 ? " ↑" : " ↓") : "")))))),
      el("tbody", {}, rows.map(s => el("tr", {}, el("td", {}, el("button", { class: "link", onclick: () => app.select(s.id) }, s.name)), el("td", {}, `${s.id}`), el("td", {}, s.owner), el("td", {}, { active: "Active", inactive: "Inactive", unknown: "Not given" }[s.declared]),
        el("td", {}, mark(s.control, flagged(s)), CLASS[s.cls]), el("td", {}, fmtLon(s.lon)), el("td", {}, signed(s.drift, 3)), el("td", {}, s.inc.toFixed(2)), el("td", {}, signed(s.alt, 0))))))));
}

export function about(app, box) {
  const m = app.db.meta, li = (...k) => el("li", {}, ...k), a = (h, t) => el("a", { href: h }, t);
  box.replaceChildren(
    el("h1", {}, "Method and limits"),
    el("p", {}, "GATO compares what the public catalogue says about each geosynchronous satellite with how its orbit behaves, and lists satellites that gain a new close neighbour."),
    el("h2", {}, "How live is this?"),
    el("p", {}, "Orbits are downloaded about every six hours. Positions on screen are predictions from those orbits that move in real time. Nobody is tracking the satellites live here."),
    el("h2", {}, "What the classes mean"),
    el("ul", {}, li("Station-kept: longitude and inclination are both held."), li("Inclined, controlled: longitude is held while inclination is left to grow, often to save fuel."), li("Relocating: drifting after a detected manoeuvre."), li("Librating: swinging about 75.1° E or 104.9° W with no manoeuvre."), li("Drifting: circling the belt with no manoeuvre."), li("Graveyard: at least 235 km above the belt on average."), li("Unknown: the evidence does not support a decision.")),
    el("h2", {}, "Which objects are shown"),
    el("p", {}, "The map, globe and catalogue start with satellites declared active in SATCAT, plus any flagged satellite. Retired satellites, those with no declared status, and debris are still tracked and checked for approaches. Use Show to see them."),
    el("h2", {}, "What the globe shows"),
    el("p", {}, "The globe turns with the Earth, so a satellite holding its slot stays still while the Sun, Moon and stars move past. The grid lies in the plane of the Equator, with rings labelled by altitude. The Moon is at its true distance, and is enlarged when it would be too small to see. Sun and Moon directions are good to about half a degree. The glow around the Sun is only there to make it easy to find."),
    el("h2", {}, "What it cannot tell you"),
    el("ul", {}, li("Orbit control is not payload health. A satellite can hold station with a dead payload."), li("Public orbits at this altitude are wrong by a few kilometres to tens of kilometres, so distances under 10 km are never shown."), li("Small electric-propulsion burns often go undetected."), li("Classified satellites are missing, so counts by country would be biased. GATO publishes none."), li("The thresholds are starting values and have not been validated against an independent reference.")),
    el("h2", {}, "Sources"),
    el("ul", {}, li(a("https://celestrak.org", "CelesTrak"), ": orbits and SATCAT status"), li(a("https://planet4589.org/space/gcat/", "GCAT"), " by Jonathan C. McDowell, CC BY: activity codes"), li("Stars to magnitude 6: ", a("https://github.com/ofrohn/d3-celestial", "d3-celestial"), " by Olaf Frohn"), li("Class definitions follow ESA's Classification of Geosynchronous Objects"), li(a("https://www.naturalearthdata.com", "Natural Earth"), ": coastlines")),
    el("p", { class: "sub" }, `Thresholds version ${m.thresholds}. Generated ${fmtTime(m.generated)}. `, a("https://github.com/SNUmanijeon/GATO", "Source code"), "."));
}
