import path from 'node:path';
import type { NextConfig } from 'next';

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  // Standalone output is only needed for the Docker image (symlinks fail on Windows without dev mode).
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  // Playwright builds into its own folder so it never clobbers the `next dev` cache.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  transpilePackages: ['@medibook/shared'],
  // Same-origin API calls so the refresh-token cookie stays first-party (SYSTEM_DESIGN 10.2).
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiInternalUrl}/api/v1/:path*` }];
  },
};

export default nextConfig;
