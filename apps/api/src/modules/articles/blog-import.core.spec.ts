import { applyApprovedRewrites, excerptDescription, importSkipReason, importStatus, isLocalDbHost, metaDescriptionOf, pickProductIds, rewriteLinks, toArticle, type WpPost } from './blog-import.core';

const MIGRATED = new Set(['qua-tet-cho-bo-me', 'qua-tet-ca-phe']);

const post = (content: string): WpPost => ({
  id: 10148,
  slug: 'qua-tet-cho-bo-me',
  status: 'publish',
  date_gmt: '2026-11-30T03:00:00',
  modified_gmt: '2026-11-30T05:30:00',
  link: 'https://blog.tubutree.com/2026/11/30/qua-tet-cho-bo-me/',
  title: { rendered: 'Quà Tết cho bố mẹ &#8211; gợi ý' },
  excerpt: { rendered: '<p>Đoạn trích [&hellip;]</p>' },
  content: { rendered: content },
  _embedded: { 'wp:featuredmedia': [{ source_url: 'https://blog.tubutree.com/wp-content/uploads/2026/11/a.jpg', alt_text: 'Hộp quà' }] },
});

describe('chuyển bài blog sang Cẩm nang', () => {
  it('link sản phẩm thành /san-pham/<slug> bỏ utm; link bài đã chuyển thành /cam-nang/<slug>; bài blog khác giữ nguyên', () => {
    const html =
      '<a href="https://tubutree.com/san-pham/nuoc-giat?utm_source=blog&#038;utm_medium=referral">x</a>' +
      '<a href="https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/">y</a>' +
      '<a href="https://blog.tubutree.com/2021/05/01/bai-cu/">z</a>';
    expect(rewriteLinks(html, MIGRATED)).toBe(
      '<a href="/san-pham/nuoc-giat">x</a><a href="/cam-nang/qua-tet-ca-phe">y</a><a href="https://blog.tubutree.com/2021/05/01/bai-cu/">z</a>',
    );
  });

  it('mô tả Rank Math từ thẻ meta; thiếu thì lấy đoạn trích bỏ [...]', () => {
    expect(metaDescriptionOf('<head><meta name="description" content="Gợi ý quà &amp; lời chúc"/></head>')).toBe('Gợi ý quà & lời chúc');
    expect(metaDescriptionOf('<head></head>')).toBeNull();
    expect(excerptDescription('<p>Đoạn trích [&hellip;]</p>')).toBe('Đoạn trích');
  });

  it('bỏ đoạn "Mua chính hãng" khỏi thân, sản phẩm trong đoạn đó đứng trước; đổi "bác sĩ" đã duyệt; bài qua bộ chặn', () => {
    const a = toArticle(
      post(
        '<p>Hỏi bác sĩ trước khi chọn đồ uống. Xem <a href="https://tubutree.com/san-pham/tra-sen">trà sen</a>.</p>' +
          '<p class="tubu-shop-cta wp-block-paragraph"><strong>Mua chính hãng tại Tubu Tree:</strong> <a href="https://tubutree.com/san-pham/ca-phe?utm_source=blog">cà phê</a></p>',
      ),
      null,
      MIGRATED,
    );
    expect(a.title).toBe('Quà Tết cho bố mẹ – gợi ý');
    expect(a.bodyHtml).toBe('<p>Hỏi người có chuyên môn y tế trước khi chọn đồ uống. Xem <a href="/san-pham/tra-sen">trà sen</a>.</p>');
    expect(a.productSlugs).toEqual(['ca-phe', 'tra-sen']);
    expect(a.problems).toEqual([]);
    expect(a.coverImage).toMatch(/^https:\/\//);
    expect(a.coverAlt).toBe('Hộp quà');
    expect(a.publishedAt.toISOString()).toBe('2026-11-30T03:00:00.000Z');
    expect(a.contentUpdatedAt.toISOString()).toBe('2026-11-30T05:30:00.000Z');
  });

  it('bài có chữ CẢNH BÁO (vd "an toàn", "tự nhiên") hoặc chữ CHẶN chỉ vào nháp; clean mới đăng', () => {
    const clean = toArticle(post('<p>Rửa rau dưới vòi nước chảy.</p>'), null, MIGRATED);
    expect(clean.problems).toEqual([]);
    expect(clean.warn).toEqual([]);
    expect(importStatus(clean)).toBe('PUBLISHED');

    const warn = toArticle(post('<p>Chọn loại an toàn cho da tay.</p>'), null, MIGRATED);
    expect(warn.problems).toEqual([]);
    expect(warn.warn).toEqual(['an toàn']);
    expect(importStatus(warn)).toBe('DRAFT');

    const block = toArticle(post('<p>Giúp chữa nứt da tay.</p>'), null, MIGRATED);
    expect(block.problems).toHaveLength(1);
    expect(importStatus(block)).toBe('DRAFT');
  });

  it('chữ cảnh báo ở tiêu đề, mô tả hay chữ ảnh cũng đẩy bài về nháp; thân bài rỗng cũng nháp', () => {
    const inDesc = toArticle(post('<p>Rửa rau.</p>'), 'Công thức tự nhiên cho cả nhà.', MIGRATED);
    expect(inDesc.warn).toEqual(['tự nhiên']);
    expect(importStatus(inDesc)).toBe('DRAFT');
    expect(importStatus(toArticle(post(''), null, MIGRATED))).toBe('DRAFT');
  });

  it('id sản phẩm theo thứ tự, bỏ slug không có, tối đa 4', () => {
    const ids = new Map(['a', 'b', 'c', 'd', 'e'].map((s) => [s, `id-${s}`]));
    expect(pickProductIds(['x', 'a', 'b', 'c', 'd', 'e'], ids)).toEqual(['id-a', 'id-b', 'id-c', 'id-d']);
  });

  it('đổi "bác sĩ" cả khi viết hoa đầu câu, giữ chữ hoa', () => {
    expect(applyApprovedRewrites('Bác sĩ khuyên vậy. Hỏi bác sĩ nhé.')).toBe('Người có chuyên môn y tế khuyên vậy. Hỏi người có chuyên môn y tế nhé.');
  });

  it('chạy lại không đè bài admin đã sửa, không hạ bài đang đăng thành nháp', () => {
    expect(importSkipReason(null, 'DRAFT')).toBeNull();
    expect(importSkipReason({ status: 'PUBLISHED', updatedById: null }, 'PUBLISHED')).toBeNull();
    expect(importSkipReason({ status: 'DRAFT', updatedById: 'admin-1' }, 'PUBLISHED')).toMatch(/admin/);
    expect(importSkipReason({ status: 'PUBLISHED', updatedById: null }, 'DRAFT')).toMatch(/nháp/);
  });

  it('chỉ localhost là DB trên máy', () => {
    expect(isLocalDbHost('127.0.0.1')).toBe(true);
    expect(isLocalDbHost('localhost')).toBe(true);
    expect(isLocalDbHost('14.225.207.177')).toBe(false);
  });
});
