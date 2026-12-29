// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ComponentType } from 'react';
import { choBanSua } from '@/test-utils/cho-ban-sua';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { staffTabs, TABS } from './admin-tabs';
import { CATALOG_DIFF_TAB } from './doi-soat-kho/catalog-diff-api';
import AdminPage from './page';

/**
 * Cổng quyền: người không đủ quyền mở link của BẤT KỲ mục quản trị nào phải đọc được câu nói thiếu quyền, không bị chuyển đi im lặng và không gặp
 * màn trống. Mục mới tự vào danh sách qua `TABS`; trang riêng mới chưa khai ở `PAGES` thì ca cuối đỏ.
 */
const NOTICE_FIX = 'fix/tubu-admin-gop-y-nguoi-thu-29-12';
const NO_NOTICE = /^expected '' to contain /;

const auth = vi.hoisted(() => ({ role: 'STAFF' }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'nv-1', role: auth.role }, status: 'authenticated', initialized: true }),
  useViewerRole: () => auth.role,
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
}));

let mounted: Rendered[] = [];
beforeEach(() => {
  auth.role = 'STAFF';
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

async function open(Page: ComponentType, url: string, staffPermissions: string[]): Promise<HTMLElement> {
  window.history.replaceState(null, '', url);
  vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/ops/access': { body: { role: auth.role, staffPermissions } } }).fn));
  const r = render(<Page />);
  mounted.push(r);
  await flush(8);
  return r.container;
}

const GROUPS = [[], ['CSKH'], ['KHO'], ['MARKETING'], ['KE_TOAN']];
/** Mỗi mục thử bằng một nhóm không mở được nó, xoay vòng để cả năm nhóm đều được dùng. */
const DENIED = TABS.map((t, i) => {
  const without = GROUPS.filter((g) => !staffTabs(g).has(t.k));
  return { tab: t.k, label: t.label, perms: without[i % without.length] ?? null };
});

const notices = (c: HTMLElement) => [...c.querySelectorAll('[role="status"], [role="alert"]')].map((el) => el.textContent ?? '').filter((t) => /(?:chưa|không) có quyền/i.test(t));

describe('mục của /admin: mở link khi thiếu quyền', () => {
  it.each(DENIED.filter((d) => d.perms !== null))('?tab=$tab ($label), nhóm $perms', async ({ tab, label, perms }) => {
    const c = await open(AdminPage, `/admin?tab=${tab}`, perms!);
    expect(c.querySelector('nav[aria-label="Mục quản trị"]'), 'trang quản trị đã dựng').not.toBeNull();
    await choBanSua(NOTICE_FIX, NO_NOTICE, () => expect(notices(c).join(' ')).toContain(label));
  });

  it('mục ai cũng mở được chỉ có Đổi rác', () => {
    expect(DENIED.filter((d) => d.perms === null).map((d) => d.tab)).toEqual(['waste']);
  });
});

/** `role`/`perms`: người thiếu quyền gần nhất của trang. */
const PAGES: { dir: string; role: string; perms: string[]; load: () => Promise<{ default: ComponentType }> }[] = [
  { dir: 'cam-nang', role: 'STAFF', perms: ['CSKH', 'KHO', 'KE_TOAN'], load: () => import('./cam-nang/page') },
  { dir: 'doi-soat-kho', role: 'STAFF', perms: ['CSKH', 'MARKETING', 'KE_TOAN'], load: () => import('./doi-soat-kho/page') },
  { dir: 'dong-goi', role: 'STAFF', perms: ['CSKH', 'MARKETING', 'KE_TOAN'], load: () => import('./dong-goi/page') },
  { dir: 'gio-g', role: 'STAFF', perms: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./gio-g/page') },
  { dir: 'goi-mua-lai', role: 'STAFF', perms: ['KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./goi-mua-lai/page') },
  { dir: 'link-ban-hang', role: 'STAFF', perms: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./link-ban-hang/page') },
  { dir: 'pos', role: 'CUSTOMER', perms: [], load: () => import('./pos/page') },
  { dir: 'su-kien-quay-qua', role: 'STAFF', perms: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./su-kien-quay-qua/page') },
  { dir: 'su-that-xanh', role: 'STAFF', perms: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./su-that-xanh/page') },
  { dir: 'tu-khoa-tim', role: 'STAFF', perms: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'], load: () => import('./tu-khoa-tim/page') },
];

describe('trang riêng /admin/*: mở khi thiếu quyền', () => {
  it.each(PAGES)('/admin/$dir, $role $perms', async ({ dir, role, perms, load }) => {
    auth.role = role;
    const c = await open((await load()).default, `/admin/${dir}`, perms);
    expect(c.textContent).toMatch(/^Chỉ (?:quản trị viên|nhân viên) .+\.$/);
  });

  it('nhóm KHO mở bảng "So với web" của trang kho', async () => {
    const c = await open((await import('./doi-soat-kho/page')).default, `/admin/doi-soat-kho?tab=${CATALOG_DIFF_TAB}`, ['KHO']);
    expect(c.querySelector('[data-stock-tabs]'), 'trang kho đã dựng').not.toBeNull();
    await choBanSua(NOTICE_FIX, NO_NOTICE, () => expect(notices(c).join(' ')).toContain('So với web'));
  });

  it('mọi trang riêng đều có trong danh sách trên', () => {
    const root = path.resolve(__dirname);
    const pages = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((p) => p.endsWith('/page.tsx'))
      .filter((p) => !/^\s*redirect\(/m.test(readFileSync(path.join(root, p), 'utf8')))
      .map((p) => path.dirname(p));
    expect(pages.sort()).toEqual(PAGES.map((p) => p.dir));
  });
});
