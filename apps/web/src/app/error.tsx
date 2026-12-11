'use client';

import Link from 'next/link';
import { useEffect } from 'react';

/** Route error boundary: keeps the root layout (providers, session) and offers a retry. */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      role="alert"
      className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-20 text-center"
    >
      <h1 className="text-2xl font-bold">Đã có lỗi xảy ra</h1>
      <p className="text-slate-600">
        Trang này tạm thời không hiển thị được. Bạn thử lại sau ít phút nhé.
      </p>
      {error.digest ? (
        <p className="text-xs text-slate-400">
          Mã lỗi: <span className="font-mono">{error.digest}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
        >
          Thử lại
        </button>
        <Link
          href="/"
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
        >
          Về trang chủ
        </Link>
      </div>
    </main>
  );
}
