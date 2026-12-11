/**
 * HallPass — the discovery engine's codes in words, for the dashboard and
 * its action messages. Client-safe and pure.
 */

import type { Ineligible, ScoreWeights } from "./score";
import type { SelectionReason } from "./select";

export const REASON_LABEL: Record<SelectionReason, string> = {
  pinned: "Pinned by hand; the engine is waiting for the pin to end.",
  "no-eligible-game": "No game had enough players to qualify, so nothing changed.",
  "filled-empty-slot": "Nothing was featured, so the top game was.",
  "current-unfeaturable": "The featured game left the catalogue or does not run on desktop, so it was replaced.",
  "already-leading": "The featured game is the top-scoring game.",
  "min-tenure": "A better game exists, but the featured game has not had its 12 hours yet.",
  "below-margin": "A better game exists, but not by the 20% needed to switch.",
  "challenger-won": "A game scored at least 20% higher, so it took over.",
};

export const INELIGIBLE_LABEL: Record<Ineligible, string> = {
  "too-few-devices": "Too few players",
  "not-on-desktop": "Phone only",
};

export const PART_LABEL: Record<keyof ScoreWeights, string> = {
  popularity: "Plays",
  devices: "Players",
  growth: "Growth",
  returning: "Returning",
  discovery: "Discovery",
};
