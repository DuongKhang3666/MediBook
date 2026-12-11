'use client';

import type { SlotView } from '@medibook/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useSlotSocket } from '@/features/booking/hooks/use-slot-socket';
import { HoldPanel } from '@/features/appointments/components/hold-panel';
import { describeError } from '@/features/auth/components/form-error';
import { clinicHour, clinicToday, formatClinicDate, formatTime } from '@/lib/format';
import { catalogApi, catalogKeys } from '../api/catalog-api';

function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

const STATUS_LABEL: Record<SlotView['status'], string> = {
  AVAILABLE: 'còn trống',
  HELD: 'đang có người giữ',
  BOOKED: 'đã được đặt',
  UNAVAILABLE: 'không thể đặt',
};

/**
 * Month availability + the day's slot grid (SYSTEM_DESIGN 13.3). AVAILABLE slots are selectable;
 * the hold panel places the hold.
 */
export function DoctorSlots({ doctorId, fee }: { doctorId: string; fee: number }) {
  const today = clinicToday();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [picked, setPicked] = useState<string | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  const availability = useQuery({
    queryKey: catalogKeys.availability(doctorId, month),
    queryFn: () => catalogApi.availability(doctorId, month),
  });
  const days = availability.data?.days ?? [];
  const date = picked ?? days[0]?.date ?? null;

  const [announcement, setAnnouncement] = useState('');
  /** Slot this tab is holding right now, so its own `slot:held` event is not announced. */
  const ownHold = useRef<string | null>(null);
  // Join the day's room before fetching, so no event falls between fetch and join (7.4).
  const { ready } = useSlotSocket(doctorId, date, {
    onRemoteHold: (slotId) => {
      if (slotId === ownHold.current) return;
      const s = slots.data?.slots.find((x) => x.id === slotId);
      if (s) setAnnouncement(`Khung giờ ${formatTime(s.startAt)} vừa có người chọn`);
    },
    onBooked: (slotId) => {
      const s = slots.data?.slots.find((x) => x.id === slotId);
      if (s) setAnnouncement(`Khung giờ ${formatTime(s.startAt)} vừa được đặt`);
    },
  });
  const slots = useQuery({
    queryKey: catalogKeys.slots(doctorId, date ?? ''),
    queryFn: () => catalogApi.slots(doctorId, date!),
    enabled: date !== null && ready,
  });

  const changeMonth = (delta: number) => {
    setMonth(addMonths(month, delta));
    setPicked(null);
    setSelectedSlotId(null);
  };
  // A slot that stops being AVAILABLE (taken by someone else) drops out of the selection.
  const selected =
    slots.data?.slots.find((s) => s.id === selectedSlotId && s.status === 'AVAILABLE') ?? null;

  return (
    <section aria-labelledby="slots-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="slots-heading" className="text-lg font-semibold">
          Lịch khám
        </h2>
        <div className="flex items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            disabled={month <= thisMonth}
            aria-label="Tháng trước"
            className="rounded-lg border border-slate-300 px-2 py-1 disabled:opacity-40"
          >
            ‹
          </button>
          <span className="min-w-32 text-center font-medium capitalize">{monthLabel(month)}</span>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            aria-label="Tháng sau"
            className="rounded-lg border border-slate-300 px-2 py-1"
          >
            ›
          </button>
        </div>
      </div>

      {availability.isPending ? (
        <div className="h-12 animate-pulse rounded-lg bg-slate-100" />
      ) : availability.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(availability.error)}
        </p>
      ) : days.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600">
          Không còn ngày trống trong tháng này.
        </p>
      ) : (
        <div
          role="radiogroup"
          aria-label="Chọn ngày khám"
          className="flex gap-2 overflow-x-auto pb-1"
        >
          {days.map((d) => {
            const selected = d.date === date;
            return (
              <button
                key={d.date}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setPicked(d.date);
                  setSelectedSlotId(null);
                }}
                className={`shrink-0 rounded-lg border px-3 py-2 text-left text-sm transition ${
                  selected
                    ? 'border-brand-600 bg-brand-50 text-brand-700'
                    : 'border-slate-300 bg-white hover:border-brand-300'
                }`}
              >
                <span className="block font-medium">
                  {d.date.slice(8)}/{d.date.slice(5, 7)}
                </span>
                <span className="block text-xs text-slate-500">{d.availableCount} trống</span>
              </button>
            );
          })}
        </div>
      )}

      {date ? (
        <div className="space-y-3">
          <p className="text-sm font-medium capitalize text-slate-700">{formatClinicDate(date)}</p>
          <p
            role="status"
            aria-live="polite"
            className={
              announcement ? 'rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800' : 'sr-only'
            }
          >
            {announcement}
          </p>
          {slots.isPending ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {Array.from({ length: 10 }, (_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : slots.isError ? (
            <p role="alert" className="text-sm text-red-600">
              {describeError(slots.error)}
            </p>
          ) : (
            <SlotGrid
              slots={slots.data.slots}
              selectedId={selected?.id ?? null}
              onSelect={setSelectedSlotId}
            />
          )}
          {selected ? (
            <HoldPanel
              doctorId={doctorId}
              date={date}
              slot={selected}
              fee={fee}
              onHolding={(slotId) => {
                ownHold.current = slotId;
              }}
              onCancel={() => setSelectedSlotId(null)}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function SlotGrid({
  slots,
  selectedId,
  onSelect,
}: {
  slots: SlotView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const groups = [
    { label: 'Buổi sáng', items: slots.filter((s) => clinicHour(s.startAt) < 12) },
    { label: 'Buổi chiều', items: slots.filter((s) => clinicHour(s.startAt) >= 12) },
  ].filter((g) => g.items.length > 0);
  if (groups.length === 0)
    return <p className="text-sm text-slate-600">Ngày này không có khung giờ.</p>;
  const mine = slots.some((s) => s.heldByMe);
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.label} className="space-y-2">
          <h3 className="text-sm font-medium text-slate-600">{g.label}</h3>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {g.items.map((s) => (
              <li key={s.id}>
                <SlotButton slot={s} selected={s.id === selectedId} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {mine ? (
        <p className="text-sm text-slate-600">
          Bạn đang giữ một khung giờ (viền xanh).{' '}
          <Link href="/me/appointments" className="font-medium text-brand-600 hover:underline">
            Tiếp tục thanh toán
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function SlotButton({
  slot,
  selected,
  onSelect,
}: {
  slot: SlotView;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const time = formatTime(slot.startAt);
  const base = 'block w-full rounded-lg border px-2 py-2 text-center text-sm transition';
  if (slot.status === 'AVAILABLE') {
    return (
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${time}, ${STATUS_LABEL.AVAILABLE}`}
        onClick={() => onSelect(slot.id)}
        className={`${base} font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
          selected
            ? 'border-brand-600 bg-brand-600 text-white'
            : 'border-brand-300 bg-white text-brand-700 hover:bg-brand-50'
        }`}
      >
        {time}
      </button>
    );
  }
  const label = slot.heldByMe ? 'bạn đang giữ' : STATUS_LABEL[slot.status];
  return (
    <span
      aria-label={`${time}, ${label}`}
      className={`${base} ${
        slot.heldByMe
          ? 'border-2 border-brand-600 bg-brand-50 font-medium text-brand-700'
          : slot.status === 'BOOKED'
            ? 'border-slate-200 bg-slate-50 text-slate-400 line-through'
            : 'border-slate-200 bg-slate-100 text-slate-400'
      }`}
    >
      {slot.status === 'HELD' && !slot.heldByMe ? <span aria-hidden>⏱ </span> : null}
      {time}
    </span>
  );
}
