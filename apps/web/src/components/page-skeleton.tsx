/** Route-level loading placeholder (loading.tsx): a title bar and a few content blocks. */
export function PageSkeleton({ blocks = 3 }: { blocks?: number }) {
  return (
    <div role="status" aria-label="Đang tải" className="space-y-6">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-200" />
      {Array.from({ length: blocks }, (_, i) => (
        <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-100" />
      ))}
      <span className="sr-only">Đang tải…</span>
    </div>
  );
}
