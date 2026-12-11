/**
 * Offset between the server clock and this device's clock, so countdowns stay right on devices
 * whose clock is wrong (SYSTEM_DESIGN 6.4). Refined from `serverNow` fields (ms precision) and,
 * as a fallback, from the HTTP `Date` header of API responses (1s precision).
 */
let offsetMs = 0;
let precise = false;

/** Server time now, in ms since epoch. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** From a `serverNow` ISO string in a response body (best source). */
export function syncFromServerNow(iso: string, requestStartedAt?: number): void {
  const server = Date.parse(iso);
  if (Number.isNaN(server)) return;
  // Assume the server stamped the response halfway through the round trip.
  const local = requestStartedAt ? (requestStartedAt + Date.now()) / 2 : Date.now();
  offsetMs = server - local;
  precise = true;
}

/** From the `Date` header; ignored once a precise `serverNow` was seen. */
export function syncFromDateHeader(header: string | null): void {
  if (precise || !header) return;
  const server = Date.parse(header);
  if (Number.isNaN(server)) return;
  // Header has 1s resolution: only correct offsets that are clearly wrong.
  const candidate = server + 500 - Date.now();
  if (Math.abs(candidate - offsetMs) > 1500) offsetMs = candidate;
}

/** Test helper. */
export function resetServerClock(): void {
  offsetMs = 0;
  precise = false;
}
