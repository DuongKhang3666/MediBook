# MediBook

Hệ thống đặt lịch khám phòng khám realtime, có giữ chỗ tạm và thanh toán online (dự án CV full-stack).
Stack: Next.js + NestJS + PostgreSQL/Prisma + Redis/BullMQ + Socket.IO + VNPay/MoMo/Stripe. Monorepo pnpm + Turborepo.

**Nguồn sự thật về thiết kế: [`docs/SYSTEM_DESIGN.md`](docs/SYSTEM_DESIGN.md).** File này dài: chỉ đọc mục liên quan tới task đang làm, không đọc cả file.

---

## Đội làm việc (tối ưu cho gói Pro)

Session chính tự làm phần lớn công việc. Chỉ gọi agent cho phần khó hoặc phần cơ học.

| Ai | Model | Effort | Dùng khi |
|---|---|---|---|
| **Session chính** | **Sonnet** | **medium** | Mọi việc còn lại: backend thường, frontend, test, DevOps, schema và contract. Chuyển tạm sang Opus chỉ khi cần quyết định kiến trúc lớn |
| `booking-realtime` | Opus | high | Phase 2 (sinh slot) và Phase 3 (hold, chống double-booking, Socket.IO) |
| `payment-integration` | Opus | high | Phase 4. Mỗi lần gọi làm **một** cổng thanh toán |
| `code-reviewer` | Opus | medium | **Một lần** cuối mỗi phase có auth, booking, payments hoặc records |
| `docs-seed` | Haiku | low | Seed data, email template, README, chuỗi lỗi tiếng Việt |

Model và effort của session chính chọn trong ô chọn model của app. Model và effort của 4 agent đã ghi trong frontmatter ở `.claude/agents/`.

### Hướng dẫn theo mảng (session chính đọc khi làm mảng đó)

| Mảng | File |
|---|---|
| Backend NestJS (auth, users, doctors, schedules, records, notifications, admin) | [`docs/guides/backend.md`](docs/guides/backend.md) |
| Frontend Next.js | [`docs/guides/frontend.md`](docs/guides/frontend.md) |
| Kiểm thử | [`docs/guides/testing.md`](docs/guides/testing.md) |
| Monorepo, Docker, CI/CD, deploy | [`docs/guides/devops.md`](docs/guides/devops.md) |

### Quyền sở hữu file

| Đường dẫn | Chủ sở hữu |
|---|---|
| `apps/api/src/modules/{slots,booking,appointments,realtime}/**`, các processor booking, `apps/web/src/lib/socket.ts`, `apps/web/src/features/booking/hooks/use-slot-socket.ts` | `booking-realtime` |
| `apps/api/src/modules/payments/**`, processor `reconcile-payments` và `process-refund` | `payment-integration` |
| `apps/api/prisma/seed*`, `packages/emails/**`, `README.md`, `CHANGELOG.md`, `apps/web/src/lib/error-messages.ts` | `docs-seed` |
| Mọi phần còn lại (gồm `schema.prisma`, migrations, `packages/shared/**`, `docs/SYSTEM_DESIGN.md`) | **Session chính** |

### Quy tắc tiết kiệm token
1. **Không gọi agent cho việc nhỏ.** Sửa vài file hay hỏi nhanh thì session chính tự làm.
2. **Mỗi lần gọi là một khối việc trọn vẹn**, kèm brief đầy đủ: mục tiêu, file hoặc phạm vi, **số mục** cần đọc trong SYSTEM_DESIGN, tiêu chí hoàn thành. Subagent không thấy lịch sử hội thoại.
3. **Không chạy song song nhiều agent**, nhất là các agent Opus.
4. **Mỗi module hoặc phase mở một session mới** để context không phình to. Ghi lại tiến độ ở cuối file này trước khi chuyển sang session mới.
5. Dùng Grep/Glob để định vị code trước khi đọc. Không đọc lại file vừa sửa.
6. Schema và contract (`schema.prisma`, `packages/shared`) do session chính cập nhật **trước** khi giao việc. Agent cần đổi thì ghi đề xuất trong báo cáo cuối, không tự sửa.
7. Báo cáo của agent chưa phải bằng chứng: session chính tự chạy `typecheck`/`test` để kiểm chứng.

---

## Quy ước code

- TypeScript `strict` ở mọi package; không dùng `any` (nếu bắt buộc phải dùng thì ghi lý do).
- **Ngôn ngữ:** tên biến, hàm, file và comment viết tiếng Anh. Chữ hiển thị cho người dùng, email và thông báo lỗi viết tiếng Việt.
- **Tiền:** `Int` VND. **Thời gian:** lưu UTC, chỉ chuyển sang `Asia/Ho_Chi_Minh` khi sinh slot hoặc hiển thị.
- Validate bằng Zod schema dùng chung trong `packages/shared`; không định nghĩa lại ở FE hay BE.
- Chuyển trạng thái nghiệp vụ dùng **conditional update**; side-effect chạy **sau commit**; job, IPN và webhook phải **idempotent**.
- Chỉ IPN/webhook mới được đổi trạng thái thanh toán. Return URL chỉ dùng để hiển thị.
- Không commit `.env` hay secret. Biến môi trường mới phải thêm vào `.env.example` và vào schema validate env.
- Commit theo Conventional Commits (`feat(booking): …`, `fix(payments): …`).

## Git & GitHub

- Repo: **https://github.com/DuongKhang3666/MediBook** (remote `origin`, nhánh `main`).
- **Mỗi khi xong một phase**: chạy lint/typecheck/test, đánh dấu phase trong mục "Tiến độ", rồi commit và push lên `origin main`.
- **Không thêm dòng `Co-Authored-By`** hay bất kỳ dòng ghi công nào vào commit message.
- Không commit `.env`, secret hay `node_modules`.

## Lệnh (dự kiến, sẽ có sau Phase 0)

```bash
pnpm install
docker compose up -d postgres redis mailpit
pnpm --filter api prisma migrate dev
pnpm --filter api prisma db seed
pnpm dev                      # web :3000, api :4000
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter web test:e2e
```

## Tiến độ

- [x] Phase 0: Nền móng (2026-12-11)
  - Monorepo pnpm 10 + Turborepo; `packages/{tsconfig,eslint-config,shared}`; Prisma schema + migration `init` (có partial unique index và CHECK rating của mục 5.4); seed 8 chuyên khoa, 12 bác sĩ, 5 bệnh nhân, 1 admin.
  - API: config Zod (`src/config/env.ts`), `AllExceptionsFilter` + `AppException`, request id, Prisma/Redis module, `GET /api/v1/health`, worker khung. Web: Next 15 + Tailwind 4 + TanStack Query, rewrites `/api/v1`.
  - Env tách theo app: `apps/api/.env.example`, `apps/web/.env.example` (không có `.env.example` ở root như mục 4).
  - `output: 'standalone'` của Next chỉ bật khi `NEXT_OUTPUT=standalone` (Dockerfile), vì Windows không tạo được symlink.
  - Trên máy này `pnpm` chưa có trong PATH: dùng `corepack pnpm …` hoặc `corepack enable`.
- [x] Phase 1: Auth & RBAC (2026-12-11)
  - API: `modules/auth` (register, login, google, refresh rotation + phát hiện reuse theo family, logout), `modules/users` (`GET/PATCH /users/me`, `PATCH /users/me/password`). `JwtAuthGuard` (global, đọc lại user từ DB để áp `tokenVersion`/`isActive`/role) → `RolesGuard`; decorator `@Public`, `@Roles`, `@CurrentUser`.
  - Refresh cookie `mb_rt` (`httpOnly; SameSite=Lax; Path=/api/v1/auth`, `Secure` khi production). `/auth/refresh` và `/auth/logout` kiểm tra `Origin`. Logout là `@Public`, xác thực bằng chính cookie và revoke cả family của thiết bị.
  - Liên kết Google vào tài khoản LOCAL **chưa xác thực email** sẽ xoá `passwordHash`, tăng `tokenVersion` và revoke mọi refresh token (chống chiếm trước tài khoản).
  - Rate limit tự viết bằng Redis (`common/rate-limit`): login 5/phút/(IP+email), register 3/phút/IP, đổi mật khẩu 5/phút/user. Biến mới `TRUST_PROXY`: khi deploy phải đặt đúng số hop proxy.
  - Mã lỗi mới trong shared: `EMAIL_ALREADY_EXISTS`, `ACCOUNT_DISABLED`, `INVALID_GOOGLE_TOKEN`.
  - Web: `lib/api-client.ts` (token trong bộ nhớ, refresh single-flight + Web Lock giữa các tab), `AuthProvider` dùng TanStack Query, trang `/login` `/register`, `RoleGate` + layout cho `/me`, `/doctor`, `/admin`.
  - `@nestjs/jwt` ghim ở v11 vì v12 chỉ có ESM, Jest không nạp được.
  - CI integration chạy thêm `prisma db seed`, vì e2e đăng nhập bằng tài khoản seed.
  - Chưa làm: rate limit mặc định 100/phút/IP và pino redact (mục 14); trang `/me/appointments`, `/doctor/appointments`… mới có link điều hướng.
- [x] Bổ sung Phase 1: luồng email của tài khoản (2026-12-11)
  - Bảng `UserToken` (migration `user_tokens`): token một lần qua email, lưu SHA-256, tiêu bằng conditional update. Endpoint `verify-email`, `verify-email/resend`, `forgot-password` (luôn 204), `reset-password` (đăng xuất mọi thiết bị), `accept-invite`. `AccountEmailsService.sendDoctorInvite` sẵn sàng cho admin tạo bác sĩ (Phase 6).
  - Hạ tầng queue: `infra/queue` (BullMQ, queue `notification`), `infra/mail` (SMTP/Resend), `modules/notifications` (producer + `NotificationProcessor`). `packages/emails` (React Email, CJS) có 3 template.
  - **jobId BullMQ 5:** chứa `:` thì phải đúng 3 phần, nên dùng helper `jobId()` (đã ghi chú ở SYSTEM_DESIGN 9.1). Các jobId 2 phần trong mục 9.1 phải đổi sang dạng `expire-{id}`.
  - Dev đặt `RUN_WORKER_IN_API=true` (một process `pnpm dev`); compose profile `full` đặt `false` cho api vì đã có service worker.
  - E2E chạy Jest với `--experimental-vm-modules`, vì `@react-email/render` import động `react-dom/server`.
  - Sau review: `/auth/verify-email` bắt buộc đăng nhập và token phải thuộc chính user đó (chống chiếm tài khoản trước). Trang web có nút xác nhận, không tự submit; token được giữ trong `sessionStorage` qua bước đăng nhập. `RefreshToken.tokenVersion` (migration `refresh_token_version`) để `rotate` từ chối token cấp trước khi đổi/đặt lại mật khẩu. reset/accept-invite kiểm tra `isActive` và revoke mọi phiên. Đổi mật khẩu thì huỷ link reset đang chờ. Email xác thực không chào bằng tên.
  - `TRUST_PROXY` bắt buộc khi `NODE_ENV=production` và không được là `true` (API từ chối khởi động).
  - `@react-email/components` 1.0.x được npm đánh dấu "no longer supported"; cân nhắc chuyển sang gói thay thế khi nâng cấp.
- [x] Phase 2: Danh mục & lịch làm việc (2026-12-11)
  - API công khai: `GET /specialties` (cache 1h), `GET /doctors?specialty=&q=&availableOn=&page=` (cache 60s theo hash bộ lọc, xoá khi bác sĩ sửa hồ sơ), `/doctors/:id`, `/doctors/:id/reviews` (tên bệnh nhân bị che), `/doctors/:id/slots`, `/doctors/:id/availability`. Bác sĩ: `GET/PUT /doctor/schedule/weekly`, `GET/POST/DELETE /doctor/schedule/exceptions`, `GET/PATCH /doctor/profile`.
  - `modules/slots` (booking-realtime): tính slot thuần theo `CLINIC_TIMEZONE` (date-fns-tz), queue `booking` với `generate-slots` (scheduler 00:10 giờ VN + 1 lần khi worker khởi động) và `regenerate-doctor-slots`. Reconcile chống race: advisory lock theo bác sĩ + `FOR UPDATE` + khoá `regen:{token}` bằng `SET NX` trên hold key trước khi xoá slot trống. Slot đang giữ hoặc có appointment thì `BLOCKED`, không xoá.
  - **Hold key** `slot:hold:{slotId}` = `hold:{appointmentId}:{userId}` (`slot-hold.ts`), nhả bằng compare-and-delete. Phase 3 phải dùng đúng định dạng này.
  - Quyết định sau review:
    - Job hằng ngày reconcile **đầy đủ** mọi bác sĩ, nên enqueue lỗi sau commit chỉ ghi log, không trả 500.
    - Thêm `@OptionalAuth()` (chỉ ở lưới slot) để tính `heldByMe`; token hỏng hoặc DB lỗi thì phục vụ như khách.
    - `clinicDateSchema` từ chối ngày không tồn tại.
    - Thêm ngày nghỉ thì **xoá** slot trống (không chặn). Phase 3 emit "slots đổi" theo ngày.
  - **Điều kiện cho Phase 3:** transaction hold phải kiểm tra lại `Slot.status = AVAILABLE` sau khi insert appointment (regen có thể vừa chặn slot); nếu không còn AVAILABLE thì rollback và nhả hold. Lịch `CONFIRMED` bị ngày nghỉ đè lên mới chỉ log cảnh báo (TODO Phase 3/4: huỷ + hoàn 100% + báo bệnh nhân).
  - Web: `/doctors` (bộ lọc trên URL), `/doctors/[id]` (Server Component + ISR 300s, lưới slot client chỉ xem), `/doctor/schedule` (lịch tuần, ngày nghỉ, phí/thời lượng). `apiFetchEnvelope` cho danh sách phân trang.
  - Nợ kỹ thuật nhỏ: hai bộ helper ngày giờ (`common/time/clinic-time.ts` dùng Intl, `slots/slot-computation.ts` dùng date-fns-tz) nên gộp lại khi tiện.
- [x] Phase 3: Booking engine + realtime (2026-12-11)
  - API: `POST /appointments/hold`, `DELETE /appointments/:id/hold`, `GET /appointments/me?status=&scope=upcoming|past`, `GET /appointments/:id` (chủ sở hữu, bác sĩ của lịch hoặc admin; người khác nhận 404). Job `expire-hold` (`expire-{id}`, delay TTL+GRACE) do processor của queue `booking` xử lý.
  - Đủ 3 lớp chống double-booking: Redis `SET NX` → partial unique index (P2002 → 409) → conditional `AVAILABLE→BOOKED`. Mỗi bệnh nhân chỉ có 1 hold, được đảm bảo trong DB (advisory lock theo bệnh nhân + huỷ hold cũ trong cùng transaction). Giữ lại đúng slot mình đang giữ thì trả về hold cũ.
  - **Thứ tự khoá toàn cục: Payment → Appointment → Slot** (`booking/booking-locks.ts`). Phase 4: transaction IPN phải `SELECT … FOR UPDATE` dòng Payment **trước** khi gọi `confirmInTx`.
  - Cho Phase 4: `AppointmentLifecycleService.confirmInTx(tx, appointmentId)` → `'CONFIRMED'|'ALREADY_CONFIRMED'|'CONFLICT'` (savepoint, không ghi Payment) và `afterConfirmed(appointmentId)` sau commit (xem SYSTEM_DESIGN 6.5).
  - Socket.IO: `/booking` (không cần đăng nhập, tối đa 7 room) và `/notifications` (xác thực JWT lúc handshake qua `resolveAccessToken`). Redis adapter; mọi emit (cả API lẫn worker) đều đi qua `RealtimeEmitter` (redis-emitter). Regen emit `slots:changed` theo ngày.
  - Web: chọn slot → `HoldPanel` → `/me/booking/[id]` (đếm ngược theo đồng hồ server: `lib/server-clock.ts` lấy `serverNow` hoặc header `Date`), `/me/appointments`. Lưới slot join room trước rồi mới fetch, có thông báo `aria-live` "vừa có người chọn". Socket `/notifications` theo user đang đăng nhập.
  - Review: sửa deadlock thứ tự khoá (có e2e chạy đua IPN với release), slot kẹt HELD, side-effect khi dọn hold quá hạn, socket reconnect bị throttle, release của người khác trả 404, listener `error` cho Redis adapter.
  - Chuyển sang phase sau:
    - Phase 4: `reconcile-payments` quét hold `PENDING_PAYMENT` quá `holdExpiresAt + GRACE` (phòng khi lên lịch job expire lỗi). `confirmInTx` chưa kiểm tra trùng giờ hay giờ khám đã qua khi IPN đến muộn.
    - Phase 4/6: huỷ lịch `CONFIRMED` (hoàn tiền theo chính sách). Lịch `CONFIRMED` bị ngày nghỉ đè lên vẫn chỉ log cảnh báo.
    - Phase 5: nhắc lịch, `notification:new`, email xác nhận, no-show.
    - Phase 7: rate limit cho `POST /appointments/hold`.
    - Mã lỗi khi vượt số room socket dùng tạm `TOO_MANY_REQUESTS`.
- [x] Phase 4: Thanh toán (2026-12-11)
  - API `modules/payments` (payment-integration): Strategy adapter VNPay (HMAC-SHA512), MoMo (HMAC-SHA256), Stripe (PaymentIntent + Payment Element, `rawBody` + `constructEvent`). `PaymentSettlementService` là nơi duy nhất đổi trạng thái từ kết quả cổng; idempotent bằng `WebhookEvent` + `Payment FOR UPDATE`. Queue `payment`: `process-refund` (`refund-{id}`), `reconcile-payments` mỗi 10 phút.
  - Contract `schemas/payments.ts`; mã lỗi `APPOINTMENT_NOT_PAYABLE` (409), `PAYMENT_PROVIDER_UNAVAILABLE` (422 khi cổng chưa cấu hình, 503 khi cổng lỗi). `txnRef` = `MB` + base36 thời gian + ngẫu nhiên.
  - Web: chọn cổng (`ProviderPicker`, khoá khi hold còn < 30s), form Stripe, trang `/booking/result` (verify chữ ký return chỉ để hiển thị, poll 2s trong 60s + socket `payment:updated`, thông báo theo `failureReason`).
  - Quyết định sau review (chi tiết ở SYSTEM_DESIGN 8.3–8.6, 9.1):
    - Xác nhận muộn kiểm tra trùng giờ dưới advisory lock bệnh nhân → hoàn tiền `APPOINTMENT_OVERLAP`. Thứ tự khoá: advisory lock bệnh nhân → Payment → Appointment → Slot.
    - Refund: 10 lần thử, backoff từ 60s, luôn query trước; lỗi `UNRECOVERABLE:` dừng ngay; reconcile requeue refund `failed`. Stripe refund `pending` vẫn là `REFUND_PENDING`; `refund.failed` / refund từ dashboard → log `[ADMIN ACTION REQUIRED]`.
    - Callback sai chữ ký chỉ lưu whitelist trường + IP; rate limit 120/phút/(IP+cổng). Reconcile có ngân sách (5 lỗi cổng liên tiếp hoặc 2 phút). Huỷ PI Stripe hết hạn theo lô 25, đánh dấu `STRIPE_CANCELED`.
    - Không "thay thế" payment cũ khi tạo payment mới; trả hai lần thì tự hoàn payment sau (`DUPLICATE_PAYMENT`). Hoàn một phần khi đang `REFUND_PENDING` chuyển Admin.
    - Publishable key Stripe để ở FE; PaymentIntent `allow_redirects: 'never'`.
  - Đề xuất schema hoãn lại: `refundRequestedAmount`, `lastReconciledAt`, `refundReason`, `providerRefundId` trên Payment.
  - **Trước khi chạy MoMo thật:** chưa đối chiếu được tài liệu MoMo (chứng chỉ trang docs sai tên miền); thứ tự trường ký lấy từ code mẫu chính thức trên GitHub.
  - Commit này kèm nền móng Phase 5 mà payments phụ thuộc (domain event `notification`, module notifications, template email).
- [x] Phase 5: Thông báo & job (2026-12-11)
  - Domain event: module nghiệp vụ gọi `NotificationEventsProducer.publish()` sau commit (best effort, jobId `event:{event}:{id}`); worker `AppointmentNotificationsHandler` fan-out: notification in-app + socket `notification:new`, email (React Email, kèm `.ics` khi xác nhận), job nhắc lịch `reminder:{24h|2h}:{id}`. Sự kiện: `appointment-confirmed`, `appointment-cancelled`, `refund-requested`, `payment-refunded`.
  - API `GET /notifications?unread=`, `GET /notifications/unread-count`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all`. Web: chuông có badge + aria-live, trang thông báo cho cả 3 vai trò.
  - Booking (booking-realtime): `afterConfirmed` publish sự kiện và lên lịch `mark-no-show` (`noshow-{id}`, `endAt + 30'`, conditional `CONFIRMED→NO_SHOW`, chạy sớm thì `moveToDelayed`). `BookingJobs.cancelMarkNoShow` để Phase 6 gọi khi huỷ. Helper `lockPatient` dùng chung cho hold và settlement.
  - Biến mới `CLINIC_ADDRESS` (địa điểm trong `.ics` và email).
  - Quyết định sau review:
    - Notification có `dedupeKey @unique` (migration `notification_dedupe_key`): job chạy lại không tạo thông báo trùng. `markRead` dùng conditional update.
    - Job `generate-slots` hằng ngày quét no-show bị lỡ (lỗi không làm hỏng việc sinh slot). Nhắc 24h bị bỏ nếu đã vào khung 2h.
    - Huỷ hold chưa thanh toán không gửi thông báo; `appointment-cancelled` chỉ dành cho lịch `CONFIRMED` (Phase 6).
    - **Hoãn sang Phase 7:** nếu Redis lỗi ngay sau commit thì sự kiện `appointment-confirmed` mất (không email/nhắc lịch); cần outbox trong transaction. Hoàn tiền một phần lần 2 trên cùng payment sẽ bị dedupe thông báo.
  - **Phase 6 phải có check-in của bác sĩ**, vì từ giờ lịch `CONFIRMED` không check-in sẽ tự thành `NO_SHOW`.
- [x] Phase 6: Dashboard bác sĩ & admin (2026-12-11)
  - Bệnh nhân: `POST /appointments/:id/cancel` (hoàn 100% nếu còn ≥ `CANCEL_FULL_REFUND_HOURS`, mặc định 24h; gửi kèm `expectedRefundAmount`, lệch thì 409 `CANCELLATION_REFUND_CHANGED`), `POST /appointments/:id/review` (chỉ khi `COMPLETED`, một lần; tính lại `ratingAvg` dưới `FOR UPDATE` DoctorProfile), hồ sơ y tế `/records` (presigned PUT/GET, bucket private, HEAD kiểm tra loại và kích thước thật).
  - Bác sĩ: `GET /doctor/appointments?date=`, PATCH `check-in` (startAt −60' .. endAt +30'), `complete` (ghi chú), `no-show` (sau startAt); xem và đính kèm hồ sơ chỉ khi có lịch chung. Admin: CRUD chuyên khoa, bác sĩ (mời qua email, xoá mềm), khoá/mở user (tăng `tokenVersion` + revoke refresh), lịch hẹn (huỷ hộ, hoàn 100%, cả khi đã quá giờ), giao dịch (lọc "cần xử lý", hoàn tiền thủ công), thống kê (doanh thu theo ngày trả tiền, lịch theo ngày khám, giờ VN), nhật ký audit. Bull Board ở `/api/v1/admin/queues` bằng HTTP Basic (`BULL_BOARD_USER/PASSWORD`, ≥16 ký tự khi production).
  - Huỷ lịch `CONFIRMED` (bệnh nhân, admin, ngày nghỉ) đi qua một transaction trong `AppointmentCancellationService`: Payment → Appointment → khoá bác sĩ → Slot, đánh dấu `REFUND_PENDING` cùng commit; sau commit mới enqueue refund (reconcile thêm lại nếu mất). Slot giải phóng thành `AVAILABLE` chỉ khi còn khớp lịch mẫu, nếu không thì `BLOCKED`. Ngày nghỉ đè lên lịch `CONFIRMED` giờ được huỷ + hoàn 100% (sau regen và trong job hằng ngày).
  - Lưu trữ: S3 tương thích (R2 khi deploy, MinIO trong docker compose với `S3_FORCE_PATH_STYLE=true`); S3 client tạo lazy, thiếu credential thì 503 `STORAGE_UNAVAILABLE`. `MedicalRecord.fileKey` unique (migration `medical_record_file_key_unique`).
  - Quyết định sau review:
    - **Bỏ hoàn tiền một phần** ở admin: chỉ hoàn toàn bộ phần còn lại, vì Payment chưa lưu số tiền đã yêu cầu hoàn (job requeue sẽ hoàn thừa). Muốn có thì thêm `refundRequestedAmount` (đề xuất schema từ Phase 4).
    - Huỷ muộn không hoàn: payment giữ `SUCCEEDED` với `failureReason = CANCELLED_LATE_NO_REFUND`, không bị liệt kê "cần xử lý".
    - So sánh `paidAt` (timestamp không múi giờ) qua `AT TIME ZONE 'UTC'`; bác sĩ bị khoá không bật được "nhận lịch".
  - Chưa làm: lịch `CONFIRMED` lệch do đổi lịch mẫu/thời lượng chỉ ghi log; lịch `CHECKED_IN` trong ngày nghỉ mới được giữ nguyên; không rate limit cho huỷ lịch và Bull Board (Phase 7).
- [x] Phase 7: Hoàn thiện & triển khai (2026-12-11)
  - Bảo mật: rate limit toàn cục theo IP (`RATE_LIMIT_PER_MINUTE`, mặc định 100, guard chạy trước xác thực) và `@RateLimit` theo user (hold 10, huỷ 10, đánh giá 5, URL tải hồ sơ 20, admin hoàn tiền 10 mỗi phút); `@SkipRateLimit` chỉ cho IPN/webhook và `/health`. Guard fail-open thật (`consumeOrSkip` bỏ qua sau 250ms nếu Redis treo). Bull Board: đủ 10 lần sai/phút/IP thì từ chối cả mật khẩu đúng.
  - Log `nestjs-pino` (`LOG_LEVEL`, mặc định info, silent khi test): chỉ method + đường dẫn không query + IP client + status, không header/body; redact thêm token/mật khẩu/chữ ký.
  - Thay outbox bằng job `repair-events` (queue `notification`, mỗi 10 phút): lịch xác nhận/huỷ trong 24h mà bệnh nhân chưa có thông báo thì publish lại (idempotent nhờ jobId + dedupeKey). Outbox thật vẫn là hướng mở rộng.
  - `pnpm audit --prod --audit-level high` trong CI; nodemailer lên 10.x; vá dependency gián tiếp bằng `overrides` trong `pnpm-workspace.yaml` (bỏ khi gói cha đã vá).
  - Playwright (`apps/web/e2e`): đặt lịch + thanh toán VNPay (chặn trang VNPay, tự ký IPN bằng merchant giả) và realtime 2 trình duyệt < 1s. Tự chạy API :4100 + web build riêng `.next-e2e` :3100; job `e2e` trong CI. Build web trước khi chạy local (xem README).
  - Triển khai: `docker-compose.prod.yml` + `docker/Caddyfile` (một domain, chỉ Caddy mở 80/443, service `migrate` chạy trước API/worker), `.env.prod.example`, `docs/DEPLOY.md`. README và CHANGELOG (docs-seed).
  - Quyết định sau review:
    - **Chỉ hỗ trợ triển khai VPS.** Vercel + Railway để API nhận request qua 2 đường có số proxy khác nhau, `TRUST_PROXY` không đúng cho cả hai (giả IP vượt rate limit login). Hướng sửa ghi trong DEPLOY.md.
    - Seed production chỉ qua SSH tunnel; mật khẩu Postgres dạng hex.
  - Chưa làm (cần người dùng): deploy thật lên VPS + domain, GIF demo cho README, đối chiếu tài liệu MoMo trước khi bật MoMo thật. Socket.IO chưa có rate limit; job `repair-events` chưa retry job sự kiện đã fail hết lượt.
- [ ] Sau Phase 7: hoàn thiện cho demo local (chưa có VPS). **Kế hoạch và bảng theo dõi ở [`docs/NEXT_STEPS.md`](docs/NEXT_STEPS.md)**: mỗi session chọn một nhóm việc ở mục 4 của file đó.
  - Session 1: README có hướng dẫn pnpm cho Windows; pnpm 10.15.0 đã ở PATH, `pnpm lint/typecheck/test/dev` chạy qua Turbo; `apps/api/.env.example` mặc định trỏ MinIO local, R2 để trong comment.
  - `minio/minio` và `minio/mc` không còn trên Docker Hub: compose dùng `pgsty/minio` + `pgsty/mc`. CORS mặc định đủ cho upload từ `localhost:3000`.
  - Session 2 (P0-2): cổng DEMO offline (`PaymentProvider.DEMO`, migration `payment_provider_demo`, `PAYMENT_DEMO_ENABLED/SECRET`, bị cấm ở production). `POST /payments/demo/simulate` ký callback rồi đi qua đường IPN chung; trang `/demo-gateway`. Xem SYSTEM_DESIGN 8.7.
  - E2E `notification-queue` fail nếu đang có `pnpm dev` chạy (worker của dev lấy job email trước): tắt dev server trước khi chạy `test:e2e`.
  - Session 3 (P1-1..P1-3): trang tài khoản chung cho 3 vai trò (`features/account`), `GET/PUT /users/me/patient-profile` (audit, `""` = xoá), avatar qua bucket MinIO/R2 công khai (`/users/me/avatar*`, `S3_AVATAR_BUCKET`, `S3_AVATAR_PUBLIC_URL`); bỏ hẳn `CLOUDINARY_*`. Đổi mật khẩu xong FE tự đăng nhập lại.
  - `pnpm typecheck` không còn build web (bỏ `apps/web/turbo.json`): typecheck của web là `next typegen && tsc --noEmit`, nên chạy được khi `next dev` đang chạy mà không làm hỏng `.next`. CI vẫn build ở bước riêng.
  - Preview riêng khi `pnpm dev` của session khác đang giữ :3000: cấu hình `web-preview` trong `.claude/launch.json` (Next :3200, `.next-preview`, dùng API :4000; refresh bị chặn vì Origin khác `APP_URL` nên đừng F5).
  - Session 4 (P1-4, P1-5, P2-5, P2-6): trang chủ Server Component (ô tìm kiếm GET `/doctors?q=`, lưới chuyên khoa, 6 bác sĩ nổi bật; API lỗi thì ẩn mục) + `SiteHeader` dùng chung cho trang chủ, nhóm `(public)` và 404. `useLiveNotifications` invalidate thêm danh sách lịch hẹn (bác sĩ và bệnh nhân) khi thông báo có `appointmentId` và khi socket kết nối lại. `not-found`/`error`/`global-error` + `loading` cho `/doctors`, `/doctors/[id]`, `/admin`.
  - Trang `/me/appointments/[id]`: `GET /appointments/:id` trả thêm `payment` (contract `appointmentDetailSchema`), tải `.ics` phía client cùng UID với email. Email, thông báo và danh sách lịch hẹn trỏ về trang này (lịch `PENDING_PAYMENT` vẫn về checkout).
  - Session 5 (P1-6, P1-7): `pnpm --filter api seed:demo` tạo ~60 lịch 30 ngày qua/7 ngày tới (đánh giá, hoàn tiền, thông báo), nhận biết qua mã `MB0…`. Sự cố thanh toán (`[ADMIN ACTION REQUIRED]`) giờ thành thông báo cho mọi admin qua `AdminAlertsService`; lọc "cần xử lý" gồm cả hoàn tiền ngoài hệ thống (`REFUNDED` không có `failureReason`), nên mọi luồng hoàn tiền nội bộ phải ghi `failureReason`.
  - Session 6 (P2-1, P2-2, P2-3, P2-7): đổi lịch tuần/thời lượng (bác sĩ hoặc admin) mà làm lệch lịch `CONFIRMED` chưa bắt đầu thì 409 `SCHEDULE_CONFLICTS_APPOINTMENTS` kèm danh sách, kiểm tra dưới `lockDoctorSlots` (nay ở `booking-locks.ts`). `repair-events` retry job failed / publish lại job completed, tối đa 3 lần mỗi sự kiện. Socket.IO: 60 handshake/phút/IP/namespace + 60 subscribe/phút/socket, FE tự kết nối lại sau 429. Sửa `retryAfterSeconds` của rate limiter (trước luôn = 1).
  - Session 7 (P1-8, P1-9, P3-5, P3-9): `docker compose --profile full up -d --build` chạy trọn bộ (migrate → seed + seed:demo → api/worker → web), chế độ demo local (`NODE_ENV=development`, cổng DEMO bật), dùng chung volume Postgres với dev. Biến mới `S3_PUBLIC_ENDPOINT` (client S3 thứ hai chỉ để ký presigned URL). README có kịch bản demo 5 phút; DEPLOY.md ghi "chưa triển khai thật"; SYSTEM_DESIGN 11, 12, 13.1, 17, 18 đã đồng bộ với code. Còn lại: người dùng quay GIF.
  - **API e2e chạy trên `medibook_test` + Redis DB 1** (`test/e2e-env.js`, từ chối trỏ vào DB dev). Lần đầu và sau mỗi migration: `pnpm --filter api test:e2e:prepare`. Playwright vẫn dùng DB dev.
