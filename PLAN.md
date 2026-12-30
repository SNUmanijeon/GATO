# GEO Belt Monitor: development plan

Working name. Draft 2, 2026-12-31. Updated after the idea review.

## 1. Goal

A public web page that updates itself and shows every catalogued spacecraft in the geosynchronous belt. For each one it answers three questions:

1. Where is it, and is it holding station, relocating or drifting?
2. Does that match its declared status and position?
3. Has it moved unexpectedly close to another satellite?

**What is distinctive:** comparing declared *operational status* with observed behaviour across the whole belt, and recording how long catalogues take to catch up. Maps, manoeuvre detection and ITU position checks already exist elsewhere (section 11).

**Priority:** the tool first, a paper later. The only research task that cannot wait is saving daily status snapshots (section 4).

**Not in scope for version 1:** collision probability, manoeuvre prediction, judgements about intent, objects missing from the public catalogue.

## 2. Main design decisions

| Decision | Choice | Reason |
|---|---|---|
| Where to build | Git repository, developed with Claude Code | Needs scheduled jobs, stored history, secrets and tests |
| Hosting | GitHub Actions (data job) + GitHub Pages (website) | No server to run; standard runners are free for public repositories |
| Data format | OMM as CSV, never TLE text | New objects have six-digit catalogue numbers, which TLE cannot hold |
| Orbit propagation | Python `sgp4`, in the scheduled job only | One tested code path; the browser only interpolates positions |
| What the page downloads | Computed positions and classifications, not raw element sets | Small, fast, and avoids the open redistribution question (section 10) |
| 3D engine | Three.js, through globe.gl | Runs in any browser as part of a static page |
| Unity | Not used | Heavy WebGL download, separate C# toolchain, and no feature here needs it |

CesiumJS is the fallback if accurate time-dynamic 3D or terrain becomes important.

"Live" means positions move in real time on screen, computed from element sets refreshed every few hours. It is not live tracking.

## 3. Architecture

```
 CelesTrak GP (CSV) --+
 CelesTrak SATCAT ----+    GitHub Actions, about every 6 h
 GCAT ----------------+--> fetch -> validate -> store history
 ITU filings (later) -+         -> propagate -> classify -> screen
 Space-Track history -+         -> export JSON / binary
 (one-time backfill)                     |
                                         v
                                   GitHub Pages
                       2D belt view | 3D globe | pair view | alerts
```

If a fetch fails, the job keeps the last good data and the page shows its age. It never publishes a partial catalogue.

## 4. Feature 1: retrieve and update orbits

| Source | Used for | Refresh |
|---|---|---|
| CelesTrak GP, `SPECIAL=GPZ-PLUS`, CSV | Current element sets | Every 6 h (their minimum is 2 h) |
| CelesTrak SATCAT | Name, owner, launch, operational status code | Daily, **with a dated snapshot kept** |
| GCAT `currentcat.tsv`, `active.tsv` | Second opinion on status | Weekly, **with a dated snapshot kept** |
| Space-Track yearly archives | History for classification and testing | Once, then cached |
| ITU space network data | Declared orbital positions | Milestone 5 |

**Rules for the job**

- Stop on any response other than HTTP 200 and report it. CelesTrak blocks clients that keep retrying.
- Schedule at an odd minute, not on the hour.
- Reject an element set that disagrees with both neighbours in time while those neighbours agree with each other.
- Record the source, epoch and download time of every element set.

**Which objects count as GEO.** Starting filter, following the ESA criteria: mean motion 0.9-1.1 rev/day, eccentricity below 0.2, inclination below 70 deg. Default display is payloads only, with rocket bodies and debris as a toggle.

**Storage.** Raw downloads and history go in a private companion repository, as monthly compressed files. The public repository holds code and derived results only. This keeps the code history small and avoids publishing raw element sets.

**Status snapshots.** Keep every dated status record from the first run. The live catalogue shows only today's status, so this history may be impossible to rebuild. It is the basis of the most promising paper.

## 5. Feature 2: operational status

Keep two fields and never merge them.

**Declared status** comes from SATCAT and GCAT. If they disagree, show both.

**Observed behaviour** is computed from the last 60-180 days:

| Class | Starting rule (to be tuned) |
|---|---|
| Station-kept | Longitude stays within +/-0.2 deg; inclination held below about 0.1-0.2 deg |
| Inclined, controlled | Longitude held, inclination growing by up to about 1 deg/year |
| Relocating | Sustained drift that started or ended with a manoeuvre |
| Librating | Oscillating about 75.1 E or 105.3 W with no manoeuvres |
| Drifting | Circulating around the belt with no manoeuvres |
| Graveyard | Roughly 235 km or more above GEO |
| Unknown | Too few or too old element sets |

**What the combination means**

| | Observed: controlled | Observed: uncontrolled |
|---|---|---|
| **Declared active** | Normal | **Flag:** possible failure, retirement or stale catalogue |
| **Declared inactive** | **Flag:** still manoeuvring | Normal for a retired satellite |

Station-keeping shows that control works. It does not show that the payload works, and the page must say so.

## 6. Feature 3: unexpected approach warnings

**Useful conversions at GEO**

| Quantity | Equals |
|---|---|
| 0.1 deg of longitude | 74 km |
| 1 deg/day of drift | 78 km of semi-major axis, or 2.8 m/s |
| 0.1 deg of inclination | 74 km north-south swing, or 5.4 m/s |

Longitude alone is therefore not enough. Two objects at the same longitude can be tens of kilometres apart in altitude or north-south.

**Method**

1. Sort by longitude and keep pairs within 0.5 deg.
2. Propagate those pairs with SGP4 from 7 days back to 3 days ahead.
3. Compute separation in the radial, in-track and cross-track directions.
4. Compare with a baseline of known neighbours from the previous 90 days.
5. Assign a level, using the table below.

| Level | Condition |
|---|---|
| 0 Passing | Uncontrolled object drifts past; logged only |
| 1 New neighbour | Not in the baseline, within 100 km |
| 2 Approach | Level 1, and one object manoeuvred to get there |
| 3 Sustained proximity | Level 2, within 50 km for 7 days or more |

**Keeping false alarms down**

- Require at least two consecutive element sets before raising a level.
- Clear a level at a larger distance than the one that raised it, so alerts do not flicker.
- Keep a reviewed list of expected cases: co-located fleets, servicing missions, replacements arriving.
- Never print a precise distance below 10 km. Show "under 10 km, not resolved".
- Two docked or very close objects can be mis-tagged in the catalogue. Mark these cases as ambiguous.

**Limits to state on the page.** Published TLE error estimates range from a few kilometres to 30-60 km. One existing project found its detections lagged manoeuvres by a median of 0.7 days. This is a screening tool, not a safety service.

**Wording.** Use "unexplained proximity", not "suspicious" or "hostile".

## 7. Feature 4: interactive page

| View | Shows | Why it is needed |
|---|---|---|
| **2D belt** (home page) | Longitude against drift rate or inclination, coloured by class | Best overview; relocating satellites stand out |
| **3D globe** | Earth, the ring, satellites, orbit trails, time slider | Best for general visitors |
| **Pair view** | Relative motion of two satellites in km | Approaches are invisible at globe scale |
| **Satellite page** | Longitude history, manoeuvres, declared vs observed | Evidence behind each flag |
| **Alert list** | Level, pair, start date, reason, data age | What most people come to check |

The pair view matters most. On a globe 42,164 km in radius, a 50 km approach is smaller than one pixel.

**Data for the browser.** The job exports Earth-fixed positions once per hour for 72 h, and the page interpolates between them.

- About 1.3 MB before compression for 1,500 objects.
- Use cubic interpolation. In an idealised two-body test, the worst error for an orbit inclined 15 deg was 1.7 km, against 97 km for linear interpolation.
- Read alert distances from the job's output. Never compute them from interpolated positions.

Every page shows "data as of", and turns grey if the data is more than 24 h old.

## 8. Milestones

Each milestone ends with something that works. Do not start the next until the check passes.

| # | Build | Done when |
|---|---|---|
| **0. Access test** | Repositories, scheduled fetch of orbits and status catalogue, dated snapshots | Five scheduled runs in a row succeed from GitHub's servers |
| **1. Live map** | Fetch, store, propagate, 2D belt, public page | Page updates unattended for a week; 10 satellites match an independent source within 0.1 deg |
| **2. Status** | SATCAT and GCAT join, history backfill, classification | At least 90% agreement on 100 hand-checked satellites; every mismatch opens its evidence; share of flags that are real is reported |
| **3. Warnings** | Screening, baseline, levels, pair view | Finds the documented Luch stops; false alarms on 20 ordinary commercial satellites counted and reported |
| **4. 3D globe** | Globe, time slider, search | Smooth on an ordinary laptop and usable on a phone |
| **5. Research layer** | Status accuracy and delay study, ITU comparison using ITU-CAM, methods page | Results reproducible from a tagged release |

**Smallest useful version:** milestones 0-2. The professor's original question is largely answered at that point.

The 3D globe comes after warnings on purpose. It is attractive, but it does not test the idea.

## 9. Testing

- **Orbit code:** compare with the official SGP4 test cases.
- **Manoeuvres:** the open benchmark by Shorten et al. (arXiv:2212.08662), which lists real manoeuvre times.
- **Behaviour classes:** MIT's SPLID dataset. Much of it is simulated, so it supplements the hand-checked set.
- **Approaches:** Luch (Olymp) stops documented by CSIS, and SJ-21.
- **Flags, not just classes.** Report how many flagged satellites are truly mislabelled. Real errors are rare, so even a 92%-accurate classifier would produce mostly false flags.
- **Prospective record.** Time-stamp each alert when issued, with the threshold version used.
- **Separate tuning from testing.** Fix thresholds on one group of satellites and report results on another.
- **Pipeline:** tests for missing data, duplicates, old epochs and six-digit catalogue numbers.

## 10. Risks

| Risk | Response |
|---|---|
| CelesTrak blocks GitHub's shared addresses | Milestone 0 tests this first. Fallbacks: Space-Track login stored as a secret, or a small server |
| Scheduled runs are late or skipped | Data-age banner, and an alert when no run succeeds for 24 h |
| GitHub disables schedules after 60 days without repository activity | Monthly check, plus a manual run button |
| Space-Track redistribution terms are unclear | Publish derived results only; read the current agreement before milestone 2 |
| Classified satellites are missing | Say so on the page; "no neighbour" is not proof |
| Naming a satellite in a false alert | Neutral wording, visible evidence, manual review before level 3 is shown |

## 11. Related work

- **geo-watch** (E. Acuna, GitHub): manoeuvre and proximity detection for selected GEO satellites. Its roadmap also lists an auto-updating website, so check its progress before milestone 3. I found no licence on its page, so do not copy code without permission.
- **Roberts and Linares** (MIT): GEO manoeuvre surveys, and compliance with ITU positions for nearly 1,000 satellites. The code, ITU-CAM, is public. Check its licence and build on it rather than repeating it.
- **Agathanggelou et al.** (AMOS 2022): estimated the accuracy of public status labels, up to 98% at GEO.
- **Webb, Wolff and Rutten** (AMOS 2026): flags anomalous GEO manoeuvres from TLEs.
- **ESA**, *Classification of Geosynchronous Objects*: source of the class definitions.
- **CSIS**, *Unusual Behavior in GEO: Luch (Olymp-K)*: documented stops for testing.

## 12. Repository layout

```
geo-belt-monitor/
  CLAUDE.md                project rules for Claude Code
  PLAN.md                  this file
  config/                  thresholds.yaml, expected_pairs.csv
  src/geobelt/             fetch, store, propagate, classify, screen, export
  tests/                   run without network access
  web/                     static site
  .github/workflows/       update.yml, test.yml
```

**Starter `CLAUDE.md`**

```
- Read PLAN.md first. Work on one milestone at a time.
- Use OMM/CSV. Never parse TLE text or assume 5-digit catalogue numbers.
- Never query CelesTrak more than once per 2 h. Stop on any non-200 response.
- Use cached sample data in development and tests, not the live service.
- All thresholds live in config/thresholds.yaml, not in code.
- Never commit credentials, or raw element sets from any source, to the public repository.
- Never delete or overwrite a dated status snapshot.
- Declared status and observed behaviour are separate fields.
- Do not display distances below 10 km as exact values.
```

**First prompt for Claude Code**

> Read PLAN.md and CLAUDE.md. Build milestone 0 only: a Python package that downloads the CelesTrak GPZ-PLUS list as CSV every 6 hours and the SATCAT once a day, checks both, and saves them with timestamps to a private companion repository, plus the GitHub Actions workflows that run it. Tell me which repositories and access token I need to create, and never ask me to paste the token into the chat. Include tests that use a saved sample file. Show me the plan before writing code.

## 13. Decisions

| Question | Status |
|---|---|
| Goal | Tool first, paper later |
| Account | Personal GitHub account for now; can move to a lab account later |
| Public page | Leaning towards public; confirm before level 2-3 warnings go live |

## Sources

- CelesTrak usage policy: https://celestrak.org/usage-policy.php
- CelesTrak GP formats and queries: https://celestrak.org/NORAD/documentation/gp-data-formats.php
- GCAT catalogues: https://planet4589.org/space/gcat/web/cat/index.html
- geo-watch: https://github.com/eduacu2001/geo-watch
- Manoeuvre benchmark: https://arxiv.org/abs/2212.08662
- SPLID: https://splid-devkit.readthedocs.io/en/latest/dataset.html
- MIT ITU compliance thesis: https://dspace.mit.edu/handle/1721.1/155394
- ITU-CAM code: https://github.com/ThomasGRoberts/ITU-Compliance-Assessment-Monitor
- Status-label accuracy (AMOS 2022): https://amostech.com/TechnicalPapers/2022/Poster/Agathanggelou.pdf
- CSIS on Luch: https://aerospace.csis.org/luch
- TLE accuracy at GEO (Intelsat, 2001): https://conference.sdo.esoc.esa.int/proceedings/sdc3/paper/17/SDC3-paper17.pdf

Thresholds in sections 5 and 6 are starting values from general GEO dynamics, not validated results.
