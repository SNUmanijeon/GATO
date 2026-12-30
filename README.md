# GATO: GEO Asset Tracker and Observer

A web page that updates itself and shows every catalogued spacecraft in the geosynchronous belt:

1. where it is, and whether it is holding station, relocating or drifting;
2. whether that matches its declared status;
3. whether it has gained an unexpected close neighbour.

GitHub Actions downloads the public catalogues every six hours, computes everything, and publishes a static page to GitHub Pages. There is no server. The design and its reasons are in [PLAN.md](PLAN.md).

## Turn it on

1. Merge this code to `main`. Scheduled jobs only run from the default branch.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. In **Actions → Update**, choose **Run workflow**. Later runs are automatic.

The page appears at `https://snumanijeon.github.io/GATO/`. No password or key is needed.

**Optional private archive.** Raw downloads are discarded unless you give them a private home. Create a private repository with at least one commit, then in this repository's **Settings → Secrets and variables → Actions** add the variable `ARCHIVE_REPO` (`owner/name`) and the secret `ARCHIVE_TOKEN` (a fine-grained token with *Contents: read and write* on that one repository).

## Try it without network access

```bash
pip install -e ".[dev]"
```
```bash
gato demo
```
```bash
python -m http.server -d site
```

Then open http://localhost:8000. The satellites are fictional and the page says so.

## What to expect at the start

| When | What works |
|---|---|
| First run | Map, globe, catalogue, existing close pairs, provisional status results |
| After 14 days | Approach warnings. Pairs already close by then form the baseline and raise none |
| After 30 days | Status results based on history |

To skip the 30-day wait, import past orbits. Log in to [Space-Track](https://www.space-track.org), download `gp_history` as CSV for the catalogue numbers you want (check their current API limits and terms first), check out the `data` branch into a folder called `data`, run the import, then commit and push that folder:

```bash
gato backfill --data data history.csv
```

Only derived values are stored. Importing does not shorten the 14-day baseline period.

## Where things are

| Path | Contents |
|---|---|
| `src/gato/fetch.py` | Download and validation. One attempt, no retries |
| `src/gato/orbits.py` | SGP4, mean longitude and drift |
| `src/gato/classify.py` | Observed behaviour, comparison with declared status |
| `src/gato/screen.py` | Close pairs, baseline, warning levels |
| `src/gato/export.py` | Files the page reads |
| `config/thresholds.yaml` | Every tunable number, with a version |
| `config/expected_pairs.csv` | Pairs a person has explained, such as servicing missions |
| `config/reviewed_alerts.csv` | Alerts cleared for display above the publication cap |
| `web/` | The page. No build step, no CDN |
| `data` branch | State: dated status snapshots, derived orbit history, alert log |

**Status snapshots** (`status/YYYY/YYYY-MM-DD.csv` on the `data` branch) are written once a day and never overwritten. The live catalogues show only today's status, so this record cannot be rebuilt later.

**Alert log** (`alerts/log.csv`) records each level change when it is issued, with the thresholds version.

## Warning levels

| Level | Meaning |
|---|---|
| 0 | Known neighbour, same operator's fleet, debris, or an object drifting past |
| 1 | New neighbour within 100 km, seen in two orbit updates |
| 2 | As 1, and one of the two manoeuvred |
| 3 | As 2, and within 50 km for 7 days |

`publish_max_level` in `config/thresholds.yaml` is 1, so levels 2 and 3 appear as level 1, "under review", until the pair is added to `reviewed_alerts.csv`. The alert log marks such a row `withheld`.

## Acceptance checks still open

The code for milestones 0 to 4 exists. The checks in PLAN.md section 8 need real data and time, so none is claimed as passed:

- [ ] Five scheduled runs in a row succeed
- [ ] Unattended for a week; 10 satellites match an independent source within 0.1°
- [ ] 90% agreement on 100 hand-checked satellites, and the share of flags that are real
- [ ] Finds the documented Luch stops; false alarms counted on 20 ordinary satellites
- [ ] Manoeuvre detection against the Shorten et al. benchmark

The tests use simulated orbits. They show that the code does what it was written to do, not how accurate it is on real satellites.

## Limits

- Orbit control is not payload health.
- Public orbits at this altitude are wrong by kilometres to tens of kilometres. Distances under 10 km are never shown. This is a screening aid, not a safety service.
- Small electric-propulsion burns are often missed.
- Pairs crossing faster than 1 km/s can be missed. These are passes, not approaches.
- Classified satellites are absent from the public catalogue.
- GitHub may delay scheduled runs, and can disable them after 60 days without repository activity. Check monthly.

## Credits

Orbits and SATCAT: [CelesTrak](https://celestrak.org). Activity codes: [GCAT](https://planet4589.org/space/gcat/), J. C. McDowell, CC BY. Coastlines: Natural Earth. Code: MIT, see LICENSE.
