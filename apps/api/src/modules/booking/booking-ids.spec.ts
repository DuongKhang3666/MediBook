import { generateAppointmentCode, newAppointmentId, patientHoldKey } from './booking-ids';
import { isUniqueViolation } from './prisma-errors';
import { Prisma } from '@prisma/client';

describe('booking ids', () => {
  it('generates MB + 8 unambiguous characters', () => {
    const codes = new Set(Array.from({ length: 2000 }, generateAppointmentCode));
    expect(codes.size).toBe(2000);
    for (const code of codes) expect(code).toMatch(/^MB[A-HJ-NP-Z2-9]{8}$/);
  });

  it('generates cuid-shaped appointment ids without ":"', () => {
    const id = newAppointmentId();
    expect(id).toMatch(/^c[0-9a-z]{20,}$/);
    expect(id.length).toBeLessThanOrEqual(40); // holdRequestSchema caps ids at 40
    expect(newAppointmentId()).not.toBe(id);
  });

  it('builds the per-patient hold key from User.id', () => {
    expect(patientHoldKey('u1')).toBe('patient:hold:u1');
  });
});

describe('isUniqueViolation', () => {
  const err = (target: unknown, code = 'P2002') =>
    new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 't', meta: { target } });

  it('matches P2002 and optionally the violated column', () => {
    expect(isUniqueViolation(err(['slotId']))).toBe(true);
    expect(isUniqueViolation(err(['slotId']), 'code')).toBe(false);
    expect(isUniqueViolation(err(['code']), 'code')).toBe(true);
    expect(isUniqueViolation(err('Appointment_code_key'), 'code')).toBe(true);
    expect(isUniqueViolation(err('appointment_active_slot_uniq'), 'code')).toBe(false);
    expect(isUniqueViolation(err(['code'], 'P2003'))).toBe(false);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
  });
});
