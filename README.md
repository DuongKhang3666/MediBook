# MediBook

Hệ thống đặt lịch khám phòng khám realtime, có giữ chỗ tạm và thanh toán online.

[![CI](https://github.com/DuongKhang3666/MediBook/actions/workflows/ci.yml/badge.svg)](https://github.com/DuongKhang3666/MediBook/actions/workflows/ci.yml)

Stack: Next.js + NestJS + PostgreSQL/Prisma + Redis/BullMQ + Socket.IO + VNPay/MoMo/Stripe. Monorepo pnpm + Turborepo.

**Demo:** dự án chạy local, chưa triển khai công khai. Xem [Kịch bản demo 5 phút](#kịch-bản-demo-5-phút).

<!-- TODO: demo GIF: hai trình duyệt tranh nhau một khung giờ, bên A giữ slot và bên B thấy slot chuyển xám ngay lập tức -->
<!-- Quay bằng ScreenToGif, lưu thành docs/demo.gif, rồi thay comment này bằng: ![Demo](docs/demo.gif) -->

## Tài khoản demo

Các tài khoản được tạo bởi lệnh seed. Mật khẩu chung là giá trị của biến `SEED_DEMO_PASSWORD`. Khi chạy local, giá trị mặc định là `MediBook@123` (xem `apps/api/.env.example`).

| Vai trò | Email | Ghi chú |
|---|---|---|
| Admin | `admin@medibook.local` | 1 tài khoản |
| Bác sĩ | `doctor1@medibook.local` … `doctor12@medibook.local` | 12 bác sĩ, có học hàm, học vị và lịch mẫu |
| Bệnh nhân | `patient1@medibook.local` … `patient5@medibook.local` | 5 bệnh nhân |

## Điểm nổi bật kỹ thuật

- **Chống double-booking 3 lớp:** Redis `SET NX` giữ chỗ, partial unique index trong PostgreSQL và conditional update `AVAILABLE → BOOKED`. Có test đồng thời 100 request giữ cùng một slot: đúng 1 request thành công, 99 request nhận 409.
- **Giữ chỗ tạm có TTL và thời gian ân hạn:** hold hết hạn sau 10 phút, có grace cho IPN đến trễ. Nếu xác nhận muộn mà slot đã mất hoặc bệnh nhân trùng giờ thì hệ thống tự hoàn tiền.
- **Thanh toán đúng chuẩn:** chỉ IPN/webhook được đổi trạng thái thanh toán, xác thực chữ ký HMAC (VNPay, MoMo) và Stripe `constructEvent`, xử lý idempotent, có job đối soát định kỳ và hàng đợi hoàn tiền có retry.
- **Realtime mở rộng được:** Socket.IO với Redis adapter; worker phát sự kiện qua redis-emitter; FE đồng bộ trực tiếp vào cache của TanStack Query.
- **Xác thực an toàn:** access token ngắn hạn, refresh token rotation theo family và phát hiện reuse; refresh cookie `httpOnly` và kiểm tra `Origin`.
- **Contract dùng chung:** schema Zod nằm trong `packages/shared`, FE và BE cùng import, không định nghĩa lại.
- **Phát lại sự kiện bị thiếu:** job `repair-events` chạy định kỳ để bù các sự kiện có thể mất sau commit khi Redis lỗi.
- **DevOps:** Docker multi-stage, CI với PostgreSQL và Redis thật, `pnpm audit` và Playwright E2E hai trình duyệt.

## Tính năng theo vai trò

**Bệnh nhân**
- Đăng ký, đăng nhập (email hoặc Google), xác thực email, quên và đặt lại mật khẩu.
- Tìm bác sĩ theo chuyên khoa, xem lưới khung giờ realtime, giữ chỗ và thanh toán qua VNPay, MoMo hoặc Stripe.
- Xem lịch sắp tới và đã qua, huỷ lịch (hoàn 100% nếu huỷ trước giờ quy định), đánh giá bác sĩ sau khi khám.
- Tải hồ sơ y tế lên bằng presigned URL.
- Nhận thông báo trong ứng dụng và email kèm lịch `.ics`.

**Bác sĩ**
- Thiết lập lịch làm việc theo tuần, ngày nghỉ, hồ sơ và phí khám.
- Xem lịch trong ngày, check-in, hoàn thành khám hoặc đánh dấu vắng mặt.

**Admin**
- Quản lý chuyên khoa, mời bác sĩ qua email, khoá hoặc mở tài khoản.
- Quản lý lịch hẹn (huỷ hộ), theo dõi giao dịch cần xử lý và hoàn tiền thủ công.
- Xem thống kê, nhật ký audit và hàng đợi job (Bull Board).

## Kiến trúc

```mermaid
flowchart LR
  U["Trình duyệt"] -->|HTTPS| W["Next.js web"]
  W -->|rewrite /api/v1| A["NestJS API"]
  U -->|WebSocket| A
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  K["NestJS worker (BullMQ)"] --> P
  K --> R
  A -->|tạo URL thanh toán| G["VNPay / MoMo / Stripe"]
  G -->|IPN / webhook| A
  K -->|email| M["SMTP / Resend"]
  A -->|presigned URL| S[("S3 / R2 / MinIO")]
```

Thiết kế chi tiết xem tại [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md), mục 3 (kiến trúc) và mục 6 (booking engine).

```text
MediBook/
├── apps/
│   ├── api/            NestJS: REST, Socket.IO, worker BullMQ, Prisma
│   └── web/            Next.js App Router: UI cho 3 vai trò, Playwright E2E
├── packages/
│   ├── shared/         Zod schema và kiểu dùng chung FE/BE
│   ├── emails/         Template email (React Email)
│   ├── eslint-config/  Cấu hình ESLint dùng chung
│   └── tsconfig/       Cấu hình TypeScript dùng chung
├── docker/             Dockerfile và Caddyfile
├── docs/               SYSTEM_DESIGN.md, DEPLOY.md, guides/
└── docker-compose*.yml
```

## Tech stack

| Mảng | Công nghệ |
|---|---|
| Frontend | Next.js 15, React 19, Tailwind CSS 4, TanStack Query 5, React Hook Form, Zod 4 |
| Backend | NestJS 11, Prisma 6, Socket.IO 4, BullMQ 5, nestjs-pino, argon2 |
| Dữ liệu | PostgreSQL 16, Redis 7 |
| Thanh toán | VNPay (sandbox), MoMo (test), Stripe (test mode) |
| Lưu trữ file | S3 tương thích (MinIO local, Cloudflare R2 khi deploy) |
| Email | React Email, Mailpit (local), SMTP hoặc Resend |
| Kiểm thử | Jest, Vitest, Testing Library, Playwright |
| Công cụ | pnpm 10, Turborepo 2, TypeScript 5.9, Docker, GitHub Actions, Caddy |

## Chạy local

### Cách 1: một lệnh Docker (khuyên dùng)

**Yêu cầu:** Docker. Không cần cài Node.js trên máy.

```bash
docker compose --profile full up -d --build
```

Lệnh này tự build image, chạy `migrate` (prisma migrate deploy), chạy `seed` (dữ liệu gốc và dữ liệu demo), rồi khởi động `api`, `worker` và `web`. Cổng thanh toán DEMO đã bật sẵn, MinIO và Mailpit đã nối sẵn. Lần đầu build mất vài phút.

File `apps/api/.env` không bắt buộc ở cách này. Nếu có thì các khoá sandbox trong đó sẽ được dùng.

Dừng dịch vụ:

```bash
docker compose --profile full down       # giữ dữ liệu
docker compose --profile full down -v    # xoá cả dữ liệu
```

> **Lưu ý:** profile `full` và cách 2 dùng chung volume PostgreSQL. Mỗi lần khởi động, service `seed` tạo lại dữ liệu demo (mã lịch bắt đầu bằng `MB0`).

Bull Board ở cách này: user `admin`, mật khẩu `medibook-board-demo`.

### Cách 2: chạy dev với hot reload

**Yêu cầu:** Node.js >= 22, Docker, pnpm (qua Corepack).

> **Windows:** Turbo cần file `pnpm` nằm trong PATH, `corepack pnpm …` là chưa đủ. Chạy `npm install -g pnpm@10.15.0`, hoặc `corepack enable pnpm` trong PowerShell mở bằng quyền Administrator.

```bash
corepack enable
pnpm install

# Tạo file env từ mẫu
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local

# Khởi động PostgreSQL, Redis, Mailpit và MinIO
docker compose up -d postgres redis mailpit minio minio-init

# Migrate và nạp dữ liệu mẫu
pnpm --filter api exec prisma migrate deploy
pnpm --filter api exec prisma db seed

# Dữ liệu demo: lịch sử 30 ngày, đánh giá, doanh thu trên dashboard
pnpm --filter api seed:demo

# Chạy web và api
pnpm dev
```

Trước khi chạy `pnpm dev`, mở `apps/api/.env` và bật cổng thanh toán DEMO. Trong `.env.example` hai biến này mặc định tắt:

```env
PAYMENT_DEMO_ENABLED=true
PAYMENT_DEMO_SECRET=<chuỗi bất kỳ, ít nhất 32 ký tự>
```

Bull Board ở cách này chỉ bật khi đặt `BULL_BOARD_PASSWORD` trong `apps/api/.env`.

`seed:demo` tạo khoảng 60 lịch hẹn (đã khám, vắng mặt, huỷ có hoàn tiền, lịch sắp tới), đánh giá bác sĩ và thông báo cho các tài khoản demo. Chạy lại nhiều lần vẫn được: lệnh xoá dữ liệu demo cũ (mã lịch bắt đầu bằng `MB0`) rồi tạo lại. Lệnh chỉ chạy ở môi trường dev và từ chối chạy khi `NODE_ENV=production`.

### Địa chỉ sau khi chạy

- Web: http://localhost:3000
- API: http://localhost:4000 (Swagger: http://localhost:4000/api/docs)
- Bull Board: http://localhost:4000/api/v1/admin/queues
- Mailpit UI: http://localhost:8025
- MinIO console: http://localhost:9001 (user `medibook`, mật khẩu `medibook-secret`)

Thanh toán VNPay sandbox cần một URL công khai để nhận IPN. Trong môi trường local, dùng tunnel (ví dụ cloudflared) và đặt `API_PUBLIC_URL`. Stripe cần `stripe listen --forward-to localhost:4000/api/v1/payments/stripe/webhook` và chép giá trị `whsec_…` vào `STRIPE_WEBHOOK_SECRET`. Hai phần này là tuỳ chọn, demo không cần. Xem [SYSTEM_DESIGN mục 17.4](docs/SYSTEM_DESIGN.md#174-môi-trường).

## Kịch bản demo 5 phút

Dùng hai trình duyệt, hoặc một cửa sổ thường và một cửa sổ ẩn danh.

1. Đăng nhập `patient1` và `patient2`. Cả hai cùng mở trang một bác sĩ, cùng một ngày.
2. `patient1` chọn một khung giờ. Bên `patient2` thấy khung giờ đó chuyển sang "đang giữ" ngay (dưới 1 giây) và có thông báo "vừa có người chọn".
3. `patient1` sang trang thanh toán (đồng hồ đếm ngược giữ chỗ 10 phút), chọn cổng DEMO, bấm "Thanh toán thành công". Trang kết quả hiện "Đã xác nhận".
4. Mở Mailpit (http://localhost:8025) xem email xác nhận kèm file `.ics`. Chuông thông báo trên web có thông báo mới.
5. Ở trình duyệt khác, đăng nhập tài khoản bác sĩ của lịch đó (bác sĩ `patient1` đã chọn). Lịch mới hiện trong dashboard của ngày khám mà không cần F5. Nếu lịch không phải hôm nay thì chọn đúng ngày để xem. Bác sĩ check-in, rồi hoàn thành khám.
6. `patient1` vào "Lịch hẹn của tôi". Huỷ một lịch (hoàn 100% nếu còn ≥ 24h) hoặc đánh giá một lịch đã khám. Vào "Hồ sơ y tế" và tải lên một file PDF.
7. Đăng nhập `admin`:
   - Xem dashboard KPI và biểu đồ doanh thu (có số liệu nhờ `seed:demo`).
   - Lọc giao dịch "cần xử lý".
   - Xem nhật ký audit.
   - Mở Bull Board, xem các queue `booking`, `payment` và `notification`.

## Kiểm thử

```bash
# Lint, typecheck và unit test
pnpm lint && pnpm typecheck && pnpm test

# Integration test API: chạy trên DB riêng `medibook_test` và Redis DB 1,
# không đụng dữ liệu demo. Chạy prepare lần đầu và mỗi khi có migration mới.
pnpm --filter api test:e2e:prepare
pnpm --filter api test:e2e

# Browser E2E (Playwright)
pnpm turbo run build --filter=api
NEXT_DIST_DIR=.next-e2e API_INTERNAL_URL=http://localhost:4100 NEXT_PUBLIC_SOCKET_URL=http://localhost:4100 pnpm --filter web exec next build
pnpm --filter web test:e2e
```

Playwright tự khởi động API ở cổng 4100 và web ở cổng 3100, không dùng chung với `pnpm dev`.

## Triển khai (đã chuẩn bị, chưa chạy thật)

Dự án chưa được triển khai công khai. Hiện chỉ hỗ trợ hướng một VPS chạy `docker-compose.prod.yml`, với Caddy lo TLS. Hướng Vercel + Railway chưa được hỗ trợ, vì `TRUST_PROXY` không thể đặt đúng cho cả hai đường vào API. Chi tiết các bước xem tại [docs/DEPLOY.md](docs/DEPLOY.md).

## Tài liệu

- [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md): thiết kế hệ thống, mô hình dữ liệu, booking engine, thanh toán, realtime, bảo mật, kiểm thử.
- [docs/DEPLOY.md](docs/DEPLOY.md): hướng dẫn triển khai VPS (để dành).
- [docs/NEXT_STEPS.md](docs/NEXT_STEPS.md): kế hoạch hoàn thiện sau Phase 7.

## Giấy phép

Dự án cá nhân phục vụ mục đích học tập và CV.
