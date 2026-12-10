# Hướng dẫn: Kiểm thử

Đọc file này khi dựng hạ tầng test, viết E2E hoặc test xuyên module. Agent sở hữu module nào tự viết test unit và integration cho module đó.

Mục thiết kế liên quan trong `docs/SYSTEM_DESIGN.md`: 16 (chiến lược), 6 và 8 (luồng cần kiểm), 10.4 (ma trận quyền).

## Vị trí
- `apps/api/test/**`: setup Testcontainers, factory, helper, E2E Supertest
- `apps/web/e2e/**`, `playwright.config.ts`, `vitest.config.ts`, `jest.config.ts`
- `load-tests/**`: k6 (tuỳ chọn)

## Quy ước
- Integration và E2E dùng Postgres và Redis **thật** qua Testcontainers. Mỗi suite có DB riêng, hoặc truncate giữa các test.
- Dữ liệu tạo bằng factory (`createPatient`, `createDoctorWithSchedule`, `createSlot`, …).
- Test liên quan thời gian dùng fake timers hoặc inject `Clock`; không `sleep` dài. BullMQ dùng delay ngắn trong môi trường test.
- Mock cổng thanh toán bằng cách **tự ký** callback với secret test, để đi qua đúng đường verify chữ ký thật.
- Không dùng `test.skip` hay `retry` để che test chập chờn; phải tìm nguyên nhân.

## Kịch bản bắt buộc
1. 100 request hold đồng thời cùng slot → đúng 1 lần 201.
2. IPN trùng lặp → chỉ xử lý 1 lần. IPN chữ ký sai → bị từ chối. IPN đến sau khi slot đã mất → `REFUND_PENDING`.
3. Refresh token bị dùng lại → revoke cả family.
4. Ma trận quyền ở mục 10.4: mỗi ô có ít nhất 1 test cho phép và 1 test từ chối.
5. Playwright: luồng đặt lịch đầy đủ; mở 2 context trình duyệt, A giữ slot thì B thấy `HELD` trong < 1s.

## Xong khi
Test chạy ổn định 3 lần liên tiếp ở local và trong CI.
