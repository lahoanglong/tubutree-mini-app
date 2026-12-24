import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
import { isSellerLink } from '@/lib/seller-link';
import { parseEntryParams } from '@/lib/entry-source';
import { CHANNELS, SITUATIONS, activeSituations, buildSellerLink, cleanTarget, linkName, sellerLinkLabel, sellerMessage } from './seller-link-kit';

describe('tạo link gửi tay', () => {
  it.each(CHANNELS.map((c) => [c.key, c.src] as const))('kênh %s: nguồn và mã link đọc lại được từ chính URL', (channel, src) => {
    const r = buildSellerLink({ channel, name: 'Khách quen Đợt 1', target: '/tiet-kiem-refill' });
    expect(r).toEqual({ ok: true, link: `ban-${channel}-khach-quen-dot-1`, url: `https://tubutree.com/tiet-kiem-refill?src=${src}&utm_campaign=ban-${channel}-khach-quen-dot-1` });
    if (!r.ok) return;
    expect(isSellerLink(r.link)).toBe(true);
    expect(parseEntryParams(new URL(r.url).searchParams)).toEqual({ source: src, campaign: r.link });
  });

  it('tên link: bỏ dấu, gộp ký tự lạ, tối đa 30 ký tự và không kết thúc bằng gạch', () => {
    expect(linkName('  Đợt Tết / nhóm Q.7  ')).toBe('dot-tet-nhom-q-7');
    expect(linkName(`${'a'.repeat(29)} b`)).toBe('a'.repeat(29));
  });

  it.each([
    ['', 'Đặt tên'],
    ['!!!', 'Đặt tên'],
    ['chị Lan 0912 345 678', 'số điện thoại'],
    // Số nằm vắt qua chỗ cắt 30 ký tự: phần còn lại trong link vẫn là gần trọn số của khách.
    ['khach quen o quan bay 0912345678', 'số điện thoại'],
    ['Đợt 2 24/12/2026', 'Bớt số'],
  ])('tên %j bị chặn, nói rõ lý do', (name, part) => {
    const r = buildSellerLink({ channel: 'zalo', name, target: '/' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain(part);
  });

  it.each([
    ['/', '/'],
    ['/san-pham/x?mau=xanh', '/san-pham/x?mau=xanh'],
    ['https://tubutree.com/san-pham/x', '/san-pham/x'],
    ['https://www.tubutree.com/san-pham/x', '/san-pham/x'],
    ['/a?src=shopee&utm_source=fb&utm_campaign=c&utm_medium=m&card=1&l=abcd&ref=xyz&q=1', '/a?q=1'],
  ])('trang %s thành %s, bỏ mã nguồn cũ', (raw, want) => {
    expect(cleanTarget(raw)).toBe(want);
  });

  it.each(['', 'san-pham/x', 'https://evil.com/x', 'https://tubutree.com.evil.com/x', 'https://tubutree.com@evil.com', '//evil.com', '/\\evil.com', 'http://tubutree.com/x', 'javascript:alert(1)', '/admin', '/admin/x', '/merchant'])(
    'trang %j bị chặn',
    (raw) => {
      expect(cleanTarget(raw)).toBeNull();
      expect(buildSellerLink({ channel: 'zalo', name: 'a', target: raw }).ok).toBe(false);
    },
  );

  it('tên hiện trong bảng số', () => {
    expect(sellerLinkLabel('ban-nhom-khach-quen')).toEqual({ channel: 'Nhóm khách quen', name: 'khach-quen' });
    expect(sellerLinkLabel('(nguồn khác)')).toEqual({ channel: '', name: 'Các link còn lại' });
  });
});

describe('sáu mẫu tin nháp', () => {
  const url = 'https://tubutree.com/x';
  it('đủ sáu tình huống, mỗi tình huống tạo được link ngay', () => {
    expect(SITUATIONS.map((s) => s.key)).toEqual(['san', 'refill', 'nguoi-quen', 'cuoi-nam', 'tet', 'bo-gio']);
    for (const s of SITUATIONS) expect(buildSellerLink({ channel: s.channel, name: s.name, target: s.target }).ok).toBe(true);
  });

  it.each(SITUATIONS.map((s) => [s.key, s] as const))('%s: dưới 300 ký tự không tính link, có link, không dùng từ cấm', (_k, s) => {
    const text = sellerMessage(s, url, 199_000);
    expect(text).toContain(url);
    expect(text).not.toMatch(/[{}]/);
    expect([...text.replace(url, '')].length).toBeLessThan(300);
    for (const f of FORBIDDEN_TERMS) expect(text, `dính ${f.pattern}`).not.toMatch(f.pattern);
  });

  it('mức miễn phí giao lấy từ cấu hình; chưa biết hoặc bằng 0 thì không hứa', () => {
    const s = SITUATIONS[0]!;
    expect(sellerMessage(s, url, 250_000)).toContain('Hàng Tubu Tree từ 250.000đ được miễn phí giao.');
    expect(sellerMessage(s, url, null)).not.toContain('miễn phí');
    expect(sellerMessage(s, url, null)).not.toMatch(/ {2}/);
    expect(sellerMessage(s, url, 0)).not.toContain('miễn phí');
    for (const x of SITUATIONS) expect(x.text).not.toMatch(/\d{3}\.000|\d+k\b/);
  });

  it('mẫu mời quay quà tự ẩn khi hết 31/12/2026 giờ Việt Nam', () => {
    expect(activeSituations(Date.parse('2026-12-31T16:59:59Z')).map((s) => s.key)).toContain('nguoi-quen');
    expect(activeSituations(Date.parse('2026-12-31T17:00:00Z')).map((s) => s.key)).not.toContain('nguoi-quen');
  });

  it('mẫu mời quay quà chỉ đòi đăng nhập Zalo, không đòi số điện thoại', () => {
    const { text } = SITUATIONS.find((s) => s.key === 'nguoi-quen')!;
    expect(text).toContain('đăng nhập bằng Zalo là có 3 lượt quay quà miễn phí');
    expect(text).not.toContain('số điện thoại');
  });

  it('mẫu theo mùa tự ẩn: quà cuối năm khi sang 2027, quà Tết từ mùng 1 (06/02/2027)', () => {
    expect(activeSituations(Date.parse('2026-12-31T17:00:00Z')).map((s) => s.key)).toEqual(['san', 'refill', 'tet', 'bo-gio']);
    expect(activeSituations(Date.parse('2027-02-05T17:00:00Z')).map((s) => s.key)).toEqual(['san', 'refill', 'bo-gio']);
  });

  it('mẫu bỏ giỏ nói đúng nơi giỏ còn: trình duyệt đã chọn món, không phải cả máy', () => {
    expect(SITUATIONS.find((s) => s.key === 'bo-gio')!.text).toContain('đúng trình duyệt');
  });
});
