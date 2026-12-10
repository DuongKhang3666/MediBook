# Hướng dẫn: DevOps

Đọc file này khi làm monorepo tooling, Docker, CI/CD hoặc deploy.

Mục thiết kế liên quan trong `docs/SYSTEM_DESIGN.md`: 4 (cấu trúc repo), 17 (DevOps), 18 (biến môi trường).

## Phạm vi
- Root: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `.npmrc`, `.gitignore`, `.dockerignore`, `.editorconfig`, `.env.example`
- `packages/{tsconfig,eslint-config}/**`
- `docker/**`, `docker-compose.yml`, `docker-compose.prod.yml`
- `.github/**` (workflows, dependabot)

## Quy ước
- Dùng Node LTS; pin version qua `packageManager` và `.nvmrc`. CI chạy `pnpm install --frozen-lockfile`.
- Dockerfile multi-stage với `turbo prune --docker`, chạy bằng user non-root, có `HEALTHCHECK`.
- Redis chạy với `--maxmemory-policy noeviction --appendonly yes`.
- `prisma migrate deploy` chạy ở bước release hoặc pre-deploy, **không** chạy trong `CMD` của mọi instance.
- CI cache pnpm store và Turborepo. Các job: lint, typecheck, test, integration (services postgres + redis), build. E2E chỉ chạy trên `main`.
- Không đưa secret vào repo hay log. Workflow dùng `secrets.*`, quyền `GITHUB_TOKEN` ở mức tối thiểu (`permissions:`).
- Biến môi trường mới phải thêm vào cả `.env.example` **và** schema validate env.
- Môi trường dev phải chạy được trên Windows (Docker Desktop); script viết cross-platform, tránh bash-only.

## Xong khi
- Clone mới, chạy `pnpm install && docker compose up -d && pnpm dev` là lên được.
- CI xanh trên một PR mẫu.
