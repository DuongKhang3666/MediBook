import type { Metadata } from 'next';
import { MyRecords } from '@/features/records/components/my-records';

export const metadata: Metadata = { title: 'Hồ sơ khám' };

export default function MyRecordsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Hồ sơ khám</h1>
        <p className="text-sm text-slate-600">
          Kết quả xét nghiệm, đơn thuốc cũ… Chỉ bạn và bác sĩ có lịch khám với bạn mới xem được.
        </p>
      </div>
      <MyRecords />
    </div>
  );
}
