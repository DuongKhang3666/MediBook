import { Gender, PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const MIN_PASSWORD_LENGTH = 8;

interface SpecialtySeed {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
}

interface DoctorSeed {
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly title: string;
  readonly specialtySlug: string;
  readonly bio: string;
  readonly yearsOfExperience: number;
  readonly consultationFee: number;
  readonly slotDurationMin: number;
  readonly scheduleKind: 'FULL_DAY' | 'MORNING_ONLY';
}

interface PatientSeed {
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly dateOfBirth: string;
  readonly gender: Gender;
  readonly address: string;
  readonly insuranceNumber: string | null;
}

interface ScheduleRow {
  readonly dayOfWeek: number;
  readonly startTime: string;
  readonly endTime: string;
}

const MORNING_SHIFT = { startTime: '08:00', endTime: '11:30' } as const;
const AFTERNOON_SHIFT = { startTime: '13:30', endTime: '17:00' } as const;

/** Monday (1) to Saturday (6) according to the clinic calendar. */
const WORKING_DAYS = [1, 2, 3, 4, 5, 6] as const;
/** Days that also have an afternoon shift (Monday to Friday). */
const AFTERNOON_DAYS = [1, 2, 3, 4, 5] as const;

const SPECIALTIES: readonly SpecialtySeed[] = [
  {
    name: 'Nội tổng quát',
    slug: 'noi-tong-quat',
    description: 'Khám và theo dõi các bệnh lý nội khoa thường gặp ở người lớn.',
  },
  {
    name: 'Nhi khoa',
    slug: 'nhi-khoa',
    description: 'Khám, tư vấn sức khỏe và theo dõi phát triển cho trẻ em.',
  },
  {
    name: 'Tim mạch',
    slug: 'tim-mach',
    description: 'Chẩn đoán và điều trị bệnh lý tim mạch, tăng huyết áp.',
  },
  {
    name: 'Da liễu',
    slug: 'da-lieu',
    description: 'Khám và điều trị các bệnh về da, tóc và móng.',
  },
  {
    name: 'Tai Mũi Họng',
    slug: 'tai-mui-hong',
    description: 'Khám và điều trị bệnh lý tai, mũi, họng.',
  },
  {
    name: 'Răng Hàm Mặt',
    slug: 'rang-ham-mat',
    description: 'Khám răng, nha chu, chỉnh nha và điều trị răng miệng.',
  },
  {
    name: 'Sản phụ khoa',
    slug: 'san-phu-khoa',
    description: 'Khám thai, tư vấn kế hoạch hóa gia đình và sức khỏe phụ nữ.',
  },
  { name: 'Mắt', slug: 'mat', description: 'Khám mắt, đo thị lực và điều trị các bệnh lý về mắt.' },
];

const ADMIN_SEED = {
  email: 'admin@medibook.local',
  fullName: 'Quản trị viên MediBook',
  phone: '0900000001',
} as const;

const DOCTORS: readonly DoctorSeed[] = [
  {
    email: 'doctor1@medibook.local',
    fullName: 'Nguyễn Minh Anh',
    phone: '0901000001',
    title: 'ThS. BS',
    specialtySlug: 'noi-tong-quat',
    bio: 'Hơn 12 năm khám và điều trị các bệnh nội khoa mạn tính như đái tháo đường, mỡ máu.',
    yearsOfExperience: 12,
    consultationFee: 200000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor2@medibook.local',
    fullName: 'Trần Quốc Bảo',
    phone: '0901000002',
    title: 'BS CKI',
    specialtySlug: 'nhi-khoa',
    bio: 'Chuyên khám hô hấp và tiêu hóa ở trẻ em, nhiều kinh nghiệm tư vấn cho phụ huynh.',
    yearsOfExperience: 9,
    consultationFee: 180000,
    slotDurationMin: 30,
    scheduleKind: 'MORNING_ONLY',
  },
  {
    email: 'doctor3@medibook.local',
    fullName: 'Lê Thị Hồng Nhung',
    phone: '0901000003',
    title: 'PGS. TS. BS',
    specialtySlug: 'tim-mach',
    bio: 'Giảng viên bộ môn Tim mạch, chuyên can thiệp và theo dõi suy tim.',
    yearsOfExperience: 22,
    consultationFee: 500000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor4@medibook.local',
    fullName: 'Phạm Gia Huy',
    phone: '0901000004',
    title: 'ThS. BS',
    specialtySlug: 'tim-mach',
    bio: 'Chuyên siêu âm tim và khám sàng lọc nguy cơ tim mạch cho người trung niên.',
    yearsOfExperience: 7,
    consultationFee: 350000,
    slotDurationMin: 20,
    scheduleKind: 'MORNING_ONLY',
  },
  {
    email: 'doctor5@medibook.local',
    fullName: 'Vũ Thảo Vy',
    phone: '0901000005',
    title: 'BS CKI',
    specialtySlug: 'da-lieu',
    bio: 'Điều trị mụn, viêm da cơ địa và tư vấn chăm sóc da theo từng loại da.',
    yearsOfExperience: 8,
    consultationFee: 250000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor6@medibook.local',
    fullName: 'Hoàng Đức Long',
    phone: '0901000006',
    title: 'BS CKII',
    specialtySlug: 'tai-mui-hong',
    bio: 'Nội soi tai mũi họng, điều trị viêm xoang và viêm amidan tái phát.',
    yearsOfExperience: 15,
    consultationFee: 300000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor7@medibook.local',
    fullName: 'Đặng Thanh Trúc',
    phone: '0901000007',
    title: 'ThS. BS',
    specialtySlug: 'rang-ham-mat',
    bio: 'Chuyên trám răng thẩm mỹ, nhổ răng khôn và điều trị nha chu.',
    yearsOfExperience: 6,
    consultationFee: 200000,
    slotDurationMin: 15,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor8@medibook.local',
    fullName: 'Bùi Ngọc Ánh',
    phone: '0901000008',
    title: 'BS CKI',
    specialtySlug: 'san-phu-khoa',
    bio: 'Theo dõi thai kỳ, siêu âm 3D/4D và tư vấn sức khỏe sinh sản.',
    yearsOfExperience: 10,
    consultationFee: 280000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor9@medibook.local',
    fullName: 'Ngô Quang Tuấn',
    phone: '0901000009',
    title: 'PGS. TS. BS',
    specialtySlug: 'mat',
    bio: 'Chuyên phẫu thuật đục thủy tinh thể và điều trị glôcôm.',
    yearsOfExperience: 25,
    consultationFee: 450000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
  {
    email: 'doctor10@medibook.local',
    fullName: 'Đinh Thu Hà',
    phone: '0901000010',
    title: 'ThS. BS',
    specialtySlug: 'noi-tong-quat',
    bio: 'Khám tổng quát, tư vấn dinh dưỡng và tầm soát sức khỏe định kỳ.',
    yearsOfExperience: 5,
    consultationFee: 150000,
    slotDurationMin: 30,
    scheduleKind: 'MORNING_ONLY',
  },
  {
    email: 'doctor11@medibook.local',
    fullName: 'Phan Minh Đức',
    phone: '0901000011',
    title: 'BS CKI',
    specialtySlug: 'rang-ham-mat',
    bio: 'Chuyên niềng răng và phục hình răng sứ, nhiều ca chỉnh nha phức tạp.',
    yearsOfExperience: 11,
    consultationFee: 220000,
    slotDurationMin: 30,
    scheduleKind: 'MORNING_ONLY',
  },
  {
    email: 'doctor12@medibook.local',
    fullName: 'Mai Lan Phương',
    phone: '0901000012',
    title: 'ThS. BS',
    specialtySlug: 'nhi-khoa',
    bio: 'Khám dinh dưỡng và phát triển thể chất cho trẻ dưới 6 tuổi.',
    yearsOfExperience: 4,
    consultationFee: 160000,
    slotDurationMin: 30,
    scheduleKind: 'FULL_DAY',
  },
];

const PATIENTS: readonly PatientSeed[] = [
  {
    email: 'patient1@medibook.local',
    fullName: 'Nguyễn Thị Lan',
    phone: '0912000001',
    dateOfBirth: '1992-03-15',
    gender: Gender.FEMALE,
    address: '12 Nguyễn Trãi, Thanh Xuân, Hà Nội',
    insuranceNumber: 'HS4010000000001',
  },
  {
    email: 'patient2@medibook.local',
    fullName: 'Trần Văn Nam',
    phone: '0912000002',
    dateOfBirth: '1985-11-02',
    gender: Gender.MALE,
    address: '45 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    insuranceNumber: null,
  },
  {
    email: 'patient3@medibook.local',
    fullName: 'Lê Ngọc Mai',
    phone: '0912000003',
    dateOfBirth: '2001-07-21',
    gender: Gender.FEMALE,
    address: '88 Bạch Đằng, Hải Châu, Đà Nẵng',
    insuranceNumber: 'DN4020000000003',
  },
  {
    email: 'patient4@medibook.local',
    fullName: 'Phạm Đình Khoa',
    phone: '0912000004',
    dateOfBirth: '1978-01-30',
    gender: Gender.MALE,
    address: '7 Điện Biên Phủ, Hồng Bàng, Hải Phòng',
    insuranceNumber: 'HP4030000000004',
  },
  {
    email: 'patient5@medibook.local',
    fullName: 'Võ Thị Yến',
    phone: '0912000005',
    dateOfBirth: '1999-09-09',
    gender: Gender.OTHER,
    address: '23 Nguyễn Văn Cừ, Ninh Kiều, Cần Thơ',
    insuranceNumber: null,
  },
];

/** Builds the weekly template for one doctor, Monday to Saturday. */
function buildWeeklySchedule(kind: DoctorSeed['scheduleKind']): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (const dayOfWeek of WORKING_DAYS) {
    rows.push({ dayOfWeek, ...MORNING_SHIFT });
    if (kind === 'FULL_DAY' && (AFTERNOON_DAYS as readonly number[]).includes(dayOfWeek)) {
      rows.push({ dayOfWeek, ...AFTERNOON_SHIFT });
    }
  }
  return rows;
}

async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

function readDemoPassword(): string {
  const password = process.env.SEED_DEMO_PASSWORD ?? '';
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `SEED_DEMO_PASSWORD is missing or shorter than ${MIN_PASSWORD_LENGTH} characters. ` +
        'Set it in apps/api/.env before running the seed.',
    );
  }
  return password;
}

async function seedSpecialties(): Promise<Map<string, string>> {
  const idBySlug = new Map<string, string>();
  for (const specialty of SPECIALTIES) {
    const row = await prisma.specialty.upsert({
      where: { slug: specialty.slug },
      create: {
        name: specialty.name,
        slug: specialty.slug,
        description: specialty.description,
      },
      update: {
        name: specialty.name,
        description: specialty.description,
        isActive: true,
      },
    });
    idBySlug.set(specialty.slug, row.id);
  }
  return idBySlug;
}

async function seedAdmin(passwordHash: string, verifiedAt: Date): Promise<void> {
  await prisma.user.upsert({
    where: { email: ADMIN_SEED.email },
    create: {
      email: ADMIN_SEED.email,
      passwordHash,
      role: Role.ADMIN,
      fullName: ADMIN_SEED.fullName,
      phone: ADMIN_SEED.phone,
      emailVerifiedAt: verifiedAt,
    },
    update: {
      passwordHash,
      role: Role.ADMIN,
      fullName: ADMIN_SEED.fullName,
      phone: ADMIN_SEED.phone,
      emailVerifiedAt: verifiedAt,
    },
  });
}

async function seedDoctor(
  doctor: DoctorSeed,
  specialtyId: string,
  passwordHash: string,
  verifiedAt: Date,
): Promise<void> {
  const user = await prisma.user.upsert({
    where: { email: doctor.email },
    create: {
      email: doctor.email,
      passwordHash,
      role: Role.DOCTOR,
      fullName: doctor.fullName,
      phone: doctor.phone,
      emailVerifiedAt: verifiedAt,
    },
    update: {
      passwordHash,
      role: Role.DOCTOR,
      fullName: doctor.fullName,
      phone: doctor.phone,
      emailVerifiedAt: verifiedAt,
    },
  });

  const profileFields = {
    specialtyId,
    title: doctor.title,
    bio: doctor.bio,
    yearsOfExperience: doctor.yearsOfExperience,
    consultationFee: doctor.consultationFee,
    slotDurationMin: doctor.slotDurationMin,
    isAcceptingBookings: true,
  };

  const profile = await prisma.doctorProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...profileFields },
    update: profileFields,
  });

  // WeeklySchedule has no natural unique key: replace the template atomically.
  const scheduleRows = buildWeeklySchedule(doctor.scheduleKind);
  await prisma.$transaction([
    prisma.weeklySchedule.deleteMany({ where: { doctorId: profile.id } }),
    prisma.weeklySchedule.createMany({
      data: scheduleRows.map((row) => ({ doctorId: profile.id, ...row })),
    }),
  ]);
}

async function seedPatient(
  patient: PatientSeed,
  passwordHash: string,
  verifiedAt: Date,
): Promise<void> {
  const user = await prisma.user.upsert({
    where: { email: patient.email },
    create: {
      email: patient.email,
      passwordHash,
      role: Role.PATIENT,
      fullName: patient.fullName,
      phone: patient.phone,
      emailVerifiedAt: verifiedAt,
    },
    update: {
      passwordHash,
      role: Role.PATIENT,
      fullName: patient.fullName,
      phone: patient.phone,
      emailVerifiedAt: verifiedAt,
    },
  });

  const profileFields = {
    dateOfBirth: new Date(`${patient.dateOfBirth}T00:00:00.000Z`),
    gender: patient.gender,
    address: patient.address,
    insuranceNumber: patient.insuranceNumber,
  };

  await prisma.patientProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...profileFields },
    update: profileFields,
  });
}

async function main(): Promise<void> {
  const demoPassword = readDemoPassword();
  const passwordHash = await hashPassword(demoPassword);
  const verifiedAt = new Date();

  const specialtyIds = await seedSpecialties();

  await seedAdmin(passwordHash, verifiedAt);

  for (const doctor of DOCTORS) {
    const specialtyId = specialtyIds.get(doctor.specialtySlug);
    if (specialtyId === undefined) {
      throw new Error(`Unknown specialty slug: ${doctor.specialtySlug}`);
    }
    await seedDoctor(doctor, specialtyId, passwordHash, verifiedAt);
  }

  for (const patient of PATIENTS) {
    await seedPatient(patient, passwordHash, verifiedAt);
  }

  const counts = {
    specialties: await prisma.specialty.count(),
    admins: await prisma.user.count({ where: { role: Role.ADMIN } }),
    doctors: await prisma.doctorProfile.count(),
    schedules: await prisma.weeklySchedule.count(),
    patients: await prisma.patientProfile.count(),
  };

  console.log(
    `Counts: specialties=${counts.specialties}, admins=${counts.admins}, ` +
      `doctors=${counts.doctors}, weeklySchedules=${counts.schedules}, patients=${counts.patients}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
