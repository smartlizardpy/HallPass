"use server";

/**
 * HallPass dashboard — DISCOVERY server actions: run the featured-game engine
 * now, and end a pin.
 *
 * Same shape as the curation actions: `requireRole(SITE_WRITE_ROLE)` first, the one
 * fallible step in a try, and `redirect()` OUTSIDE it (it reports through a
 * thrown control signal a catch-all would swallow).
 *
 * "Run now" is the same run the hourly job makes, through the same binding
 * (`runDiscoveryLive`), so it obeys the same brakes: pressing it cannot switch
 * the featured game early, only bring forward a switch that is already due.
 */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/app/lib/auth";
import { SITE_WRITE_ROLE } from "@/app/lib/permissions";
import { discoveryStore } from "@/app/lib/discovery";
import { runDiscoveryLive } from "@/app/lib/discovery/run";
import { REASON_LABEL } from "@/app/lib/discovery/labels";

function target(key: "ok" | "error", message: string): string {
  return `/dashboard/discovery?${key}=${encodeURIComponent(message)}`;
}

export async function runNowAction(): Promise<void> {
  await requireRole(SITE_WRITE_ROLE);

  let message: string;
  let failed = false;
  try {
    const report = await runDiscoveryLive();
    if (!report.ok) {
      failed = true;
      message = report.reason;
    } else {
      message = report.changed
        ? `Featured ${report.featured}. ${REASON_LABEL[report.reason]}`
        : `Kept ${report.featured ?? "nothing"}. ${REASON_LABEL[report.reason]}`;
    }
  } catch (error) {
    failed = true;
    message = `Run failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  revalidatePath("/dashboard/discovery");
  redirect(target(failed ? "error" : "ok", message));
}

/**
 * End a manual pin now. The game stays featured and becomes the engine's own
 * pick, keeping its start time (the store only restarts `since` when the game
 * changes), so the usual brakes apply from here.
 */
export async function unpinAction(): Promise<void> {
  const { email } = await requireRole(SITE_WRITE_ROLE);

  let failed = false;
  try {
    const state = await discoveryStore.getState();
    if (state && state.source === "manual") {
      await discoveryStore.setState({ slug: state.slug, source: "engine", pinnedUntil: null, setBy: null });
      console.info(`Discovery: ${email} ended the pin on ${state.slug}.`);
    }
  } catch {
    failed = true;
  }
  if (failed) redirect(target("error", "Could not end the pin."));
  revalidatePath("/dashboard/discovery");
  redirect(target("ok", "Pin ended — the featured game is automatic again."));
}
