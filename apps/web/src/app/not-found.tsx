import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteHeader } from '@/features/auth/components/site-header';

export const metadata: Metadata = { title: 'Không tìm thấy trang' };

export default function NotFound() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-20 text-center">
        <p className="text-sm font-semibold text-brand-600">404</p>
        <h1 className="text-2xl font-bold">Không tìm thấy trang</h1>
        <p className="text-slate-600">
          Trang bạn tìm không tồn tại hoặc đã được chuyển đi. Kiểm tra lại đường dẫn nhé.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link
            href="/"
            className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            Về trang chủ
          </Link>
          <Link
            href="/doctors"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
          >
            Tìm bác sĩ
          </Link>
        </div>
      </main>
    </div>
  );
}
