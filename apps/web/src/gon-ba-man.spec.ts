import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CTV_TABS } from '@tubutree/app-core/ctv-dashboard';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('Cẩm nang, Thanh toán, Cộng tác viên cùng kiểu', () => {
  it('Cẩm nang ở máy tính: chip chủ đề xuống dòng, không bị cắt ở mép', () => {
    const src = read('components/articles/topic-pills.tsx');
    expect(src).toContain('lg:flex-wrap');
    expect(src).toContain('lg:overflow-visible');
  });

  it('Thanh toán: nút "Sửa" cùng màu chữ với "Đổi", ô biểu tượng không màu cam', () => {
    const address = read('components/checkout/address-picker.tsx');
    expect(address.split('aria-label={`Sửa địa chỉ')[1]?.split('</button>')[0]).toContain('text-[color:var(--color-text-brand)]');
    expect(read('components/referral-code-box.tsx').split('function Tile()')[1]?.split('function CodeChip')[0]).not.toContain('promo');
    expect(read('components/coupon-box.tsx')).not.toContain('rounded-control bg-promo-bg');
  });

  it('Cộng tác viên: không tab nào trùng tên ô "Chia sẻ"; trang khách không còn khối 3 bước', () => {
    expect(CTV_TABS.map((t) => t.label)).toEqual(['Tổng quan', 'Hoa hồng', 'Giới thiệu', 'Xếp hạng']);
    expect(read('components/affiliate/ctv-guest-landing.tsx')).not.toContain('3 bước');
  });
});
