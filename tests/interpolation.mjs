// The browser's cubic interpolation of hourly samples, against the exact orbit (two-body, 15 deg).
globalThis.document = { getElementById: () => null };
const { position } = await import("../web/js/data.js");
const R = 42164.17, inc = 15 * Math.PI / 180, w = 2 * Math.PI / 86164.0905, N = 76, H = 3600;
const exact = t => { const u = w * t, x = R * Math.cos(u), y = R * Math.sin(u) * Math.cos(inc), z = R * Math.sin(u) * Math.sin(inc), c = Math.cos(w * t), s = Math.sin(w * t); return [c * x + s * y, -s * x + c * y, z]; };
const pos = new Float32Array(N * 3); for (let k = 0; k < N; k++) pos.set(exact(k * H), k * 3);
const db = { meta: { samples: N, step_s: H }, pos, t0: 0 };
let worst = 0; for (let t = H; t < (N - 2) * H; t += 97) { const p = position(db, 0, t * 1000), e = exact(t); worst = Math.max(worst, Math.hypot(...p.map((v, i) => v - e[i]))); }
console.log(`worst interpolation error ${worst.toFixed(2)} km`); if (!(worst < 2)) process.exit(1);
