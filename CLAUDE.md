# GATO: project rules

- Read PLAN.md first, then README.md for what is built and which acceptance checks are still open.
- Use OMM/CSV. Never parse TLE text or assume 5-digit catalogue numbers.
- Never query CelesTrak more than once per 2 h. Stop on any non-200 response; never retry in a loop.
- Use synthetic or cached sample data in development and tests, not the live service.
- All thresholds live in config/thresholds.yaml, not in code. Bump `version` there when one changes.
- Never commit credentials, or raw element sets from any source, to this public repository
  (that includes the `data` branch, which holds derived values and status codes only).
- Never delete or overwrite a dated status snapshot.
- Declared status and observed behaviour are separate fields. Never merge them.
- Do not output distances below 10 km as exact values, in the page or in the exported JSON.
- Say "unexplained proximity", not "suspicious" or "hostile". Say "loss of orbital control", not "dead".

Checks: `ruff check src tests && pytest`. Local preview: `gato demo && python -m http.server -d site`.
