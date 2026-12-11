export function Rating({ avg, count }: { avg: number; count: number }) {
  if (count === 0) return <p className="text-sm text-slate-500">Chưa có đánh giá</p>;
  return (
    <p className="text-sm text-slate-700">
      <span aria-hidden className="text-amber-500">
        ★
      </span>{' '}
      <span className="sr-only">Điểm đánh giá </span>
      <span className="font-medium">{avg.toFixed(1)}</span>
      <span className="text-slate-500"> ({count} đánh giá)</span>
    </p>
  );
}
