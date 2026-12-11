-- HallPass — migration: the featured-game engine ("discovery").
--
-- See `app/lib/discovery/schema.sql` for the canonical DDL and commentary; keep
-- the two in lockstep. Fully idempotent; whole file in one transaction. Touches
-- no existing table.

BEGIN;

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

COMMIT;
