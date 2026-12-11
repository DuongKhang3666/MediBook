# MediBook: Rà soát sau Phase 7 và kế hoạch tiếp theo

> Viết ngày 2026-12-11, sau khi xong Phase 0–7 (commit `fe66022`).
> **Bối cảnh quan trọng:** đây là dự án demo cho CV, **chỉ chạy nội bộ trên máy cá nhân**, chưa thuê VPS. Mọi ưu tiên dưới đây xếp theo câu hỏi "có giúp demo local chạy trọn vẹn và gây ấn tượng không".
>
> **Cách dùng file này:** mỗi session mới chọn **một nhóm việc** (ví dụ `P0-2`), đọc đúng mục đó, làm, chạy kiểm tra, rồi đánh dấu `[x]` ở bảng tổng hợp cuối file. Không cần đọc lại toàn bộ dự án. Quy ước, quyền sở hữu file và agent vẫn theo [`CLAUDE.md`](../CLAUDE.md).

---

## 1. Hiện trạng (đo ngày 2026-12-11)

| Kiểm tra | Kết quả |
|---|---|
| `pnpm -r run lint` | Đạt |
| `pnpm -r run typecheck` | Đạt |
| `pnpm -r run test` | Đạt: API 242 unit test, web 18 file, shared 3 file, emails 1 file |
| `pnpm --filter api test:e2e` | Đạt: 14 suite, 193 test (dùng Postgres/Redis của docker compose) |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm dev` (qua Turbo) | **Lỗi** `Unable to find package manager binary`: máy chưa có `pnpm` trong PATH (xem P0-1) |
| `pnpm format:check` | Chỉ lỗi ở `.claude/launch.json` (file chưa commit) |
| Docker đang chạy | postgres, redis, mailpit. **Không** có minio |
| `apps/api/.env` | Chưa có khoá VNPay/MoMo/Stripe, chưa cấu hình S3/MinIO, chưa có Google Client ID |
| DB dev | 12 bác sĩ, 5 bệnh nhân, 1 admin, 8 chuyên khoa, 2 lịch hẹn, 0 payment |

**Kết luận nhanh:** phần backend làm kỹ, có test tốt (concurrency 100 hold, đua IPN, refund…). Nhưng **trên máy này luồng demo chính không chạy hết được**: không có cổng thanh toán nào dùng được khi offline, upload hồ sơ trả 503 vì chưa có MinIO, và `pnpm dev` lỗi vì thiếu pnpm. Frontend còn thiếu vài màn hình mà API đã có sẵn.

---

## 2. Tóm tắt từng phase: đã làm gì, còn thiếu gì

### Phase 0: Nền móng
- **Đã có:** monorepo pnpm + Turborepo, `packages/{tsconfig,eslint-config,shared,emails}`, Prisma schema + 5 migration, seed danh mục, config Zod, filter lỗi, request id, health, Docker compose dev.
- **Còn thiếu / cần sửa:**
  - `pnpm` không có trong PATH nên mọi script đi qua Turbo đều lỗi (P0-1).
  - Seed chỉ có danh mục và tài khoản, **không có lịch hẹn, thanh toán, đánh giá** nên dashboard admin, điểm đánh giá bác sĩ và lịch sử bệnh nhân đều trống khi demo (P1-6).
  - `.env.example` của API để trống S3, trong khi demo chỉ chạy local nên nên mặc định trỏ MinIO (P0-3).
  - Biến `CLOUDINARY_*` và `SENTRY_DSN` có trong schema env nhưng **không được dùng ở đâu** (P1-3, P3-4).

### Phase 1: Auth & RBAC (+ luồng email)
- **Đã có:** register/login/Google/refresh rotation + phát hiện reuse/logout, verify email, quên/đặt lại mật khẩu, mời bác sĩ, rate limit, `JwtAuthGuard` + `RolesGuard`.
- **Còn thiếu / cần sửa:**
  - **Trang `/me/profile` chỉ đọc.** API `PATCH /users/me` (họ tên, SĐT) và `PATCH /users/me/password` đã có nhưng **FE không có form sửa hồ sơ hay đổi mật khẩu** (P1-1).
  - **Hồ sơ bệnh nhân (`PatientProfile`: ngày sinh, giới tính, BHYT, nhóm máu, dị ứng, người liên hệ khẩn cấp) không có API lẫn UI**, dù schema có và bác sĩ được xem trường `allergies` trong lịch hẹn (luôn `null`) (P1-2).
  - Không có upload avatar (`POST /users/me/avatar/signature` trong thiết kế 12.2 chưa làm) (P1-3).
  - Đăng nhập Google chỉ hiện khi có `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. Khi demo local có thể bỏ qua, chỉ cần ghi rõ trong README.

### Phase 2: Danh mục & lịch làm việc
- **Đã có:** `/specialties`, `/doctors` (lọc, cache), hồ sơ bác sĩ ISR, lưới slot + lịch tháng tô ngày còn trống, lịch mẫu tuần, ngày nghỉ (cả ngày hoặc theo giờ), sinh slot theo múi giờ, reconcile chống race.
- **Còn thiếu / cần sửa:**
  - Trang chủ (`apps/web/src/app/page.tsx`) là nội dung tĩnh, **không có ô tìm kiếm, chuyên khoa nổi bật, bác sĩ nổi bật** như thiết kế 13.1. Trang chủ cũng không có header chung (P1-4).
  - Header của nhóm `(public)` luôn hiện "Đăng nhập", **kể cả khi đã đăng nhập** (P1-4).
  - Chưa có `/specialties/[slug]` (có thể thay bằng link `/doctors?specialty=…`).
  - Nợ kỹ thuật: hai bộ helper ngày giờ (`common/time/clinic-time.ts` và `slots/slot-computation.ts`) (P3-1).

### Phase 3: Booking engine + realtime
- **Đã có:** đủ 3 lớp chống double-booking, 1 hold/bệnh nhân, expire job, thứ tự khoá toàn cục, Socket.IO `/booking` và `/notifications` với Redis adapter, đếm ngược theo đồng hồ server, aria-live.
- **Còn thiếu / cần sửa:**
  - **Socket.IO chưa có rate limit** (số kết nối mỗi IP, số lần `join` mỗi socket) (P2-3).
  - Lỗi vượt số room socket đang dùng tạm mã `TOO_MANY_REQUESTS`.
  - Chưa có trang chi tiết `/me/appointments/[id]` (thiết kế 13.1); hiện mọi thao tác nằm trong danh sách (P2-6, ưu tiên thấp).

### Phase 4: Thanh toán
- **Đã có:** VNPay, MoMo, Stripe theo Strategy pattern; settlement idempotent; refund có retry; reconcile 10 phút; xác nhận muộn có kiểm tra trùng giờ.
- **Còn thiếu / cần sửa:**
  - **Không có cổng nào dùng được khi chạy hoàn toàn local**: chưa có khoá sandbox, và kể cả có khoá thì IPN của VNPay/MoMo không gọi được về `localhost`. Reconcile chỉ hỏi cổng sau 15 phút, trong khi hold hết hạn sau 12 phút, nên trang kết quả sẽ báo "đang xử lý" suốt 60 giây rồi bỏ cuộc (P0-2, P0-4).
  - Các tình huống `[ADMIN ACTION REQUIRED]` (4 chỗ trong `payments/`) chỉ ghi log, admin không thấy trên UI (P1-7).
  - Đề xuất schema còn treo: `refundRequestedAmount`, `lastReconciledAt`, `refundReason`, `providerRefundId` (P3-3).
  - Chưa đối chiếu tài liệu MoMo chính thức (chỉ quan trọng nếu bật MoMo thật).

### Phase 5: Thông báo & job
- **Đã có:** domain event sau commit, notification in-app + socket + email (kèm `.ics`), nhắc 24h/2h, no-show, dedupeKey.
- **Còn thiếu / cần sửa:**
  - **`repair-events` không sửa được job sự kiện đã fail hết lượt**: queue mặc định `removeOnFail: false`, nên job fail vẫn giữ nguyên jobId, và `publish()` lại với cùng jobId thì BullMQ bỏ qua (P2-2).
  - Dashboard bác sĩ không tự làm mới khi có lịch mới hoặc lịch bị huỷ: `use-live-notifications.ts` chỉ invalidate query thông báo (P1-5).
  - Hoàn tiền một phần lần 2 trên cùng payment sẽ bị dedupe thông báo (hiện không xảy ra vì đã bỏ hoàn một phần).

### Phase 6: Dashboard bác sĩ & admin
- **Đã có:** huỷ lịch + chính sách hoàn tiền, đánh giá, hồ sơ y tế (presigned S3), check-in/complete/no-show, CRUD admin, thống kê, audit log, Bull Board.
- **Còn thiếu / cần sửa:**
  - Upload hồ sơ y tế trả 503 trên máy này vì `.env` chưa cấu hình MinIO và container minio chưa chạy (P0-3).
  - Với `docker compose --profile full`, presigned URL sinh từ `S3_ENDPOINT` bên trong container (ví dụ `http://minio:9000`) thì trình duyệt không mở được, còn `http://localhost:9000` thì container không gọi được. Service `api`/`worker` cũng chưa `depends_on` minio (P1-8).
  - **Lịch `CONFIRMED` bị lệch khi bác sĩ đổi lịch mẫu tuần hoặc thời lượng slot chỉ ghi log** (P2-1).
  - Lịch `CHECKED_IN` trong ngày nghỉ được giữ nguyên. Đây là hành vi hợp lý, chỉ cần ghi vào SYSTEM_DESIGN.
  - Chưa rate limit Bull Board ngoài giới hạn sai mật khẩu (chạy local thì không đáng lo).

### Phase 7: Hoàn thiện & triển khai
- **Đã có:** rate limit toàn cục + theo user, pino redact, `repair-events`, `pnpm audit` trong CI, Playwright (đặt lịch + VNPay giả, realtime 2 trình duyệt), `docker-compose.prod.yml` + Caddy + `DEPLOY.md`.
- **Còn thiếu / cần sửa:**
  - Phần triển khai VPS **tạm gác** (không có VPS). Giữ nguyên file, chỉ ghi rõ trạng thái trong README (P3-5).
  - README còn `TODO: demo GIF`. GIF quay **trên máy local** được, không cần VPS (P1-9).
  - Không có trang `not-found`, `error`, `loading` ở cấp app nên lỗi hiện trang mặc định tiếng Anh của Next (P2-5).
  - Chưa có test tải k6 (tuỳ chọn trong thiết kế 16) (P3-2).

---

## 3. Danh sách việc cần làm (theo ưu tiên)

Ký hiệu chủ sở hữu theo CLAUDE.md: **Main** = session chính, **BR** = `booking-realtime`, **PAY** = `payment-integration`, **DS** = `docs-seed`.

### P0: Chặn demo local (làm trước tiên)

#### P0-1. Cài pnpm vào PATH để `pnpm dev` / Turbo chạy được (Main)
- **Vấn đề:** `pnpm dev`, `pnpm lint`, `pnpm test` đều gọi `turbo`, mà Turbo cần file `pnpm` trong PATH. `corepack pnpm …` chỉ chạy được lệnh trực tiếp, không cứu được Turbo. `.claude/launch.json` cũng gọi `pnpm`.
- **Cách làm:** người dùng tự chạy một trong hai lệnh (cần quyền ghi vào thư mục cài Node):
  - `npm install -g pnpm@10.15.0` (khớp `packageManager` trong `package.json`), hoặc
  - `corepack enable pnpm` trong PowerShell chạy bằng quyền Administrator.
- Sau đó: thêm vào README mục "Yêu cầu" một dòng cho Windows; chạy `prettier --write .claude/launch.json` rồi commit file đó (hoặc thêm vào `.gitignore` nếu không muốn chia sẻ).
- **Xong khi:** `pnpm lint && pnpm typecheck && pnpm test` và `pnpm dev` chạy qua Turbo không lỗi.

#### P0-2. Cổng thanh toán DEMO chạy offline (PAY, Main cập nhật contract trước)
- **Vấn đề:** không có khoá sandbox, và IPN không về được localhost, nên luồng "chọn slot → thanh toán → Đã xác nhận" (luồng quan trọng nhất để demo) không chạy được trên máy.
- **Thiết kế đề xuất:**
  - Thêm `PaymentProvider.DEMO` (enum Prisma + migration, `packages/shared/src/schemas/payments.ts`). Main làm phần schema/contract trước khi giao PAY.
  - Biến env `PAYMENT_DEMO_ENABLED` (mặc định `false` trong `.env.example`, `true` trong hướng dẫn local) và `PAYMENT_DEMO_SECRET` (≥ 32 ký tự). `env.ts` **từ chối khởi động** nếu bật DEMO khi `NODE_ENV=production`.
  - `DemoAdapter` cài đủ interface như các cổng khác: `createPayment` trả `payUrl = ${APP_URL}/demo-gateway?txnRef=…&amount=…&sig=…`; `verifyCallback` kiểm tra HMAC-SHA256 bằng `PAYMENT_DEMO_SECRET`; `queryTransaction` và `refund` đọc/ghi trạng thái giả trong Redis (`demo:txn:{txnRef}`) để reconcile và hoàn tiền cũng chạy được.
  - FE: trang `apps/web/src/app/(public)/demo-gateway/page.tsx` mô phỏng trang cổng, có 3 nút "Thanh toán thành công", "Thất bại", "Huỷ", và một dòng chú thích "Cổng mô phỏng, chỉ dùng khi demo". Bấm nút thì gọi `POST /payments/demo/simulate { txnRef, outcome, sig }`.
  - API `POST /payments/demo/simulate` (chỉ đăng ký khi DEMO bật): kiểm tra `sig`, ghi trạng thái giả, rồi **tự gửi callback đã ký** vào đường xử lý IPN chung (`PaymentSettlementService`), có thể trễ 1–2 giây để giống thật. Trả về `returnUrl` để FE redirect sang `/booking/result`.
  - Đây vẫn đúng nguyên tắc "chỉ IPN/webhook đổi trạng thái": trạng thái đổi qua đường callback có chữ ký, không qua return URL.
- **Test:** unit test ký/verify; e2e API: tạo payment DEMO → simulate SUCCESS → appointment `CONFIRMED`; simulate trùng 2 lần → xử lý 1 lần; huỷ lịch → refund DEMO → `REFUNDED`. Có thể đổi Playwright `booking-payment.spec.ts` sang DEMO để không cần chặn trang VNPay.
- **Xong khi:** trên máy local không có khoá nào, đăng nhập bệnh nhân seed → đặt lịch → DEMO thành công → thấy "Đã xác nhận", email trong Mailpit, thông báo realtime.
- **Ghi chú 2026-12-11 (session 2):** đã làm, chi tiết ở SYSTEM_DESIGN 8.7. Chưa làm: đổi Playwright `booking-payment.spec.ts` sang DEMO; trang gateway hiển thị số tiền từ URL (chỉ hiển thị); hoàn tiền DEMO khi mất key Redis cần admin. Khoá VNPay sandbox đã có trong `apps/api/.env` local (`VNPAY_PAYMENT_URL` là `sandbox.vnpaytest.vn`), nên P0-4 làm được khi cần.

#### P0-3. Bật MinIO cho hồ sơ y tế khi chạy local (Main)
- **Vấn đề:** `apps/api/.env` để trống `S3_*` nên mọi API hồ sơ trả 503 `STORAGE_UNAVAILABLE`; container minio chưa chạy.
- **Cách làm:**
  - Trong `apps/api/.env.example`, đặt sẵn giá trị MinIO làm mặc định cho dev (`S3_ENDPOINT=http://localhost:9000`, `S3_REGION=us-east-1`, `S3_ACCESS_KEY_ID=medibook`, `S3_SECRET_ACCESS_KEY=medibook-secret`, `S3_FORCE_PATH_STYLE=true`); comment phần R2 để dành khi deploy.
  - Cập nhật `apps/api/.env` trên máy giống vậy (không commit).
  - README: lệnh khởi động đổi thành `docker compose up -d postgres redis mailpit minio minio-init`.
  - Kiểm tra CORS của MinIO với `http://localhost:3000` (trình duyệt PUT thẳng lên presigned URL). Nếu bị chặn thì thêm cấu hình CORS trong `minio-init`.
- **Xong khi:** bệnh nhân seed upload được PDF/ảnh ở `/me/records`, tải lại được; bác sĩ có lịch chung xem được.
- **Ghi chú 2026-12-11:** Docker Hub không còn cho kéo `minio/minio` và `minio/mc`, nên compose dùng `pgsty/minio` + `pgsty/mc` (bản build từ mã nguồn MinIO). CORS mặc định đã cho `localhost:3000`; đã thử upload, lưu và tải lại PDF qua API.

#### P0-4. Hỏi cổng ngay khi người dùng quay về từ cổng sandbox (PAY)
- **Vấn đề:** dù có khoá sandbox VNPay/MoMo, IPN không tới localhost nếu không dùng tunnel; reconcile chỉ hỏi cổng sau 15 phút.
- **Cách làm:** khi `GET /payments/vnpay/verify-return` (và MoMo) nhận chữ ký hợp lệ, enqueue job `reconcile-payment` với jobId `reconcile-{paymentId}`, chạy ngay. Job gọi API query của cổng (VNPay `querydr`, MoMo query) rồi đi qua `PaymentReconcileService.applyStatus` như reconcile định kỳ. Trạng thái lấy từ API của cổng chứ không lấy từ tham số return, nên vẫn đúng quy tắc mục 8.5.
- Stripe: ghi trong README cách chạy `stripe listen --forward-to localhost:4000/api/v1/payments/stripe/webhook` và chép `whsec_…` vào `STRIPE_WEBHOOK_SECRET`.
- **Xong khi:** có khoá VNPay sandbox, không tunnel, thanh toán xong quay về trang kết quả thấy "Đã xác nhận" trong vài giây.
- Làm sau P0-2. Nếu chỉ demo bằng DEMO thì việc này có thể hạ xuống P2.

### P1: Thiếu tính năng thấy rõ khi demo

#### P1-1. Form sửa hồ sơ và đổi mật khẩu (Main)
- `apps/web/src/app/(patient)/me/profile/page.tsx` đang chỉ render `AccountSummary` (chỉ đọc). Bác sĩ và admin cũng không có chỗ đổi mật khẩu.
- Làm: component `ProfileForm` (React Hook Form + `updateMeSchema`) và `ChangePasswordForm` (`changePasswordSchema`) trong `features/auth/components`; dùng ở `/me/profile`, thêm trang `/doctor/account` và `/admin/account` (hoặc một trang `/account` dùng chung cho mọi vai trò). Sau khi đổi mật khẩu thì token cũ bị thu hồi (API đã tăng `tokenVersion`), nên FE phải đăng nhập lại hoặc làm mới token; kiểm tra lại hành vi này.
- Test Vitest cho 2 form.

#### P1-2. Hồ sơ sức khoẻ bệnh nhân (Main)
- Thêm schema `patientProfileSchema` trong `packages/shared` (ngày sinh dạng ngày VN, giới tính, BHYT, nhóm máu, dị ứng, người liên hệ khẩn cấp; độ dài tối đa từng trường).
- API: `GET/PUT /users/me/patient-profile` (chỉ PATIENT, upsert theo `userId`). Xem có cần audit log không (dữ liệu y tế).
- FE: phần "Thông tin sức khoẻ" trong `/me/profile`.
- Kiểm tra màn hình bác sĩ (`doctor-day.tsx`) hiển thị dị ứng/tuổi của bệnh nhân khi có.
- e2e API: bệnh nhân A không đọc/sửa được của B; bác sĩ chỉ thấy qua lịch hẹn.

#### P1-3. Avatar (Main)
- Thiết kế ghi Cloudinary, nhưng demo chạy local nên **khuyến nghị dùng lại MinIO** thay vì đăng ký Cloudinary: bucket `medibook-avatars` đọc công khai (tạo trong `minio-init`), API `POST /users/me/avatar/upload-url` (presigned PUT, chỉ `image/jpeg|png|webp`, ≤ 2MB) và `PATCH /users/me/avatar { key }` (HEAD kiểm tra như hồ sơ y tế).
- Khi đó **xoá** `CLOUDINARY_*` khỏi `env.ts`, `.env.example` (cả web), và sửa SYSTEM_DESIGN 11 / 12.2.
- FE: chọn ảnh ở trang tài khoản; `doctor-card.tsx` đang dùng `<img>` (có eslint-disable) thì giữ hoặc chuyển `next/image` với `remotePatterns` cho `localhost:9000`.
- **Ghi chú 2026-12-11 (session 3, P1-1..P1-3):** đã làm. Trang tài khoản dùng chung `features/account` (`/me/profile`, `/doctor/account`, `/admin/account`; tên + ảnh trên header là link tới đó). Đổi mật khẩu xong FE tự đăng nhập lại bằng mật khẩu mới (API đã thu hồi mọi phiên), lỗi thì đăng xuất. `updateMeSchema` nhận `phone: ""` = xoá. Avatar: biến `S3_AVATAR_BUCKET`, `S3_AVATAR_PUBLIC_URL`; `minio-init` tạo bucket với policy chỉ `GetObject` (policy `download` của MinIO cho liệt kê bucket, lộ userId). Hồ sơ sức khoẻ có audit log, không có endpoint riêng cho bác sĩ. Với P1-8: `S3_AVATAR_PUBLIC_URL` đã là URL phía trình duyệt, chỉ cần thêm phần presigned URL.

#### P1-4. Trang chủ và header công khai (Main)
- Trang chủ: ô tìm kiếm (đẩy sang `/doctors?q=`), lưới chuyên khoa (từ `GET /specialties`, link `/doctors?specialty=`), 4–6 bác sĩ nổi bật (sắp theo `ratingAvg`). Dùng Server Component, fetch giống `features/catalog/server.ts`.
- Header dùng chung cho trang chủ và nhóm `(public)`: tách phần nút bên phải thành client component đọc `useAuth()`; đã đăng nhập thì hiện tên + link về trang chủ của vai trò (`role-home.ts`) + chuông thông báo, chưa đăng nhập thì "Đăng nhập / Đăng ký".
- Cập nhật `page.test.tsx`.

#### P1-5. Dashboard bác sĩ realtime (Main)
- Trong `features/notifications/use-live-notifications.ts` (hoặc một hook riêng cho bác sĩ), khi nhận `notification:new` mà người dùng là DOCTOR thì invalidate thêm `doctorAppointmentKeys.all`. Nếu payload của notification có `type`, chỉ invalidate với loại liên quan đến lịch hẹn.
- **Xong khi:** mở `/doctor` ở một tab, bệnh nhân thanh toán ở tab khác, lịch mới hiện ra không cần F5.

#### P1-6. Seed dữ liệu demo phong phú (DS)
- File mới `apps/api/prisma/seed-demo.ts` (hoặc cờ `SEED_DEMO_DATA=true` trong seed hiện tại), **chỉ chạy dev**. Tạo trong 30 ngày qua và 7 ngày tới: lịch `COMPLETED` có đánh giá (để bác sĩ có sao), `CONFIRMED` sắp tới, `CANCELLED` có `REFUNDED`, `NO_SHOW`; Payment tương ứng (provider `DEMO` nếu đã có P0-2, ngược lại VNPAY với txnRef giả); vài notification và audit log.
- Phải dùng slot thật (sinh qua cùng logic slot hoặc tạo slot `BOOKED` khớp lịch mẫu) để không vi phạm partial unique index và để reconcile hằng ngày không xoá nhầm. Nhờ BR xem lại phần tạo slot nếu cần.
- Cập nhật `ratingAvg`/`ratingCount` của bác sĩ sau khi tạo review.
- **Xong khi:** `/admin` có biểu đồ doanh thu và KPI khác 0; `/doctors` hiện sao; bệnh nhân seed có lịch sử.

#### P1-7. Đưa "[ADMIN ACTION REQUIRED]" lên UI admin (PAY + Main)
- 4 chỗ log: `payment-queue.processor.ts:59`, `payment-settlement.service.ts:355–361`, `payment-webhooks.service.ts:127`, và TODO ở `payment-refunds.service.ts:165`.
- Làm: thêm hàm `notifyAdmins(kind, paymentId, message)` trong module notifications: tạo notification cho mọi ADMIN đang hoạt động (dedupeKey `admin:{kind}:{paymentId}:{adminId}`), emit socket. Gọi sau commit, best effort.
- Trong `/admin/payments`, lọc "cần xử lý" phải bao gồm các payment này (xem lại điều kiện lọc hiện tại).

- **Ghi chú 2026-12-11 (session 5, P1-6, P1-7):** đã làm.
  - P1-6: `pnpm --filter api seed:demo` (`prisma/seed-demo.ts`, chỉ dev, chạy lại được). Dữ liệu demo nhận biết qua mã lịch `MB0…` (mã thật không có chữ số 0), `txnRef` `MBSEED…`, dedupeKey `seed:`, audit `metadata.seed`. Slot lấy từ `computeSlots` theo lịch mẫu; lịch hôm nay phụ thuộc giờ chạy.
  - P1-7: `AdminAlertsService.notifyAdmins(kind, paymentId, message)` (notifications), gọi ở processor refund, webhook `REFUND_FAILED` và settlement (hoàn ngoài hệ thống, sau commit). Thông báo `SYSTEM`, dedupeKey `admin:{kind}:{paymentId}:{adminId}`. Lọc "cần xử lý" thêm: `REFUNDED` có `failureReason` null (hoàn ngoài hệ thống) và `REFUND_PENDING` đã có cảnh báo trong 30 ngày. Thông báo admin mở `/admin/payments?needsAttention=1`.

#### P1-8. Sửa profile `full` của docker compose để chạy trọn bộ trong container (Main)
- Thêm `depends_on: minio-init` (điều kiện `service_completed_successfully`) cho `api`/`worker`; đặt `SMTP_HOST: mailpit` đã có.
- Vấn đề presigned URL: thêm biến `S3_PUBLIC_ENDPOINT` (tuỳ chọn). Khi có, API dùng một S3 client thứ hai trỏ vào endpoint công khai **chỉ để ký URL** (chữ ký gắn với host, không thể thay host sau khi ký), còn HEAD/xoá dùng client nội bộ. Trong compose: `S3_ENDPOINT=http://minio:9000`, `S3_PUBLIC_ENDPOINT=http://localhost:9000`.
- Thêm vào `env.ts` + `.env.example`.
- **Xong khi:** `docker compose --profile full up -d --build` rồi seed, đặt lịch DEMO và upload hồ sơ chạy được mà không cần Node trên máy. Đây là cách "một lệnh" để nhà tuyển dụng tự chạy thử.

- **Ghi chú 2026-12-12 (session 7):** đã làm. Thêm service `migrate` và `seed` (chạy từ stage `builder` vì cần `tsx`) vào profile `full`; profile chạy `NODE_ENV=development` với cổng DEMO bật sẵn, `apps/api/.env` là tuỳ chọn. Logger chỉ dùng `pino-pretty` khi gói có mặt (image prod không có devDependency). Đã chạy thử: đăng nhập → giữ chỗ → DEMO → `CONFIRMED`, email kèm `.ics` trong Mailpit, upload và tải lại PDF qua `localhost:9000`. Image builder dùng cho `seed` nặng ~2,6 GB.

#### P1-9. README cho demo local + GIF (DS, người dùng quay GIF)
- Viết lại phần "Chạy local" thành kịch bản demo 5 phút: tài khoản seed của từng vai trò, các bước đặt lịch bằng cổng DEMO, mở 2 trình duyệt xem realtime, xem email ở Mailpit, đăng nhập admin xem thống kê, Bull Board.
- Ghi rõ: "Dự án chạy local, chưa triển khai công khai". Phần VPS chuyển thành mục phụ "Triển khai (đã chuẩn bị, chưa chạy thật)" trỏ sang `docs/DEPLOY.md`.
- Người dùng quay GIF 2 trình duyệt tranh slot (ScreenToGif trên Windows) và thay dòng `TODO: demo GIF`.

### P2: Đúng đắn và độ bền (backend)

#### P2-1. Đổi lịch mẫu tuần / thời lượng khi đã có lịch `CONFIRMED` (Main + BR)
- Hiện chỉ ghi log khi lịch `CONFIRMED` không còn khớp lịch mẫu mới.
- **Khuyến nghị:** chặn thay đổi. `PUT /doctor/schedule/weekly` và `PATCH /doctor/profile` (khi đổi `slotDurationMinutes`) kiểm tra trong transaction (dưới advisory lock bác sĩ) xem có lịch `CONFIRMED`/`CHECKED_IN` tương lai nào nằm ngoài lịch mới không. Có thì trả 409 mã mới `SCHEDULE_CONFLICTS_APPOINTMENTS` kèm danh sách (ngày, giờ, mã lịch). Bác sĩ phải tự huỷ (hoặc nhờ admin huỷ, hoàn 100%) trước khi đổi.
- Thêm mã lỗi vào `packages/shared` + chuỗi tiếng Việt trong `error-messages.ts` (DS). FE `weekly-schedule-editor.tsx` / `profile-settings-form.tsx` hiển thị danh sách xung đột.
- e2e: có lịch `CONFIRMED` thứ Hai 9:00, xoá ca sáng thứ Hai → 409; đổi thời lượng → 409.

#### P2-2. `repair-events` phải sửa được job đã fail (Main)
- File `apps/api/src/modules/notifications/event-repair.service.ts`. Trước khi publish lại, `queue.getJob(jobId)`: nếu `failed` thì `job.retry()`; nếu `completed` mà vẫn thiếu notification thì xoá job rồi publish lại (có giới hạn số lần, ghi log). jobId lấy từ helper sinh jobId của `NotificationEventsProducer`, không viết tay.
- Unit test với queue giả: job failed → retry được gọi; job đang chờ → không làm gì.

#### P2-3. Rate limit cho Socket.IO (BR)
- Middleware namespace: giới hạn kết nối mới theo IP (ví dụ 30/phút) qua `RateLimiterService` (fail-open giống guard HTTP).
- Giới hạn sự kiện `join`/`leave` mỗi socket (ví dụ 60/phút), vượt thì emit lỗi và bỏ qua.
- Đổi mã lỗi vượt số room từ `TOO_MANY_REQUESTS` sang mã riêng nếu FE cần phân biệt (không bắt buộc).

#### P2-4. Gộp helper ngày giờ (BR vì đụng `slots`)
- Chọn một bộ (khuyến nghị `date-fns-tz` vì `slots` đã dùng và có test), chuyển `common/time/clinic-time.ts` thành lớp mỏng gọi sang hoặc ngược lại. Giữ nguyên toàn bộ test hiện có.

#### P2-5. Trang lỗi, 404, loading của Next (Main)
- Thêm `apps/web/src/app/not-found.tsx`, `error.tsx` (client, nút "Thử lại"), `global-error.tsx`, và `loading.tsx` cho các nhóm route nặng (`/doctors`, `/admin`). Nội dung tiếng Việt.

#### P2-6. Trang chi tiết lịch hẹn `/me/appointments/[id]` (Main)
- Dùng `GET /appointments/:id` có sẵn: thông tin bác sĩ, giờ, trạng thái, thanh toán, nút huỷ/đánh giá (tái dùng `appointment-actions.tsx`), link tải `.ics`. Email xác nhận và thông báo nên trỏ về trang này.

#### P2-7. Tách DB cho e2e test (Main)
- `apps/api/test` đang chạy trên cùng DB `medibook` của dev (hiện test tự dọn dữ liệu, nhưng nếu test fail giữa chừng sẽ để lại rác trong dữ liệu demo).
- Đặt `DATABASE_URL` cho e2e trỏ `medibook_test` (tạo trong script init của postgres hoặc `prisma migrate reset` trước khi chạy), Redis dùng DB index khác (`redis://localhost:6379/1`). Cập nhật `test/setup-env.js`, README và CI.

### P3: Làm đẹp, mở rộng (khi còn thời gian)

- **P3-1.** (đã nêu ở P2-4 nếu chưa làm.)
- **P3-2. Test tải k6** (Main): `scripts/k6/hold-race.js`: 200 VU tranh 20 slot, kiểm tra không double-booking (truy vấn DB sau khi chạy), ghi p95 vào README. Chạy local được.
- **P3-3. Đề xuất schema Payment** (Main + PAY): `refundRequestedAmount`, `refundReason`, `providerRefundId`, `lastReconciledAt`. Khi có `refundRequestedAmount` thì có thể bật lại hoàn tiền một phần ở admin.
- **P3-4. Sentry:** biến `SENTRY_DSN` đang không dùng. Demo local thì **xoá** khỏi `env.ts`/`.env.example` và ghi vào "hướng mở rộng" của SYSTEM_DESIGN 20.2, thay vì tích hợp.
- **P3-5. Gác phần deploy:** giữ `docker-compose.prod.yml`, `docker/Caddyfile`, `.env.prod.example`, `docs/DEPLOY.md`; thêm một dòng đầu `DEPLOY.md`: "Chưa triển khai thật; tài liệu để dành khi có VPS". Không đầu tư thêm cho đến khi có VPS.
- **P3-6. UI:** toast (Sonner) cho thao tác thành công/thất bại; dark mode; dùng `next/image`. Không bắt buộc.
- **P3-7. Coverage:** chạy `jest --coverage` cho `booking`, `payments`, `auth` và ghi con số vào README (mục tiêu ≥ 80% theo thiết kế 16).
- **P3-8. Outbox thật** thay cho `repair-events` (đã ghi là hướng mở rộng).
- **P3-9. Đồng bộ SYSTEM_DESIGN** sau các thay đổi ở trên: 11 (avatar), 12.2 (endpoint mới, DEMO), 13.1 (route thực tế), 8.x (cổng DEMO, reconcile khi return), 18 (biến env mới/bỏ).

---

## 4. Thứ tự session đề xuất

Mỗi dòng là một session mới (theo quy tắc 4 trong CLAUDE.md). Cuối mỗi session: chạy `pnpm lint && pnpm typecheck && pnpm test` (+ `test:e2e` nếu đụng API), đánh dấu bảng dưới, ghi 1–3 dòng vào mục "Tiến độ" của CLAUDE.md, commit và push.

| # | Session | Việc | Agent |
|---|---|---|---|
| 1 | Môi trường local | P0-1 (người dùng cài pnpm), P0-3 | Main |
| 2 | Cổng DEMO | Main làm enum/contract/env, rồi giao P0-2; `code-reviewer` một lần cuối | PAY, code-reviewer |
| 3 | Tài khoản | P1-1, P1-2, P1-3 | Main |
| 4 | Trang công khai + realtime bác sĩ | P1-4, P1-5, P2-5, P2-6 | Main |
| 5 | Dữ liệu demo + admin | P1-6 (DS), P1-7 (PAY phần payments, Main phần notifications) | DS, PAY |
| 6 | Độ bền backend | P2-1 (Main + BR), P2-2, P2-3, P2-7; `code-reviewer` cuối | BR, code-reviewer |
| 7 | Docker một lệnh + README | P1-8, P1-9, P3-5, P3-9 | Main, DS |
| 8 | Tuỳ chọn | P0-4, P2-4, P3-2, P3-3, P3-6, P3-7 | tuỳ việc |

---

## 5. Bảng theo dõi

| Mã | Việc | Ưu tiên | Trạng thái |
|---|---|---|---|
| P0-1 | Cài pnpm vào PATH, sửa launch.json | P0 | [x] |
| P0-2 | Cổng thanh toán DEMO offline | P0 | [x] |
| P0-3 | MinIO cho hồ sơ y tế local | P0 | [x] |
| P0-4 | Query cổng ngay khi return (VNPay/MoMo), hướng dẫn Stripe CLI | P0/P2 | [ ] |
| P1-1 | Form sửa hồ sơ + đổi mật khẩu | P1 | [x] |
| P1-2 | Hồ sơ sức khoẻ bệnh nhân (API + UI) | P1 | [x] |
| P1-3 | Avatar qua MinIO, bỏ Cloudinary | P1 | [x] |
| P1-4 | Trang chủ + header nhận biết đăng nhập | P1 | [x] |
| P1-5 | Dashboard bác sĩ tự làm mới | P1 | [x] |
| P1-6 | Seed dữ liệu demo | P1 | [x] |
| P1-7 | Thông báo admin cho sự cố thanh toán | P1 | [x] |
| P1-8 | docker compose `full` chạy trọn bộ (S3_PUBLIC_ENDPOINT) | P1 | [x] |
| P1-9 | README kịch bản demo local + GIF | P1 | [x] (GIF: người dùng) |
| P2-1 | Chặn đổi lịch mẫu khi có lịch CONFIRMED | P2 | [x] |
| P2-2 | repair-events retry job failed | P2 | [x] |
| P2-3 | Rate limit Socket.IO | P2 | [x] |
| P2-4 | Gộp helper ngày giờ | P2 | [ ] |
| P2-5 | not-found / error / loading | P2 | [x] |
| P2-6 | Trang chi tiết lịch hẹn | P2 | [x] |
| P2-7 | DB riêng cho e2e | P2 | [x] |
| P3-2 | k6 | P3 | [ ] |
| P3-3 | Trường mới cho Payment | P3 | [ ] |
| P3-4 | Bỏ SENTRY_DSN | P3 | [ ] |
| P3-5 | Đánh dấu deploy là "để dành" | P3 | [x] |
| P3-6 | Toast, dark mode, next/image | P3 | [ ] |
| P3-7 | Báo cáo coverage | P3 | [ ] |
| P3-8 | Outbox thật | P3 | [ ] |
| P3-9 | Đồng bộ SYSTEM_DESIGN | P3 | [x] (trừ P0-4, chưa làm) |
