import Link from 'next/link';
import { HeaderAuthActions } from './header-auth-actions';

/** Header of the home page and the public pages; only the right-hand side depends on the session. */
export function SiteHeader() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center gap-x-6 px-4 py-3 sm:px-6">
        <Link href="/" className="font-bold text-brand-600">
          MediBook
        </Link>
        <nav aria-label="Điều hướng" className="flex gap-4 text-sm">
          <Link href="/doctors" className="text-slate-700 hover:text-brand-600">
            Bác sĩ
          </Link>
        </nav>
        <div className="ml-auto">
          <HeaderAuthActions />
        </div>
      </div>
    </header>
  );
}
