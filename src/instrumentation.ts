/** Runs once when the server starts: opens the database and starts the Drive auto-sync clock. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { db } = await import("@/server/db");
  db();
  const { startScheduler } = await import("@/server/sync");
  startScheduler();
}
