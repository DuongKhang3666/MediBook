import Link from 'next/link';

const features = [
  {
    title: 'Giữ chỗ realtime',
    body: 'Khung giờ bạn chọn được giữ riêng trong 10 phút, người khác thấy ngay.',
  },
  {
    title: 'Thanh toán trực tuyến',
    body: 'VNPay, MoMo hoặc thẻ quốc tế. Lịch chỉ xác nhận khi thanh toán thành công.',
  },
  {
    title: 'Nhắc lịch tự động',
    body: 'Nhận email và thông báo trước giờ khám, không lo quên lịch.',
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-12 px-6 py-16">
      <section className="space-y-6">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand-600">MediBook</p>
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">
          Đặt lịch khám nhanh,
          <br />
          không lo trùng giờ.
        </h1>
        <p className="max-w-xl text-lg text-slate-600">
          Chọn bác sĩ, giữ khung giờ và thanh toán trong vài phút.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/doctors"
            className="inline-flex rounded-lg bg-brand-600 px-5 py-3 font-medium text-white transition hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          >
            Tìm bác sĩ
          </Link>
          <Link
            href="/login"
            className="inline-flex rounded-lg border border-slate-300 bg-white px-5 py-3 font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Đăng nhập
          </Link>
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-3">
        {features.map((f) => (
          <div key={f.title} className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">{f.title}</h2>
            <p className="mt-2 text-sm text-slate-600">{f.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
