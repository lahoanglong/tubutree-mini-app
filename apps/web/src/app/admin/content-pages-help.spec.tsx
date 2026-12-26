// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import EcoFactsAdminPage from './su-that-xanh/page';
import SearchTermsAdminPage from './tu-khoa-tim/page';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
vi.mock('@/components/admin/eco-facts-card', () => ({ EcoFactsCard: () => <div data-testid="card" /> }));
vi.mock('@/components/admin/search-terms-card', () => ({ SearchTermsCard: () => <div data-testid="card" /> }));

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
});

const PAGES = [
  { name: 'Sự thật xanh', Page: EcoFactsAdminPage, says: ['Chỉ dòng đã duyệt mới hiện cho khách', 'Nhãn xanh có nguồn', 'Hộ chiếu Xanh', 'Không ghi số khi chưa có nguồn'] },
  { name: 'Từ khoá tìm kiếm', Page: SearchTermsAdminPage, says: ['Ô tìm chịu gõ sai', 'Tìm phổ biến', 'tối đa 5 phút', '1 giờ'] },
];

describe.each(PAGES)('trang $name: hướng dẫn nằm sau nút "?"', ({ Page, says }) => {
  it('màn không còn đoạn giải thích; bấm "?" thì có đủ ý cũ, gọi công tắc theo nhãn ở Cấu hình chứ không theo tên kỹ thuật', async () => {
    mounted = render(<Page />);
    const c = mounted.container;
    expect(c.querySelector('[data-testid="card"]')).not.toBeNull();
    expect(c.querySelector('main > p')).toBeNull();
    click(c.querySelector('button[aria-label="Hướng dẫn"]'));
    await flush(2);
    const help = document.querySelector('[role="dialog"]')!.textContent ?? '';
    for (const s of says) expect(help).toContain(s);
    expect(help).not.toMatch(/_enabled|catalog\.|eco\./);
  });

  it('nhân viên và khách chưa đăng nhập vẫn bị chặn như trước', () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mounted = render(<Page />);
    expect(mounted.container.querySelector('[data-testid="card"]')).toBeNull();
    expect(mounted.container.textContent).toContain('Chỉ quản trị viên');
    mounted.unmount();
    auth.value = { user: null, status: 'unauthenticated', initialized: true };
    mounted = render(<Page />);
    expect(mounted.container.querySelector('[data-testid="card"]')).toBeNull();
    expect(mounted.container.textContent).toContain('Cần đăng nhập tài khoản quản trị.');
  });
});
