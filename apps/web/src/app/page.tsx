import Link from 'next/link';
import { SiteHeader } from '@/features/auth/components/site-header';
import { DoctorCard } from '@/features/catalog/components/doctor-card';
import { fetchFeaturedDoctors, fetchSpecialtiesForPage } from '@/features/catalog/server';

/** Specialties and ratings change rarely; the doctor list cache is 60s on the API anyway. */
export const revalidate = 300;

const FEATURED_DOCTORS = 6;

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

export default async function HomePage() {
  const [specialties, doctors] = await Promise.all([
    fetchSpecialtiesForPage(),
    fetchFeaturedDoctors(FEATURED_DOCTORS),
  ]);

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-5xl space-y-14 px-4 py-12 sm:px-6 sm:py-16">
        <section className="space-y-6">
          <h1 className="text-4xl font-bold leading-tight sm:text-5xl">
            Đặt lịch khám nhanh,
            <br />
            không lo trùng giờ.
          </h1>
          <p className="max-w-xl text-lg text-slate-600">
            Chọn bác sĩ, giữ khung giờ và thanh toán trong vài phút.
          </p>
          {/* A plain GET form: works before hydration and lands on /doctors?q=… */}
          <form
            action="/doctors"
            role="search"
            className="flex max-w-xl flex-col gap-2 sm:flex-row"
          >
            <label htmlFor="home-search" className="sr-only">
              Tìm bác sĩ theo tên
            </label>
            <input
              id="home-search"
              name="q"
              type="search"
              maxLength={100}
              placeholder="Nhập tên bác sĩ…"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-4 py-3 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            />
            <button
              type="submit"
              className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white transition hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            >
              Tìm bác sĩ
            </button>
          </form>
        </section>

        {specialties.length > 0 ? (
          <section aria-labelledby="specialties-heading" className="space-y-4">
            <h2 id="specialties-heading" className="text-xl font-semibold">
              Chuyên khoa
            </h2>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {specialties.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/doctors?specialty=${encodeURIComponent(s.slug)}`}
                    className="block h-full rounded-xl border border-slate-200 bg-white p-4 transition hover:border-brand-300 hover:shadow-sm"
                  >
                    <span className="font-medium text-slate-900">{s.name}</span>
                    {s.description ? (
                      <span className="mt-1 line-clamp-2 block text-xs text-slate-500">
                        {s.description}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {doctors.length > 0 ? (
          <section aria-labelledby="doctors-heading" className="space-y-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="doctors-heading" className="text-xl font-semibold">
                Bác sĩ nổi bật
              </h2>
              <Link href="/doctors" className="text-sm font-medium text-brand-600 hover:underline">
                Xem tất cả
              </Link>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {doctors.map((d) => (
                <DoctorCard key={d.id} doctor={d} />
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label="Điểm nổi bật" className="grid gap-4 sm:grid-cols-3">
          {features.map((f) => (
            <div key={f.title} className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-2 text-sm text-slate-600">{f.body}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
