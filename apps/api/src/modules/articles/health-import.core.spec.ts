import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  HealthImportError,
  articleWarnings,
  checkDbGate,
  databaseLabel,
  describeImport,
  foldForMarker,
  frontMatterProblems,
  guardHealthArticle,
  isLocalDatabaseUrl,
  markdownToArticleHtml,
  parseHealthArticle,
  parseProductIds,
  parseSources,
  planHealthImport,
  productProblems,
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
  it('"CẦN DUYỆT" trong tiêu đề, mô tả hoặc nhãn nguồn cũng bị chặn (cùng tập chữ hiện công khai)', () => {
    expect(() => parseHealthArticle(file().replace('tieu_de: Rửa tay đúng cách: 5 bước', 'tieu_de: Tiêu đề [CẦN DUYỆT]'), 'a.md')).toThrow(/CẦN DUYỆT/);
    expect(() => parseHealthArticle(file().replace('mo_ta: CDC hướng dẫn rửa tay 5 bước.', 'mo_ta: Mô tả [CẦN DUYỆT: x]'), 'a.md')).toThrow(/CẦN DUYỆT/);
    expect(() => parseHealthArticle(file().replace('mo_ta: CDC hướng dẫn rửa tay 5 bước.', 'mo_ta: mô tả cần duyệt'), 'a.md')).toThrow(/CẦN DUYỆT/);
    expect(() => parseHealthArticle(file().replace('"About Handwashing"', 'Nhãn [CẦN DUYỆT]'), 'a.md')).toThrow(/CẦN DUYỆT/);
  });
  it('guardHealthArticle trực tiếp: mỗi trường công khai đều bị kiểm "CẦN DUYỆT"', () => {
    const { file: _f, warnings: _w, ...ok } = parseHealthArticle(file(), 'a.md');
    expect(guardHealthArticle(ok, 'sạch')).toEqual([]);
    expect(guardHealthArticle({ ...ok, title: 'T CẦN DUYỆT' }, 'sạch').join()).toMatch(/CẦN DUYỆT/);
    expect(guardHealthArticle({ ...ok, description: 'D CẦN DUYỆT' }, 'sạch').join()).toMatch(/CẦN DUYỆT/);
    expect(guardHealthArticle({ ...ok, bodyHtml: '<p>CẦN DUYỆT</p>' }, 'sạch').join()).toMatch(/CẦN DUYỆT/);
    expect(guardHealthArticle({ ...ok, sources: [{ label: 'CẦN DUYỆT', url: 'https://a.test' }] }, 'sạch').join()).toMatch(/CẦN DUYỆT/);
    expect(guardHealthArticle(ok, 'thân CẦN DUYỆT').join()).toMatch(/CẦN DUYỆT/);
  });
  it.each([
    ['CẦN CHỦ DUYỆT', 'CẦN CHỦ DUYỆT'],
    ['[CẦN CHỦ DUYỆT]', '[CẦN CHỦ DUYỆT]'],
    ['NFD', 'CẦN DUYỆT'.normalize('NFD')],
    ['NBSP', 'CẦN\u00A0DUYỆT'],
    ['hai dấu cách', 'CẦN  DUYỆT'],
    ['tab/xuống dòng', 'CẦN\tCHỦ\nDUYỆT'],
    ['zero-width', 'CẦN\u200B DUYỆT'],
    ['BOM trong chữ', 'C\uFEFFẦN DUYỆT'],
    ['không dấu', 'CAN DUYET'],
    ['không dấu, có CHU', 'can chu duyet'],
    ['CHỜ DUYỆT', 'chờ duyệt'],
    ['CHO DUYET', 'CHO DUYET'],
  ])('dấu chờ duyệt biến thể %s bị chặn ở tiêu đề, mô tả, thân bài và nhãn nguồn', (_n, marker) => {
    const { file: _f, warnings: _w, ...ok } = parseHealthArticle(file(), 'a.md');
    expect(guardHealthArticle({ ...ok, title: `T ${marker}` }, 'sạch').join()).toMatch(/chờ duyệt/);
    expect(guardHealthArticle({ ...ok, description: `D ${marker}` }, 'sạch').join()).toMatch(/chờ duyệt/);
    expect(guardHealthArticle({ ...ok, bodyHtml: `<p>${marker}</p>` }, 'sạch').join()).toMatch(/chờ duyệt/);
    expect(guardHealthArticle({ ...ok, sources: [{ label: marker, url: 'https://a.test' }] }, 'sạch').join()).toMatch(/chờ duyệt/);
    expect(guardHealthArticle(ok, `thân ${marker}`).join()).toMatch(/chờ duyệt/);
  });
  it('chữ thường gặp không bị chặn nhầm (cần, duyệt riêng lẻ, "Chủ duyệt" không có CẦN)', () => {
    const { file: _f, warnings: _w, ...ok } = parseHealthArticle(file(), 'a.md');
    for (const t of ['Cần rửa tay trước khi ăn', 'Bài được duyệt kỹ', 'Căn bếp sạch, nên duyệt lại thói quen', 'chờ đợi 20 giây']) {
      expect(guardHealthArticle({ ...ok, title: t }, 'sạch')).toEqual([]);
    }
  });
  it('foldForMarker: NFC, bỏ rộng bằng không, gộp khoảng trắng', () => {
    expect(foldForMarker('A\u200B  \u00A0B')).toBe('A B');
    expect(foldForMarker('Ầ'.normalize('NFD'))).toBe('Ầ');
  });
  it('giá trị phần đầu kiểu khối YAML hoặc bọc ngoặc kép bị chặn', () => {
    for (const v of ['|', '>', '|-', '>-', '>+', '"Tiêu đề"', "'Tiêu đề'"]) {
      expect(() => parseHealthArticle(file().replace('tieu_de: Rửa tay đúng cách: 5 bước', `tieu_de: ${v}`), 'a.md')).toThrow(HealthImportError);
    }
    expect(() => parseHealthArticle(file().replace('mo_ta: CDC hướng dẫn rửa tay 5 bước.', 'mo_ta: >'), 'a.md')).toThrow(/mo_ta/);
    expect(() => parseHealthArticle(file().replace('rua-tay-dung-cach', '"rua-tay-dung-cach"'), 'a.md')).toThrow(/slug_de_xuat/);
  });
  it('frontMatterProblems: dấu " ở giữa hay một ký tự đơn không bị chặn nhầm', () => {
    const fm = (t: string) => ({ scalars: new Map([['tieu_de', t]]) });
    expect(frontMatterProblems(fm('Bài "đúng cách" cho bé'))).toEqual([]);
    expect(frontMatterProblems(fm('"'))).toEqual([]);
    expect(frontMatterProblems(fm('Rửa tay > rửa nước'))).toEqual([]);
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
    status: 'DRAFT', updatedAt: new Date('2026-12-01T00:00:00Z'), updatedById: null, title: a.title, description: a.description, bodyHtml: a.bodyHtml, productIds: a.productIds, sources: a.sources, ...over,
  });
  it('chưa có: create; giống hệt: unchanged; khác nội dung: update CHỈ khi --overwrite', () => {
    expect(planHealthImport(a, undefined, false)).toEqual({ kind: 'create' });
    expect(planHealthImport(a, same(), false)).toEqual({ kind: 'unchanged' });
    for (const over of [{ title: 'cũ' }, { bodyHtml: '<p>cũ</p>' }, { productIds: [PID2] }, { sources: [] }]) {
      expect(planHealthImport(a, same(over), true)).toEqual({ kind: 'update' });
    }
  });
  it('bản ghi cùng slug khác nội dung: mặc định BỎ QUA (không rõ do tool tạo), kể cả nháp không ai sửa', () => {
    for (const over of [{ title: 'cũ' }, { bodyHtml: '<p>cũ</p>' }, { productIds: [PID2] }, { sources: [] }, { description: 'cũ' }]) {
      const r = planHealthImport(a, same(over), false);
      expect(r).toMatchObject({ kind: 'skip' });
      expect((r as { reason: string }).reason).toMatch(/--overwrite/);
    }
  });
  it('nguồn đọc từ jsonb có thể đổi thứ tự khoá (url trước label): vẫn là "không đổi"', () => {
    const jsonb = a.sources.map((s) => ({ url: s.url, label: s.label }));
    expect(planHealthImport(a, same({ sources: jsonb }), false)).toEqual({ kind: 'unchanged' });
    expect(planHealthImport(a, same({ sources: [...jsonb].reverse() }), true)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ sources: null }), true)).toEqual({ kind: 'update' });
  });
  it('bài ĐANG ĐĂNG luôn bị bỏ qua, kể cả có --overwrite', () => {
    for (const overwrite of [false, true]) expect(planHealthImport(a, same({ status: 'PUBLISHED', title: 'khác' }), overwrite)).toMatchObject({ kind: 'skip' });
  });
  it('giống hệt thì "unchanged" dù trạng thái là chờ duyệt hay admin đã sửa; khác thì bỏ qua trừ --overwrite', () => {
    expect(planHealthImport(a, same({ status: 'IN_REVIEW' }), false)).toEqual({ kind: 'unchanged' });
    expect(planHealthImport(a, same({ updatedById: 'u1' }), false)).toEqual({ kind: 'unchanged' });
    expect(planHealthImport(a, same({ status: 'IN_REVIEW', title: 'khác' }), true)).toEqual({ kind: 'update' });
    expect(planHealthImport(a, same({ status: 'IN_REVIEW', title: 'khác' }), false)).toMatchObject({ kind: 'skip' });
    expect(planHealthImport(a, same({ updatedById: 'u1', title: 'khác' }), false)).toMatchObject({ kind: 'skip' });
    expect(planHealthImport(a, same({ updatedById: 'u1', title: 'khác' }), true)).toEqual({ kind: 'update' });
  });
});

describe('isLocalDatabaseUrl: ?host= và ?hostaddr= đổi nơi kết nối thật', () => {
  it.each([
    'postgresql://u:p@localhost:5432/d?host=prod-db.internal',
    'postgresql://u:p@localhost:5432/d?hostaddr=10.1.2.3',
    'postgresql://u:p@127.0.0.1:5432/d?schema=public&host=db.example.com',
    'postgresql://u:p@localhost/d?host=/var/run/postgresql&hostaddr=10.0.0.1',
    'postgresql://u:p@localhost/d?host=localhost.evil.com',
    'postgresql://u:p@db.example.com/d?host=/tmp',
  ])('từ xa: %s', (u) => expect(isLocalDatabaseUrl(u)).toBe(false));
  it.each(['postgresql://u:p@localhost/d?host=/var/run/postgresql', 'postgresql://u:p@localhost/d?host=/tmp', 'postgresql://u:p@localhost:5432/d?schema=public&sslmode=disable'])('máy này: %s', (u) => {
    expect(isLocalDatabaseUrl(u)).toBe(true);
  });
});

describe('databaseLabel / checkDbGate', () => {
  const LOCAL = 'postgresql://tubu:secretpw@localhost:5432/tubudb';
  it('nhãn user@host:port/db, không có mật khẩu; ?host= hiện host thật; cổng mặc định 5432', () => {
    expect(databaseLabel(LOCAL)).toBe('tubu@localhost:5432/tubudb');
    expect(databaseLabel('postgresql://tubu:secretpw@localhost/tubudb?host=prod-db.internal')).toBe('tubu@prod-db.internal:5432/tubudb');
    expect(databaseLabel(LOCAL)).not.toContain('secretpw');
  });
  it.each([undefined, '', 'không phải url', 'postgresql://u:p@localhost:5432'])('thiếu/hỏng URL %j: label null', (u) => expect(databaseLabel(u)).toBeNull());
  it('thiếu/hỏng DATABASE_URL: từ chối cả dry-run lẫn khi có --allow-remote và --confirm-db khớp chuỗi cũ', () => {
    for (const url of [undefined, '', 'rác']) {
      for (const apply of [false, true]) {
        const g = checkDbGate({ url, apply, allowRemote: true, confirmDb: '(không đọc được DATABASE_URL)' });
        expect(g.ok).toBe(false);
      }
    }
  });
  it('dry-run local: qua mà không cần --confirm-db', () => {
    expect(checkDbGate({ url: LOCAL, apply: false, allowRemote: false, confirmDb: undefined })).toEqual({ ok: true, label: 'tubu@localhost:5432/tubudb' });
  });
  it('MỌI --apply cần --confirm-db đúng nhãn, kể cả DB local', () => {
    expect(checkDbGate({ url: LOCAL, apply: true, allowRemote: false, confirmDb: undefined })).toMatchObject({ ok: false, message: expect.stringContaining('--confirm-db=tubu@localhost:5432/tubudb') });
    expect(checkDbGate({ url: LOCAL, apply: true, allowRemote: false, confirmDb: 'localhost:5432/tubudb' }).ok).toBe(false);
    expect(checkDbGate({ url: LOCAL, apply: true, allowRemote: false, confirmDb: 'tubu@localhost:5432/tubudb' }).ok).toBe(true);
  });
  it('DB từ xa: cần --allow-remote (cả dry-run); apply cần thêm --confirm-db', () => {
    const remote = 'postgresql://tubu:pw@db.example.com:5432/prod';
    expect(checkDbGate({ url: remote, apply: false, allowRemote: false, confirmDb: undefined }).ok).toBe(false);
    expect(checkDbGate({ url: remote, apply: false, allowRemote: true, confirmDb: undefined }).ok).toBe(true);
    expect(checkDbGate({ url: remote, apply: true, allowRemote: true, confirmDb: undefined }).ok).toBe(false);
    expect(checkDbGate({ url: remote, apply: true, allowRemote: true, confirmDb: 'tubu@db.example.com:5432/prod' }).ok).toBe(true);
  });
  it('URL local giả có ?host=: coi là từ xa, nhãn lộ host thật', () => {
    const sneaky = 'postgresql://tubu:pw@localhost:5432/prod?host=prod-db.internal';
    const g = checkDbGate({ url: sneaky, apply: false, allowRemote: false, confirmDb: undefined });
    expect(g).toMatchObject({ ok: false, message: expect.stringContaining('prod-db.internal') });
  });
});

describe('productProblems', () => {
  const found = new Map([
    ['ok', { isActive: true, approvalStatus: 'APPROVED' }],
    ['off', { isActive: false, approvalStatus: 'APPROVED' }],
    ['pending', { isActive: true, approvalStatus: 'PENDING_REVIEW' }],
    ['rejected', { isActive: true, approvalStatus: 'REJECTED' }],
  ]);
  it('chỉ id có, đang hoạt động và đã duyệt là sạch', () => {
    expect(productProblems(['ok'], found)).toEqual([]);
    expect(productProblems(['gone'], found)[0]).toMatch(/không có trong DB/);
    expect(productProblems(['off'], found)[0]).toMatch(/đã tắt/);
    expect(productProblems(['pending'], found)[0]).toMatch(/chưa được duyệt \(PENDING_REVIEW\)/);
    expect(productProblems(['rejected'], found)[0]).toMatch(/REJECTED/);
    expect(productProblems(['ok', 'gone', 'off'], found)).toHaveLength(2);
  });
});

describe('describeImport (nội dung dry-run)', () => {
  const a = parseHealthArticle(file(), 'a.md');
  const old = (over: Partial<ExistingArticle> = {}): ExistingArticle => ({
    status: 'DRAFT', updatedAt: new Date(0), updatedById: null, title: a.title, description: a.description, bodyHtml: a.bodyHtml, productIds: a.productIds, sources: a.sources, ...over,
  });
  it('bài mới: in mô tả, nguồn nhãn -> link, id sản phẩm', () => {
    const t = describeImport(a, undefined).join('\n');
    expect(t).toContain(a.description);
    for (const s of a.sources) expect(t).toContain(`${s.label} -> ${s.url}`);
    expect(t).toContain(PID1);
    expect(t).toContain(PID2);
  });
  it('bài mới không gắn sản phẩm: ghi "(không)"', () => {
    expect(describeImport({ ...a, productIds: [] }, undefined).join('\n')).toContain('id sản phẩm gắn: (không)');
  });
  it('cập nhật: chỉ trường đổi, dạng cũ -> mới', () => {
    const lines = describeImport(a, old({ title: 'Tiêu đề cũ', description: 'Mô tả cũ', productIds: [PID2], sources: [{ label: 'Cũ', url: 'https://cu.test' }], bodyHtml: '<p>cũ</p>' }));
    expect(lines).toHaveLength(5);
    expect(lines.join('\n')).toContain(`tiêu đề: "Tiêu đề cũ" -> "${a.title}"`);
    expect(lines.join('\n')).toContain('mô tả: "Mô tả cũ"');
    expect(lines.join('\n')).toContain(`id sản phẩm: [${PID2}] -> [${PID1}, ${PID2}]`);
    expect(lines.join('\n')).toContain('nguồn: Cũ -> https://cu.test ->');
    expect(lines.join('\n')).toMatch(/thân bài: \d+ -> \d+ ký tự/);
  });
  it('cập nhật mà không trường nào đổi: không có dòng', () => {
    expect(describeImport(a, old())).toEqual([]);
  });
});

describe('articleWarnings (cú pháp không hỗ trợ)', () => {
  it.each([
    ['![ảnh](https://a.test/x.png)', /ảnh markdown/],
    ['Xem [trang này](https://a.test/x) nhé', /link markdown/],
    ['> trích dẫn', /trích dẫn/],
    ['#### Đề mục bốn', /cấp 4/],
    ['Có <script>x</script> thẻ', /HTML thô/],
    ['| a | b |', /bảng/],
    ['```\ncode\n```', /khối code/],
  ])('%j', (body, re) => expect(articleWarnings(body, []).join()).toMatch(re));
  it('thân bài đúng cú pháp hỗ trợ: không cảnh báo; ảnh không bị báo thêm là link', () => {
    expect(articleWarnings('## Đề mục\n\n- một\n- hai\n\n1. ba\n\n**đậm** và chữ thường. a < b', [])).toEqual([]);
    expect(articleWarnings('![x](https://a.test/x.png)', []).filter((w) => /link markdown/.test(w))).toEqual([]);
  });
  it('nguồn http:// hoặc ngoặc lệch bị cảnh báo', () => {
    expect(articleWarnings('', [{ label: 'A', url: 'http://a.test/x' }]).join()).toMatch(/http/);
    expect(articleWarnings('', [{ label: 'W', url: 'https://en.wikipedia.org/wiki/Foo_(bar' }]).join()).toMatch(/ngoặc lệch/);
    expect(articleWarnings('', [{ label: 'W', url: 'https://en.wikipedia.org/wiki/Foo_(bar)' }])).toEqual([]);
  });
  it('parseHealthArticle gắn cảnh báo vào kết quả mà không chặn nhập', () => {
    const a = parseHealthArticle(file({ body: `Xem [chỗ này](https://a.test) nhé.\n\n## Nguồn tham khảo\n\n1. A: https://a.test/x\n` }), 'a.md');
    expect(a.warnings.join()).toMatch(/link markdown/);
  });
});

describe('script import-health-articles.ts: ghi có điều kiện, dùng đúng URL đã kiểm', () => {
  const src = readFileSync(join(__dirname, '../../../scripts/import-health-articles.ts'), 'utf8');
  it('dùng updateMany có slug + status + updatedAt, không dùng update theo slug', () => {
    expect(src).toMatch(/updateMany\(\{ where: \{ slug: a\.slug, status: [^}]*updatedAt: old!\.updatedAt/);
    expect(src).not.toMatch(/article\.update\(/);
    expect(src).toMatch(/bị sửa đồng thời/);
  });
  it('PrismaClient nhận datasources từ chính URL đã kiểm, sau checkDbGate', () => {
    expect(src).toMatch(/new PrismaClient\(\{ datasources: \{ db: \{ url: url! \} \} \}\)/);
    expect(src.indexOf('checkDbGate(')).toBeGreaterThan(-1);
    expect(src.indexOf('checkDbGate(')).toBeLessThan(src.indexOf('new PrismaClient'));
  });
  it('chỉ ghi DB trong khối apply; tổng kết in trong finally (kể cả khi lỗi giữa chừng)', () => {
    expect(src.indexOf('prisma.article.create(')).toBeGreaterThan(src.indexOf('if (apply) {'));
    expect(src).toMatch(/finally \{\s*console\.log\(`\\nTổng:/);
  });
  it('sản phẩm lỗi chặn --apply trừ --allow-missing-products', () => {
    expect(src).toMatch(/apply && !allowMissingProducts[\s\S]*return 2/);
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
