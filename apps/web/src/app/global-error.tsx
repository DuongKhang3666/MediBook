'use client';

import './globals.css';

/** Last-resort boundary: replaces the root layout itself, so it renders its own <html>. */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi">
      <body className="font-sans">
        <main
          role="alert"
          className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-20 text-center"
        >
          <h1 className="text-2xl font-bold">MediBook đang gặp sự cố</h1>
          <p className="text-slate-600">Ứng dụng không tải được. Bạn thử lại sau ít phút nhé.</p>
          {error.digest ? (
            <p className="text-xs text-slate-400">
              Mã lỗi: <span className="font-mono">{error.digest}</span>
            </p>
          ) : null}
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            Thử lại
          </button>
        </main>
      </body>
    </html>
  );
}
