import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DoctorSearch } from '@/features/catalog/components/doctor-search';

export const metadata: Metadata = {
  title: 'Tìm bác sĩ',
  description: 'Tìm bác sĩ theo chuyên khoa, tên và ngày còn trống lịch.',
};

export default function DoctorsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Tìm bác sĩ</h1>
      {/* useSearchParams needs a Suspense boundary for static rendering. */}
      <Suspense fallback={<div className="h-24 animate-pulse rounded-xl bg-slate-100" />}>
        <DoctorSearch />
      </Suspense>
    </div>
  );
}
