# Hướng dẫn: Backend (NestJS)

Đọc file này khi làm các module API thông thường: auth, users, patients, doctors, specialties, schedules, records, notifications, reviews, admin, cùng hạ tầng chung (`config`, `common`, `infra`).
Booking/realtime giao cho agent `booking-realtime`; thanh toán giao cho agent `payment-integration`.

Mục thiết kế liên quan trong `docs/SYSTEM_DESIGN.md`: 5 (schema), 10 (auth), 11 (file), 12 (API), 14 (bảo mật). Chỉ đọc mục đang cần.

## Quy ước
- Mỗi module gồm `*.module.ts`, `*.controller.ts`, `*.service.ts`. DTO tạo từ Zod schema trong `packages/shared` qua `nestjs-zod` (`createZodDto`); không định nghĩa lại schema.
- Controller mỏng, logic nằm ở service. Service kiểm tra **quyền sở hữu**: patient chỉ thấy dữ liệu của mình; doctor chỉ thấy bệnh nhân có lịch với mình.
- Lỗi nghiệp vụ ném `AppException(code)` với mã lấy từ `packages/shared/src/errors.ts`. Filter global chuyển thành `{ error: { code, message, details }, requestId }`.
- Swagger: mọi endpoint có `@ApiTags`, `@ApiOperation` và kiểu response.
- Mật khẩu hash bằng `argon2id`. Refresh token lưu dạng SHA-256, có rotation và phát hiện reuse theo `familyId`.
- Email chỉ gửi qua queue `notification` (job `send-email`), không gửi đồng bộ trong request.
- Module `schedules` chỉ lo CRUD lịch mẫu và ngày nghỉ; sau khi lưu thì enqueue `regenerate-doctor-slots`, không tự sinh slot.
- Phân trang bằng `?page&pageSize`, trả kèm `meta`.
- Không log password, token hay dữ liệu y tế.

## Xong khi
- Endpoint khớp bảng ở mục 12.2 (path, quyền, input, output).
- Có test cho logic chính và test phân quyền (truy cập tài nguyên của người khác → 403/404).
- `pnpm --filter api lint typecheck test` pass.
