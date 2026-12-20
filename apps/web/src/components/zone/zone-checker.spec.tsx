// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ZoneCheckerView, type ZoneCheckerViewProps } from './zone-checker';

vi.mock('@/lib/client-api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/geo-client', () => ({ getCommunes: vi.fn() }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({}) }));

const WARDS = [
  { code: '84_VN129001', name: 'Phường Bến Thành' },
  { code: '84_VN129102', name: 'Phường Vũng Tàu' },
];
const WAREHOUSES = [
  { name: 'Kho Tubu Thủ Đức', provinceName: 'Thành phố Hồ Chí Minh', openingHours: {} },
  { name: 'Kho Hà Nội', provinceName: 'Hà Nội', openingHours: {} },
];
const noop = () => undefined;
const view = (p: Partial<ZoneCheckerViewProps>) =>
  renderToStaticMarkup(
    <ZoneCheckerView wards={WARDS} warehouses={WAREHOUSES} query="" picked={null} now={new Date('2026-12-18T10:00:00+07:00')} onQuery={noop} onPick={noop} {...p} />,
  );

describe('ZoneCheckerView', () => {
  it('chưa gõ: chỉ có ô nhập, chưa có gợi ý hay kết quả', () => {
    const html = view({});
    expect(html).toContain('Phường/xã nhận hàng');
    expect(html).not.toContain('zone-checker-suggestions');
    expect(html).not.toContain('zone-checker-result');
  });

  it('gõ chữ không dấu: gợi ý phường khớp', () => {
    const html = view({ query: 'ben thanh' });
    expect(html).toContain('zone-checker-suggestions');
    expect(html).toContain('Phường Bến Thành');
    expect(html).not.toContain('Phường Vũng Tàu');
  });

  it('gõ chữ không khớp: báo không thấy phường', () => {
    expect(view({ query: 'zzz' })).toContain('Không thấy phường nào');
  });

  it('phường giao được, trước giờ chốt: Thực phẩm ngày mai, Hoa hoả tốc, điểm Refill cùng thành phố', () => {
    const html = view({ query: 'Phường Bến Thành', picked: WARDS[0]! });
    expect(html).toContain('giao ngày mai (19/12)');
    expect(html).toContain('Hoa tươi: hoả tốc từ 2 giờ');
    expect(html).toContain('Còn nhận đơn hoả tốc hôm nay (giao 08:00–20:00)');
    expect(html).not.toContain('2–4 giờ');
    expect(html).toContain('Kho Tubu Thủ Đức');
    expect(html).not.toContain('Kho Hà Nội');
  });

  it('sau giờ chốt: Thực phẩm giao ngày kia; ngoài giờ: hoa chọn ngày', () => {
    const html = view({ picked: WARDS[0]!, now: new Date('2026-12-18T21:30:00+07:00') });
    expect(html).toContain('giao ngày kia (20/12)');
    expect(html).toContain('Ngoài giờ hoả tốc');
    expect(html).toContain('Hoa tươi: chọn giờ giao');
    expect(html).not.toContain('hoả tốc từ 2 giờ');
  });

  it('không có điểm Refill cùng thành phố: nói thật, không chỉ điểm xa', () => {
    const html = view({ picked: WARDS[0]!, warehouses: [WAREHOUSES[1]!] });
    expect(html).toContain('Chưa có điểm Refill ở thành phố này');
    expect(html).not.toContain('Kho Hà Nội');
  });

  it('phường thuộc 66 phường loại: báo chưa giao, không hứa lịch giao, không gợi ý Refill', () => {
    const html = view({ picked: WARDS[1]! });
    expect(html).toContain('Chưa giao tới đây');
    expect(html).toContain('Gia dụng vẫn giao toàn quốc');
    expect(html).not.toContain('giao ngày mai');
    expect(html).not.toContain('zone-checker-refill');
  });

  it('đang tải và lỗi tải: khoá ô nhập, lỗi có role alert', () => {
    expect(view({ loading: true })).toContain('Đang tải danh sách phường');
    const failed = view({ failed: true });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('disabled');
  });
});
