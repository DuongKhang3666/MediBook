import Link from 'next/link';
import type { ReactNode } from 'react';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="font-bold text-brand-600">
            MediBook
          </Link>
          <nav aria-label="Điều hướng" className="flex gap-4 text-sm">
            <Link href="/doctors" className="text-slate-700 hover:text-brand-600">
              Bác sĩ
            </Link>
            <Link href="/login" className="text-slate-700 hover:text-brand-600">
              Đăng nhập
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
