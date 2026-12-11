# The featured-game engine — design

The homepage banner used to show whichever game an admin last picked on
`/dashboard/curation`. It is now chosen every hour from what players are
actually playing, with a person able to override it. Code: `app/lib/discovery/`.
Dashboard: `/dashboard/discovery`.

(Not to be confused with `discovery-design.md`, which is about landing pages
for new visitors. "Discovery" here means the engine and its dashboard tab.)

## 0. Scope

Built:

1. **`entry_source` on `game_started`**: `featured` when the banner led to the
   play, else `organic` (`app/lib/play-source.ts`).
2. **A score for every public game** from organic plays (`score.ts`).
3. **One featured game**, chosen from the scores with brakes (`select.ts`).
4. **Pins**: a pick on the curation page holds for 24 hours, 7 days or until
   unpinned (`pins.ts`).
5. **An hourly run** from GitHub Actions (`.github/workflows/discovery.yml` →
   `scripts/run-discovery.mjs` → `POST /api/v1/admin/discovery`).
6. **A dashboard tab** that shows the scores, the reason for each run, and the
   pin controls.
7. **"For you" uses the score** as its popularity prior instead of all-time plays.

Left out, deliberately:

- **An engagement signal.** Nothing records how long a game is played. Its 5%
  went to popularity.
- **A rewrite of `rankForYou`.** The score replaces one input at the same
  weight, and taste still decides the order.
- **The Trending category shelf** (`categories.ts`) still ranks by play count.
  It also drives `/category/trending`, a prerendered, indexed page; moving it
  onto the score is a separate change with its own caching cost.
- **Phones.** The phone catalogue has no featured banner, so only games that
  run on desktop can be featured.

## 1. The score

All signals count organic plays only. Weights live in `score.ts` (`DEFAULT_WEIGHTS`):

| Signal | Weight | Measured as |
| --- | ---: | --- |
| Plays | 35% | 7-day plays, log-scaled against the busiest game |
| Players | 25% | 7-day distinct devices, log-scaled |
| Growth | 20% | last 72 h against the same 72 h a week earlier, smoothed (+10 plays each side) |
| Returning | 15% | share of devices that played on 2+ days, shrunk (+5 devices) |
| Discovery | 5% | half for `isNew`, half for few lifetime plays |

To be featured a game needs **5 devices** and must run on desktop.

## 2. The brakes

Checked in order (`select.ts`):

1. A pin in force wins.
2. No eligible game means no change.
3. An empty slot, or a featured game that left the catalogue or is phone-only, is filled at once.
4. An engine pick holds for **12 hours**.
5. After that, a challenger needs a **20% higher** score.

The feedback loop (featured → more plays → stays featured) is handled by
scoring organic plays only, not by these brakes.

## 3. Applying and publishing

A change goes through `setFeaturedGame`, then expires the same surfaces the
curation page expires. There is still one featured flag; `featured_state` only
records who set it and when.

Every run is stored in `discovery_runs`, which the dashboard reads. Scores reach
the public homepage only when a run is **published**: when the featured game
changes, or at most every 6 hours. Each publish regenerates the prerendered
homepage, and an hourly regeneration would cost real ISR writes for numbers that
only nudge an ordering (`cache-lifetimes.ts`).

## 4. Failure

A failed PostHog read answers 503 and a failed database write answers 500. The
Actions run then goes red, as the alerts job does. An engine that quietly did
nothing would look the same as one whose pick keeps winning.

## 5. Rollout

1. Apply migration `054_discovery.sql` (`npm run migrate`) on each database.
2. `ALERTS_SECRET` is already a repository secret for the alerts job; the new
   workflow reuses it. Nothing else to provision.
3. The first run adopts the current featured game, or replaces it straight away
   if a game scores 20% higher. Use `workflow_dispatch` with `dry_run` first to
   see what it would do.
4. Until enough plays carry `entry_source`, older events count as organic, so the
   current featured game's history still includes some banner plays. This works
   itself out after a week.
