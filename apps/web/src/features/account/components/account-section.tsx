import type { ReactNode } from 'react';

export function AccountSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = title.toLowerCase().replace(/\s+/g, '-');
  return (
    <section
      aria-labelledby={id}
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
    >
      <div>
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {description ? <p className="mt-1 text-sm text-slate-600">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** Polite confirmation under a form; screen readers announce it. */
export function SavedNotice({ message }: { message: string | null }) {
  return (
    <p role="status" className="min-h-5 text-sm text-emerald-700">
      {message}
    </p>
  );
}
