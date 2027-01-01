import "server-only";

/**
 * Test hooks may run on a live-mode server only when its "Clothsy" is a fake on this same machine.
 * With the real address the hooks do nothing, whatever GIFTFIT_TEST_HOOKS says.
 */
export function fakeService(): boolean {
  try {
    return process.env.GIFTFIT_TEST_HOOKS === "1" && new URL(process.env.CLOTHSY_BASE_URL ?? "").hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

// On globalThis, so every route bundle in this process reads the same clock.
const shared = globalThis as unknown as { giftfitClockMs?: number };

/** The time every rule in the app goes by. Tests can move it: GIFTFIT_CLOCK_OFFSET_MS at start, or POST /api/test {op:"clock"}. */
export function now(): number {
  if (!fakeService()) return Date.now();
  shared.giftfitClockMs ??= Number(process.env.GIFTFIT_CLOCK_OFFSET_MS) || 0;
  return Date.now() + shared.giftfitClockMs;
}
export function setClock(offsetMs: number) {
  shared.giftfitClockMs = offsetMs;
}
