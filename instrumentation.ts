// Runs once when the server starts, so photos left by a stopped server go before any visit.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startSweeper } = await import("./lib/gifts");
  startSweeper();
  (await import("./lib/live")).warnBudget();
}
