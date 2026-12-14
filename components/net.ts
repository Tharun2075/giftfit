// Free hosting sleeps after idle; the first request can fail at the network level or get a
// 502/503/504 while it wakes. Retry those quietly and tell the caller so it can show a calm state.
export const WAKING = "Waking up, a few seconds...";
const DELAYS = [1000, 2000, 3000, 5000, 8000, 10000, 12000];
export async function fetchRetry(url: string, init?: RequestInit, onWait?: (waiting: boolean) => void): Promise<Response> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, init);
      if (![502, 503, 504].includes(r.status) || i >= DELAYS.length) {
        onWait?.(false);
        return r;
      }
    } catch (e) {
      if (i >= DELAYS.length) {
        onWait?.(false);
        throw e;
      }
    }
    onWait?.(true);
    await new Promise((res) => setTimeout(res, DELAYS[i]));
  }
}
