'use client';

import {
  type BookingSubscribePayload,
  type DoctorSlotsResponse,
  type SlotBlockedPayload,
  type SlotBookedPayload,
  type SlotHeldPayload,
  type SlotReleasedPayload,
  type SlotsChangedPayload,
  SocketEvent,
  type SlotView,
} from '@medibook/shared';
import { type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getBookingSocket } from '@/lib/socket';

/** Same keys as `catalogKeys.slots` / `catalogKeys.availability`. */
export const slotsQueryKey = (doctorId: string, date: string) => ['slots', doctorId, date] as const;
export const availabilityQueryKey = (doctorId: string, month: string) =>
  ['availability', doctorId, month] as const;

/** If the server never acknowledges the subscription, let the grid load anyway after this. */
const READY_FALLBACK_MS = 2_000;

export interface UseSlotSocketOptions {
  /**
   * A slot shown as bookable in the cache was just held by someone. Also fires for the caller's
   * own hold if the cache does not mark it `heldByMe` yet: compare `slotId` with your own hold.
   * Use it for an aria-live message or a toast.
   */
  onRemoteHold?: (slotId: string) => void;
  /** A slot was booked (e.g. the slot the user was looking at). */
  onBooked?: (slotId: string) => void;
}

export interface SlotSocketState {
  /**
   * True once this socket joined the day's room (or after a short fallback if the socket is
   * unreachable). Pass it as the slots query's `enabled` flag to fetch strictly after joining,
   * so no event can fall between the fetch and the join (SYSTEM_DESIGN 7.4).
   */
  ready: boolean;
  connected: boolean;
}

type SubscribeAck = { ok: true } | { ok: false; error: string };

/**
 * Live slot grid for one doctor and clinic day (SYSTEM_DESIGN 7.4): subscribe to
 * `doctor:{doctorId}:{date}` first, patch the TanStack Query cache from events, and refetch
 * after every (re)connection because events missed while offline are not replayed.
 */
export function useSlotSocket(
  doctorId: string | null | undefined,
  date: string | null | undefined,
  options: UseSlotSocketOptions = {},
): SlotSocketState {
  const queryClient = useQueryClient();
  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });
  const roomId = doctorId && date ? `${doctorId}|${date}` : null;
  /** Room for which `ready` was reached (ready resets when the room changes). */
  const [readyRoom, setReadyRoom] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!doctorId || !date) return;
    const socket = getBookingSocket();
    const room: BookingSubscribePayload = { doctorId, date };
    const id = `${doctorId}|${date}`;
    const key = slotsQueryKey(doctorId, date);
    let disposed = false;

    const markReady = () => {
      if (!disposed) setReadyRoom(id);
    };
    const refetch = () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({
        queryKey: availabilityQueryKey(doctorId, date.slice(0, 7)),
      });
    };

    // 1. Join first. Runs on the first connection and again after every reconnection (the
    //    server forgets rooms on disconnect).
    const join = () => {
      if (!disposed) setConnected(true);
      socket.emit(SocketEvent.BOOKING_SUBSCRIBE, room, (ack: SubscribeAck | undefined) => {
        if (disposed) return;
        markReady();
        // 2. Data fetched (or being fetched) before the join may have missed events: refetch.
        if (ack?.ok && hasStartedLoading(queryClient, key)) refetch();
      });
    };
    const onDisconnect = () => {
      if (!disposed) setConnected(false);
    };
    const fallback = setTimeout(markReady, READY_FALLBACK_MS);

    const onHeld = ({ slotId }: SlotHeldPayload) => {
      const before = findSlot(queryClient, key, slotId);
      patchSlot(queryClient, key, slotId, (s) =>
        s.status === 'AVAILABLE' || s.status === 'HELD' ? { ...s, status: 'HELD' } : s,
      );
      if (before?.status === 'AVAILABLE' && !before.heldByMe) {
        callbacks.current.onRemoteHold?.(slotId);
      }
    };
    const onReleased = ({ slotId }: SlotReleasedPayload) => {
      // A BOOKED slot is only freed by a cancelled booking, and a "released" may also be a late
      // event from a hold that ended before the booking: ask the server instead of guessing.
      if (findSlot(queryClient, key, slotId)?.status === 'BOOKED') {
        void queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      // A released hold. Slots the server shows as UNAVAILABLE (too soon, blocked) stay so.
      patchSlot(queryClient, key, slotId, (s) =>
        s.status === 'HELD' ? { ...s, status: 'AVAILABLE', heldByMe: false } : s,
      );
    };
    const onBooked = ({ slotId }: SlotBookedPayload) => {
      patchSlot(queryClient, key, slotId, (s) => ({ ...s, status: 'BOOKED', heldByMe: false }));
      callbacks.current.onBooked?.(slotId);
    };
    const onBlocked = ({ slotIds }: SlotBlockedPayload) => {
      for (const slotId of slotIds) {
        patchSlot(queryClient, key, slotId, (s) => ({
          ...s,
          status: 'UNAVAILABLE',
          heldByMe: false,
        }));
      }
    };
    const onSlotsChanged = (payload: SlotsChangedPayload) => {
      if (payload.doctorId === doctorId && payload.date === date) refetch();
    };

    socket.on('connect', join);
    socket.on('disconnect', onDisconnect);
    socket.on(SocketEvent.SLOT_HELD, onHeld);
    socket.on(SocketEvent.SLOT_RELEASED, onReleased);
    socket.on(SocketEvent.SLOT_BOOKED, onBooked);
    socket.on(SocketEvent.SLOT_BLOCKED, onBlocked);
    socket.on(SocketEvent.SLOTS_CHANGED, onSlotsChanged);
    if (socket.connected) join();

    return () => {
      disposed = true;
      clearTimeout(fallback);
      socket.off('connect', join);
      socket.off('disconnect', onDisconnect);
      socket.off(SocketEvent.SLOT_HELD, onHeld);
      socket.off(SocketEvent.SLOT_RELEASED, onReleased);
      socket.off(SocketEvent.SLOT_BOOKED, onBooked);
      socket.off(SocketEvent.SLOT_BLOCKED, onBlocked);
      socket.off(SocketEvent.SLOTS_CHANGED, onSlotsChanged);
      if (socket.connected) socket.emit(SocketEvent.BOOKING_UNSUBSCRIBE, room);
    };
  }, [doctorId, date, queryClient]);

  return { ready: roomId !== null && readyRoom === roomId, connected };
}

function hasStartedLoading(queryClient: QueryClient, key: QueryKey): boolean {
  const s = queryClient.getQueryState(key);
  return !!s && (s.dataUpdatedAt > 0 || s.fetchStatus === 'fetching');
}

function findSlot(queryClient: QueryClient, key: QueryKey, slotId: string): SlotView | undefined {
  return queryClient.getQueryData<DoctorSlotsResponse>(key)?.slots.find((s) => s.id === slotId);
}

function patchSlot(
  queryClient: QueryClient,
  key: QueryKey,
  slotId: string,
  update: (slot: SlotView) => SlotView,
): void {
  queryClient.setQueryData<DoctorSlotsResponse>(key, (old) => {
    if (!old || !old.slots.some((s) => s.id === slotId)) return old;
    return { ...old, slots: old.slots.map((s) => (s.id === slotId ? update(s) : s)) };
  });
}
