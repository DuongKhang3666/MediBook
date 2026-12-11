import { type DoctorDetail, type DoctorReview, type DoctorSummary } from '@medibook/shared';
import { type Prisma } from '@prisma/client';

export const doctorSummarySelect = {
  id: true,
  title: true,
  yearsOfExperience: true,
  consultationFee: true,
  ratingAvg: true,
  ratingCount: true,
  isAcceptingBookings: true,
  user: { select: { fullName: true, avatarUrl: true } },
  specialty: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.DoctorProfileSelect;

export const doctorDetailSelect = {
  ...doctorSummarySelect,
  bio: true,
  slotDurationMin: true,
} satisfies Prisma.DoctorProfileSelect;

type SummaryRow = Prisma.DoctorProfileGetPayload<{ select: typeof doctorSummarySelect }>;
type DetailRow = Prisma.DoctorProfileGetPayload<{ select: typeof doctorDetailSelect }>;

export function toDoctorSummary(row: SummaryRow): DoctorSummary {
  return {
    id: row.id,
    fullName: row.user.fullName,
    avatarUrl: row.user.avatarUrl,
    title: row.title,
    specialty: row.specialty,
    yearsOfExperience: row.yearsOfExperience,
    consultationFee: row.consultationFee,
    ratingAvg: Math.round(row.ratingAvg * 10) / 10,
    ratingCount: row.ratingCount,
    isAcceptingBookings: row.isAcceptingBookings,
  };
}

export function toDoctorDetail(row: DetailRow): DoctorDetail {
  return { ...toDoctorSummary(row), bio: row.bio, slotDurationMin: row.slotDurationMin };
}

/** "Nguyễn Văn An" -> "Nguyễn V. A.": reviews are public, patients are not. */
export function maskPatientName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1) return `${(parts[0] ?? '?').charAt(0)}.`;
  const [first, ...rest] = parts;
  return `${first} ${rest.map((p) => `${p.charAt(0)}.`).join(' ')}`;
}

export function toDoctorReview(row: {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
  patient: { user: { fullName: string } };
}): DoctorReview {
  return {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    patientName: maskPatientName(row.patient.user.fullName),
    createdAt: row.createdAt.toISOString(),
  };
}
