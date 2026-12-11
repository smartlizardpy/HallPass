-- HallPass — the featured-game engine ("discovery").
--
-- Canonical DDL; `scoreboard/migrations/054_discovery.sql` mirrors it. Keep the
-- two in lockstep. See `app/lib/discovery/` for what reads and writes these.
--
-- `featured_state` is ONE ROW: who featured the current game, since when, and
-- whether it is pinned. It does not replace `game_overrides.is_featured`, which
-- stays the flag the public catalogue reads (so every existing reader, the
-- prerendered homepage included, is untouched). This row is the context the
-- flag lacks: the engine needs to know how long a game has been featured, and
-- whether a person chose it.
--
-- `discovery_runs` is one row per run of the engine, with every game's score
-- and the parts that made it, so the dashboard can answer "why this game?"
-- after the fact. Pruned to 30 days by the writer. `published` marks the runs
-- whose scores were handed to the public site (see `engine.ts` for why not
-- every run is). No visitor, device or IP data: slugs and counts.

CREATE TABLE IF NOT EXISTS featured_state (
  id           SMALLINT PRIMARY KEY DEFAULT 1 CONSTRAINT featured_state_single_chk CHECK (id = 1),
  slug         TEXT NOT NULL CONSTRAINT featured_state_slug_chk CHECK (char_length(slug) BETWEEN 1 AND 200),
  source       TEXT NOT NULL CONSTRAINT featured_state_source_chk CHECK (source IN ('engine', 'manual')),
  since        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A manual pick's end; NULL with source 'manual' is a pin with no end.
  pinned_until TIMESTAMPTZ,
  -- The dashboard user who pinned it; NULL for the engine.
  set_by       TEXT CONSTRAINT featured_state_set_by_chk CHECK (set_by IS NULL OR char_length(set_by) <= 320),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT featured_state_pin_chk CHECK (source = 'manual' OR pinned_until IS NULL)
);

CREATE TABLE IF NOT EXISTS discovery_runs (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ran_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  featured_slug TEXT,
  leader_slug   TEXT,
  changed       BOOLEAN NOT NULL,
  reason        TEXT NOT NULL CONSTRAINT discovery_runs_reason_chk CHECK (char_length(reason) <= 64),
  published     BOOLEAN NOT NULL DEFAULT false,
  scores        JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS discovery_runs_ran_at_idx ON discovery_runs (ran_at DESC);
CREATE INDEX IF NOT EXISTS discovery_runs_published_idx ON discovery_runs (ran_at DESC) WHERE published;
