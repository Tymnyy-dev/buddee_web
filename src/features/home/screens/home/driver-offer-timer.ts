const storagePrefix = 'buddee-offer-deadline:';
const offerDurationMs = 30_000;

/** Starts a browser-only timer and reuses it after a page reload. */
export function readOrStartOfferDeadline(offerId: string, now: number): number {
  const deadline = now + offerDurationMs;
  try {
    const key = storagePrefix + offerId;
    const stored = Number(sessionStorage.getItem(key));
    if (Number.isSafeInteger(stored) && stored > 0) return stored;
    sessionStorage.setItem(key, String(deadline));
  } catch {
    // The active page can still keep the deadline in memory.
  }
  return deadline;
}

/** Checks the current time when a driver tries to act on an offer. */
export function hasOfferDeadlinePassed(deadline: number | undefined): boolean {
  return deadline === undefined || Date.now() >= deadline;
}
