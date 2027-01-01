import type { Metadata } from 'next';
import { ZoneChecker } from '@/components/zone/zone-checker';
import { PAGE_NARROW } from '@/lib/page-frame';
import { ui } from '@/lib/guest-ui';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: 'Kiểm tra giao hàng TP.HCM',
    description: (await serverOrderingPaused()) ? 'Gõ phường của bạn để biết điểm Refill gần nhất.' : 'Gõ phường của bạn để biết Thực phẩm giao ngày mai, Hoa giao hoả tốc và điểm Refill gần nhất.',
    alternates: { canonical: '/kiem-tra-giao-hang' },
  };
}

export default function ZoneCheckerPage() {
  return (
    <main className={`${PAGE_NARROW} flex flex-col gap-4 py-6`}>
      <h1 className={ui.pageTitle}>Kiểm tra giao hàng TP.HCM</h1>
      <p className="text-sm text-stone-700">Nhập phường để xem Thực phẩm, Hoa tươi có giao tới bạn không, và điểm Refill gần nhất.</p>
      <ZoneChecker />
    </main>
  );
}
