'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { clinicToday, formatVnd } from '@/lib/format';
import { adminApi } from '../api';
import { RevenueChart } from './revenue-chart';
import { Filter, inputClass, PageHeader, QueryState } from './ui';

function daysAgo(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;

export function AdminOverview() {
  const today = clinicToday();
  const [from, setFrom] = useState(daysAgo(today, 29));
  const [to, setTo] = useState(today);
  const [groupBy, setGroupBy] = useState<'day' | 'month'>('day');
  const overview = useQuery({
    queryKey: ['admin', 'overview', from, to],
    queryFn: () => adminApi.overview({ from, to }),
  });
  const revenue = useQuery({
    queryKey: ['admin', 'revenue', from, to, groupBy],
    queryFn: () => adminApi.revenue({ from, to, groupBy }),
  });
  const o = overview.data;
  const maxSpecialty = Math.max(1, ...(o?.bySpecialty.map((s) => s.count) ?? []));

  return (
    <div className="space-y-6">
      <PageHeader title="Tổng quan">
        <div className="flex flex-wrap gap-3">
          <Filter label="Từ ngày">
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              className={inputClass}
            />
          </Filter>
          <Filter label="Đến ngày">
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              className={inputClass}
            />
          </Filter>
        </div>
      </PageHeader>

      <QueryState pending={overview.isPending} error={overview.error} empty={false}>
        {o ? (
          <>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ['Doanh thu', formatVnd(o.revenue)],
                ['Lịch đã đặt', String(o.appointments)],
                ['Tỉ lệ huỷ', pct(o.cancelRate)],
                ['Tỉ lệ không đến', pct(o.noShowRate)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-slate-200 bg-white p-4">
                  <dt className="text-sm text-slate-500">{k}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Doanh thu</h2>
                <div role="group" aria-label="Nhóm theo" className="flex gap-1 text-sm">
                  {(['day', 'month'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={groupBy === g}
                      onClick={() => setGroupBy(g)}
                      className={`rounded-lg px-3 py-1 ${groupBy === g ? 'bg-brand-600 text-white' : 'ring-1 ring-slate-300'}`}
                    >
                      {g === 'day' ? 'Ngày' : 'Tháng'}
                    </button>
                  ))}
                </div>
              </div>
              <QueryState pending={revenue.isPending} error={revenue.error} empty={false}>
                {revenue.data ? <RevenueChart points={revenue.data} /> : null}
              </QueryState>
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="font-semibold">Lịch theo chuyên khoa</h2>
                {o.bySpecialty.length === 0 ? (
                  <p className="text-sm text-slate-500">Chưa có lịch trong khoảng này.</p>
                ) : (
                  <ul className="space-y-2">
                    {o.bySpecialty.map((s) => (
                      <li key={s.specialtyId} className="space-y-1 text-sm">
                        <div className="flex justify-between">
                          <span>{s.name}</span>
                          <span className="tabular-nums text-slate-600">{s.count}</span>
                        </div>
                        <div aria-hidden className="h-2 rounded bg-slate-100">
                          <div
                            className="h-2 rounded bg-brand-500"
                            style={{ width: `${(s.count / maxSpecialty) * 100}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="font-semibold">Bác sĩ nổi bật</h2>
                {o.topDoctors.length === 0 ? (
                  <p className="text-sm text-slate-500">Chưa có dữ liệu.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs uppercase text-slate-500">
                      <tr>
                        <th scope="col" className="py-1">
                          Bác sĩ
                        </th>
                        <th scope="col" className="py-1 text-right">
                          Lịch
                        </th>
                        <th scope="col" className="py-1 text-right">
                          Doanh thu
                        </th>
                        <th scope="col" className="py-1 text-right">
                          Sao
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {o.topDoctors.map((d) => (
                        <tr key={d.doctorId}>
                          <td className="py-1.5">{d.fullName}</td>
                          <td className="py-1.5 text-right tabular-nums">{d.appointments}</td>
                          <td className="py-1.5 text-right tabular-nums">{formatVnd(d.revenue)}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {d.ratingAvg.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
            <p className="text-xs text-slate-500">
              Đã khám {o.completed} · Đã huỷ {o.cancelled} · Không đến {o.noShow}. Tỉ lệ tính trên
              các lịch đã xác nhận có giờ khám trong khoảng {o.from} – {o.to}.
            </p>
          </>
        ) : null}
      </QueryState>
    </div>
  );
}
