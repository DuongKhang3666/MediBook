'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { catalogApi, catalogKeys } from '../api/catalog-api';

export function DoctorReviews({ doctorId }: { doctorId: string }) {
  const [page, setPage] = useState(1);
  const reviews = useQuery({
    queryKey: catalogKeys.reviews(doctorId, page),
    queryFn: () => catalogApi.reviews(doctorId, page),
    placeholderData: (prev) => prev,
  });
  const total = reviews.data?.meta.total ?? 0;
  const pageSize = reviews.data?.meta.pageSize ?? 20;

  return (
    <section aria-labelledby="reviews-heading" className="space-y-3">
      <h2 id="reviews-heading" className="text-lg font-semibold">
        Đánh giá của bệnh nhân
      </h2>
      {reviews.isPending ? (
        <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
      ) : reviews.isError || total === 0 ? (
        <p className="text-sm text-slate-600">Chưa có đánh giá nào.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {reviews.data.data.map((r) => (
              <li key={r.id} className="space-y-1 p-4 text-sm">
                <p className="flex justify-between gap-2">
                  <span className="font-medium">{r.patientName}</span>
                  <span className="text-amber-500" aria-label={`${r.rating} trên 5 sao`}>
                    {'★'.repeat(r.rating)}
                    <span className="text-slate-300">{'★'.repeat(5 - r.rating)}</span>
                  </span>
                </p>
                {r.comment ? <p className="text-slate-700">{r.comment}</p> : null}
                <p className="text-xs text-slate-500">{formatDateTime(r.createdAt)}</p>
              </li>
            ))}
          </ul>
          {total > page * pageSize ? (
            <Button variant="secondary" onClick={() => setPage(page + 1)}>
              Xem thêm
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
