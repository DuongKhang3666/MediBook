import { overlaps, type TimeRange } from './slot-computation';
import { type DbSlotStatus } from './slot-view';

/**
 * Pure planning for slot generation / regeneration. The invariant it maintains for a doctor:
 * among future slots that are not BLOCKED (i.e. bookable or booked), no two overlap in time.
 */

export interface ExistingSlot extends TimeRange {
  id: string;
  status: DbSlotStatus;
  /** Any Appointment row (any status) references it: FK RESTRICT, so it can never be deleted. */
  hasAppointments: boolean;
}

function rangeKey(r: TimeRange): string {
  return `${r.startAt.getTime()}|${r.endAt.getTime()}`;
}

/**
 * Slots regeneration would like to delete: future, not an exact match of the new schedule,
 * not BOOKED and without appointment history. The caller must still exclude held slots and
 * delete with a conditional statement.
 */
export function deletionCandidates(
  existing: readonly ExistingSlot[],
  computed: readonly TimeRange[],
  now: Date,
): string[] {
  const wanted = new Set(computed.map(rangeKey));
  return existing
    .filter(
      (s) =>
        s.startAt >= now && s.status !== 'BOOKED' && !s.hasAppointments && !wanted.has(rangeKey(s)),
    )
    .map((s) => s.id);
}

export interface SurvivorPlan {
  /** AVAILABLE -> BLOCKED (conditional on AVAILABLE). */
  block: string[];
  /** BLOCKED -> AVAILABLE (conditional on BLOCKED). */
  unblock: string[];
  /** BOOKED slots that no longer fit the schedule: need cancel + refund (Phase 3/4). */
  bookedConflicts: string[];
  create: TimeRange[];
}

/**
 * Full reconcile (`regenerate-doctor-slots`) over the slots that survived deletion.
 * - Future survivor matching the schedule exactly: keep; unblock if BLOCKED.
 * - Future survivor not matching (held, or has appointment history): BLOCKED if AVAILABLE;
 *   BOOKED ones are reported as conflicts and left alone.
 * - "Live" slots that stay outside the schedule (BOOKED conflicts, and slots already started)
 *   must not overlap anything bookable: matched slots overlapping them are blocked and computed
 *   slots overlapping them are not created. Overlap with a BLOCKED slot is harmless.
 * - Create computed future slots whose startAt is free (unique (doctorId, startAt)).
 */
export function planFullReconcile(
  survivors: readonly ExistingSlot[],
  computed: readonly TimeRange[],
  now: Date,
): SurvivorPlan {
  const wanted = new Set(computed.map(rangeKey));
  const block: string[] = [];
  const unblock: string[] = [];
  const bookedConflicts: string[] = [];
  const live: TimeRange[] = [];
  const matched: ExistingSlot[] = [];

  for (const s of survivors) {
    if (s.startAt < now) {
      if (s.status !== 'BLOCKED') live.push(s); // already started: never touched
    } else if (wanted.has(rangeKey(s))) {
      matched.push(s);
    } else if (s.status === 'BOOKED') {
      bookedConflicts.push(s.id);
      live.push(s);
    } else if (s.status === 'AVAILABLE') {
      block.push(s.id);
    }
  }

  for (const s of matched) {
    const clashes = live.some((l) => overlaps(s, l));
    if (clashes && s.status === 'AVAILABLE') block.push(s.id);
    else if (!clashes && s.status === 'BLOCKED') unblock.push(s.id);
  }

  const takenStarts = new Set(survivors.map((s) => s.startAt.getTime()));
  const create = computed.filter(
    (c) =>
      c.startAt >= now &&
      !takenStarts.has(c.startAt.getTime()) &&
      !live.some((l) => overlaps(c, l)),
  );
  return { block, unblock, bookedConflicts, create };
}

/**
 * Create-only (`generate-slots`): never deletes or changes existing rows. A computed slot is
 * skipped when its start is taken or when it overlaps any existing non-BLOCKED slot (e.g. old
 * slots of a previous duration that regeneration has not reconciled yet).
 */
export function planCreateOnly(
  existing: readonly ExistingSlot[],
  computed: readonly TimeRange[],
  now: Date,
): TimeRange[] {
  const takenStarts = new Set(existing.map((s) => s.startAt.getTime()));
  const live = existing.filter((s) => s.status !== 'BLOCKED');
  return computed.filter(
    (c) =>
      c.startAt >= now &&
      !takenStarts.has(c.startAt.getTime()) &&
      !live.some((l) => overlaps(c, l)),
  );
}
