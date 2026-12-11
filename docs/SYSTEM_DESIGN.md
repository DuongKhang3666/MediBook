# MediBook: Tài liệu thiết kế hệ thống

> Hệ thống đặt lịch khám phòng khám **realtime**, có **giữ chỗ tạm** và **thanh toán online**.
> Phiên bản: 1.0 · Cập nhật: 2026-12-11 · Trạng thái: thiết kế ban đầu (chưa có code)

---

## Mục lục

1. [Tổng quan](#1-tổng-quan)
2. [Vai trò & tính năng](#2-vai-trò--tính-năng)
3. [Kiến trúc tổng thể](#3-kiến-trúc-tổng-thể)
4. [Cấu trúc monorepo](#4-cấu-trúc-monorepo)
5. [Mô hình dữ liệu (Prisma)](#5-mô-hình-dữ-liệu-prisma)
6. [Booking engine: giữ chỗ & chống double-booking](#6-booking-engine-giữ-chỗ--chống-double-booking)
7. [Realtime (Socket.IO)](#7-realtime-socketio)
8. [Thanh toán (VNPay / MoMo / Stripe)](#8-thanh-toán-vnpay--momo--stripe)
9. [Hàng đợi & job nền (BullMQ)](#9-hàng-đợi--job-nền-bullmq)
10. [Xác thực & phân quyền](#10-xác-thực--phân-quyền)
11. [Lưu trữ file](#11-lưu-trữ-file)
12. [Thiết kế API](#12-thiết-kế-api)
13. [Frontend](#13-frontend)
14. [Bảo mật](#14-bảo-mật)
15. [Hiệu năng, logging & giám sát](#15-hiệu-năng-logging--giám-sát)
16. [Chiến lược kiểm thử](#16-chiến-lược-kiểm-thử)
17. [DevOps & triển khai](#17-devops--triển-khai)
18. [Biến môi trường](#18-biến-môi-trường)
19. [Lộ trình phát triển](#19-lộ-trình-phát-triển)
20. [Điểm nhấn cho CV & hướng mở rộng](#20-điểm-nhấn-cho-cv--hướng-mở-rộng)

---

## 1. Tổng quan

### 1.1 Bài toán

Bệnh nhân muốn đặt lịch khám với một bác sĩ cụ thể vào một khung giờ cụ thể, trả tiền online và nhận nhắc lịch. Cái khó nằm ở chỗ **nhiều người cùng nhìn và cùng bấm vào một khung giờ**. Hệ thống phải:

- Cho đúng **một** người giữ khung giờ đó trong lúc người ấy thanh toán (giữ chỗ tạm 10 phút).
- Cho những người khác **thấy ngay** khung giờ vừa bị giữ hoặc vừa được nhả ra, không cần F5.
- Chỉ xác nhận lịch khi **cổng thanh toán báo thành công qua kênh server-to-server** (IPN/webhook), không tin vào redirect của trình duyệt.
- Không bao giờ có hai lịch hẹn đã xác nhận trên cùng một slot, kể cả khi Redis lỗi, IPN đến trễ hay job chạy lặp.

### 1.2 Mục tiêu

| Mục tiêu | Đo bằng |
|---|---|
| Không double-booking | Test 100 request đồng thời vào cùng slot → đúng 1 thành công |
| Realtime | Slot đổi trạng thái trên màn hình người khác trong < 1 giây |
| Thanh toán an toàn | Verify chữ ký 100% callback; xử lý idempotent; đối soát định kỳ |
| Trải nghiệm | Đặt lịch xong trong ≤ 4 bước: chọn bác sĩ → chọn giờ → thanh toán → xác nhận |
| Triển khai được | Chạy toàn bộ bằng `docker compose up`; CI xanh; có bản demo online |

### 1.3 Phạm vi

- **Một phòng khám**, nhiều chuyên khoa, nhiều bác sĩ. Đa chi nhánh nằm ở phần mở rộng.
- Thanh toán trước toàn bộ phí khám (`consultationFee`) khi đặt lịch.
- Giao diện tiếng Việt, tiền VND, múi giờ `Asia/Ho_Chi_Minh` (UTC+7, không có giờ mùa hè).

### 1.4 Thuật ngữ

| Thuật ngữ | Nghĩa |
|---|---|
| **Slot** | Một khung giờ khám cụ thể của một bác sĩ, ví dụ BS. An, 15/12, 09:00–09:30 |
| **Hold** | Giữ chỗ tạm một slot trong 10 phút để thanh toán, lưu trong Redis có TTL |
| **IPN / Webhook** | Cổng thanh toán gọi thẳng về server để báo kết quả giao dịch, là nguồn sự thật duy nhất |
| **Return URL** | Trang cổng thanh toán redirect trình duyệt về; chỉ dùng để **hiển thị**, không đổi trạng thái |
| **Weekly schedule** | Lịch làm việc mẫu theo tuần của bác sĩ, dùng để sinh slot |
| **Exception** | Ngày hoặc giờ bác sĩ nghỉ đột xuất, ghi đè lên lịch mẫu |

---

## 2. Vai trò & tính năng

### 2.1 Patient (bệnh nhân)

| Nhóm | Tính năng |
|---|---|
| Tài khoản | Đăng ký email + xác thực email; đăng nhập email/mật khẩu hoặc Google; quên mật khẩu; cập nhật hồ sơ (ngày sinh, giới tính, BHYT, dị ứng…) và avatar |
| Tìm bác sĩ | Lọc theo chuyên khoa, tên, ngày còn trống; xem hồ sơ bác sĩ, phí khám, đánh giá |
| Đặt lịch | Xem lưới slot theo ngày (realtime); giữ chỗ 10 phút có đồng hồ đếm ngược; nhập lý do khám |
| Thanh toán | Chọn VNPay / MoMo / Stripe; xem kết quả; nhận email xác nhận |
| Quản lý lịch | Xem lịch sắp tới và đã qua; huỷ lịch (hoàn tiền theo chính sách) |
| Hồ sơ y tế | Upload kết quả xét nghiệm, đơn thuốc cũ (PDF/ảnh); xem file bác sĩ đính kèm |
| Thông báo | Thông báo trong app (realtime) + email; nhắc lịch trước 24h và 2h |
| Đánh giá | Chấm sao và nhận xét bác sĩ sau khi khám xong |

### 2.2 Doctor (bác sĩ)

| Nhóm | Tính năng |
|---|---|
| Tài khoản | Được Admin tạo và nhận email mời đặt mật khẩu; cập nhật bio, avatar |
| Lịch làm việc | Thiết lập lịch mẫu theo tuần (nhiều ca/ngày); đăng ký ngày nghỉ hoặc nghỉ theo giờ |
| Lịch hẹn | Dashboard "hôm nay": danh sách bệnh nhân theo giờ; check-in; kết thúc khám kèm ghi chú; đánh dấu không đến |
| Bệnh nhân | Xem hồ sơ y tế của bệnh nhân **chỉ khi** bệnh nhân đó có lịch với mình |
| Thông báo | Nhận realtime khi có lịch mới hoặc lịch bị huỷ |

### 2.3 Admin

| Nhóm | Tính năng |
|---|---|
| Quản lý | CRUD chuyên khoa; tạo, sửa, khoá bác sĩ; khoá hoặc mở người dùng |
| Lịch hẹn | Xem và lọc toàn bộ lịch; huỷ hộ (hoàn tiền 100%) |
| Thanh toán | Danh sách giao dịch; hoàn tiền thủ công; xem giao dịch lệch cần xử lý |
| Thống kê | Doanh thu theo ngày/tháng, số lịch theo chuyên khoa, tỉ lệ huỷ, tỉ lệ không đến, top bác sĩ |
| Vận hành | Bull Board (`/admin/queues`) để xem job; xem audit log |

### 2.4 Chính sách nghiệp vụ (có thể cấu hình)

| Quy tắc | Giá trị mặc định |
|---|---|
| Thời gian giữ chỗ (hiển thị cho người dùng) | 10 phút |
| Thời gian ân hạn cho IPN đến trễ | 2 phút (Redis TTL = 12 phút) |
| Đặt trước tối thiểu | 30 phút trước giờ khám |
| Mở lịch trước | 30 ngày |
| Số hold cùng lúc mỗi bệnh nhân | 1 (hold mới sẽ tự huỷ hold cũ) |
| Huỷ ≥ 24h trước giờ khám | Hoàn 100% |
| Huỷ < 24h | Không hoàn tiền |
| Bác sĩ/Admin huỷ | Hoàn 100% + thông báo. Admin huỷ được lịch `CONFIRMED` cả khi đã quá giờ (không huỷ lịch đã check-in) |
| Không check-in sau giờ kết thúc slot 30 phút | Tự chuyển `NO_SHOW` |

---

## 3. Kiến trúc tổng thể

### 3.1 Sơ đồ

```mermaid
flowchart LR
  U["Trình duyệt"]

  subgraph Vercel
    W["Next.js<br/>SSR/ISR + rewrites /api/*"]
  end

  subgraph BE["Backend: Render / Railway / VPS"]
    A["NestJS API<br/>REST + Socket.IO"]
    K["NestJS Worker<br/>BullMQ processors"]
  end

  P[("PostgreSQL")]
  R[("Redis<br/>hold, BullMQ, pub/sub")]
  G["VNPay / MoMo / Stripe"]
  M["Resend / SMTP"]
  C["S3 / R2 / MinIO"]

  U -->|HTTPS| W
  W -->|proxy REST| A
  U -->|WebSocket| A
  A --> P
  A --> R
  K --> P
  K --> R
  A -->|tạo URL thanh toán| G
  G -->|IPN / webhook| A
  K -->|gửi email| M
  U -->|upload trực tiếp bằng signed URL| C
```

### 3.2 Thành phần

| Thành phần | Công nghệ | Trách nhiệm |
|---|---|---|
| Web | Next.js (App Router) + TypeScript, Tailwind, shadcn/ui, TanStack Query, React Hook Form + Zod | UI cho 3 vai trò, SEO trang bác sĩ, proxy REST để cookie là first-party |
| API | NestJS + TypeScript | REST `/api/v1`, Socket.IO gateway, nhận IPN/webhook, enqueue job |
| Worker | NestJS (entry riêng `worker.ts`, cùng codebase) | Xử lý BullMQ: hết hạn hold, nhắc lịch, email, sinh slot, đối soát, hoàn tiền |
| PostgreSQL | Prisma ORM | Nguồn sự thật cho mọi dữ liệu nghiệp vụ |
| Redis | ioredis | Hold (TTL), hàng đợi BullMQ, Socket.IO Redis adapter, rate limit, cache |
| Thanh toán | VNPay sandbox (chính), MoMo test, Stripe test mode | Thu phí khám, hoàn tiền |
| Lưu file | S3 tương thích (R2 khi deploy, MinIO khi dev): bucket avatar đọc công khai, bucket hồ sơ y tế private | Upload trực tiếp từ trình duyệt bằng presigned URL. Ban đầu định dùng Cloudinary cho avatar; đã bỏ để demo chạy offline với một kho lưu trữ |
| Email | Resend (prod) / Mailpit (dev) + React Email | Email giao dịch |

### 3.3 Nguyên tắc kiến trúc

1. **Modular monolith.** Một app NestJS chia module rõ ràng, chưa tách microservice. Worker là một process khác nhưng dùng chung code.
2. **PostgreSQL là nguồn sự thật, Redis là lớp tốc độ.** Mất toàn bộ Redis thì không được dẫn tới double-booking; tệ nhất là một số hold bị mất.
3. **Mọi chuyển trạng thái là conditional update** (`UPDATE … WHERE status = …`), không đọc rồi mới ghi.
4. **Side-effect chạy sau khi commit.** Emit socket, enqueue job, gửi email chỉ chạy khi transaction đã thành công.
5. **Idempotent ở mọi điểm vào từ bên ngoài**: IPN, webhook, job retry.
6. **Contract dùng chung.** Zod schema, enum và kiểu sự kiện socket nằm ở `packages/shared`, FE và BE cùng import.

---

## 4. Cấu trúc monorepo

pnpm workspaces + Turborepo.

```
medibook/
├─ apps/
│  ├─ web/                      # Next.js
│  │  ├─ src/app/               # App Router (route groups theo vai trò)
│  │  ├─ src/features/          # booking/, auth/, doctors/, admin/... (UI + hooks theo tính năng)
│  │  ├─ src/components/ui/     # shadcn/ui
│  │  ├─ src/lib/               # api-client, socket, query-client, utils
│  │  └─ e2e/                   # Playwright
│  └─ api/                      # NestJS
│     ├─ prisma/                # schema.prisma, migrations/, seed.ts
│     ├─ src/
│     │  ├─ main.ts             # HTTP + Socket.IO
│     │  ├─ worker.ts           # BullMQ processors
│     │  ├─ config/             # env validation (zod)
│     │  ├─ common/             # guards, decorators, filters, interceptors, pipes
│     │  ├─ infra/              # prisma/, redis/, queue/, storage/, mail/
│     │  ├─ modules/
│     │  │  ├─ auth/  users/  patients/  doctors/  specialties/
│     │  │  ├─ schedules/  slots/  booking/  appointments/
│     │  │  ├─ payments/            # providers/vnpay, providers/momo, providers/stripe
│     │  │  ├─ realtime/            # Socket.IO gateways
│     │  │  ├─ notifications/  records/  reviews/  admin/
│     │  └─ jobs/processors/    # expire-hold, reminders, email, slot-generation, reconcile, refund
│     └─ test/                  # e2e (supertest), testcontainers setup, factories
├─ packages/
│  ├─ shared/                   # zod schemas, enums, DTO types, error codes, socket event contracts
│  ├─ emails/                   # React Email templates
│  ├─ tsconfig/                 # tsconfig base
│  └─ eslint-config/
├─ docker/                      # Dockerfile.api, Dockerfile.web, Caddyfile (VPS)
├─ docker-compose.yml           # dev: postgres, redis, mailpit (+ api, worker, web tuỳ chọn)
├─ docker-compose.prod.yml      # VPS
├─ .github/workflows/           # ci.yml, deploy-api.yml
├─ docs/
├─ turbo.json · pnpm-workspace.yaml · .env.example
└─ CLAUDE.md
```

---

## 5. Mô hình dữ liệu (Prisma)

### 5.1 Quan hệ chính

```mermaid
erDiagram
  USER ||--o| PATIENT_PROFILE : has
  USER ||--o| DOCTOR_PROFILE : has
  USER ||--o{ OAUTH_ACCOUNT : links
  USER ||--o{ REFRESH_TOKEN : owns
  USER ||--o{ USER_TOKEN : "email links"
  USER ||--o{ NOTIFICATION : receives
  SPECIALTY ||--o{ DOCTOR_PROFILE : groups
  DOCTOR_PROFILE ||--o{ WEEKLY_SCHEDULE : defines
  DOCTOR_PROFILE ||--o{ SCHEDULE_EXCEPTION : has
  DOCTOR_PROFILE ||--o{ SLOT : offers
  SLOT ||--o{ APPOINTMENT : "booked by"
  PATIENT_PROFILE ||--o{ APPOINTMENT : makes
  DOCTOR_PROFILE ||--o{ APPOINTMENT : serves
  APPOINTMENT ||--o{ PAYMENT : "paid via"
  APPOINTMENT ||--o| REVIEW : gets
  PATIENT_PROFILE ||--o{ MEDICAL_RECORD : owns
```

### 5.2 Quy ước dữ liệu

- **Tiền**: `Int` theo VND, không dùng số thực. VNPay yêu cầu `vnp_Amount = amount * 100`. Stripe coi VND là zero-decimal currency nên gửi nguyên số.
- **Thời gian**: lưu UTC (`timestamptz`). Chỉ chuyển sang `Asia/Ho_Chi_Minh` khi sinh slot và khi hiển thị.
- **ID**: `cuid()`. Mã hiển thị cho người dùng là `Appointment.code`, ví dụ `MB-261215-7F3K`.
- **Giá chốt**: `Appointment.priceAtBooking` lưu giá tại thời điểm đặt, nên bác sĩ đổi phí sau đó không ảnh hưởng lịch đã đặt.

### 5.3 Schema

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role {
  PATIENT
  DOCTOR
  ADMIN
}

enum Gender {
  MALE
  FEMALE
  OTHER
}

enum SlotStatus {
  AVAILABLE // còn trống (có thể đang bị hold trong Redis)
  BOOKED    // đã có lịch CONFIRMED trở lên
  BLOCKED   // bác sĩ nghỉ / admin khoá
}

enum AppointmentStatus {
  PENDING_PAYMENT
  CONFIRMED
  CHECKED_IN
  COMPLETED
  CANCELLED
  EXPIRED
  NO_SHOW
}

enum PaymentProvider {
  VNPAY
  MOMO
  STRIPE
}

enum PaymentStatus {
  PENDING
  SUCCEEDED
  FAILED
  EXPIRED
  REFUND_PENDING
  REFUNDED
}

enum UserTokenType {
  EMAIL_VERIFY   // xác thực email sau đăng ký
  PASSWORD_RESET // quên mật khẩu
  INVITE         // bác sĩ được admin mời đặt mật khẩu lần đầu
}

enum NotificationType {
  APPOINTMENT_CONFIRMED
  APPOINTMENT_CANCELLED
  APPOINTMENT_REMINDER
  PAYMENT_SUCCEEDED
  PAYMENT_REFUNDED
  SCHEDULE_CHANGED
  SYSTEM
}

model User {
  id              String    @id @default(cuid())
  email           String    @unique
  passwordHash    String?   // null nếu chỉ đăng nhập Google
  role            Role      @default(PATIENT)
  fullName        String
  phone           String?
  avatarUrl       String?
  emailVerifiedAt DateTime?
  isActive        Boolean   @default(true)
  tokenVersion    Int       @default(0) // tăng lên để vô hiệu toàn bộ phiên
  lastLoginAt     DateTime?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  oauthAccounts  OAuthAccount[]
  refreshTokens  RefreshToken[]
  userTokens     UserToken[]
  patientProfile PatientProfile?
  doctorProfile  DoctorProfile?
  notifications  Notification[]
}

model OAuthAccount {
  id                String   @id @default(cuid())
  userId            String
  provider          String   // "google"
  providerAccountId String   // Google "sub"
  createdAt         DateTime @default(now())
  user              User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([provider, providerAccountId])
  @@index([userId])
}

model RefreshToken {
  id         String    @id @default(cuid())
  userId     String
  tokenHash  String    @unique // SHA-256 của token, không lưu token gốc
  familyId   String    // chuỗi rotation; phát hiện token cũ bị dùng lại → revoke cả family
  expiresAt  DateTime
  revokedAt  DateTime?
  replacedBy String?
  userAgent  String?
  ip         String?
  createdAt  DateTime  @default(now())
  user       User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([familyId])
}

/// Token dùng một lần gửi qua email. Chỉ lưu SHA-256; tiêu bằng conditional update trên usedAt.
/// Hạn dùng: EMAIL_VERIFY 24h, PASSWORD_RESET 60 phút, INVITE 72h. Cấp token mới thì xoá token cũ chưa dùng cùng loại.
model UserToken {
  id        String        @id @default(cuid())
  userId    String
  type      UserTokenType
  tokenHash String        @unique
  expiresAt DateTime
  usedAt    DateTime?
  createdAt DateTime      @default(now())
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, type])
}

model PatientProfile {
  id               String    @id @default(cuid())
  userId           String    @unique
  dateOfBirth      DateTime? @db.Date
  gender           Gender?
  address          String?
  insuranceNumber  String?   // số thẻ BHYT
  bloodType        String?
  allergies        String?
  emergencyContact String?
  user             User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  appointments   Appointment[]
  medicalRecords MedicalRecord[]
  reviews        Review[]
}

model Specialty {
  id          String          @id @default(cuid())
  name        String          @unique
  slug        String          @unique
  description String?
  iconUrl     String?
  isActive    Boolean         @default(true)
  doctors     DoctorProfile[]
}

model DoctorProfile {
  id                  String   @id @default(cuid())
  userId              String   @unique
  specialtyId         String
  title               String   // "ThS. BS", "BS CKI", ...
  bio                 String?
  yearsOfExperience   Int      @default(0)
  consultationFee     Int      // VND
  slotDurationMin     Int      @default(30)
  isAcceptingBookings Boolean  @default(true)
  ratingAvg           Float    @default(0)
  ratingCount         Int      @default(0)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  user         User                @relation(fields: [userId], references: [id], onDelete: Cascade)
  specialty    Specialty           @relation(fields: [specialtyId], references: [id])
  schedules    WeeklySchedule[]
  exceptions   ScheduleException[]
  slots        Slot[]
  appointments Appointment[]
  reviews      Review[]

  @@index([specialtyId])
}

model WeeklySchedule {
  id        String        @id @default(cuid())
  doctorId  String
  dayOfWeek Int           // 0 = CN ... 6 = T7 (theo giờ phòng khám)
  startTime String        // "08:00" giờ địa phương
  endTime   String        // "11:30"
  isActive  Boolean       @default(true)
  doctor    DoctorProfile @relation(fields: [doctorId], references: [id], onDelete: Cascade)

  @@index([doctorId, dayOfWeek])
}

model ScheduleException {
  id        String        @id @default(cuid())
  doctorId  String
  date      DateTime      @db.Date
  startTime String?       // null = nghỉ cả ngày
  endTime   String?
  reason    String?
  createdAt DateTime      @default(now())
  doctor    DoctorProfile @relation(fields: [doctorId], references: [id], onDelete: Cascade)

  @@index([doctorId, date])
}

model Slot {
  id        String     @id @default(cuid())
  doctorId  String
  startAt   DateTime   @db.Timestamptz(3)
  endAt     DateTime   @db.Timestamptz(3)
  status    SlotStatus @default(AVAILABLE)
  version   Int        @default(0)
  createdAt DateTime   @default(now())
  updatedAt DateTime   @updatedAt

  doctor       DoctorProfile @relation(fields: [doctorId], references: [id], onDelete: Cascade)
  appointments Appointment[]

  @@unique([doctorId, startAt])
  @@index([doctorId, status, startAt])
}

model Appointment {
  id             String            @id @default(cuid())
  code           String            @unique
  patientId      String
  doctorId       String
  slotId         String
  status         AppointmentStatus @default(PENDING_PAYMENT)
  reason         String?           // lý do khám / triệu chứng
  priceAtBooking Int               // VND
  holdExpiresAt  DateTime?
  confirmedAt    DateTime?
  checkedInAt    DateTime?
  completedAt    DateTime?
  cancelledAt    DateTime?
  cancelledById  String?
  cancelReason   String?
  doctorNotes    String?
  createdAt      DateTime          @default(now())
  updatedAt      DateTime          @updatedAt

  patient        PatientProfile  @relation(fields: [patientId], references: [id])
  doctor         DoctorProfile   @relation(fields: [doctorId], references: [id])
  slot           Slot            @relation(fields: [slotId], references: [id])
  payments       Payment[]
  review         Review?
  medicalRecords MedicalRecord[]

  @@index([patientId, status])
  @@index([doctorId, status])
  @@index([slotId])
  @@index([status, holdExpiresAt])
}

model Payment {
  id             String          @id @default(cuid())
  appointmentId  String
  provider       PaymentProvider
  status         PaymentStatus   @default(PENDING)
  amount         Int             // VND
  currency       String          @default("VND")
  txnRef         String          @unique // vnp_TxnRef / MoMo orderId / Stripe metadata
  providerTxnId  String?         // vnp_TransactionNo / MoMo transId / payment_intent id
  payUrl         String?
  expiresAt      DateTime
  paidAt         DateTime?
  refundedAmount Int             @default(0)
  failureReason  String?
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt
  appointment    Appointment     @relation(fields: [appointmentId], references: [id])

  @@index([appointmentId])
  @@index([status, createdAt])
}

model WebhookEvent {
  id             String          @id @default(cuid())
  provider       PaymentProvider
  eventKey       String          // Stripe event.id, hoặc txnRef + mã kết quả với VNPay/MoMo
  signatureValid Boolean
  payload        Json
  processedAt    DateTime?
  error          String?
  createdAt      DateTime        @default(now())

  @@unique([provider, eventKey])
}

model MedicalRecord {
  id            String          @id @default(cuid())
  patientId     String
  appointmentId String?
  uploadedById  String
  title         String
  fileKey       String          // key trong bucket private
  mimeType      String
  sizeBytes     Int
  createdAt     DateTime        @default(now())
  patient       PatientProfile  @relation(fields: [patientId], references: [id], onDelete: Cascade)
  appointment   Appointment?    @relation(fields: [appointmentId], references: [id])

  @@index([patientId])
}

model Review {
  id            String         @id @default(cuid())
  appointmentId String         @unique
  patientId     String
  doctorId      String
  rating        Int            // 1..5
  comment       String?
  createdAt     DateTime       @default(now())
  appointment   Appointment    @relation(fields: [appointmentId], references: [id])
  patient       PatientProfile @relation(fields: [patientId], references: [id])
  doctor        DoctorProfile  @relation(fields: [doctorId], references: [id])

  @@index([doctorId])
}

model Notification {
  id        String           @id @default(cuid())
  userId    String
  type      NotificationType
  title     String
  body      String
  data      Json?
  readAt    DateTime?
  createdAt DateTime         @default(now())
  user      User             @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, readAt])
}

model AuditLog {
  id        String   @id @default(cuid())
  actorId   String?
  action    String   // "appointment.cancel", "payment.refund", "record.view"...
  entity    String
  entityId  String
  metadata  Json?
  ip        String?
  createdAt DateTime @default(now())

  @@index([entity, entityId])
  @@index([actorId])
}
```

### 5.4 Index bổ sung bằng migration SQL thủ công

Prisma schema không khai báo được partial unique index, nên thêm vào file migration:

```sql
-- Lớp bảo vệ thứ 2 chống double-booking: mỗi slot chỉ có tối đa 1 lịch "đang sống"
CREATE UNIQUE INDEX "appointment_active_slot_uniq"
  ON "Appointment" ("slotId")
  WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED');

-- Rating hợp lệ
ALTER TABLE "Review" ADD CONSTRAINT "review_rating_range" CHECK (rating BETWEEN 1 AND 5);
```

---

## 6. Booking engine: giữ chỗ & chống double-booking

Đây là phần lõi của dự án và cũng là phần nên trình bày kỹ nhất trên CV.

### 6.1 Sinh slot

- Job `generate-slots` chạy hằng ngày lúc 00:10 (giờ VN), **reconcile đầy đủ** từng bác sĩ (như `regenerate-doctor-slots`). Nhờ vậy, nếu việc enqueue sau khi bác sĩ đổi lịch bị lỗi, sai lệch chỉ kéo dài tối đa một ngày. Với mỗi bác sĩ đang nhận lịch, job lấy các ngày từ hôm nay đến hôm nay + 30, tính slot từ `WeeklySchedule`, trừ đi `ScheduleException`, chia theo `slotDurationMin`, rồi `createMany({ skipDuplicates: true })`. Unique `(doctorId, startAt)` làm job idempotent.
- Khi bác sĩ **sửa lịch mẫu**, job `regenerate-doctor-slots` xoá các slot tương lai đang `AVAILABLE`, chưa có appointment và không bị hold trong Redis, rồi sinh lại. Slot đã `BOOKED` thì giữ nguyên và cảnh báo cho Admin.
- **Chặn đổi lịch mẫu/thời lượng khi có lịch đã trả tiền:** `PUT /doctor/schedule/weekly`, `PATCH /doctor/profile` và `PATCH /admin/doctors/:id` (khi đổi `slotDurationMin`) kiểm tra trong cùng transaction, dưới khoá sinh slot của bác sĩ, xem lịch `CONFIRMED` chưa bắt đầu nào khớp lịch hiện tại (lịch đã bắt đầu không bị regen đụng tới và cũng không huỷ bằng ngày nghỉ được, nên không chặn) nhưng không khớp lịch mới (bỏ qua ngày nghỉ; lịch vốn đã lệch từ trước không tính). Có thì 409 `SCHEDULE_CONFLICTS_APPOINTMENTS`, `details.conflicts` = `{appointmentId, code, startAt, endAt}[]`, không lưu gì. Bác sĩ thêm ngày nghỉ (tự huỷ + hoàn 100%) hoặc nhờ admin huỷ rồi lưu lại. Hold đang thanh toán không được chặn: nếu xác nhận sau khi đổi thì regen giữ slot và ghi log như trước.
- Khi bác sĩ **thêm ngày nghỉ**, slot trống trong khoảng đó bị **xoá**; slot đang giữ hoặc đã có lịch thì chuyển sang `BLOCKED`. Vì slot trống bị xoá chứ không chặn, realtime emit sự kiện "slots đổi" theo ngày để client tải lại lưới slot của ngày đó, chứ không emit `slot:blocked` cho từng slot. Lịch `CONFIRMED` bị ảnh hưởng thì bị huỷ, hoàn 100% và thông báo cho bệnh nhân.
- Mọi phép tính ngày giờ dùng `date-fns-tz` với `CLINIC_TIMEZONE`, sau đó lưu UTC.

### 6.2 Trạng thái slot mà client nhìn thấy

API `GET /doctors/:id/slots?date=2026-12-15` ghép hai nguồn:

| DB `Slot.status` | Redis `slot:hold:{slotId}` | Trạng thái trả về |
|---|---|---|
| AVAILABLE | không có | `AVAILABLE` |
| AVAILABLE | có | `HELD` (kèm `heldByMe: true/false`) |
| BOOKED | (bất kỳ) | `BOOKED` |
| BLOCKED | (bất kỳ) | `UNAVAILABLE` |
| startAt < now + 30 phút | (bất kỳ) | `UNAVAILABLE` |

Mỗi ngày chỉ có khoảng 10–30 slot, nên một lệnh `MGET` cho toàn bộ hold key của ngày đó là đủ.

**Giá trị của hold key** (code: `modules/slots/slot-hold.ts`): `hold:{appointmentId}:{userId}`, trong đó `userId` là `User.id` của bệnh nhân. Nhờ vậy API tính được `heldByMe` mà không cần truy vấn DB. Khi tạo lại slot, job lấy tạm khoá `regen:{token}` bằng `SET NX` trên chính key đó trước khi xoá một slot trống, nên hold của bệnh nhân và việc xoá slot không thể cùng thành công. Xoá hold luôn dùng compare-and-delete (Lua), không dùng `DEL` trực tiếp. Lưới slot dùng `@OptionalAuth()` (xem 10.4), nên lưới slot trả `heldByMe` đúng cho người đang đăng nhập.

**Tạo lại slot** (`regenerate-doctor-slots`): giữ advisory lock theo bác sĩ, rồi `SELECT … FOR UPDATE` các slot tương lai. Slot trống không còn khớp lịch thì bị xoá. Slot đã có appointment hoặc đang bị giữ thì không xoá mà chuyển sang `BLOCKED`, và slot mới không được chồng lên chúng. Lịch `CONFIRMED` bị ngày nghỉ đè lên hiện chỉ được ghi cảnh báo vào log; Phase 3/4 sẽ huỷ, hoàn tiền và báo bệnh nhân.

### 6.3 Ba lớp chống double-booking

| Lớp | Cơ chế | Chặn được gì |
|---|---|---|
| 1. Redis | `SET slot:hold:{slotId} {appointmentId} NX PX 720000` | 99,9% tranh chấp, nhanh, tự hết hạn |
| 2. Postgres partial unique | `appointment_active_slot_uniq` (mục 5.4) | Hai lịch "đang sống" trên cùng slot khi Redis lỗi hoặc bị flush |
| 3. Conditional update | `UPDATE "Slot" SET status='BOOKED' WHERE id=$1 AND status='AVAILABLE'` (kiểm tra `count === 1`) | Hai lần confirm đồng thời |

Redis phải cấu hình `maxmemory-policy noeviction`. BullMQ cũng yêu cầu điều này, và cấu hình đó đảm bảo hold không bị đẩy ra khỏi bộ nhớ.

### 6.4 Luồng giữ chỗ (hold)

```
POST /appointments/hold { slotId, reason }   (Patient)

1. Validate: slot tồn tại, status = AVAILABLE, startAt > now + 30', bác sĩ đang nhận lịch,
   bệnh nhân không có lịch khác trùng giờ.
2. Nếu bệnh nhân đang có hold khác (patient:hold:{userId}) → release hold cũ (mục 6.6).
3. appointmentId = cuid()
4. ok = SET slot:hold:{slotId} "hold:{appointmentId}:{userId}" NX PX (HOLD_TTL + GRACE)    // 10' + 2'
   - !ok → 409 SLOT_ALREADY_HELD
5. Transaction:
   - Chuyển các appointment PENDING_PAYMENT của slot này đã quá holdExpiresAt + GRACE sang EXPIRED
     (dọn rác phòng khi job expire chưa chạy)
   - INSERT Appointment { status: PENDING_PAYMENT, holdExpiresAt: now + HOLD_TTL, priceAtBooking }
   - Lỗi → compare-and-delete hold ở bước 4 → ném lỗi
6. SET patient:hold:{userId} appointmentId PX (HOLD_TTL + GRACE)
7. Sau commit:
   - queue.add('expire-hold', { appointmentId }, { delay: HOLD_TTL + GRACE, jobId: `expire-${appointmentId}` })
   - emit slot:held { slotId, holdExpiresAt } → room doctor:{doctorId}:{date}
8. 201 { appointmentId, holdExpiresAt, serverNow }
```

`serverNow` cho phép FE tính độ lệch đồng hồ (clock skew), nên đồng hồ đếm ngược vẫn chính xác dù máy người dùng chạy sai giờ.

**Compare-and-delete (Lua).** Chỉ người sở hữu hold mới xoá được hold:

```lua
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
```

### 6.5 Luồng xác nhận khi thanh toán thành công

Hàm `confirmAppointment(payment)` được gọi từ IPN/webhook và từ job đối soát. Hàm này phải idempotent:

```ts
await prisma.$transaction(async (tx) => {
  // Khoá dòng payment để 2 IPN trùng nhau xử lý tuần tự
  const [p] = await tx.$queryRaw`SELECT * FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
  if (p.status === 'SUCCEEDED') return;                       // đã xử lý → bỏ qua
  if (p.amount !== paidAmount) throw new AmountMismatch();

  await tx.payment.update({ where: { id: p.id }, data: { status: 'SUCCEEDED', paidAt: now, providerTxnId } });

  const booked = await tx.slot.updateMany({
    where: { id: appt.slotId, status: 'AVAILABLE' },
    data: { status: 'BOOKED', version: { increment: 1 } },
  });
  const confirmed = await tx.appointment.updateMany({
    where: { id: appt.id, status: { in: ['PENDING_PAYMENT', 'EXPIRED'] } },
    data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
  });

  if (booked.count !== 1 || confirmed.count !== 1) {
    // Slot đã mất (IPN quá muộn, người khác đã đặt) → tiền đã trừ nên phải hoàn
    await tx.payment.update({ where: { id: p.id }, data: { status: 'REFUND_PENDING' } });
    outcome = 'CONFLICT';
  }
});
// Sau commit:
//  OK       → compare-and-delete hold, xoá patient:hold, remove job expire,
//             enqueue reminder-24h, reminder-2h, no-show, email xác nhận,
//             emit slot:booked + appointment:updated + notification:new
//  CONFLICT → enqueue refund, email xin lỗi, notification cho bệnh nhân + admin
```

Nếu partial unique index (lớp 2) ném lỗi `P2002`, xử lý giống nhánh `CONFLICT`.

**Cách đã triển khai (Phase 3, `modules/booking/appointment-lifecycle.service.ts`).** Phần đặt chỗ tách ra thành hai hàm để module thanh toán gọi:

- `confirmInTx(tx, appointmentId): Promise<'CONFIRMED' | 'ALREADY_CONFIRMED' | 'CONFLICT'>`. Module thanh toán gọi hàm này **bên trong transaction của chính nó**, sau khi đã khoá dòng `Payment`. Hàm khoá appointment, rồi cập nhật slot (`AVAILABLE → BOOKED`) và appointment (`PENDING_PAYMENT|EXPIRED → CONFIRMED`) sau một `SAVEPOINT`. Nếu một trong hai không khớp, hoặc dính P2002 (IPN đến muộn trong lúc người khác đang giữ slot), hàm rollback về savepoint và trả `CONFLICT`. Như vậy slot không bao giờ bị `BOOKED` mà không có lịch, và transaction của module thanh toán vẫn dùng tiếp được. Hàm **không** ghi `Payment`.
- `afterConfirmed(appointmentId)` chạy sau commit. Hàm này không ném lỗi và gọi lại nhiều lần cũng an toàn: xoá hold key, gỡ job `expire-{id}`, emit `slot:booked`, `appointment:updated` (cho bệnh nhân) và `appointment:new` (cho bác sĩ).

Còn lại module thanh toán làm: cập nhật trạng thái `Payment` theo kết quả, và với `CONFLICT` thì chuyển sang `REFUND_PENDING` rồi enqueue refund.

### 6.6 Nhả chỗ (release)

| Tình huống | Hành động |
|---|---|
| Bệnh nhân bấm "Huỷ giữ chỗ" hoặc chọn slot khác | Appointment `PENDING_PAYMENT → CANCELLED` (conditional), compare-and-delete hold, payment PENDING → `EXPIRED`, emit `slot:released` |
| Job `expire-hold` chạy | Nếu vẫn `PENDING_PAYMENT` thì chuyển `EXPIRED`, payment `EXPIRED`, emit `slot:released`. Nếu đã `CONFIRMED` thì không làm gì |
| Huỷ lịch đã `CONFIRMED` | Một transaction theo thứ tự khoá Payment → Appointment → khoá sinh slot của bác sĩ → Slot: payment `SUCCEEDED → REFUND_PENDING` (`failureReason` `CANCELLED_BY_PATIENT` / `CANCELLED_BY_ADMIN` / `CANCELLED_BY_DOCTOR_DAY_OFF`), appointment `CANCELLED` (conditional), slot được giải phóng. Sau commit: xoá job no-show và nhắc lịch, enqueue `process-refund` (reconcile thêm lại nếu mất), domain event `appointment-cancelled`, emit `slot:released`/`slots:changed`. Slot đã bắt đầu giữ `BOOKED` làm lịch sử; slot tương lai chỉ thành `AVAILABLE` nếu vẫn khớp lịch mẫu hiện tại và không chồng slot khác, nếu không thì `BLOCKED` (regen sẽ mở lại khi phù hợp) |
| Bác sĩ thêm ngày nghỉ đè lên lịch `CONFIRMED` | `regenerate-doctor-slots` và `generate-slots` gọi `cancelDayOffConflicts`: huỷ lịch tương lai bị đè, hoàn 100%, báo bệnh nhân (lý do chung, không lộ ghi chú của bác sĩ). Idempotent. Đổi lịch mẫu hoặc thời lượng làm lệch lịch đã trả tiền bị chặn bằng 409 (mục 6.1); chỉ hold xác nhận muộn mới còn bị lệch và chỉ ghi log |

### 6.7 State machine của Appointment

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT: giữ chỗ
  PENDING_PAYMENT --> CONFIRMED: IPN thanh toán thành công
  PENDING_PAYMENT --> EXPIRED: hết thời gian giữ chỗ
  PENDING_PAYMENT --> CANCELLED: bệnh nhân huỷ giữ chỗ
  EXPIRED --> CONFIRMED: IPN đến muộn nhưng slot còn trống
  CONFIRMED --> CHECKED_IN: bác sĩ check-in (startAt - 60' .. endAt + 30')
  CONFIRMED --> CANCELLED: huỷ, hoàn tiền theo chính sách
  CONFIRMED --> NO_SHOW: job endAt + 30' hoặc bác sĩ đánh dấu (sau startAt)
  CHECKED_IN --> COMPLETED: bác sĩ kết thúc khám
  COMPLETED --> [*]
  CANCELLED --> [*]
  EXPIRED --> [*]
  NO_SHOW --> [*]
```

### 6.8 Trạng thái Payment

| Từ | Sang | Khi |
|---|---|---|
| — | `PENDING` | Tạo URL thanh toán |
| `PENDING` | `SUCCEEDED` | IPN/webhook hợp lệ, mã thành công, số tiền khớp |
| `PENDING` | `FAILED` | IPN báo thất bại hoặc người dùng huỷ trên cổng |
| `PENDING` | `EXPIRED` | Hold hết hạn mà chưa có kết quả |
| `SUCCEEDED` | `REFUND_PENDING` | Huỷ lịch đủ điều kiện hoàn, hoặc conflict |
| `REFUND_PENDING` | `REFUNDED` | API hoàn tiền của cổng trả thành công |
| `EXPIRED` / `FAILED` | `SUCCEEDED` hoặc `REFUND_PENDING` | Cổng báo thành công muộn (tiền đã bị trừ): đi qua `confirmInTx` như IPN bình thường; slot mất hoặc giờ khám đã qua thì hoàn tiền |

`failureReason` lưu cả lý do hoàn tiền: `SLOT_CONFLICT`, `SLOT_IN_PAST`, `DUPLICATE_PAYMENT` (lần trả thứ hai cho cùng lịch), `CREATE_FAILED`, hoặc mã của cổng như `VNPAY_{rc}/{ts}`.

### 6.9 Luồng đầy đủ: đặt lịch và thanh toán VNPay

```mermaid
sequenceDiagram
  autonumber
  actor P as Bệnh nhân
  participant FE as Next.js
  participant API as NestJS API
  participant R as Redis
  participant DB as PostgreSQL
  participant Q as BullMQ
  participant G as VNPay

  P->>FE: Chọn slot 09:00
  FE->>API: POST /appointments/hold
  API->>R: SET slot:hold NX PX 720000
  alt Slot đã có người giữ
    R-->>API: nil
    API-->>FE: 409 SLOT_ALREADY_HELD
  else Giữ thành công
    R-->>API: OK
    API->>DB: INSERT Appointment PENDING_PAYMENT
    API->>Q: expire-hold (delay 12 phút)
    API-->>FE: 201 appointmentId, holdExpiresAt
    API-)FE: socket slot:held tới mọi người đang xem ngày này
  end
  P->>FE: Chọn VNPay
  FE->>API: POST /payments
  API->>DB: INSERT Payment PENDING, txnRef
  API-->>FE: payUrl (vnp_ExpireDate = holdExpiresAt)
  FE->>G: Redirect tới trang thanh toán
  P->>G: Nhập thẻ test, OTP
  G->>API: GET /payments/vnpay/ipn (server-to-server)
  API->>API: Verify HMAC-SHA512, số tiền, idempotency
  API->>DB: TX slot BOOKED, appointment CONFIRMED, payment SUCCEEDED
  API->>R: Compare-and-delete hold
  API->>Q: Nhắc lịch 24h/2h, email xác nhận
  API-->>G: RspCode 00
  API-)FE: socket slot:booked, payment:updated, notification:new
  G->>FE: Redirect returnUrl
  FE->>API: GET /payments/vnpay/verify-return (chỉ hiển thị)
  FE-->>P: Đặt lịch thành công
```

---

## 7. Realtime (Socket.IO)

### 7.1 Namespace, room, sự kiện

| Namespace | Xác thực | Room | Sự kiện server → client | Payload |
|---|---|---|---|---|
| `/booking` | Không bắt buộc (khách vãng lai vẫn xem được) | `doctor:{doctorId}:{yyyy-MM-dd}` | `slot:held` | `{ slotId, holdExpiresAt }` |
| | | | `slot:released` | `{ slotId }` |
| | | | `slot:booked` | `{ slotId }` |
| | | | `slot:blocked` | `{ slotIds[] }` |
| `/notifications` | Bắt buộc (access token) | `user:{userId}` | `notification:new` | `Notification` |
| | | | `appointment:updated` | `{ appointmentId, status }` |
| | | | `payment:updated` | `{ appointmentId, paymentId, status }` |
| | | `doctor:{doctorId}` (bác sĩ) | `appointment:new` / `appointment:cancelled` | `{ appointmentId, startAt }` |

Client → server: `booking:subscribe { doctorId, date }` và `booking:unsubscribe { doctorId, date }`. Server kiểm tra `date` hợp lệ và giới hạn mỗi socket tham gia tối đa 7 room.

**Quyền riêng tư:** sự kiện slot không bao giờ chứa thông tin bệnh nhân, chỉ có `slotId` và trạng thái.

### 7.2 Xác thực socket

- Client gửi `io(url + '/notifications', { auth: { token: accessToken } })`.
- Middleware của gateway verify JWT, gắn `socket.data.user`, rồi `join('user:' + id)` (bác sĩ join thêm `doctor:{id}`).
- Token chỉ được kiểm tra lúc handshake. Sau khi refresh token, FE reconnect với token mới.

### 7.3 Mở rộng nhiều instance

- Dùng `@socket.io/redis-adapter` để emit từ bất kỳ instance nào, kể cả từ **worker** thông qua `@socket.io/redis-emitter`. Nhờ vậy, khi job `expire-hold` chạy trong worker, nó vẫn bắn được `slot:released`.
- Cấu hình `transports: ['websocket']` để không cần sticky session khi chạy nhiều instance.

### 7.4 Đồng bộ với TanStack Query ở FE

```ts
// use-slot-socket.ts (rút gọn)
useEffect(() => {
  socket.emit('booking:subscribe', { doctorId, date });   // 1. subscribe TRƯỚC
  const key = ['slots', doctorId, date];
  const patch = (slotId: string, status: SlotView['status']) =>
    queryClient.setQueryData<SlotView[]>(key, (old) =>
      old?.map((s) => (s.id === slotId ? { ...s, status } : s)));

  socket.on('slot:held', ({ slotId }) => patch(slotId, 'HELD'));
  socket.on('slot:released', ({ slotId }) => patch(slotId, 'AVAILABLE'));
  socket.on('slot:booked', ({ slotId }) => patch(slotId, 'BOOKED'));
  socket.on('connect', () => queryClient.invalidateQueries({ queryKey: key })); // 2. reconnect → refetch
  return () => { socket.emit('booking:unsubscribe', { doctorId, date }); /* off(...) */ };
}, [doctorId, date]);
```

Subscribe trước rồi mới fetch (hoặc refetch khi `connect`). Làm ngược lại thì sự kiện xảy ra giữa lúc fetch và lúc join room sẽ bị mất.

---

## 8. Thanh toán (VNPay / MoMo / Stripe)

### 8.1 Thiết kế chung (Strategy pattern)

```ts
interface PaymentProviderAdapter {
  readonly name: PaymentProvider;
  createPayment(input: { payment: Payment; appointment: Appointment; clientIp: string; expiresAt: Date })
    : Promise<{ payUrl?: string; clientSecret?: string; providerTxnId?: string }>;
  verifyCallback(req: RawRequest): VerifiedCallback; // ném lỗi nếu sai chữ ký
  queryTransaction(payment: Payment): Promise<ProviderTxnStatus>;   // dùng cho đối soát
  refund(payment: Payment, amount: number, reason: string): Promise<RefundResult>;
}
```

`PaymentsService` chọn adapter theo `provider`. Logic nghiệp vụ (confirm, conflict, refund) chỉ nằm ở một chỗ, và các adapter không bao giờ chạm vào Appointment.

**Thứ tự làm:** VNPay (MVP, sát thị trường VN) → MoMo → Stripe (tuỳ chọn).

### 8.2 VNPay sandbox

| Bước | Chi tiết |
|---|---|
| Tạo URL | Tham số `vnp_Version=2.1.0`, `vnp_Command=pay`, `vnp_TmnCode`, `vnp_Amount = amount*100`, `vnp_CurrCode=VND`, `vnp_TxnRef = payment.txnRef`, `vnp_OrderInfo`, `vnp_OrderType=other`, `vnp_Locale=vn`, `vnp_ReturnUrl`, `vnp_IpAddr`, `vnp_CreateDate` và **`vnp_ExpireDate = holdExpiresAt`** (định dạng `yyyyMMddHHmmss`, GMT+7). Sắp xếp tham số theo tên, URL-encode, ký **HMAC-SHA512** bằng `VNPAY_HASH_SECRET` để ra `vnp_SecureHash` |
| IPN | `GET /payments/vnpay/ipn`: verify chữ ký → tìm payment theo `vnp_TxnRef` → so `vnp_Amount` → kiểm tra đã xử lý chưa → nếu `vnp_ResponseCode == '00' && vnp_TransactionStatus == '00'` thì `confirmAppointment`, ngược lại đánh dấu `FAILED` |
| Phản hồi IPN | JSON `{ RspCode, Message }`: `00` thành công · `01` không tìm thấy đơn · `02` đơn đã xác nhận · `04` sai số tiền · `97` sai chữ ký · `99` lỗi khác |
| Return URL | Trỏ về FE `/booking/result`. FE gọi `GET /payments/vnpay/verify-return` để API verify chữ ký và trả trạng thái **lấy từ DB**. Bước này không đổi trạng thái |
| Đối soát | Job `reconcile-payments` (10 phút/lần): `querydr` cho payment `PENDING` quá 15 phút **và** payment `EXPIRED` trong 30 phút sau khi hết hạn (IPN thất lạc của lần trả sát giờ). Job này cũng expire các hold quá `holdExpiresAt + GRACE` mà job `expire-hold` bị thất lạc, và enqueue lại refund `REFUND_PENDING` bị kẹt. Kết quả đi qua cùng hàm `settle()` với IPN |
| Hoàn tiền | API `refund` (`vnp_Command=refund`) |
| Dev local | IPN URL phải public: dùng `cloudflared tunnel` hoặc `ngrok` trỏ về API và khai báo URL này trong trang merchant sandbox |

### 8.3 MoMo test

- Tạo giao dịch: `POST {MOMO_ENDPOINT}/v2/gateway/api/create`, `requestType=captureWallet` (hoặc `payWithMethod`), ký **HMAC-SHA256** chuỗi `accessKey=…&amount=…&extraData=…&ipnUrl=…&orderId=…&orderInfo=…&partnerCode=…&redirectUrl=…&requestId=…&requestType=…`.
- IPN: `POST /payments/momo/ipn` (JSON) → verify chữ ký → `resultCode === 0` nghĩa là thành công → trả **HTTP 204**.
- Đối soát: API query trạng thái giao dịch. Hoàn tiền: API refund.
- **Chưa đối chiếu được tài liệu MoMo chính thức** (chứng chỉ trang docs sai tên miền). Thứ tự trường ký lấy từ code mẫu chính thức trên GitHub của MoMo; phải kiểm tra lại trước khi chạy thật.

### 8.4 Stripe test mode

- Dùng **PaymentIntent + Payment Element**, không dùng Checkout Session, vì `expires_at` của Checkout tối thiểu 30 phút, dài hơn thời gian hold 10 phút. Khi hold hết hạn thì `cancel` PaymentIntent.
- VND là zero-decimal currency, nên `amount` truyền nguyên số.
- Webhook `POST /payments/stripe/webhook`: verify bằng `stripe.webhooks.constructEvent(rawBody, sig, secret)`. NestJS cần `NestFactory.create(AppModule, { rawBody: true })`. Sự kiện cần đăng ký: `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`, `refund.failed`, `charge.refund.updated`.
- PaymentIntent tạo với `automatic_payment_methods.allow_redirects = 'never'`. Publishable key nằm ở FE (`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`).
- Refund Stripe trả `pending` thì Payment giữ `REFUND_PENDING`, chỉ coi là `REFUNDED` khi `succeeded`. `refund.failed` hoặc refund bị huỷ thì log `[ADMIN ACTION REQUIRED]`. Hoàn toàn phần từ dashboard Stripe (`charge.refunded`) được ghi nhận và log cho Admin.
- Huỷ PaymentIntent: reconcile huỷ các PI của payment `EXPIRED` hoặc `FAILED` đã quá `expiresAt` (không giới hạn khung 45 phút), mỗi lượt tối đa 25 PI, đánh dấu `failureReason = STRIPE_CANCELED` để không huỷ lại.
- Idempotency key theo `event.id` (bảng `WebhookEvent`).

### 8.5 Quy tắc bắt buộc cho mọi cổng

1. **Chỉ IPN/webhook được đổi trạng thái.** Return URL chỉ để hiển thị.
2. Verify chữ ký **trước** mọi thao tác khác. Sai chữ ký thì ghi `WebhookEvent(signatureValid=false)` và trả lỗi.
3. So số tiền với `Payment.amount`.
4. Idempotent: `WebhookEvent @@unique([provider, eventKey])` kết hợp `SELECT … FOR UPDATE` trên payment.
5. Mỗi lần bệnh nhân bấm "Thanh toán" tạo một `txnRef` mới (thử lại hoặc đổi cổng), nhưng chỉ một Payment được phép `SUCCEEDED` cho mỗi appointment. Nếu một payment khác cũng thành công (người dùng trả hai lần) thì tự hoàn payment sau.
6. Không log nguyên payload có thông tin thẻ. VNPay/MoMo/Stripe không gửi số thẻ về, nhưng vẫn phải redact `vnp_SecureHash` và `signature`. Exception filter chỉ log `req.path` (không có query string chứa chữ ký).
7. Callback sai chữ ký: `WebhookEvent` chỉ lưu các trường trong whitelist cùng IP. Route callback giới hạn **120 request/phút theo IP + cổng**; VNPay vượt ngưỡng vẫn nhận HTTP 200 với `RspCode=99`, MoMo và Stripe nhận 429.
8. **Xác nhận muộn có kiểm tra trùng giờ:** trước `confirmInTx`, dưới advisory lock của bệnh nhân (`hashtextextended('hold:'+patientId, 0)`), nếu bệnh nhân đã có lịch `CONFIRMED` khác chồng giờ thì không xác nhận mà hoàn tiền (`failureReason = APPOINTMENT_OVERLAP`). Thứ tự khoá đầy đủ: advisory lock bệnh nhân → Payment → Appointment → Slot.
9. `failureReason` của Payment: `DUPLICATE_PAYMENT`, `SLOT_CONFLICT`, `SLOT_IN_PAST`, `APPOINTMENT_OVERLAP`, `EXPIRED`, `STRIPE_CANCELED`, cùng mã lỗi của cổng. FE hiển thị thông báo theo giá trị này.
10. Không có cơ chế "thay thế" payment cũ: tạo payment mới không huỷ payment `PENDING` trước đó; nếu cả hai cùng thành công thì quy tắc 5 tự hoàn payment sau.
11. Sau commit, settlement và refund phát domain event (`refund-requested`, `payment-refunded`) sang queue `notification` để gửi thông báo và email (mục 9.3).

### 8.6 Hoàn tiền

- Job `process-refund` (queue `payment`, **10 lần thử, backoff lũy thừa từ 60 giây**) luôn **query trạng thái refund trước** rồi mới gọi `adapter.refund()`, để không hoàn hai lần. Thành công thì `REFUNDED`, gửi email và notification. Lỗi không thể thử lại có tiền tố `UNRECOVERABLE:` và dừng ngay. Hết lượt thử thì cảnh báo Admin; reconcile sẽ `retry` lại job refund đang `failed` của payment còn `REFUND_PENDING`.
- Hoàn một phần khi payment đang `REFUND_PENDING` không tự xử lý mà chuyển Admin.
- Hoàn tiền một phần đã được hỗ trợ sẵn qua `refundedAmount`, phòng khi chính sách đổi sau này.

---

### 8.7 Cổng DEMO (chỉ chạy local)

- Cổng mô phỏng để demo khi không có khoá sandbox và IPN không gọi về được localhost. Bật bằng `PAYMENT_DEMO_ENABLED=true` + `PAYMENT_DEMO_SECRET` (≥ 32 ký tự). API từ chối khởi động nếu bật khi `NODE_ENV=production`; khi tắt, DEMO không có trong registry và `POST /payments/demo/simulate` trả 404.
- `payUrl` = `${APP_URL}/demo-gateway?txnRef&amount&expiresAt&sig`, chữ ký HMAC-SHA256 của `DEMO-PAY|txnRef|amount|expiresAtMs`. Callback ký `DEMO-CB|txnRef|amount|outcome|transId|paidAtMs`; tiền tố khác nhau nên chữ ký link không dùng được làm chữ ký callback.
- Trạng thái "cổng" nằm trong Redis hash `demo:txn:{txnRef}` (TTL 45 ngày), chỉ đổi bằng script Lua nguyên tử; `queryTransaction` và `refund` đọc/ghi ở đây nên reconcile và hoàn tiền chạy như cổng thật.
- `POST /payments/demo/simulate { txnRef, outcome, sig }`: chỉ bệnh nhân sở hữu lịch (người khác 404), sig kiểm tra với dữ liệu trong DB, 10 lần/phút/user. Service đổi trạng thái Redis, ký callback rồi đưa vào `PaymentWebhooksService.handleCallback('DEMO', …)`, cùng đường với IPN (mục 8.5). `eventKey = txnRef:outcome`; đã kết thúc thì kết quả khác bị 409. `FAILED`/`CANCELLED` → Payment `FAILED` (`DEMO_FAILED`/`DEMO_CANCELLED`).
- Giới hạn đã biết: số tiền/hạn trên trang `/demo-gateway` lấy từ URL chỉ để hiển thị (server luôn dùng số trong DB); key Redis mất (quá 45 ngày, flush) thì hoàn tiền DEMO kẹt `REFUND_PENDING` cần admin.

## 9. Hàng đợi & job nền (BullMQ)

### 9.1 Danh sách queue và job

| Queue | Job | Kích hoạt | jobId (idempotent) | Ghi chú |
|---|---|---|---|---|
| `booking` | `expire-hold` | Delay `HOLD_TTL + GRACE` sau khi hold | `expire-{apptId}` | Remove khi confirm hoặc cancel |
| `notification` | `repair-events` | Repeatable mỗi 10 phút | `repair-events-every-10m` | Lưới an toàn cho publish sau commit: lịch xác nhận/huỷ trong 24h (cũ hơn 2 phút) mà bệnh nhân chưa có thông báo: không còn job thì publish lại; job `failed` thì `retry` (reset số lần thử); job `completed` thì xoá rồi publish lại; job đang chờ thì bỏ qua. Tối đa 3 lần sửa mỗi sự kiện (đếm ở Redis `repair-events:{jobId}`, TTL 48h trong cùng MULTI), quá thì log lỗi. Nhánh `completed` chạy lại cả handler nên bệnh nhân có thể nhận lại email xác nhận. Idempotent nhờ jobId + dedupeKey |
| `booking` | `generate-slots` | Repeatable 00:10 hằng ngày | `generate-slots:{yyyyMMdd}` | Sinh tiếp tới N+30 ngày, huỷ lịch bị ngày nghỉ đè, quét no-show bị lỡ |
| `booking` | `regenerate-doctor-slots` | Bác sĩ sửa lịch mẫu hoặc ngày nghỉ, admin đổi hồ sơ/khoá bác sĩ | `regen:{doctorId}:{ts}` | Sau khi sinh lại thì huỷ lịch bị ngày nghỉ đè |
| `booking` | `mark-no-show` | Delay tới `endAt + 30'` | `noshow-{apptId}` | |
| `notification` | `reminder` | Delay tới `startAt - 24h` và `startAt - 2h` | `reminder:24h:{apptId}`, `reminder:2h:{apptId}` | Bỏ qua nếu thời điểm đã qua |
| `notification` | `send-email` | Mọi sự kiện cần email | `email:{type}:{entityId}` | Retry 5 lần |
| `payment` | `reconcile-payments` | Repeatable mỗi 10 phút | — | Query payment `PENDING` cũ, dọn hold `PENDING_PAYMENT` quá `holdExpiresAt + GRACE`, huỷ PI Stripe, requeue refund. Ngân sách: dừng lượt khi 5 lỗi cổng liên tiếp hoặc quá 2 phút |
| `payment` | `process-refund` | Huỷ đủ điều kiện hoặc conflict | `refund-{paymentId}` | 10 lần thử, backoff từ 60s; luôn query trước. Worker `payment` concurrency 4 |
| `notification` | `domain-event` | Module nghiệp vụ publish sau commit | `event:{event}:{id}` | Fan-out: notification in-app, socket `notification:new`, email, job nhắc lịch |

> **Ràng buộc của BullMQ 5 với `jobId` tuỳ chỉnh:** không được là số nguyên, và nếu chứa `:` thì phải tách được đúng **3 phần**. Vì vậy `email:{type}:{entityId}` hợp lệ, còn `expire:{apptId}`, `noshow:{apptId}`, `refund:{paymentId}`, `generate-slots:{yyyyMMdd}` sẽ bị từ chối. Dùng helper `jobId()` trong `apps/api/src/infra/queue/queue.constants.ts`: 2 phần được nối bằng `-` (ví dụ `expire-{apptId}`), 3 phần nối bằng `:`. Còn `regen:{doctorId}:{ts}` thì đã đủ 3 phần.

### 9.2 Quy tắc cho processor

- **Luôn đọc lại trạng thái hiện tại** trước khi hành động (job có thể chạy trễ, chạy lặp, hoặc chạy khi lịch đã bị huỷ).
- Cấu hình mặc định `attempts: 5`, `backoff: { type: 'exponential', delay: 5000 }`, `removeOnComplete: 1000`, `removeOnFail: false`.
- Huỷ hoặc dời lịch thì `queue.remove(jobId)` cho các job nhắc lịch.
- Notification in-app có `dedupeKey @unique` (`{fact}:{entityId}:{userId}`): job domain-event hoặc reminder chạy lại không tạo bản ghi hay push trùng. Email đã idempotent nhờ jobId.
- Job chạy sớm (lệch đồng hồ, slot bị dời) thì `job.moveToDelayed(dueAt, token)` rồi ném `DelayedError`, không tốn lượt thử (`mark-no-show`).
- Lưới an toàn: job `generate-slots` hằng ngày gọi `sweepOverdueNoShows` cho lịch `CONFIRMED` đã quá `endAt + 30'` mà job no-show bị lỡ. Nhắc lịch 24h bị bỏ qua nếu khung 2h đã bắt đầu (worker chết lâu rồi chạy lại).
- Bull Board ở `/api/v1/admin/queues`. Vì access token chỉ nằm trong bộ nhớ của SPA (điều hướng trình duyệt không mang theo được), Bull Board dùng **HTTP Basic** với `BULL_BOARD_USER`/`BULL_BOARD_PASSWORD` riêng và chỉ được mount khi có mật khẩu.
- **Triển khai:** worker chạy process riêng (`node dist/worker.js`). Ở bản demo một instance có thể bật `RUN_WORKER_IN_API=true` để API và worker chạy chung một process cho tiết kiệm.

### 9.3 Email

| Email | Khi gửi |
|---|---|
| Xác thực email | Đăng ký |
| Đặt lại mật khẩu | Quên mật khẩu |
| Mời bác sĩ đặt mật khẩu | Admin tạo bác sĩ |
| Xác nhận lịch hẹn (kèm file `.ics`) | Confirm |
| Nhắc lịch 24h / 2h | Job reminder |
| Huỷ lịch / Hoàn tiền | Huỷ, refund |
| Xin lỗi do conflict | IPN đến muộn mà slot đã mất |

Template viết bằng React Email (`packages/emails`). Dev gửi vào Mailpit (`http://localhost:8025`), prod gửi qua Resend.

---

## 10. Xác thực & phân quyền

### 10.1 Token

| | Access token | Refresh token |
|---|---|---|
| Dạng | JWT HS256 `{ sub, role, tv }` (`tv` = `tokenVersion`) | Chuỗi ngẫu nhiên 256-bit (không phải JWT); DB chỉ lưu SHA-256 |
| Thời hạn | 15 phút | 30 ngày |
| Nơi lưu ở FE | Bộ nhớ (biến module), không dùng localStorage | Cookie `httpOnly; Secure; SameSite=Lax; Path=/api/v1/auth` |
| Rotation | — | Mỗi lần refresh cấp token mới và revoke token cũ (`replacedBy`) |
| Phát hiện bị đánh cắp | — | Token đã revoke mà vẫn được dùng lại thì revoke **cả family** và bắt đăng nhập lại |

Đăng xuất revoke refresh token hiện tại. "Đăng xuất mọi thiết bị" tăng `tokenVersion`.

### 10.2 Vấn đề cookie khác domain (bắt buộc đọc)

FE chạy trên `*.vercel.app`, BE chạy trên `*.onrender.com` hoặc `*.up.railway.app`. Đây là **hai site khác nhau**, nên refresh cookie sẽ bị coi là cookie bên thứ ba và trình duyệt (Safari, Chrome) có thể chặn.

**Giải pháp đã chọn:** Next.js `rewrites` proxy `/api/v1/*` sang backend. Trình duyệt chỉ nói chuyện với domain của FE, nên cookie là first-party.

```js
// next.config.js
async rewrites() {
  return [{ source: '/api/v1/:path*', destination: `${process.env.API_INTERNAL_URL}/api/v1/:path*` }];
}
```

Socket.IO kết nối thẳng tới backend và xác thực bằng access token trong `auth`, nên không cần cookie. Phương án thay thế là dùng domain riêng với hai subdomain (`app.` và `api.`), khi đó hai bên là cùng site.

### 10.3 Đăng nhập Google

FE dùng Google Identity Services (`@react-oauth/google`) để lấy **ID token**, rồi gọi `POST /auth/google { idToken }`. BE verify bằng `google-auth-library` (`verifyIdToken`, kiểm tra `aud = GOOGLE_CLIENT_ID` và `email_verified`), sau đó upsert `User` + `OAuthAccount` theo `sub`. Email đã tồn tại với tài khoản LOCAL thì liên kết tài khoản. Cuối cùng cấp token như đăng nhập thường.

Cách này không cần redirect OAuth phía server nên tránh được vấn đề cookie ở mục 10.2.

**Chống chiếm tài khoản trước:** nếu email đã có tài khoản LOCAL **chưa xác thực**, việc liên kết Google sẽ xoá `passwordHash`, tăng `tokenVersion` và revoke mọi refresh token. Lý do là tài khoản đó có thể do người khác đăng ký sẵn bằng email của nạn nhân. Mỗi refresh token lưu `tokenVersion` lúc cấp, và `rotate` từ chối token có version cũ, để không có lần rotate chạy song song nào sống sót qua việc đổi hoặc đặt lại mật khẩu.

### 10.4 Phân quyền

- `JwtAuthGuard` (global, có `@Public()` để mở) → `RolesGuard` với `@Roles(Role.DOCTOR)`. Route `@Public()` có gắn thêm `@OptionalAuth()` (hiện chỉ `GET /doctors/:id/slots`) sẽ được gắn `req.user` nếu request có access token hợp lệ. Token sai hoặc hết hạn, hay DB lỗi ở bước này, đều bị bỏ qua: request vẫn được phục vụ như khách ẩn danh.
- **Kiểm tra quyền sở hữu ở tầng service.** Guard chỉ kiểm tra vai trò, còn service kiểm tra từng bản ghi:

| Tài nguyên | Patient | Doctor | Admin |
|---|---|---|---|
| Appointment | Của mình | Của mình (với tư cách bác sĩ) | Tất cả |
| MedicalRecord | Của mình | Của bệnh nhân **có lịch với mình** (ghi audit log) | Tất cả (ghi audit log) |
| Lịch làm việc | Chỉ xem | Của mình | Tất cả |
| Payment | Của mình | — | Tất cả + hoàn tiền |

- Bác sĩ **không tự đăng ký**: Admin tạo tài khoản, hệ thống gửi email mời đặt mật khẩu (token dùng một lần, hết hạn sau 72h).
- Guard ở FE (middleware, layout) chỉ để cải thiện trải nghiệm. **Backend mới là nơi thực thi quyền.**

---

## 11. Lưu trữ file

| Loại | Nơi lưu | Truy cập | Luồng |
|---|---|---|---|
| Avatar bác sĩ/người dùng | Bucket `S3_AVATAR_BUCKET` (chỉ cho `GetObject` ẩn danh, không liệt kê được) | URL công khai `S3_AVATAR_PUBLIC_URL/{key}`, không resize | `POST /users/me/avatar/upload-url` (presigned PUT gắn Content-Type + Content-Length; chỉ JPG/PNG/WebP ≤ 2MB, không SVG) → PUT thẳng lên bucket → `PATCH /users/me/avatar { fileKey }`: BE chỉ nhận key `avatars/{userId}/…` do chính nó cấp, HEAD kiểm tra loại và kích thước thật (sai thì xoá object), rồi xoá ảnh cũ. Ảnh Google giữ nguyên, không bị xoá |
| Hồ sơ y tế (PDF/JPG/PNG) | S3 hoặc Cloudflare R2, **bucket private** | Presigned GET, sống 5 phút | `POST /records/upload-url` (BE kiểm tra mime và kích thước ≤ 10MB, cấp presigned PUT cho key `records/{patientId}/{cuid}`) → FE PUT file → `POST /records` lưu metadata → khi xem gọi `GET /records/:id/download-url` |

Hồ sơ y tế là dữ liệu nhạy cảm: **không bao giờ để public**, mọi lượt xem đều ghi `AuditLog(action: 'record.view')`.

Chi tiết triển khai:
- Key do API cấp: `records/{patientId}/p-{uuid}.{ext}` (bệnh nhân tải lên) hoặc `d-{uuid}` (bác sĩ đính kèm). `POST /records` chỉ nhận key đúng tiền tố của chính bệnh nhân, rồi `HEAD` object để lấy **kích thước và Content-Type thật** (presigned PUT đã ràng buộc cả hai); sai loại hoặc quá 10MB thì xoá object và trả 422/413.
- Bác sĩ: `GET /doctor/patients/:patientId/records` (ghi `record.list`), `GET /doctor/records/:id/download-url`, `POST /doctor/appointments/:id/records/upload-url` · `POST /doctor/appointments/:id/records` (chỉ khi lịch đã `CHECKED_IN` hoặc `COMPLETED`). "Có lịch với mình" nghĩa là một lịch `CONFIRMED`/`CHECKED_IN`/`COMPLETED`; không thoả thì 404.
- Bệnh nhân chỉ xoá được tệp mình tải lên (`record.delete`). Admin xem qua `GET /admin/records/:id/download-url`.
- Dev dùng MinIO trong docker compose (`S3_FORCE_PATH_STYLE=true`, service `minio-init` tạo 2 bucket); thiếu credential thì API trả 503 `STORAGE_UNAVAILABLE`.
- `S3_PUBLIC_ENDPOINT` (tuỳ chọn): khi API gọi storage qua host nội bộ (profile `full`: `http://minio:9000`), presigned URL được ký bằng một S3 client thứ hai trỏ vào endpoint trình duyệt thấy (`http://localhost:9000`). Chữ ký gắn với host nên không thể đổi host sau khi ký. HEAD và xoá vẫn dùng `S3_ENDPOINT`.

---

## 12. Thiết kế API

### 12.1 Quy ước

- Base path `/api/v1`. Swagger ở `/api/docs` (sinh từ Zod qua `nestjs-zod`).
- Validate input bằng **Zod schema dùng chung** từ `packages/shared`, cùng một schema với FE.
- Phân trang: `?page=1&pageSize=20`, trả `meta { page, pageSize, total }`.
- Thời gian dạng ISO 8601 UTC. Riêng tham số `date=YYYY-MM-DD` được hiểu theo giờ phòng khám.

**Định dạng response:**

```json
// Thành công
{ "data": { "...": "..." }, "meta": { "page": 1, "pageSize": 20, "total": 134 } }

// Lỗi
{ "error": { "code": "SLOT_ALREADY_HELD", "message": "Khung giờ này vừa được người khác giữ", "details": {} },
  "requestId": "01J..." }
```

**Mã lỗi nghiệp vụ** (nguồn sự thật: `packages/shared/src/errors.ts`, chuỗi tiếng Việt ở `apps/web/src/lib/error-messages.ts`):
- Booking: `SLOT_ALREADY_HELD`, `SLOT_NOT_AVAILABLE`, `SLOT_TOO_SOON`, `HOLD_EXPIRED`, `HOLD_NOT_OWNED`, `APPOINTMENT_OVERLAP`, `APPOINTMENT_NOT_CANCELLABLE`, `APPOINTMENT_INVALID_TRANSITION`, `CANCELLATION_REFUND_CHANGED`, `SCHEDULE_CONFLICTS_APPOINTMENTS`, `REVIEW_NOT_ALLOWED`, `REVIEW_ALREADY_EXISTS`.
- Thanh toán: `PAYMENT_ALREADY_SUCCEEDED`, `APPOINTMENT_NOT_PAYABLE`, `PAYMENT_PROVIDER_UNAVAILABLE`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_NOT_REFUNDABLE`, `INVALID_SIGNATURE`.
- Tài khoản: `EMAIL_NOT_VERIFIED`, `INVALID_CREDENTIALS`, `REFRESH_TOKEN_REUSED`, `EMAIL_ALREADY_EXISTS`, `EMAIL_ALREADY_VERIFIED`, `ACCOUNT_DISABLED`, `INVALID_GOOGLE_TOKEN`, `TOKEN_INVALID_OR_EXPIRED`, `CANNOT_MODIFY_SELF`.
- File và danh mục: `RECORD_FILE_MISSING`, `STORAGE_UNAVAILABLE`, `FILE_TOO_LARGE`, `UNSUPPORTED_FILE_TYPE`, `SPECIALTY_IN_USE`.
- Chung: `VALIDATION_FAILED`, `UNAUTHORIZED`, `FORBIDDEN`, `FORBIDDEN_RESOURCE`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_REQUESTS`, `INTERNAL_ERROR`.

### 12.2 Danh sách endpoint

**Auth & tài khoản**

| Method | Path | Quyền | Mô tả |
|---|---|---|---|
| POST | `/auth/register` | Public | Đăng ký bệnh nhân, gửi email xác thực |
| POST | `/auth/verify-email` | Auth | `{ token }`; token phải thuộc chính tài khoản đang đăng nhập. Nếu chỉ cần link, ai cầm link cũng xác thực được tài khoản do người khác đăng ký sẵn bằng email của nạn nhân, và lớp chống chiếm tài khoản khi liên kết Google ở 10.3 mất tác dụng |
| POST | `/auth/verify-email/resend` | Auth | Gửi lại email xác thực (3 lần / 15 phút) |
| POST | `/auth/login` | Public | Trả access token, set refresh cookie |
| POST | `/auth/google` | Public | `{ idToken }` |
| POST | `/auth/refresh` | Cookie | Rotation |
| POST | `/auth/logout` | Auth | |
| POST | `/auth/forgot-password` · `/auth/reset-password` | Public | forgot luôn trả 204 (không lộ email có tồn tại); reset đặt mật khẩu, xác thực email, đăng xuất mọi thiết bị |
| POST | `/auth/accept-invite` | Public | Bác sĩ đặt mật khẩu lần đầu |
| GET/PATCH | `/users/me` | Auth | |
| PATCH | `/users/me/password` | Auth | |
| POST | `/users/me/avatar/upload-url` | Auth | Presigned PUT cho avatar (10/phút) |
| PATCH · DELETE | `/users/me/avatar` | Auth | `{ fileKey }` đặt ảnh vừa tải; DELETE xoá ảnh |
| GET · PUT | `/users/me/patient-profile` | PATIENT | Thông tin sức khoẻ (ngày sinh, giới tính, địa chỉ, BHYT, nhóm máu, dị ứng, người liên hệ khẩn cấp). PUT thay toàn bộ, `""` = xoá trường; ghi audit `patient-profile.update` (không lưu giá trị). Bác sĩ chỉ thấy tuổi, giới tính, dị ứng qua lịch hẹn chung |

**Danh mục công khai**

| Method | Path | Mô tả |
|---|---|---|
| GET | `/specialties` | Danh sách chuyên khoa (cache 1h) |
| GET | `/doctors?specialty=&q=&availableOn=&page=` | Tìm bác sĩ |
| GET | `/doctors/:id` | Hồ sơ bác sĩ |
| GET | `/doctors/:id/slots?date=` | Lưới slot của một ngày (ghép DB + Redis) |
| GET | `/doctors/:id/availability?month=2026-12` | Ngày nào còn slot (để tô lịch) |
| GET | `/doctors/:id/reviews?page=` | Đánh giá |

**Bệnh nhân**

| Method | Path | Mô tả |
|---|---|---|
| POST | `/appointments/hold` | `{ slotId, reason }` → giữ chỗ |
| DELETE | `/appointments/:id/hold` | Huỷ giữ chỗ |
| GET | `/appointments/me?status=&page=` | Lịch của tôi |
| GET | `/appointments/:id` | Chi tiết (kiểm tra quyền sở hữu), kèm `payment`: payment đã trả (ưu tiên `SUCCEEDED` → `REFUND_PENDING` → `REFUNDED`), nếu không có thì lần thử mới nhất |
| POST | `/appointments/:id/cancel` | `{ reason }`, hoàn tiền theo chính sách |
| POST | `/appointments/:id/review` | `{ rating, comment }`, chỉ khi `COMPLETED` |
| GET | `/payments/providers` | Các cổng đang cấu hình (FE chỉ hiện cổng dùng được) |
| POST | `/payments` | `{ appointmentId, provider }` → `{ paymentId, payUrl \| clientSecret }` |
| POST | `/payments/demo/simulate` | `{ txnRef, outcome, sig }`, chỉ khi bật cổng DEMO (mục 8.7) |
| GET | `/payments/:id` | Trạng thái (trang kết quả gọi lặp hoặc nghe socket) |
| POST | `/records/upload-url` · POST `/records` | Upload hồ sơ |
| GET | `/records` · `/records/:id/download-url` · DELETE `/records/:id` | |
| GET | `/notifications?unread=` · `/notifications/unread-count` · PATCH `/notifications/:id/read` · PATCH `/notifications/read-all` | Dùng chung cho cả 3 vai trò |

**Bác sĩ**

| Method | Path | Mô tả |
|---|---|---|
| GET | `/doctor/appointments?date=&status=` | Lịch của tôi trong một ngày (mặc định hôm nay), chỉ lịch đã từng xác nhận |
| PATCH | `/doctor/appointments/:id/check-in` · `/complete` (`{ notes }`) · `/no-show` | |
| GET/PUT | `/doctor/schedule/weekly` | Lịch mẫu theo tuần (thay cả bộ) |
| GET/POST/DELETE | `/doctor/schedule/exceptions` | Ngày nghỉ |
| GET | `/doctor/patients/:patientId/records` | Chỉ khi có lịch với bệnh nhân đó |
| GET/PATCH | `/doctor/profile` | Bio, phí khám, thời lượng slot, nhận/ngừng nhận lịch. Đổi thời lượng hoặc trạng thái nhận lịch sẽ sinh lại slot |

**Admin**

| Method | Path | Mô tả |
|---|---|---|
| GET/POST/PATCH/DELETE | `/admin/doctors` · GET `/admin/doctors/:id` | Tạo bác sĩ thì gửi lời mời (`POST /admin/doctors/:id/invite` gửi lại). DELETE là **xoá mềm**: khoá tài khoản và ngừng nhận lịch, giữ lịch sử |
| GET/POST/PATCH/DELETE | `/admin/specialties` | |
| GET/PATCH | `/admin/users` | Khoá/mở. Khoá thì tăng `tokenVersion` và thu hồi mọi refresh token; bác sĩ bị khoá thì ngừng nhận lịch. Không tự khoá chính mình (`CANNOT_MODIFY_SELF`) |
| GET | `/admin/appointments?…` · POST `/admin/appointments/:id/cancel` | |
| GET | `/admin/payments?status=` · POST `/admin/payments/:id/refund` | |
| GET | `/admin/stats/overview?from=&to=` | Doanh thu (payment `SUCCEEDED`/`REFUNDED` theo ngày trả, trừ phần đã hoàn), số lịch theo ngày khám (chỉ lịch từng `CONFIRMED`), tỉ lệ huỷ, tỉ lệ không đến, theo chuyên khoa, top 5 bác sĩ. Mặc định 30 ngày, tối đa 366 ngày |
| GET | `/admin/stats/revenue?groupBy=day\|month` | Cho biểu đồ |
| GET | `/admin/audit-logs` | |

**Callback từ cổng thanh toán** (public, xác thực bằng chữ ký)

| Method | Path |
|---|---|
| GET | `/payments/vnpay/ipn` |
| GET | `/payments/vnpay/verify-return` (chỉ để hiển thị) |
| POST | `/payments/momo/ipn` |
| GET | `/payments/momo/verify-return` (chỉ để hiển thị) |
| POST | `/payments/stripe/webhook` (raw body) |

**Vận hành:** `GET /health` (Postgres + Redis qua `@nestjs/terminus`), `/admin/queues` (Bull Board).

---

## 13. Frontend

### 13.1 Cây route (App Router)

Cây route thực tế (`apps/web/src/app`). Mỗi nhóm vai trò có layout riêng bọc `RoleGate`.

```
app/
├─ page.tsx                          # Trang chủ (Server Component): tìm kiếm, chuyên khoa, 6 bác sĩ nổi bật
├─ not-found.tsx · error.tsx · global-error.tsx
├─ (public)/
│  ├─ doctors/page.tsx               # Danh sách + bộ lọc trên URL (có loading.tsx)
│  ├─ doctors/[id]/page.tsx          # Hồ sơ bác sĩ (ISR 300s) + lưới slot realtime
│  ├─ booking/result/page.tsx        # Return URL của cổng thanh toán (chỉ hiển thị)
│  └─ demo-gateway/page.tsx          # Trang cổng DEMO mô phỏng (mục 8.7)
├─ (auth)/login · register · forgot-password · reset-password · verify-email · accept-invite
├─ (patient)/me/
│  ├─ booking/[id]/page.tsx          # Checkout: đếm ngược theo đồng hồ server, chọn cổng
│  ├─ appointments/page.tsx · appointments/[id]/page.tsx   # Danh sách, chi tiết (+ .ics)
│  └─ records/page.tsx · notifications/page.tsx · profile/page.tsx
├─ (doctor)/doctor/
│  ├─ page.tsx                       # Lịch hôm nay (realtime): check-in, hoàn thành, không đến
│  └─ schedule/page.tsx · notifications/page.tsx · account/page.tsx
└─ (admin)/admin/
   ├─ page.tsx                       # KPI + biểu đồ (có loading.tsx)
   └─ doctors/ · specialties/ · users/ · appointments/ · payments/ · audit-logs/ · notifications/ · account/
```

Khác với bản thiết kế ban đầu: không có `specialties/[slug]` (lọc bằng `/doctors?specialty=`), không có trang riêng `doctor/appointments` và `doctor/patients/[id]` (hồ sơ bệnh nhân mở trong dashboard hôm nay).

### 13.2 Quản lý state

| Loại state | Công cụ |
|---|---|
| Server state | TanStack Query; key dạng `['slots', doctorId, date]`, `['appointments', 'me', filters]` |
| Realtime | Socket.IO client, patch thẳng vào query cache (mục 7.4) |
| Form | React Hook Form + `zodResolver(schemaTừPackagesShared)` |
| Auth | Access token trong bộ nhớ; `AuthProvider` gọi `/auth/refresh` khi khởi động; interceptor bắt 401 và refresh **single-flight** (nhiều request 401 cùng lúc chỉ refresh một lần) |
| UI state | `useState`, hoặc Zustand nếu thật sự cần |

### 13.3 Màn hình quan trọng

- **Lưới slot:** chọn ngày trên lịch tháng (ngày còn trống được tô màu nhờ `/availability`), lưới giờ theo buổi sáng/chiều. Trạng thái: trống (nút bấm được), đang giữ (xám, có icon đồng hồ), đã đặt (gạch), "đang giữ bởi bạn" (viền xanh). Một slot vừa bị người khác giữ thì có animation ngắn và toast "Khung giờ 09:00 vừa có người chọn".
- **Checkout:** đồng hồ đếm ngược đã bù độ lệch đồng hồ (dùng `serverNow`). Hết giờ thì khoá nút và đưa người dùng về chọn lại. Hiển thị tóm tắt bác sĩ, giờ, phí khám và các cổng thanh toán.
- **Kết quả:** nghe `payment:updated` qua socket, đồng thời gọi lặp `GET /payments/:id` (mỗi 2s, tối đa 60s) phòng khi IPN đến chậm hơn redirect.
- **Dashboard bác sĩ:** timeline hôm nay, nút check-in và kết thúc khám, nhận realtime khi có lịch mới hoặc lịch bị huỷ.
- **Admin:** thẻ KPI và biểu đồ (shadcn chart / Recharts), bảng dữ liệu có lọc (TanStack Table).

### 13.4 UI/UX

- Dùng shadcn/ui (Button, Dialog, Calendar, Form, Table, Sheet, Toast qua Sonner) với tông màu xanh y tế, hỗ trợ dark mode.
- Mobile-first: bệnh nhân chủ yếu đặt lịch trên điện thoại.
- Accessibility: dùng phím để chọn slot được, có `aria-live` thông báo khi slot đổi trạng thái, độ tương phản đạt WCAG AA.
- Ảnh avatar hiển thị bằng `<img>` thường (URL từ bucket công khai hoặc Google), không qua `next/image`.

---

## 14. Bảo mật

| Hạng mục | Biện pháp |
|---|---|
| Mật khẩu | `argon2id`; tối thiểu 8 ký tự; giới hạn đăng nhập sai |
| Token | Mục 10.1; secret ≥ 32 byte; không log token |
| CSRF | Refresh cookie dùng `SameSite=Lax`; endpoint `/auth/refresh` và `/auth/logout` còn kiểm tra header `Origin` |
| Rate limit | Bộ đếm cửa sổ cố định trong Redis (`RateLimiterService`, dùng chung mọi instance). Guard toàn cục chạy **trước** xác thực: `RATE_LIMIT_PER_MINUTE` (mặc định 100)/phút/IP, miễn cho `/health`, IPN/webhook (có giới hạn riêng 120/phút/(IP+cổng)) và Bull Board (10 lần sai/phút/IP, kiểm tra trước khi so mật khẩu). `@RateLimit` theo user sau xác thực: hold 10/phút, huỷ lịch 10/phút, đánh giá 5/phút, xin URL tải hồ sơ 20/phút, admin hoàn tiền 10/phút. Ngoài ra: login 5/phút/(IP+email), register 3/phút/IP, đổi mật khẩu 5/phút/user. Guard **fail-open** khi Redis lỗi hoặc không trả lời trong 250ms (API vẫn phục vụ, ghi cảnh báo). Socket.IO: 60 handshake/phút/IP cho mỗi namespace (Redis, fail-open, IP tính giống `req.ip` theo `TRUST_PROXY`; vượt thì `connect_error` `TOO_MANY_REQUESTS` kèm `retryAfterSeconds`, client tự thử lại); `booking:subscribe`/`unsubscribe` 60/phút/socket (đếm trong bộ nhớ, vượt thì ack lỗi và bỏ qua). Chưa giới hạn số socket mở đồng thời |
| HTTP | `helmet`, CORS whitelist (chỉ domain FE), giới hạn body 1MB (trừ webhook) |
| Input | Zod ở mọi endpoint; Prisma tham số hoá, `$queryRaw` dùng tagged template (không nối chuỗi) |
| Thanh toán | Verify chữ ký, so số tiền, idempotent, đối soát; có thể whitelist IP của VNPay cho IPN |
| Dữ liệu y tế | Bucket private, presigned 5 phút, kiểm tra quyền theo quan hệ, ghi audit log mọi lượt xem |
| Log | `nestjs-pino`: log request chỉ gồm method, **đường dẫn không có query string**, IP, status (không header, không body), vì query có thể chứa token một lần hoặc chữ ký cổng. Redact thêm `*.password`, `*.token`, `*.accessToken`, `*.refreshToken`, `*.signature`, `*.vnp_SecureHash` cho log của ứng dụng |
| Secret | Chỉ nằm trong biến môi trường; `.env` đưa vào `.gitignore`; repo chỉ có `.env.example` |
| Phụ thuộc | Dependabot; CI chạy `pnpm audit --prod --audit-level high` (lỗ hổng high/critical làm hỏng build; vá dependency gián tiếp bằng `overrides` trong `pnpm-workspace.yaml`) |

---

## 15. Hiệu năng, logging & giám sát

- **Index:** đã khai báo trong schema cho các truy vấn nóng: slot theo bác sĩ và ngày, appointment theo bệnh nhân/bác sĩ và trạng thái, payment theo trạng thái và thời gian.
- **Cache Redis:** `/specialties` (1h), danh sách bác sĩ (60s, key theo hash của bộ lọc), xoá cache khi Admin sửa dữ liệu. **Không cache lưới slot** vì dữ liệu đã realtime.
- **Next.js:** trang hồ sơ bác sĩ dùng ISR để có SEO; lưới slot luôn fetch ở client.
- **Logging:** `nestjs-pino` dạng JSON, mỗi request có `requestId` (header `x-request-id`, trả lại trong body lỗi).
- **Health:** `/health` kiểm tra DB và Redis, dùng cho health check của Render/Railway/Docker.
- **Giám sát (tuỳ chọn):** Sentry cho FE và BE, Bull Board cho job.

---

## 16. Chiến lược kiểm thử

| Tầng | Công cụ | Nội dung chính |
|---|---|---|
| Unit (BE) | Jest | Ký và verify chữ ký VNPay/MoMo (test vector cố định), sinh slot (múi giờ, ngày nghỉ, ca gãy), chính sách hoàn tiền, state machine |
| Integration (BE) | Jest + **Testcontainers** (Postgres, Redis thật) | Hold/confirm/expire, IPN idempotent, refresh token rotation và phát hiện reuse |
| **Concurrency** | Testcontainers | **100 request hold đồng thời cùng slot → đúng 1 lần 201, 99 lần 409**; 2 IPN trùng nhau → xử lý 1 lần; flush Redis giữa chừng → vẫn không double-booking; IPN đến sau khi hết hạn và slot đã mất → payment `REFUND_PENDING` |
| E2E API | Supertest | Luồng đầy đủ theo vai trò, kiểm tra phân quyền (patient A không đọc được lịch của patient B). Chạy trên DB riêng `medibook_test` và Redis DB 1 (`apps/api/test/e2e-env.js`; `E2E_DATABASE_URL`/`E2E_REDIS_URL` để ghi đè), chuẩn bị bằng `pnpm --filter api test:e2e:prepare` (migrate + seed + xoá Redis DB 1) |
| Unit/Component (FE) | Vitest + Testing Library | Form, hook socket patch cache, đồng hồ đếm ngược |
| E2E (FE) | Playwright (`apps/web/e2e`) | Đăng ký → đặt lịch → thanh toán VNPay (chặn trang VNPay, tự ký IPN bằng merchant giả chỉ dành cho test) → thấy lịch "Đã xác nhận"; **2 trình duyệt: A giữ slot thì B thấy slot xám trong < 1s**. Tự khởi động API (cổng 4100, worker trong API) và web build riêng (`.next-e2e`, cổng 3100), không đụng `pnpm dev` |
| Tải (tuỳ chọn) | k6 | 200 người dùng ảo tranh 20 slot, đo p95 và xác nhận không double-booking |

Mục tiêu coverage: ≥ 80% cho `booking`, `payments`, `auth`. Các module còn lại không đặt chỉ tiêu cứng.

---

## 17. DevOps & triển khai

### 17.1 Môi trường dev

`docker-compose.yml`:

| Service | Image | Cổng |
|---|---|---|
| postgres | `postgres:16-alpine` | 5432 |
| redis | `redis:7-alpine` với `--maxmemory-policy noeviction --appendonly yes` | 6379 |
| mailpit | `axllent/mailpit` | 1025 (SMTP), 8025 (UI) |
| minio + minio-init | `pgsty/minio`, `pgsty/mc` (image `minio/*` không còn trên Docker Hub) | 9000 (S3), 9001 (console) |
| migrate, seed, api, worker, web | build từ `docker/` (profile `full`, tuỳ chọn) | —, —, 4000, —, 3000 |

Dev thường chỉ chạy `docker compose up -d postgres redis mailpit minio minio-init`, còn `pnpm dev` chạy app trên máy để có hot reload.

**Profile `full`** (`docker compose --profile full up -d --build`): chạy trọn bộ trong container, máy không cần Node. Thứ tự: `migrate` (`prisma migrate deploy`) → `seed` (seed gốc + `seed:demo`, chạy từ stage `builder` vì cần `tsx`) → `api`, `worker` → `web`. Đây là chế độ demo local, không phải production: `NODE_ENV=development`, bật cổng DEMO, `S3_ENDPOINT=http://minio:9000` + `S3_PUBLIC_ENDPOINT=http://localhost:9000`, `TRUST_PROXY=1` (trình duyệt → rewrite của web → API). `apps/api/.env` là tuỳ chọn: có thì khoá sandbox trong đó được dùng, còn các giá trị nối container ở `environment` luôn thắng. Profile này dùng chung volume Postgres với dev, nên `seed` sẽ thay dữ liệu demo `MB0…` trong DB dev.

**Kiểm thử:** API e2e chạy trên DB `medibook_test` + Redis DB 1 (`apps/api/test/e2e-env.js` từ chối trỏ vào DB dev); tạo/cập nhật bằng `pnpm --filter api test:e2e:prepare`.

### 17.2 Docker image

- Build multi-stage với `turbo prune --docker` để chỉ copy các package cần thiết. Image chạy bằng user non-root, có `HEALTHCHECK`.
- API: chạy `prisma migrate deploy` ở bước release, không chạy lúc start mỗi instance.

### 17.3 CI/CD (GitHub Actions)

**`ci.yml`** chạy trên mỗi PR và mỗi lần push lên `main`:

1. `pnpm install --frozen-lockfile` (có cache pnpm store, Turborepo cache)
2. `turbo lint typecheck`
3. `turbo test` (unit)
4. Integration test với `services: postgres, redis` (hoặc Testcontainers)
5. `turbo build`
6. (nhánh `main`) Playwright E2E với docker compose

**Deploy** (đã chuẩn bị, **chưa triển khai thật**: dự án hiện chỉ chạy local, xem `docs/DEPLOY.md`):

| Thành phần | Nơi | Cách |
|---|---|---|
| Web | Vercel | Git integration, Root Directory `apps/web`; preview deploy cho mỗi PR |
| API + Worker | VPS (đang hỗ trợ, xem `docs/DEPLOY.md`) / Railway / Render (chưa hỗ trợ: vấn đề `TRUST_PROXY`) | Railway/Render: build từ `docker/Dockerfile.api`, hai service (api, worker), pre-deploy command `prisma migrate deploy`. VPS: workflow `deploy-api.yml` build image, push lên GHCR, SSH vào máy chạy `docker compose -f docker-compose.prod.yml pull && up -d`, Caddy lo TLS |
| Postgres | Neon / Supabase / Railway | |
| Redis | Railway Redis / VPS | Nên tránh Redis tính tiền theo số lệnh (như Upstash) cho BullMQ vì worker gửi lệnh liên tục |

**Lưu ý free tier:** web service miễn phí của một số nền tảng sẽ "ngủ" khi không có traffic, làm rớt WebSocket và trễ các delayed job. Với bản demo cho CV, nên chạy backend trên Railway hoặc một VPS nhỏ (docker compose), hoặc chấp nhận cold start và ghi rõ trong README.

### 17.4 Môi trường

| Môi trường | Thanh toán | Email | Ghi chú |
|---|---|---|---|
| local | Cổng DEMO offline (mặc định); VNPay sandbox nếu có khoá + tunnel | Mailpit | `prisma db seed` + `seed:demo` |
| staging (tuỳ chọn) | Sandbox | Resend (domain test) | Vercel preview + Railway |
| production (demo) | Sandbox/test mode | Resend | Có tài khoản demo cho 3 vai trò |

---

## 18. Biến môi trường

```bash
# ---------- apps/api ----------
NODE_ENV=development
PORT=4000
APP_URL=http://localhost:3000           # URL FE (CORS, link trong email, return URL)
API_PUBLIC_URL=http://localhost:4000    # dùng cho IPN URL (dev: URL của tunnel)
DATABASE_URL=postgresql://medibook:medibook@localhost:5432/medibook
REDIS_URL=redis://localhost:6379
CLINIC_TIMEZONE=Asia/Ho_Chi_Minh
CLINIC_ADDRESS="Phòng khám MediBook, …"   # địa điểm trong email và file .ics
BOOKING_HOLD_TTL_SECONDS=600
CANCEL_FULL_REFUND_HOURS=24                # bệnh nhân huỷ trước >= N giờ thì hoàn 100%
RATE_LIMIT_PER_MINUTE=100                  # giới hạn chung mỗi IP mỗi phút
LOG_LEVEL=info                             # silent khi NODE_ENV=test
BOOKING_HOLD_GRACE_SECONDS=120
BOOKING_MIN_LEAD_MINUTES=30
BOOKING_OPEN_DAYS=30
RUN_WORKER_IN_API=false                    # dev đặt true để một process `pnpm dev` chạy cả worker
TRUST_PROXY=loopback                       # số hop proxy; bắt buộc và khác `true` khi production

JWT_ACCESS_SECRET=
JWT_ACCESS_TTL=15m
REFRESH_TOKEN_TTL_DAYS=30
GOOGLE_CLIENT_ID=

VNPAY_TMN_CODE=
VNPAY_HASH_SECRET=
VNPAY_PAYMENT_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
VNPAY_RETURN_URL=http://localhost:3000/booking/result

MOMO_PARTNER_CODE=
MOMO_ACCESS_KEY=
MOMO_SECRET_KEY=
MOMO_ENDPOINT=https://test-payment.momo.vn
MOMO_REDIRECT_URL=http://localhost:3000/booking/result
MOMO_IPN_URL=                              # URL công khai của POST /payments/momo/ipn; trống thì tắt MoMo

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

PAYMENT_DEMO_ENABLED=false                 # cổng DEMO offline (mục 8.7); API từ chối khởi động nếu bật ở production
PAYMENT_DEMO_SECRET=                       # >= 32 ký tự, bắt buộc khi bật DEMO

# Mặc định dev trỏ MinIO local; khi deploy đổi sang R2 (xem comment trong apps/api/.env.example)
S3_ENDPOINT=http://localhost:9000
S3_PUBLIC_ENDPOINT=                        # chỉ khi API gọi storage qua host nội bộ (profile `full`), mục 11
S3_REGION=us-east-1
S3_BUCKET=medibook-records
S3_ACCESS_KEY_ID=medibook
S3_SECRET_ACCESS_KEY=medibook-secret
S3_FORCE_PATH_STYLE=true                   # true cho MinIO; R2/AWS để false
S3_AVATAR_BUCKET=medibook-avatars          # bucket đọc công khai cho avatar
S3_AVATAR_PUBLIC_URL=http://localhost:9000/medibook-avatars   # trống thì tắt upload avatar
BULL_BOARD_USER=admin
BULL_BOARD_PASSWORD=                       # để trống thì không mount Bull Board

MAIL_FROM="MediBook <no-reply@medibook.local>"
RESEND_API_KEY=                          # trống → dùng SMTP
SMTP_HOST=localhost
SMTP_PORT=1025

SENTRY_DSN=                              # chưa dùng (NEXT_STEPS P3-4)
SEED_DEMO_PASSWORD=MediBook@123          # mật khẩu các tài khoản seed (chỉ dev)

# ---------- apps/web ----------
API_INTERNAL_URL=http://localhost:4000  # đích của rewrites (server-side)
NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
NEXT_PUBLIC_GOOGLE_CLIENT_ID=
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
```

Biến môi trường được validate bằng Zod lúc khởi động. Thiếu biến bắt buộc thì app dừng ngay, không chạy tiếp với cấu hình sai.

---

## 19. Lộ trình phát triển

Ước lượng cho một người làm, có agent hỗ trợ. Mỗi phase kết thúc khi CI xanh và có demo được.

| Phase | Nội dung | Agent chính | Tiêu chí xong |
|---|---|---|---|
| **0. Nền móng** (3–4 ngày) | Monorepo, tsconfig/eslint, docker-compose, NestJS + Next.js khung, Prisma schema + migration + seed, `packages/shared`, CI | Session chính, docs-seed | `docker compose up` + `pnpm dev` chạy được; CI xanh |
| **1. Auth & RBAC** (4–5 ngày) | Đăng ký/đăng nhập/Google, refresh rotation, guard, trang auth, layout theo vai trò | Session chính | Test reuse refresh token pass; 3 vai trò đăng nhập được |
| **2. Danh mục & lịch làm việc** (4–5 ngày) | Chuyên khoa, hồ sơ bác sĩ, lịch mẫu, ngày nghỉ, job sinh slot, trang tìm bác sĩ | Session chính, booking-realtime (job sinh slot) | Bác sĩ tạo lịch → bệnh nhân thấy slot đúng múi giờ |
| **3. Booking engine + realtime** (6–7 ngày) | Hold/release/expire, 3 lớp chống double-booking, Socket.IO + Redis adapter, lưới slot realtime, checkout + countdown | booking-realtime, session chính (UI) | Test concurrency pass; demo 2 trình duyệt |
| **4. Thanh toán** (6–7 ngày) | VNPay (IPN, return, đối soát, hoàn tiền), sau đó MoMo, Stripe tuỳ chọn | payment-integration, session chính (UI) | Thanh toán sandbox thật end-to-end; test IPN idempotent |
| **5. Thông báo & job** (3–4 ngày) | Notification realtime, email (React Email), nhắc lịch, no-show | Session chính, docs-seed | Nhận email và notification đúng thời điểm (test bằng delay ngắn) |
| **6. Dashboard bác sĩ & admin** (5–6 ngày) | Dashboard bác sĩ, CRUD admin, thống kê và biểu đồ, hồ sơ y tế, đánh giá | Session chính | Đủ tính năng mục 2 |
| **7. Hoàn thiện & triển khai** (4–5 ngày) | E2E Playwright, review bảo mật, deploy, README + ảnh/GIF demo, tài khoản demo | Session chính, code-reviewer, docs-seed | Link demo online; README đầy đủ |

Tổng cộng khoảng **6–8 tuần**. Sau mỗi phase có module nhạy cảm (1, 3, 4), **code-reviewer** review một lần trước khi merge. Cách phân công model và effort cho gói Pro: xem `CLAUDE.md`.

---

## 20. Điểm nhấn cho CV & hướng mở rộng

### 20.1 Nên nhấn mạnh trên CV và README

- **Chống double-booking 3 lớp** (Redis `SET NX` + partial unique index + conditional update), chứng minh bằng test concurrency 100 request.
- **Giữ chỗ tạm có TTL** kèm thời gian ân hạn cho IPN đến trễ, có xử lý conflict và tự hoàn tiền.
- **Thanh toán đúng chuẩn:** chỉ tin IPN/webhook, verify HMAC, idempotent, đối soát định kỳ, hoàn tiền qua queue có retry.
- **Realtime mở rộng được:** Socket.IO + Redis adapter, worker emit qua redis-emitter, đồng bộ trực tiếp vào cache của TanStack Query.
- **Bảo mật xác thực:** refresh token rotation + phát hiện reuse; xử lý đúng vấn đề cookie khác site khi deploy Vercel + Render.
- **Monorepo dùng chung Zod contract** giữa FE và BE.
- **DevOps:** Docker multi-stage, CI có integration test với Postgres/Redis thật, preview deploy.

Nên kèm GIF hai cửa sổ trình duyệt tranh nhau một slot. Đây là demo trực quan và gây ấn tượng nhất.

### 20.2 Hướng mở rộng

| Tính năng | Ý tưởng |
|---|---|
| Danh sách chờ (waitlist) | Khi slot được nhả, gửi thông báo realtime cho người đang chờ theo thứ tự |
| Dời lịch | Giữ slot mới, chuyển payment sang, nhả slot cũ trong một transaction |
| Thanh toán tại quầy | Lịch `CONFIRMED` không cần payment, giới hạn số lần không đến |
| Khám từ xa | WebRTC (LiveKit) cho cuộc gọi video |
| Đa chi nhánh / phòng khám | Thêm `Clinic`, `Room`; slot gắn với phòng |
| SMS / Zalo ZNS | Thêm kênh nhắc lịch trong queue `notification` |
| PWA + Web Push | Nhắc lịch ngay cả khi đã đóng tab |
| Gợi ý chuyên khoa | Bệnh nhân mô tả triệu chứng, LLM gợi ý chuyên khoa phù hợp (có disclaimer y tế) |
| Transactional outbox | Thay vì enqueue sau commit, ghi bảng outbox trong cùng transaction để đảm bảo không mất sự kiện |
