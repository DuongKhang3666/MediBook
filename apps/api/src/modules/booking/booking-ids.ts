import { randomBytes } from 'node:crypto';

/**
 * Patient-level hold marker (SYSTEM_DESIGN 6.4 step 6): `patient:hold:{userId}` = appointmentId.
 * Informational only: "one hold per patient" is enforced in the DB (the hold transaction cancels
 * the patient's other PENDING_PAYMENT appointments under a per-patient advisory lock).
 * Removed with compare-and-delete, like the slot key.
 */
export function patientHoldKey(userId: string): string {
  return `patient:hold:${userId}`;
}

/** No 0/O, 1/I: codes are read aloud and typed at the clinic desk. 32 symbols = 5 bits each. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/** Human booking code, e.g. `MB7K2QX9PA` (32^8 ≈ 10^12 values; collisions are retried). */
export function generateAppointmentCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = 'MB';
  for (const b of bytes) code += CODE_ALPHABET[b & 31];
  return code;
}

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * cuid-shaped id (`c` + base36 time + 16 random chars) generated before the INSERT, because the
 * Redis hold value must carry the appointment id (SYSTEM_DESIGN 6.4 step 3). Never contains ":".
 */
export function newAppointmentId(): string {
  const bytes = randomBytes(16);
  let rand = '';
  for (const b of bytes) rand += ID_ALPHABET[b % 36];
  return `c${Date.now().toString(36)}${rand}`;
}
