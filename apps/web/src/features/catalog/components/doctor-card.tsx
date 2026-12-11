import type { DoctorSummary } from '@medibook/shared';
import Link from 'next/link';
import { formatVnd } from '@/lib/format';
import { Rating } from './rating';

export function DoctorCard({ doctor }: { doctor: DoctorSummary }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-brand-300 hover:shadow-sm">
      <Link href={`/doctors/${doctor.id}`} className="flex gap-4 focus-visible:outline-none">
        <Avatar name={doctor.fullName} url={doctor.avatarUrl} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-brand-600">
            {doctor.specialty.name}
          </p>
          <h2 className="truncate font-semibold text-slate-900">
            {doctor.title} {doctor.fullName}
          </h2>
          <Rating avg={doctor.ratingAvg} count={doctor.ratingCount} />
          <p className="text-sm text-slate-600">
            {doctor.yearsOfExperience} năm kinh nghiệm ·{' '}
            <span className="font-medium text-slate-900">{formatVnd(doctor.consultationFee)}</span>
          </p>
          {!doctor.isAcceptingBookings ? (
            <p className="text-xs font-medium text-amber-700">Tạm ngừng nhận lịch</p>
          ) : null}
        </div>
      </Link>
    </li>
  );
}

export function Avatar({
  name,
  url,
  size = 56,
}: {
  name: string;
  url: string | null;
  size?: number;
}) {
  const initials = name
    .split(/\s+/)
    .slice(-2)
    .map((p) => p.charAt(0))
    .join('')
    .toUpperCase();
  return url ? (
    // Avatars come from the public MinIO/R2 bucket or Google; plain img avoids per-host config.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700"
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}
