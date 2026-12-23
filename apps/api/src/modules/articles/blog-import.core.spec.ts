import {
  applyApprovedRewrites,
  excerptDescription,
  focusKeywordOf,
  importSkipReason,
  importStatus,
  linkedPostSlugs,
  metaDescriptionOf,
  parseImportArgs,
  parsePostRefs,
  pickProductIds,
  planImport,
  rewriteLinks,
  toArticle,
  unlinkProducts,
  type WpPost,
} from './blog-import.core';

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
  describe('lập kế hoạch cả lô: link giữa các bài chỉ trỏ tới bài đọc được trên web', () => {
    const at = (slug: string, content: string): { post: WpPost; description: string | null } => ({ post: { ...post(content), slug, link: `https://blog.tubutree.com/2026/11/30/${slug}/` }, description: null });
    const TO_CA_PHE = '<p>Xem thêm <a href="https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/">quà cà phê</a> và <a href="https://blog.tubutree.com/2026/11/30/giat-chan-man-cuoi-nam/">giặt chăn</a>.</p>';

    it('bài đích thành nháp (chữ cần xác nhận): giữ link blog, không thành /cam-nang/ (khách sẽ gặp 404)', () => {
      const { items, live } = planImport([at('qua-tet-cho-bo-me', TO_CA_PHE), at('qua-tet-ca-phe', '<p>Chọn loại an toàn cho cả nhà.</p>')], new Map(), false);
      expect([...live]).toEqual(['qua-tet-cho-bo-me']);
      expect(items.map((i) => i.status)).toEqual(['PUBLISHED', 'DRAFT']);
      expect(items[0]!.article.bodyHtml).toContain('href="https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/"');
      expect(items[0]!.article.bodyHtml).not.toContain('/cam-nang/');
    });

    it('bài đích đăng mới, hoặc bị bỏ qua mà bản trong DB đang đăng, hoặc không tải được mà DB đang đăng: link thành /cam-nang/<slug>', () => {
      const fresh = planImport([at('qua-tet-cho-bo-me', TO_CA_PHE), at('qua-tet-ca-phe', '<p>Rang xay vừa.</p>')], new Map(), false);
      expect(fresh.items[0]!.article.bodyHtml).toContain('href="/cam-nang/qua-tet-ca-phe"');

      const existing = new Map([
        ['qua-tet-ca-phe', { status: 'PUBLISHED', updatedById: 'admin-1' }],
        ['giat-chan-man-cuoi-nam', { status: 'PUBLISHED', updatedById: null }],
      ]);
      const kept = planImport([at('qua-tet-cho-bo-me', TO_CA_PHE), at('qua-tet-ca-phe', '<p>Chọn loại an toàn.</p>')], existing, false);
      expect(kept.items[1]!.skip).toMatch(/admin/);
      expect(kept.live).toEqual(new Set(['qua-tet-cho-bo-me', 'qua-tet-ca-phe', 'giat-chan-man-cuoi-nam']));
      expect(kept.items[0]!.article.bodyHtml).toContain('href="/cam-nang/qua-tet-ca-phe"');
      expect(kept.items[0]!.article.bodyHtml).toContain('href="/cam-nang/giat-chan-man-cuoi-nam"');

      const forced = planImport([at('qua-tet-cho-bo-me', TO_CA_PHE), at('qua-tet-ca-phe', '<p>Chọn loại an toàn.</p>')], existing, true);
      expect(forced.live.has('qua-tet-ca-phe')).toBe(false);
      expect(forced.items[0]!.article.bodyHtml).toContain('href="https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/"');
    });
  });

  describe('tham số dòng lệnh', () => {
    it('cờ lạ, cờ viết rời, tham số thừa: dừng, không rơi về 5 bài Tết', () => {
      for (const argv of [['--post=abc', '--apply'], ['--files=a.txt'], ['--posts', 'abc'], ['--posts'], ['abc'], ['--aply'], ['--posts=']]) expect(() => parseImportArgs(argv)).toThrow('tham số không hợp lệ');
    });

    it('đọc đúng cờ hợp lệ, bỏ qua "--" mà pnpm chèn', () => {
      expect(parseImportArgs(['--'])).toEqual({ apply: false, overwrite: false, confirmDb: undefined, posts: undefined, file: undefined });
      expect(parseImportArgs(['--', '--posts=a,b', '--file=/x/y.txt', '--apply', '--overwrite', '--confirm-db=h:1/d'])).toEqual({ apply: true, overwrite: true, confirmDb: 'h:1/d', posts: 'a,b', file: '/x/y.txt' });
    });
  });

  it('ảnh máy chủ khác viết bằng nháy đơn cũng bị bỏ', () => {
    const a = toArticle(post("<p>x</p><p><img src='https://evil.com/a.jpg'></p>"), 'mô tả', MIGRATED);
    expect(a.bodyHtml).not.toContain('<img');
    expect(a.droppedImages).toEqual(['https://evil.com/a.jpg']);
  });

  describe('danh sách bất kỳ', () => {
    const one = (content: string, slug = 'bai-cu') => ({ post: { ...post(content), slug, link: `https://blog.tubutree.com/2021/06/22/${slug}/` }, description: null });

    it('đọc danh sách: id, slug hoặc địa chỉ bài trên blog; bỏ trùng, bỏ dòng trống và chú thích; mục lạ thì ném lỗi', () => {
      expect(parsePostRefs('10145, qua-tet-ca-phe\n# chú thích\n\nhttps://blog.tubutree.com/2021/06/22/bai-cu/?x=1\n10145')).toEqual([{ id: 10145 }, { slug: 'qua-tet-ca-phe' }, { slug: 'bai-cu' }]);
      for (const bad of ['', 'https://fuwa.com.vn/2021/06/22/bai-cu/', 'bài có dấu', '../x', 'https://blog.tubutree.com/category/tin-tuc/']) expect(() => parsePostRefs(bad)).toThrow();
    });

    it('luôn là NHÁP dù bài sạch chữ; không có cờ nào đưa bài đang đăng về nháp', () => {
      const clean = one('<p>Rửa rau dưới vòi nước chảy.</p>');
      expect(planImport([clean], new Map(), false).items[0]!.status).toBe('PUBLISHED');
      const { items, live } = planImport([clean], new Map(), false, { draftOnly: true });
      expect(items[0]).toMatchObject({ status: 'DRAFT', skip: null });
      expect(live.size).toBe(0);

      const published = new Map([['bai-cu', { status: 'PUBLISHED', updatedById: null }]]);
      for (const overwrite of [false, true]) expect(planImport([clean], published, overwrite, { draftOnly: true }).items[0]!.skip).toMatch(/đang đăng/);
      const edited = new Map([['bai-cu', { status: 'DRAFT', updatedById: 'admin-1' }]]);
      expect(planImport([clean], edited, false, { draftOnly: true }).items[0]!.skip).toMatch(/admin/);
      expect(planImport([clean], edited, true, { draftOnly: true }).items[0]!.skip).toBeNull();
    });

    it('link tới bài khác trong lô giữ địa chỉ blog (bài đích là nháp); link tới bài đang đăng thành /cam-nang/', () => {
      const a = one('<p><a href="https://blog.tubutree.com/2021/07/01/bai-hai/">hai</a> <a href="https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/">tết</a></p>');
      const { items } = planImport([a, one('<p>Hai.</p>', 'bai-hai')], new Map([['qua-tet-ca-phe', { status: 'PUBLISHED', updatedById: null }]]), false, { draftOnly: true });
      expect(items[0]!.article.bodyHtml).toBe('<p><a href="https://blog.tubutree.com/2021/07/01/bai-hai/">hai</a> <a href="/cam-nang/qua-tet-ca-phe">tết</a></p>');
      expect(linkedPostSlugs(a.post.content.rendered)).toEqual(['bai-hai', 'qua-tet-ca-phe']);
    });

    it('link cửa hàng thành đường dẫn gọn, bỏ utm; link /product/ cũ đổi qua bảng chuyển hướng và tính là sản phẩm của bài', () => {
      const resolveOldPath = (p: string) => (p.startsWith('/product/nuoc-giat') ? '/san-pham/nuoc-giat-moi' : p.startsWith('/2021/') ? 'https://blog.tubutree.com/2021/x/' : null);
      const html =
        '<a href="https://tubutree.com/product/nuoc-giat/">a</a><a href="https://tubutree.com/brand/fuwa3e?utm_source=blog&amp;ref=A">b</a>' +
        '<a href="https://tubutree.com/">c</a><a href="https://tubutree.com/2021/06/22/bai/">d</a><a href="https://tubutree.com/wp-content/uploads/a.pdf">e</a><a href="https://hello.tubutree.com/x">f</a>';
      expect(rewriteLinks(html, new Set(), resolveOldPath)).toBe(
        '<a href="/san-pham/nuoc-giat-moi">a</a><a href="/brand/fuwa3e?ref=A">b</a>' +
          '<a href="/">c</a><a href="https://tubutree.com/2021/06/22/bai/">d</a><a href="https://tubutree.com/wp-content/uploads/a.pdf">e</a><a href="https://hello.tubutree.com/x">f</a>',
      );
      expect(planImport([one(html)], new Map(), false, { draftOnly: true, resolveOldPath }).items[0]!.article.productSlugs).toEqual(['nuoc-giat-moi']);
    });

    it('chỉ giữ ảnh của Tubu Tree; ảnh máy chủ khác bị bỏ cùng khung và được liệt kê', () => {
      const a = toArticle(
        post(
          '<p>Mở bài.</p><figure class="wp-block-image"><img decoding="async" src="https://blog.tubutree.com/wp-content/uploads/2026/06/a.png" alt="Rửa chén" width="800"/></figure>' +
            '<figure><img src="https://placehold.co/800x400?text=x" alt="mẫu"/><figcaption>chú thích</figcaption></figure><p>Giữa <img src="https://fuwa.com.vn/wp-content/uploads/b.jpg"> bài.</p>' +
            '<p><img src="https://tubutree.com/product/nham/"></p>',
        ),
        null,
        MIGRATED,
      );
      expect(a.bodyHtml).toContain('src="https://blog.tubutree.com/wp-content/uploads/2026/06/a.png"');
      expect(a.bodyHtml.match(/<img/g)).toHaveLength(1);
      expect(a.bodyHtml).not.toContain('chú thích');
      expect(a.droppedImages).toEqual(['https://placehold.co/800x400?text=x', 'https://fuwa.com.vn/wp-content/uploads/b.jpg', 'https://tubutree.com/product/nham/']);
    });

    it('bài vượt giới hạn cột hoặc rỗng thì bỏ qua kèm lý do, không để DB ném lỗi giữa chừng', () => {
      const long = one('<p>Rửa rau.</p>');
      long.post.title = { rendered: 'a'.repeat(201) };
      expect(planImport([long], new Map(), true, { draftOnly: true }).items[0]!.skip).toMatch(/tiêu đề/);
      expect(planImport([one('')], new Map(), true, { draftOnly: true }).items[0]!.skip).toMatch(/rỗng/);
      expect(planImport([one('<p>x</p>', 'a'.repeat(121))], new Map(), true, { draftOnly: true }).items[0]!.skip).toMatch(/slug/);
    });

    it('từ khoá chính Rank Math lấy từ JSON-LD của trang, chỉ cụm đầu', () => {
      expect(focusKeywordOf('<script>{"@type":"BlogPosting","keywords":"n\\u01b0\\u1edbc lau s\\u00e0n g\\u1ed7,s\\u00e0n g\\u1ed7"}</script>')).toBe('nước lau sàn gỗ');
      expect(focusKeywordOf('<html></html>')).toBeNull();
      expect(focusKeywordOf('"keywords":""')).toBeNull();
    });
  });

  it('sản phẩm không có trong DB: bỏ thẻ link, giữ chữ; sản phẩm có thì giữ link', () => {
    const html = '<p>Dùng <a href="/san-pham/tra-sen">trà sen</a> hoặc <a href="/san-pham/het-ban" rel="noopener"><strong>món cũ</strong></a>.</p>';
    expect(unlinkProducts(html, new Set(['het-ban']))).toBe('<p>Dùng <a href="/san-pham/tra-sen">trà sen</a> hoặc <strong>món cũ</strong>.</p>');
    expect(unlinkProducts(html, new Set())).toBe(html);
  });
});
