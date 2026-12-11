/** Shared made-up catalogue rows for the discovery tests. Not shipped code. */
import type { Game } from "../games";
import type { GameMetrics } from "./score";

export function game(slug: string, extra: Partial<Game> = {}): Game {
  return {
    slug,
    title: slug,
    tagline: "",
    description: "",
    category: "Arcade",
    tags: [],
    gradient: ["#000", "#111"],
    accent: "#fff",
    art: "swarm",
    ...extra,
  };
}

export function metrics(slug: string, m: Partial<Omit<GameMetrics, "slug">> = {}): GameMetrics {
  return { slug, plays7d: 0, devices7d: 0, recent72h: 0, prior72h: 0, returning7d: 0, ...m };
}
