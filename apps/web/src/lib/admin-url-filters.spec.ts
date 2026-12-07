// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAdminSearches, isUrlSafeSearch, readSearchFor, readStoredSearch, rememberSearch, scopeAdminSearchesToUser } from './admin-url-filters';

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/admin?tab=orders');
});

describe('isUrlSafeSearch', () => {
  it.each(['TB7K4M', 'TUBU2026120712345', 'DLR2026120700001', '#1234', 'SPXVN0123456789', 'GY8XTMVU', 'S12345MN1123456789', 'EB923456789VN', 'RR512345678VN', 'CP712345678VN'])(
    'mã "%s" được lên URL',
    (code) => {
      expect(isUrlSafeSearch(code)).toBe(true);
    },
  );

  it.each([
    'Nguyễn Thị Hoa',
    '0912345678',
    '+84912345678',
    '(+84) 912 345 678',
    '09123456',
    'sdt0912345678',
    'zalo0912345678',
    '0912345678a',
    'a0912345678',
    '84912345678x',
    'sdt840912345678',
    'sdt0084912345678',
    'tubu0912345678',
    'dlr0912345678',
    'sdt02838123456',
    '02838123456a',
  ])('chuỗi "%s" (tên hoặc SĐT, kể cả dính chữ) không lên URL', (typed) => {
    expect(isUrlSafeSearch(typed)).toBe(false);
  });
});

describe('ô tìm admin theo người dùng', () => {
  it('clearAdminSearches xoá mọi khoá tìm của mọi tab, giữ khoá khác', () => {
    rememberSearch('orders', 'Nguyễn Thị Hoa');
    rememberSearch('returns', '0912345678');
    window.sessionStorage.setItem('khac', 'giữ');
    clearAdminSearches();
    expect(readSearchFor('orders', 'u1')).toBe('');
    expect(readSearchFor('returns', 'u1')).toBe('');
    expect(window.sessionStorage.getItem('khac')).toBe('giữ');
  });

  it('cùng người dùng mở lại (F5 khôi phục phiên): giữ chuỗi đã gõ', () => {
    scopeAdminSearchesToUser('u1');
    rememberSearch('orders', '0912345678');
    scopeAdminSearchesToUser('u1');
    expect(readSearchFor('orders', 'u1')).toBe('0912345678');
  });

  it('người khác đăng nhập cùng tab (phiên hết hạn, không qua đăng xuất): chuỗi của người trước bị xoá', () => {
    scopeAdminSearchesToUser('u1');
    rememberSearch('orders', '0912345678');
    rememberSearch('externalOrders', 'Nguyễn Thị Hoa');
    scopeAdminSearchesToUser('u2');
    expect(readSearchFor('orders', 'u2')).toBe('');
    expect(readSearchFor('externalOrders', 'u2')).toBe('');
    rememberSearch('orders', 'abc');
    scopeAdminSearchesToUser('u2');
    expect(readSearchFor('orders', 'u2')).toBe('abc');
  });

  it('chuỗi còn từ bản cũ chưa có chủ: coi là của người khác, xoá khi có người đăng nhập', () => {
    rememberSearch('orders', '0912345678');
    scopeAdminSearchesToUser('u1');
    expect(readSearchFor('orders', 'u1')).toBe('');
  });

  it('chưa biết tài khoản hoặc chủ đã lưu là người khác: không trả chuỗi, dù kho còn chuỗi (đọc sớm trước khi khôi phục phiên)', () => {
    scopeAdminSearchesToUser('u1');
    rememberSearch('orders', '0912345678');
    expect(readStoredSearch('orders', undefined)).toBe('');
    expect(readStoredSearch('orders', 'u2')).toBe('');
    expect(readSearchFor('orders', undefined)).toBe('');
    expect(readStoredSearch('orders', 'u1')).toBe('0912345678');
  });

  it('mã trên URL vẫn được đọc khi chưa biết tài khoản', () => {
    window.history.replaceState(null, '', '/admin?tab=orders&q=TB7K4M');
    expect(readSearchFor('orders', undefined)).toBe('TB7K4M');
  });
});
