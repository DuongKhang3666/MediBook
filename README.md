# MediBook

[![CI](https://github.com/DuongKhang3666/MediBook/actions/workflows/ci.yml/badge.svg)](https://github.com/DuongKhang3666/MediBook/actions/workflows/ci.yml)

MediBook là hệ thống đặt lịch khám cho một phòng khám đa chuyên khoa. Bệnh nhân chọn bác sĩ, chọn khung giờ, giữ chỗ tạm trong lúc thanh toán trực tuyến, rồi nhận xác nhận và nhắc lịch qua email. Dự án được xây dựng như một bài tập full-stack, tập trung vào bài toán khó nhất của đặt lịch: nhiều người cùng nhìn và cùng bấm vào một khung giờ, nhưng chỉ một người được giữ chỗ và chỉ một lịch hẹn được xác nhận.

> **Trạng thái:** đang phát triển. Hiện mới hoàn thành Phase 0 (nền móng). Các tính năng nổi bật bên dưới là kế hoạch, xem [Lộ trình](#lộ-trình).

## Công nghệ

- **Frontend:** Next.js 15 (App Router), TanStack Query, shadcn/ui
- **Backend:** NestJS 11, Zod (validate dùng chung), Swagger
- **Dữ liệu:** PostgreSQL 16 với Prisma 6
- **Hàng đợi và cache:** Redis 7 với BullMQ
- **Realtime:** Socket.IO, dùng Redis adapter khi chạy nhiều instance
- **Thanh toán:** VNPay, MoMo, Stripe (chế độ sandbox và test)
- **Công cụ:** pnpm + Turborepo, Docker, GitHub Actions

## Điểm kỹ thuật nổi bật (kế hoạch)

- **Giữ chỗ realtime:** khi người dùng chọn một khung giờ, slot được giữ tạm trong Redis (mặc định 10 phút). Những người khác thấy slot đổi trạng thái gần như tức thì qua Socket.IO mà không cần tải lại trang.
- **Chống double-booking ba lớp:** kiểm tra trong Redis khi giữ chỗ, điều kiện cập nhật (conditional update) trong PostgreSQL khi xác nhận, và ràng buộc unique `(doctorId, startAt)` ở tầng cơ sở dữ liệu. Mục tiêu: 100 request đồng thời vào cùng một slot chỉ có đúng một thành công.
- **Thanh toán an toàn và idempotent:** chỉ callback server-to-server (IPN, webhook) được xác nhận thanh toán. Chữ ký được kiểm tra ở mọi callback, các job và callback có thể chạy lặp mà không tạo dữ liệu trùng, và có job đối soát định kỳ.
- **Múi giờ:** dữ liệu lưu UTC, chỉ chuyển sang `Asia/Ho_Chi_Minh` khi sinh slot và hiển thị.

Chi tiết thiết kế xem tại [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

## Kiến trúc

Hệ thống gồm frontend Next.js, API NestJS, worker BullMQ chạy tiến trình riêng, PostgreSQL, Redis và Mailpit cho email trong môi trường dev. Sơ đồ, luồng đặt lịch, mô hình dữ liệu và quyết định kỹ thuật được mô tả trong [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

## Cấu trúc monorepo

```
MediBook/
├─ apps/
│  ├─ api/            # NestJS API + Prisma (schema, migrations, seed)
│  └─ web/            # Next.js (App Router)
├─ packages/
│  ├─ shared/         # Zod schema và kiểu dùng chung giữa FE và BE
│  ├─ tsconfig/       # cấu hình TypeScript dùng chung
│  └─ eslint-config/  # cấu hình ESLint dùng chung
├─ docker/              # Dockerfile cho stack đầy đủ
├─ docs/                # SYSTEM_DESIGN.md và hướng dẫn theo mảng
└─ docker-compose.yml
```

## Bắt đầu nhanh (clone mới)

Yêu cầu: Node.js 24 (xem `.nvmrc`), Docker, và `corepack` (`corepack enable`).

```bash
# 1. Cài dependencies
pnpm install

# 2. Tạo file môi trường từ mẫu
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local

# 3. Chạy PostgreSQL, Redis và Mailpit
docker compose up -d postgres redis mailpit

# 4. Áp dụng migration
pnpm --filter api exec prisma migrate dev

# 5. Nạp dữ liệu mẫu (chạy lại nhiều lần vẫn an toàn)
pnpm --filter api exec prisma db seed

# 6. Chạy môi trường dev
pnpm dev
```

Sau khi `pnpm dev` chạy xong:

| Dịch vụ | Địa chỉ |
|---|---|
| Web (Next.js) | http://localhost:3000 |
| API | http://localhost:4000/api/v1 |
| Swagger | http://localhost:4000/api/docs |
| Health check | http://localhost:4000/api/v1/health |
| Mailpit (xem email) | http://localhost:8025 |

## Tài khoản demo

Dữ liệu mẫu tạo 1 admin, 12 bác sĩ thuộc 8 chuyên khoa và 5 bệnh nhân. Các tài khoản dưới đây dùng chung mật khẩu `MediBook@123`. **Chỉ dùng cho môi trường dev và demo, không dùng cho production.**

| Vai trò | Email | Ghi chú |
|---|---|---|
| Quản trị viên | `admin@medibook.local` | Quản lý danh mục, bác sĩ, thống kê |
| Bác sĩ | `doctor1@medibook.local` | Nội tổng quát, phí khám 200.000đ |
| Bệnh nhân | `patient1@medibook.local` | Có số thẻ BHYT |

Mật khẩu được đọc từ biến môi trường `SEED_DEMO_PASSWORD` khi chạy seed, không được ghi cứng trong mã nguồn.

## Lệnh thường dùng

```bash
pnpm lint                          # ESLint toàn monorepo
pnpm typecheck                     # TypeScript kiểm tra kiểu
pnpm test                          # Unit test
pnpm build                         # Build tất cả package
pnpm --filter api test:e2e         # E2E API (cần postgres và redis đang chạy)
```

## Chạy toàn bộ bằng Docker

```bash
docker compose --profile full up -d --build
```

Lệnh này build và chạy API, worker và web trong container. Cần có `apps/api/.env` trước khi chạy.

## Lộ trình

- [x] **Phase 0:** nền móng (monorepo, Docker, khung NestJS và Next.js, schema Prisma, seed, CI)
- [ ] **Phase 1:** đăng ký, đăng nhập, Google OAuth, refresh token rotation, phân quyền theo vai trò
- [ ] **Phase 2:** danh mục chuyên khoa, hồ sơ bác sĩ, lịch làm việc, job sinh slot
- [ ] **Phase 3:** booking engine với giữ chỗ tạm, chống double-booking, realtime Socket.IO
- [ ] **Phase 4:** thanh toán VNPay (IPN, đối soát, hoàn tiền), sau đó MoMo và Stripe
- [ ] **Phase 5:** thông báo realtime, email, nhắc lịch, đánh dấu no-show
- [ ] **Phase 6:** dashboard bác sĩ và admin, thống kê, hồ sơ y tế, đánh giá
- [ ] **Phase 7:** E2E Playwright, rà soát bảo mật, triển khai demo, ảnh và GIF demo

## Tài liệu

- [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md): thiết kế hệ thống đầy đủ (kiến trúc, mô hình dữ liệu, booking, thanh toán, bảo mật, DevOps)
- [CLAUDE.md](CLAUDE.md): quy ước làm việc trong repo
