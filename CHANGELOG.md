# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/). Các phase theo lộ trình trong `CLAUDE.md`.

## [Unreleased]

## Phase 7: Hardening và triển khai (2026-12-11)

- Rate limit toàn cục theo IP (`RATE_LIMIT_PER_MINUTE`) và rate limit theo user cho các thao tác nhạy cảm.
- Log bằng `nestjs-pino` không ghi query string và headers, tránh lộ chữ ký và token.
- Job `repair-events` định kỳ phát lại các sự kiện có thể mất sau commit.
- Playwright E2E chạy hai trình duyệt để kiểm tra realtime khi giữ chỗ cùng một khung giờ.
- `pnpm audit` trong CI, kèm `overrides` cho các gói có lỗ hổng đã biết.
- `docker-compose.prod.yml` và Caddy để deploy một VPS với TLS tự động.
- Thêm `docs/DEPLOY.md` và README.

## Phase 6: Dashboard bác sĩ và admin (2026-12-11)

- Bệnh nhân huỷ lịch (hoàn 100% nếu còn đủ thời gian quy định) và đánh giá bác sĩ sau khi khám một lần.
- Hồ sơ y tế tải lên bằng presigned URL tới S3 tương thích (bucket private, kiểm tra loại và kích thước file thật).
- Bác sĩ xem lịch trong ngày, check-in, hoàn thành khám hoặc đánh dấu vắng mặt.
- Admin quản lý chuyên khoa, bác sĩ (mời qua email, xoá mềm), khoá hoặc mở user, lịch hẹn, giao dịch cần xử lý và thống kê.
- Huỷ lịch `CONFIRMED` đi qua một transaction, hoàn tiền sau commit; nhật ký audit cùng transaction.

## Phase 5: Thông báo và job nền (2026-12-11)

- Domain event (`appointment-confirmed`, `appointment-cancelled`, `refund-requested`, `payment-refunded`) được fan-out thành thông báo trong ứng dụng, socket `notification:new` và email.
- Email xác nhận kèm file `.ics`; nhắc lịch trước 24 giờ và 2 giờ.
- Đánh dấu vắng mặt (`NO_SHOW`) tự động sau giờ khám.
- Thông báo có `dedupeKey` duy nhất nên job chạy lại không tạo bản trùng; chuông thông báo có badge.

## Phase 4: Thanh toán (2026-12-11)

- Tích hợp VNPay (HMAC-SHA512), MoMo (HMAC-SHA256) và Stripe (PaymentIntent, webhook qua `constructEvent`) theo Strategy pattern.
- Chỉ IPN và webhook đổi trạng thái thanh toán; xử lý idempotent bằng `WebhookEvent` và khoá dòng Payment.
- Đối soát định kỳ mỗi 10 phút; hoàn tiền qua queue có retry và luôn truy vấn trạng thái trước khi hoàn.
- Xác nhận muộn kiểm tra trùng giờ và tự hoàn tiền khi trùng; chặn trả tiền hai lần.

## Phase 3: Booking engine và realtime (2026-12-11)

- Giữ chỗ tạm 10 phút với Redis `SET NX`, partial unique index trong PostgreSQL và conditional update, chống double-booking ở 3 lớp.
- Mỗi bệnh nhân chỉ có một hold tại một thời điểm, đảm bảo trong DB.
- Socket.IO namespace `/booking` và `/notifications` với Redis adapter; mọi emit đi qua `RealtimeEmitter`.
- Web: lưới khung giờ cập nhật realtime, đếm ngược theo đồng hồ server, trang kết quả thanh toán.

## Phase 2: Danh mục và lịch làm việc (2026-12-11)

- API tìm bác sĩ theo chuyên khoa, từ khoá và ngày còn chỗ, có cache; xem hồ sơ, đánh giá và lịch khám.
- Bác sĩ thiết lập lịch làm việc theo tuần và ngày nghỉ; sinh slot theo múi giờ `Asia/Ho_Chi_Minh`.
- Job sinh slot hằng ngày và tái sinh slot của một bác sĩ, có khoá chống race.

## Phase 1: Xác thực và phân quyền (2026-12-11)

- Đăng ký, đăng nhập, đăng nhập Google, refresh token rotation với phát hiện reuse theo family, đăng xuất.
- Xác thực email, quên và đặt lại mật khẩu, mời bác sĩ qua email; hạ tầng queue BullMQ và gửi mail SMTP/Resend.
- Phân quyền theo vai trò (`RolesGuard`) và rate limit đăng nhập bằng Redis.
- Web: trang đăng nhập và đăng ký, layout theo vai trò.

## Phase 0: Nền móng (2026-12-11)

- Monorepo pnpm và Turborepo với các package dùng chung (`shared`, `tsconfig`, `eslint-config`).
- Schema Prisma và migration khởi tạo, seed dữ liệu mẫu (8 chuyên khoa, 12 bác sĩ, 5 bệnh nhân, 1 admin).
- Khung API NestJS với cấu hình env bằng Zod, filter lỗi thống nhất, request id, health check.
- Khung web Next.js với Tailwind CSS và TanStack Query.
