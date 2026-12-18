/** Runs once when the server starts: opens the database and starts the Drive auto-sync clock. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { db } = await import("@/server/db");
  db();
  const { startScheduler } = await import("@/server/sync");
  startScheduler();
  // Calendars and newsletters that events are fetched from are read again on their own clock.
  const { startFeedClock } = await import("@/server/feeds");
  startFeedClock();
  const { clearStaleUploads } = await import("@/server/uploads");
  clearStaleUploads();
  // Events and files that had not reached Drive when the server last stopped are picked up again.
  const { queueMissingCopies } = await import("@/server/mirror");
  setTimeout(() => {
    try {
      queueMissingCopies();
    } catch (error) {
      console.error("[drive copy]", error);
    }
  }, 15_000).unref?.();
}
