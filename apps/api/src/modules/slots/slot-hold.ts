import type Redis from 'ioredis';

/**
 * Redis hold keys (SYSTEM_DESIGN 6.3 layer 1). Phase 3 writes them; slot reads and regeneration
 * only read them (or briefly lock a free slot, see `regenLockValue`).
 *
 * Key:   `slot:hold:{slotId}`
 * Value: `hold:{appointmentId}:{userId}` for a patient hold. `userId` is the patient's User.id
 *        (not PatientProfile.id) so `GET /doctors/:id/slots` can compute `heldByMe` without a DB
 *        lookup. cuid ids never contain ":".
 *        `regen:{token}` while slot regeneration deletes a free slot (a short PX lock taken with
 *        SET NX, so a patient hold and a deletion can never both win).
 * Release: always compare-and-delete with the exact value written (`releaseHoldIfOwner`).
 */
export const SLOT_HOLD_KEY_PREFIX = 'slot:hold:';

export function slotHoldKey(slotId: string): string {
  return `${SLOT_HOLD_KEY_PREFIX}${slotId}`;
}

export function patientHoldValue(appointmentId: string, userId: string): string {
  return `hold:${appointmentId}:${userId}`;
}

export function regenLockValue(token: string): string {
  return `regen:${token}`;
}

export interface ParsedPatientHold {
  appointmentId: string;
  userId: string;
}

/** Null for anything that is not a well-formed patient hold (e.g. a regeneration lock). */
export function parsePatientHold(value: string | null | undefined): ParsedPatientHold | null {
  if (!value) return null;
  const parts = value.split(':');
  if (parts.length !== 3 || parts[0] !== 'hold' || !parts[1] || !parts[2]) return null;
  return { appointmentId: parts[1], userId: parts[2] };
}

/** Deletes the key only if it still holds `value` (never a blind DEL). Returns 1 if deleted. */
export const COMPARE_AND_DELETE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0`;

export async function releaseHoldIfOwner(
  redis: Redis,
  key: string,
  value: string,
): Promise<boolean> {
  const deleted = (await redis.eval(COMPARE_AND_DELETE_LUA, 1, key, value)) as number;
  return deleted === 1;
}
