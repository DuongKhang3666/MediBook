import { type TimeRange } from './slot-computation';
import { parsePatientHold, patientHoldValue, regenLockValue, slotHoldKey } from './slot-hold';
import {
  deletionCandidates,
  type ExistingSlot,
  planCreateOnly,
  planFullReconcile,
} from './slot-reconcile';

const NOW = new Date('2026-12-15T00:00:00Z');
const at = (hhmm: string): Date => new Date(`2026-12-16T${hhmm}:00Z`);
const range = (from: string, to: string): TimeRange => ({ startAt: at(from), endAt: at(to) });

function existing(
  id: string,
  from: string,
  to: string,
  status: ExistingSlot['status'] = 'AVAILABLE',
  hasAppointments = false,
): ExistingSlot {
  return { id, ...range(from, to), status, hasAppointments };
}

const starts = (r: TimeRange[]): string[] => r.map((x) => x.startAt.toISOString().slice(11, 16));

describe('deletionCandidates', () => {
  it('picks future, unmatched, unbooked slots without appointments', () => {
    const computed = [range('01:00', '01:30')];
    const slots = [
      existing('keep-match', '01:00', '01:30'),
      existing('del', '02:00', '02:30'),
      existing('del-blocked', '03:00', '03:30', 'BLOCKED'),
      existing('booked', '04:00', '04:30', 'BOOKED'),
      existing('history', '05:00', '05:30', 'AVAILABLE', true),
      { ...existing('past', '00:00', '00:30'), startAt: new Date('2026-12-14T23:50:00Z') },
    ];
    expect(deletionCandidates(slots, computed, NOW)).toEqual(['del', 'del-blocked']);
  });

  it('treats a different end (duration change) as unmatched', () => {
    const slots = [existing('old', '01:00', '01:30')];
    expect(deletionCandidates(slots, [range('01:00', '01:20')], NOW)).toEqual(['old']);
  });
});

describe('planFullReconcile', () => {
  it('blocks held leftovers, unblocks matches, reports booked conflicts, creates the rest', () => {
    const computed = [range('01:00', '01:30'), range('01:30', '02:00'), range('02:00', '02:30')];
    const survivors = [
      existing('matched-blocked', '01:00', '01:30', 'BLOCKED'),
      existing('held-leftover', '05:00', '05:30'),
      existing('booked-leftover', '06:00', '06:30', 'BOOKED'),
    ];
    const plan = planFullReconcile(survivors, computed, NOW);
    expect(plan.block).toEqual(['held-leftover']);
    expect(plan.unblock).toEqual(['matched-blocked']);
    expect(plan.bookedConflicts).toEqual(['booked-leftover']);
    expect(starts(plan.create)).toEqual(['01:30', '02:00']);
  });

  it('does not create or keep bookable slots overlapping a booked old-duration slot', () => {
    // Duration 30 -> 20: old 01:00-01:30 is BOOKED and survives.
    const computed = [range('01:00', '01:20'), range('01:20', '01:40'), range('01:40', '02:00')];
    const survivors = [
      existing('booked-old', '01:00', '01:30', 'BOOKED'),
      existing('matched-overlap', '01:20', '01:40'),
    ];
    const plan = planFullReconcile(survivors, computed, NOW);
    expect(plan.bookedConflicts).toEqual(['booked-old']);
    expect(plan.block).toEqual(['matched-overlap']);
    expect(starts(plan.create)).toEqual(['01:40']);
  });

  it('allows new slots to overlap a BLOCKED old slot, but not to reuse its start', () => {
    const computed = [range('01:00', '01:20'), range('01:20', '01:40')];
    const survivors = [existing('old-history', '01:00', '01:30', 'BLOCKED', true)];
    const plan = planFullReconcile(survivors, computed, NOW);
    expect(plan.block).toEqual([]);
    expect(starts(plan.create)).toEqual(['01:20']);
  });

  it('never touches slots that already started and avoids overlapping them', () => {
    const started: ExistingSlot = {
      id: 'started',
      startAt: new Date('2026-12-14T23:50:00Z'),
      endAt: new Date('2026-12-15T00:20:00Z'),
      status: 'AVAILABLE',
      hasAppointments: false,
    };
    const computed: TimeRange[] = [
      { startAt: new Date('2026-12-15T00:10:00Z'), endAt: new Date('2026-12-15T00:40:00Z') },
      { startAt: new Date('2026-12-15T00:40:00Z'), endAt: new Date('2026-12-15T01:10:00Z') },
    ];
    const plan = planFullReconcile([started], computed, NOW);
    expect(plan.block).toEqual([]);
    expect(plan.create.map((c) => c.startAt.toISOString())).toEqual(['2026-12-15T00:40:00.000Z']);
  });

  it('skips computed slots in the past', () => {
    const plan = planFullReconcile([], [range('01:00', '01:30')], new Date('2026-12-17T00:00:00Z'));
    expect(plan.create).toEqual([]);
  });
});

describe('planCreateOnly', () => {
  it('adds missing slots without overlapping existing non-blocked ones', () => {
    const computed = [range('01:00', '01:20'), range('01:20', '01:40'), range('01:40', '02:00')];
    const slots = [
      existing('old-available', '01:00', '01:30'),
      existing('blocked', '01:40', '02:10', 'BLOCKED'),
    ];
    // 01:00 start taken, 01:20 overlaps the AVAILABLE old slot, 01:40 start taken by BLOCKED.
    expect(planCreateOnly(slots, computed, NOW)).toEqual([]);
    expect(starts(planCreateOnly([], computed, NOW))).toEqual(['01:00', '01:20', '01:40']);
  });
});

describe('slot hold values', () => {
  it('round-trips a patient hold and rejects other values', () => {
    expect(slotHoldKey('abc')).toBe('slot:hold:abc');
    expect(parsePatientHold(patientHoldValue('appt1', 'user1'))).toEqual({
      appointmentId: 'appt1',
      userId: 'user1',
    });
    expect(parsePatientHold(regenLockValue('x'))).toBeNull();
    expect(parsePatientHold('appt1')).toBeNull();
    expect(parsePatientHold(null)).toBeNull();
  });
});
