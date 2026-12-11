# Triển khai MediBook

> **Chưa triển khai thật.** Dự án hiện chỉ chạy local (xem README). Tài liệu này để dành khi có VPS; các file đi kèm (`docker-compose.prod.yml`, `docker/Caddyfile`, `.env.prod.example`) được giữ nguyên nhưng chưa chạy thử trên máy chủ thật.

Tài liệu này bổ sung cho mục 17 của [SYSTEM_DESIGN](SYSTEM_DESIGN.md). **Hiện chỉ Cách 1 được hỗ trợ.** Cách 2 còn một vấn đề bảo mật chưa xử lý, xem phần cuối của Cách 2.

| Cách | Thành phần | Ưu điểm | Lưu ý |
|---|---|---|---|
| **1. Một VPS** (Docker Compose + Caddy) | Web, API, worker, Postgres, Redis trên cùng một máy | Một domain nên cookie và WebSocket không gặp vấn đề khác site; máy không "ngủ", nên job trễ (hết hạn giữ chỗ, nhắc lịch) chạy đúng giờ | Tự lo backup Postgres |
| **2. Vercel + Railway** (chưa hỗ trợ) | Web trên Vercel; API, worker, Postgres, Redis trên Railway | Có preview deploy cho mỗi PR | API nhận request theo hai đường có số proxy khác nhau, nên rate limit theo IP không đúng (xem dưới) |

## Cách 1: một VPS

Yêu cầu: VPS Linux có Docker (khoảng 2 GB RAM trở lên) và một domain có bản ghi A/AAAA trỏ về VPS, mở cổng 80 và 443.

```bash
git clone https://github.com/DuongKhang3666/MediBook.git && cd MediBook
cp .env.prod.example .env.prod      # điền DOMAIN, POSTGRES_PASSWORD, JWT_ACCESS_SECRET, ...
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Khi khởi động, các service chạy theo thứ tự sau:

1. `postgres` và `redis` (Redis đặt `noeviction` và bật AOF, theo yêu cầu của BullMQ).
2. `migrate` chạy `prisma migrate deploy` một lần rồi thoát.
3. `api` và `worker` chỉ khởi động sau khi `migrate` thành công. `api` đặt `RUN_WORKER_IN_API=false` vì đã có `worker` riêng.
4. `caddy` lấy chứng chỉ TLS và định tuyến `/api/*` cùng `/socket.io/*` vào API, các đường dẫn còn lại vào Next.js. Mọi thứ nằm trên một origin.

Khi đọc IP client, API chỉ tin đúng một proxy là Caddy (`TRUST_PROXY=1`, compose đã đặt sẵn). Nếu đặt thêm CDN phía trước, hãy tăng giá trị này lên đúng số proxy.

Cập nhật phiên bản: `git pull`, rồi chạy lại lệnh `up -d --build`. Migration mới được áp tự động qua service `migrate`.

## Cách 2: Vercel + Railway

1. **Railway:**
   - Tạo Postgres và Redis.
   - Tạo hai service từ `docker/Dockerfile.api`:
     - `api`: start command mặc định, pre-deploy command `./node_modules/.bin/prisma migrate deploy`.
     - `worker`: start command `node dist/worker.js`.
   - Đặt biến theo `apps/api/.env.example`, với `NODE_ENV=production` và `RUN_WORKER_IN_API=false`.
   - `TRUST_PROXY`: xem cảnh báo bên dưới.
2. **Vercel:**
   - Root Directory là `apps/web`.
   - `API_INTERNAL_URL` là URL public của service `api` trên Railway.
   - `NEXT_PUBLIC_SOCKET_URL` cũng là URL đó, vì socket nối thẳng vào API.
3. Đặt `APP_URL` của API bằng domain Vercel. CORS và Socket.IO chỉ nhận origin này.

Request REST đi qua rewrite `/api/v1` của Next, nên refresh cookie vẫn là cookie first-party (mục 10.2).

> **Chưa an toàn, đừng dùng cho bản public.** Với cách này, API nhận request theo hai đường có số proxy khác nhau:
> - REST qua Vercel: client → Vercel → Railway, tức 2 proxy.
> - Socket.IO và request gọi thẳng URL Railway: client → Railway, tức 1 proxy. URL này lộ ra trong `NEXT_PUBLIC_SOCKET_URL`.
>
> Một giá trị `TRUST_PROXY` cố định không đúng được cho cả hai đường:
> - Đặt `2`: kẻ tấn công gọi thẳng Railway kèm `X-Forwarded-For` giả là vượt được rate limit đăng nhập.
> - Đặt `1`: mọi request qua Vercel bị gộp chung vào IP của Vercel.
>
> Hướng sửa (chưa làm):
> - Đặt API sau đúng một proxy, ví dụ `api.<domain>` cùng site với `app.<domain>` như phương án ở mục 10.2.
> - Hoặc cho Next gắn header IP client có chữ ký HMAC, và API chỉ tin IP đó khi chữ ký hợp lệ.

## Tài khoản demo

Seed tạo 1 admin, 12 bác sĩ và 5 bệnh nhân. Tất cả dùng chung mật khẩu `SEED_DEMO_PASSWORD`.

| Vai trò | Email |
|---|---|
| Admin | `admin@medibook.local` |
| Bác sĩ | `doctor1@medibook.local` … `doctor12@medibook.local` |
| Bệnh nhân | `patient1@medibook.local` … `patient5@medibook.local` |

Image production không có `tsx`, nên seed được chạy một lần từ máy có mã nguồn, trỏ thẳng vào DB production:

```bash
DATABASE_URL=postgresql://... SEED_DEMO_PASSWORD='<mật khẩu demo>' pnpm --filter api exec prisma db seed
```

Với cách 1, **không bao giờ mở cổng Postgres ra Internet**. Hãy đi qua SSH tunnel tới IP nội bộ của container Postgres (`docker inspect` để lấy IP):

```bash
ssh -L 15432:<ip-container-postgres>:5432 user@vps
DATABASE_URL=postgresql://medibook:<mật khẩu>@localhost:15432/medibook SEED_DEMO_PASSWORD='...' pnpm --filter api exec prisma db seed
```

Slot được sinh tự động khi worker khởi động và lúc 00:10 mỗi ngày.

## Thanh toán khi demo

- Chỉ dùng thông tin **sandbox/test**: VNPay sandbox, MoMo test, Stripe test mode.
- URL IPN: `https://<domain>/api/v1/payments/vnpay/ipn`. MoMo dùng URL trong `MOMO_IPN_URL`.
- Webhook Stripe: `https://<domain>/api/v1/payments/stripe/webhook`.
- Trước khi bật MoMo, cần đối chiếu thứ tự trường ký với tài liệu MoMo (xem mục 8.3).

## Kiểm tra sau khi deploy

- `GET https://<domain>/api/v1/health` trả `200` (cả DB và Redis).
- Đăng nhập bằng tài khoản demo của 3 vai trò.
- Mở hai trình duyệt cùng một bác sĩ. Bên A giữ chỗ, bên B phải thấy slot chuyển xám.
- Bull Board ở `https://<domain>/api/v1/admin/queues` (HTTP Basic, chỉ bật khi có `BULL_BOARD_PASSWORD`).
