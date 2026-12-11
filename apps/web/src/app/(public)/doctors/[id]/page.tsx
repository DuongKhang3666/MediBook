import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { DoctorReviews } from '@/features/catalog/components/doctor-reviews';
import { DoctorSlots } from '@/features/catalog/components/doctor-slots';
import { Rating } from '@/features/catalog/components/rating';
import { fetchDoctorForPage } from '@/features/catalog/server';
import { formatVnd } from '@/lib/format';

/** ISR (SYSTEM_DESIGN 15): profile is static for SEO; slots are always fetched on the client. */
export const revalidate = 300;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doctor = await fetchDoctorForPage((await params).id);
  if (!doctor) return { title: 'Không tìm thấy bác sĩ' };
  return {
    title: `${doctor.title} ${doctor.fullName}, ${doctor.specialty.name}`,
    description:
      doctor.bio?.slice(0, 160) ?? `Đặt lịch khám ${doctor.specialty.name} trên MediBook.`,
  };
}

export default async function DoctorPage({ params }: Props) {
  const doctor = await fetchDoctorForPage((await params).id);
  if (!doctor) notFound();

  return (
    <div className="space-y-8">
      <Link href="/doctors" className="text-sm text-brand-600 hover:underline">
        ← Danh sách bác sĩ
      </Link>
      <section className="flex flex-col gap-5 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row">
        <Avatar name={doctor.fullName} url={doctor.avatarUrl} size={96} />
        <div className="space-y-2">
          <p className="text-sm font-medium uppercase tracking-wide text-brand-600">
            {doctor.specialty.name}
          </p>
          <h1 className="text-2xl font-bold">
            {doctor.title} {doctor.fullName}
          </h1>
          <Rating avg={doctor.ratingAvg} count={doctor.ratingCount} />
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:flex">
            <dt className="text-slate-500">Kinh nghiệm</dt>
            <dd className="font-medium">{doctor.yearsOfExperience} năm</dd>
            <dt className="text-slate-500">Phí khám</dt>
            <dd className="font-medium">{formatVnd(doctor.consultationFee)}</dd>
            <dt className="text-slate-500">Thời lượng</dt>
            <dd className="font-medium">{doctor.slotDurationMin} phút</dd>
          </dl>
          {doctor.bio ? <p className="whitespace-pre-line text-slate-700">{doctor.bio}</p> : null}
        </div>
      </section>

      {doctor.isAcceptingBookings ? (
        <DoctorSlots doctorId={doctor.id} fee={doctor.consultationFee} />
      ) : (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Bác sĩ đang tạm ngừng nhận lịch khám.
        </p>
      )}
      <DoctorReviews doctorId={doctor.id} />
    </div>
  );
}
