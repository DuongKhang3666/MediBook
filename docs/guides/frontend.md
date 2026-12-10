# Hướng dẫn: Frontend (Next.js)

Đọc file này khi làm UI trong `apps/web`.
Hai file socket là `apps/web/src/lib/socket.ts` và `apps/web/src/features/booking/hooks/use-slot-socket.ts` thuộc agent `booking-realtime`. Ở phần UI chỉ dùng chúng, không sửa.

Mục thiết kế liên quan trong `docs/SYSTEM_DESIGN.md`: 2 (tính năng), 10.2–10.3 (cookie, Google), 12 (API), 13 (frontend). Chỉ đọc mục đang cần.

## Quy ước
- Tổ chức theo tính năng: `src/features/<feature>/{components,hooks,api}`. `src/components/ui` dành cho shadcn/ui.
- Server state chỉ đi qua TanStack Query, query key theo dạng ở mục 13.2. Không copy server state vào `useState`.
- Form dùng `useForm({ resolver: zodResolver(schema) })` với schema import từ `@medibook/shared`.
- API client gọi đường dẫn tương đối `/api/v1/...` (đi qua Next.js rewrites). Access token để trong bộ nhớ; interceptor bắt 401 và refresh **single-flight**.
- Hiển thị lỗi theo `error.code`, map sang câu tiếng Việt thân thiện trong `src/lib/error-messages.ts`.
- Chữ hiển thị bằng tiếng Việt. Tiền định dạng bằng `Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })`. Giờ hiển thị theo `Asia/Ho_Chi_Minh`.
- Trang công khai của bác sĩ dùng Server Component + ISR. Lưới slot, checkout và dashboard là Client Component.
- Đồng hồ đếm ngược ở checkout bù độ lệch đồng hồ bằng `serverNow`.
- Trang kết quả thanh toán **không** kết luận từ query string. Phải nghe `payment:updated` hoặc gọi lặp `GET /payments/:id`.
- Có đủ trạng thái loading (skeleton), rỗng và lỗi. Accessibility cơ bản: label, focus, `aria-live` cho slot.
- Guard ở FE chỉ phục vụ trải nghiệm; backend mới là nơi thực thi quyền.

## Xong khi
- Trang chạy được với API thật (hoặc mock MSW nếu API chưa xong, có ghi chú rõ).
- Hiển thị đúng ở 375px và 1280px.
- `pnpm --filter web lint typecheck test build` pass.
