import { existsSync, readFileSync, readdirSync } from 'node:fs';
import {
  HealthImportError,
  guardHealthArticle,
  isLocalDatabaseUrl,
  markdownToArticleHtml,
  parseHealthArticle,
  parseProductIds,
  parseSources,
  planHealthImport,
  splitFrontMatter,
  splitSources,
  type ExistingArticle,
  type ParsedHealthArticle,
} from './health-import.core';

/** Tệp markdown mẫu: cùng dạng với /tmp/waves/tubu/articles/0*.md, nội dung bịa. */
const PID1 = 'cmvn81nv5000u65jfwfcw3i7s';
const PID2 = 'cmvn81nwc001f65jf27wcpfjp';
const file = (over: { head?: string; body?: string } = {}) => `---
bai: 1/12 (plan)
tieu_de: Rửa tay đúng cách: 5 bước
mo_ta: CDC hướng dẫn rửa tay 5 bước.
slug_de_xuat: rua-tay-dung-cach
trang_thai: NHÁP
san_pham_gan:
  - ${PID1}  Nước rửa tay Bọt
  - ${PID2}  Nước rửa tay Gel
ghi_chu_chu_can_kiem: |
  Ghi chú nội bộ SECRET-NOTE không được vào bài.
owner_checklist: |
  1. OWNER-ONLY-NOTE
${over.head ?? ''}---

${over.body ?? `Rửa tay là thói quen quen thuộc. Bài này tóm tắt hướng dẫn của CDC (Nguồn 1).

## Khi nào nên rửa tay

- Trước khi ăn
- Sau khi đi vệ sinh

1. Làm ướt tay
2. Xoa xà phòng **ít nhất 20 giây**

## Nguồn tham khảo

1. CDC (Hoa Kỳ), "About Handwashing": https://www.cdc.gov/clean-hands/about/index.html (đọc trực tiếp 07/12/2026: 5 bước)
2. WHO, "Hand hygiene": https://www.who.int/publications/m/item/hand-hygiene-why-how-when (đọc trực tiếp)
`}`;

describe('splitFrontMatter / parseProductIds', () => {
  it('tách phần đầu, thân, khoá một dòng và khối thụt vào', () => {
    const fm = splitFrontMatter(file(), 'a.md');
    expect(fm.scalars.get('tieu_de')).toBe('Rửa tay đúng cách: 5 bước');
    expect(fm.scalars.get('slug_de_xuat')).toBe('rua-tay-dung-cach');
    expect(fm.blocks.get('owner_checklist')!.join('\n')).toContain('OWNER-ONLY-NOTE');
    expect(fm.body.startsWith('Rửa tay là')).toBe(true);
  });
  it('thiếu hoặc không đóng phần đầu: HealthImportError', () => {
    expect(() => splitFrontMatter('xin chào', 'x.md')).toThrow(HealthImportError);
    expect(() => splitFrontMatter('---\ntieu_de: a\nkhông đóng', 'x.md')).toThrow(HealthImportError);
  });
  it('san_pham_gan: lấy id theo thứ tự; "KHÔNG GẮN ..." thì rỗng; không khoá thì rỗng; bỏ id trùng', () => {
    expect(parseProductIds(splitFrontMatter(file()))).toEqual([PID1, PID2]);
    const none = file().replace(/san_pham_gan:\n(?: {2}- .*\n)+/, 'san_pham_gan: KHÔNG GẮN (NHS khuyên dùng chất thay thế)\n');
    expect(parseProductIds(splitFrontMatter(none))).toEqual([]);
    const missing = file().replace(/san_pham_gan:\n(?: {2}- .*\n)+/, '');
    expect(parseProductIds(splitFrontMatter(missing))).toEqual([]);
    const dup = file().replace(PID2, PID1);
    expect(parseProductIds(splitFrontMatter(dup))).toEqual([PID1]);
  });
});

describe('markdownToArticleHtml', () => {
  it('đề mục, đoạn (gộp dòng), danh sách bullet và số, chữ đậm', () => {
    const html = markdownToArticleHtml('## Mục 1\n\nDòng một\nDòng hai **đậm**.\n\n- a\n- b\n\n1. x\n2. y');
    expect(html).toBe('<h2>Mục 1</h2>\n<p>Dòng một Dòng hai <strong>đậm</strong>.</p>\n<ul><li>a</li><li>b</li></ul>\n<ol><li>x</li><li>y</li></ol>');
  });
  it('thoát ký tự HTML: chữ như thẻ không thành thẻ', () => {
    expect(markdownToArticleHtml('Xem <script>alert(1)</script> & thêm')).toBe('<p>Xem &lt;script&gt;alert(1)&lt;/script&gt; &amp; thêm</p>');
  });
});

describe('splitSources / parseSources', () => {
  it('thân bài dừng ở "## Nguồn tham khảo"', () => {
    const r = splitSources('Nội dung\n\n## Nguồn tham khảo\n\n1. A: https://a.test/x');
    expect(r.text).toBe('Nội dung\n\n');
    expect(r.sourcesText).toContain('https://a.test/x');
  });
  it('nhãn là chữ trước link; ghi chú "đọc trực tiếp" sau link bị bỏ', () => {
    expect(parseSources('1. CDC (Hoa Kỳ), "About": https://www.cdc.gov/a (đọc trực tiếp 07/12/2026: 5 bước)')).toEqual([{ label: 'CDC (Hoa Kỳ), "About"', url: 'https://www.cdc.gov/a' }]);
  });
  it('giữ lời nói nguồn đã cũ (cập nhật lần cuối)', () => {
    const [s] = parseSources('1. AAP, "Cleaning Baby Clothes": https://healthychildren.test/p (bài trích từ sách "Heading Home", cập nhật lần cuối 2009; đọc trực tiếp 07/12/2026: a)');
    expect(s!.label).toContain('cập nhật lần cuối 2009');
    expect(s!.label).not.toContain('đọc trực tiếp');
  });
  it('link phụ cùng dòng đứng SAU các nguồn chính để "(Nguồn N)" không lệch số', () => {
    const out = parseSources('1. UNEP, báo cáo: https://u.test/a ; thông cáo: https://u.test/b\n2. WHO, bản tin: https://w.test/c (đọc trực tiếp)');
    expect(out.map((s) => s.url)).toEqual(['https://u.test/a', 'https://w.test/c', 'https://u.test/b']);
    expect(out[2]!.label).toBe('Thông cáo (nguồn liên quan)');
  });
  it('bỏ link trùng; dòng không có link bị bỏ; nhãn dài bị cắt ở 120 ký tự', () => {
    const out = parseSources(`1. A: https://x.test/1\n2. B: https://x.test/1\n3. không link\n4. ${'Dài '.repeat(60)}: https://x.test/2`);
    expect(out.map((s) => s.url)).toEqual(['https://x.test/1', 'https://x.test/2']);
    expect(out[1]!.label.length).toBeLessThanOrEqual(120);
  });
});

describe('parseHealthArticle: kết quả', () => {
  it('trường công khai, HTML sạch, nguồn, sản phẩm; KHÔNG chứa ghi chú nội bộ', () => {
    const a = parseHealthArticle(file(), 'a.md');
    expect(a).toMatchObject({ slug: 'rua-tay-dung-cach', title: 'Rửa tay đúng cách: 5 bước', description: 'CDC hướng dẫn rửa tay 5 bước.', productIds: [PID1, PID2] });
    expect(a.bodyHtml).toContain('<h2>Khi nào nên rửa tay</h2>');
    expect(a.sources.map((s) => s.url)).toEqual(['https://www.cdc.gov/clean-hands/about/index.html', 'https://www.who.int/publications/m/item/hand-hygiene-why-how-when']);
    expect(JSON.stringify(a)).not.toMatch(/SECRET-NOTE|OWNER-ONLY-NOTE|ghi_chu|owner_checklist/);
    expect(a.bodyHtml).not.toContain('Nguồn tham khảo');
  });
});

describe('guard: chặn nhập', () => {
  const bad = (body: string) => () => parseHealthArticle(file({ body: `${body}\n\n## Nguồn tham khảo\n\n1. A: https://a.test/x\n` }), 'a.md');
  it('thân bài còn "CẦN DUYỆT" bị chặn (kể cả viết thường, để không sót ghi chú nội bộ)', () => {
    expect(bad('Câu [CẦN DUYỆT: kiểm lại] ở đây.')).toThrow(/CẦN DUYỆT/);
    expect(bad('câu cần duyệt ở đây là chữ thường')).toThrow(/CẦN DUYỆT/);
    expect(bad('Câu [cần duyệt: x]')).toThrow(/CẦN DUYỆT/);
  });
  it.each(['dịu nhẹ', 'kháng khuẩn', 'diệt khuẩn', 'tốt nhất', 'an toàn cho bé', 'ung thư', 'DỊU NHẸ', 'Ung Thư'])('chữ cấm "%s" trong thân bài bị chặn', (w) => {
    expect(bad(`Sản phẩm này ${w} cho cả nhà.`)).toThrow(HealthImportError);
    expect(bad(`Sản phẩm này ${w} cho cả nhà.`)).toThrow(/chữ cấm/);
  });
  it('chữ cấm trong tiêu đề, mô tả hoặc nhãn nguồn cũng bị chặn', () => {
    expect(() => parseHealthArticle(file().replace('tieu_de: Rửa tay đúng cách: 5 bước', 'tieu_de: Xà phòng kháng khuẩn'), 'a.md')).toThrow(/chữ cấm/);
    expect(() => parseHealthArticle(file().replace('mo_ta: CDC hướng dẫn rửa tay 5 bước.', 'mo_ta: Cách tốt nhất'), 'a.md')).toThrow(/chữ cấm/);
    expect(() => parseHealthArticle(file().replace('"About Handwashing"', 'ung thư'), 'a.md')).toThrow(/chữ cấm/);
  });
  it('chữ cấm chỉ nằm trong ghi chú nội bộ ở phần đầu thì KHÔNG chặn (không xuất bản)', () => {
    const head = file().replace('OWNER-ONLY-NOTE', 'kiểm không có dịu nhẹ, kháng khuẩn, ung thư');
    expect(() => parseHealthArticle(head, 'a.md')).not.toThrow();
  });
  it('slug sai, tiêu đề/mô tả quá dài hoặc trống, quá 4 sản phẩm, id lạ, không có nguồn', () => {
    expect(() => parseHealthArticle(file().replace('rua-tay-dung-cach', 'Rua Tay!'), 'a.md')).toThrow(/slug/);
    expect(() => parseHealthArticle(file().replace('CDC hướng dẫn rửa tay 5 bước.', 'x'.repeat(301)), 'a.md')).toThrow(/mô tả/);
    expect(() => parseHealthArticle(file().replace('Rửa tay đúng cách: 5 bước', 'x'.repeat(201)), 'a.md')).toThrow(/tiêu đề/);
    expect(() => parseHealthArticle(file().replace(`  - ${PID2}  Nước rửa tay Gel`, '  - cmvn81aaaaaaaaaaaaaaaaaaaa1\n  - cmvn81aaaaaaaaaaaaaaaaaaaa2\n  - cmvn81aaaaaaaaaaaaaaaaaaaa3\n  - cmvn81aaaaaaaaaaaaaaaaaaaa4'), 'a.md')).toThrow(/gắn quá 4/);
    expect(() => parseHealthArticle(file().replace(PID2, 'abc'), 'a.md')).toThrow(/id sản phẩm lạ/);
    expect(() => parseHealthArticle(file({ body: 'Chỉ có chữ.' }), 'a.md')).toThrow(/không có nguồn/);
  });
  it('câu bị bộ chặn tuyên bố của Cẩm nang (chữa bệnh) cũng bị chặn', () => {
    expect(bad('Sản phẩm này chữa bệnh ho.')).toThrow(/bộ chặn tuyên bố/);
  });
  it('lỗi nêu tên tệp và mọi lý do một lượt', () => {
    try {
      parseHealthArticle(file({ body: 'Câu [CẦN DUYỆT: x] và ung thư.\n\n## Nguồn tham khảo\n\n1. A: https://a.test/x' }), 'bai-9.md');
      throw new Error('không ném');
    } catch (e) {
      expect(e).toBeInstanceOf(HealthImportError);
      expect((e as HealthImportError).file).toBe('bai-9.md');
      expect((e as HealthImportError).problems.length).toBeGreaterThanOrEqual(2);
    }
  });
  it('guardHealthArticle trả mảng rỗng với bài hợp lệ', () => {
    const a = parseHealthArticle(file(), 'a.md');
    const { file: _f, ...rest } = a;
    expect(guardHealthArticle(rest, 'thân sạch')).toEqual([]);
  });
});

describe('isLocalDatabaseUrl', () => {
  it('localhost, 127.0.0.1, ::1 là máy này', () => {
    for (const u of ['postgresql://u:p@localhost:5432/d', 'postgresql://u:p@127.0.0.1:5433/d', 'postgresql://u:p@[::1]:5432/d', 'postgres://LOCALHOST/d']) expect([u, isLocalDatabaseUrl(u)]).toEqual([u, true]);
  });
  it('host khác, thiếu hoặc không đọc được: từ xa; host giả có chữ localhost không lọt', () => {
    for (const u of ['postgresql://u:p@db.example.com:5432/d', 'postgresql://u:p@10.0.0.5/d', 'postgresql://u:p@localhost.evil.com/d', 'postgresql://u:p@evil.com/localhost', '', undefined, 'không phải url'])
      expect([String(u), isLocalDatabaseUrl(u)]).toEqual([String(u), false]);
  });
});

describe('planHealthImport (idempotent, không đụng bài đã đăng)', () => {
  const a: ParsedHealthArticle = parseHealthArticle(file(), 'a.md');
  const same = (over: Partial<ExistingArticle> = {}): ExistingArticle => ({
    status: 'DRAFT', updatedById: null, title: a.title, description: a.description, bodyHtml: a.bodyHtml, productIds: a.productIds, sources: a.sources, ...over,
  });
  it('chưa có: create; giống hệt: unchanged; khác nội dung: update', () => {
    expect(planHealthImport(a, undefined, false)).toEqual({ kind: 'create' });
    expect(planHealthImport(a, same(), false)).toEqual({ kind: 'unchanged' });
    expect(planHealthImport(a, same({ title: 'cũ' }), false)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ bodyHtml: '<p>cũ</p>' }), false)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ productIds: [PID2] }), false)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ sources: [] }), false)).toEqual({ kind: 'update' });
  });
  it('nguồn đọc từ jsonb có thể đổi thứ tự khoá (url trước label): vẫn là "không đổi"', () => {
    const jsonb = a.sources.map((s) => ({ url: s.url, label: s.label }));
    expect(planHealthImport(a, same({ sources: jsonb }), false)).toEqual({ kind: 'unchanged' });
    expect(planHealthImport(a, same({ sources: [...jsonb].reverse() }), false)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ sources: null }), false)).toEqual({ kind: 'update' });
  });
  it('bài ĐANG ĐĂNG luôn bị bỏ qua, kể cả có --overwrite', () => {
    for (const overwrite of [false, true]) expect(planHealthImport(a, same({ status: 'PUBLISHED', title: 'khác' }), overwrite)).toMatchObject({ kind: 'skip' });
  });
  it('chờ duyệt hoặc admin đã sửa: bỏ qua, trừ khi --overwrite', () => {
    expect(planHealthImport(a, same({ status: 'IN_REVIEW', title: 'khác' }), false)).toMatchObject({ kind: 'skip' });
    expect(planHealthImport(a, same({ updatedById: 'u1', title: 'khác' }), false)).toMatchObject({ kind: 'skip' });
    expect(planHealthImport(a, same({ updatedById: 'u1', title: 'khác' }), true)).toEqual({ kind: 'update' });
  });
});

describe('9 bài thật (chỉ chạy khi có thư mục /tmp/waves/tubu/articles)', () => {
  const dir = '/tmp/waves/tubu/articles';
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^0.*\.md$/.test(f)) : [];
  (files.length ? it : it.skip)('cả 9 tệp qua parser và guard, slug khác nhau, sản phẩm tối đa 4, nguồn đủ', () => {
    const slugs = new Set<string>();
    for (const f of files) {
      const a = parseHealthArticle(readFileSync(`${dir}/${f}`, 'utf8'), f);
      slugs.add(a.slug);
      expect(a.productIds.length).toBeLessThanOrEqual(4);
      expect(a.sources.length).toBeGreaterThan(0);
      expect(a.bodyHtml).not.toMatch(/CẦN DUYỆT|owner_checklist/);
    }
    expect(slugs.size).toBe(files.length);
  });
});
