import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import { ArticlesService } from './articles.service';

/** 23 bài đang đăng trên tubutree.com ngày 23/12/2026 (slug, chủ đề, tiêu đề, slug sản phẩm gắn kèm), mới đăng trước. API công khai không trả từ khoá chính nên để trống. */
const LIVE: ReadonlyArray<readonly [slug: string, topic: string, title: string, products: readonly string[]]> = [
  ['thong-gio-va-bao-ho-khi-don-dep', 'song-xanh', 'Thông gió và đồ bảo hộ khi dọn dẹp: những việc nhỏ nhưng quan trọng', ['lau-da-nang-fuwa3e-2l-9aa0ed', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 've-sinh-nha-tam-va-toilet-fuwa3e-500ml-b6da92']],
  ['nuoc-rua-chen-nuot-nham-dinh-mat', 'da-tay-rua-chen', 'Nước rửa chén: có gì bên trong, và làm gì khi dính mắt hoặc nuốt nhầm', ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'refill-nuoc-rua-chen-fuwa3e-10l-69f244', 'combo-3-chai-nuoc-rua-chen-fuwa3e-500ml-59e605']],
  ['nam-moc-trong-nha-lau-sach-va-giu-kho', 'mua-lanh', 'Nấm mốc trong nhà: lau sạch thế nào và giữ khô ra sao theo EPA', ['lau-da-nang-fuwa3e-2l-9aa0ed', 've-sinh-nha-tam-va-toilet-fuwa3e-500ml-b6da92', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309']],
  ['khong-tron-cac-chat-tay-rua-voi-nhau', 'nha-sach-tre-nho', 'Không trộn các chất tẩy rửa với nhau: thuốc tẩy, giấm, amoniac và khí độc', ['lau-da-nang-fuwa3e-2l-9aa0ed', 've-sinh-nha-tam-va-toilet-fuwa3e-500ml-b6da92', 'nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f']],
  ['cat-giu-chat-tay-rua-khi-nha-co-tre-nho', 'nha-sach-tre-nho', 'Cất giữ chất tẩy rửa khi nhà có trẻ nhỏ: 5 thói quen theo NHS và Poison Control', ['nuoc-giat-cho-be-pineboo-500ml-3952e8', 'bot-rua-binh-sua-cho-be-pineboo-500ml-91e8c5', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309']],
  ['enzyme-trong-nuoc-giat-nuoc-rua-chen', 'da-tay-rua-chen', 'Enzyme trong nước rửa chén: làm việc gì, và nhãn "có enzyme" chưa cho biết điều gì', ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'refill-nuoc-rua-chen-fuwa3e-10l-69f244', 'gel-rua-chen-cho-may-fuwa3e-500ml-f9915e']],
  ['caffeine-moi-ngay-bao-nhieu-la-vua-moc-cua-efsa', 'an-uong-lanh-manh', 'Caffeine mỗi ngày bao nhiêu là vừa? Mốc tham khảo của EFSA', ['ca-phe-muoi-tui-50x16g-9fbabb', 'ca-phe-sau-rieng-tui-20x20g-746f71', 'ca-phe-muoi-c-sea-dam-da-thom-beo-chuan-gu-hue-hop-16g-x-10-goi-a50737']],
  ['cho-be-an-dau-phong-va-hat-khuyen-cao-cua-my', 'me-va-be', 'Cho bé ăn đậu phộng và các loại hạt: khuyến cáo của Mỹ và lời nhắc hỏi bác sĩ nhi', ['bot-rua-tay-cho-be-pineboo-300ml-de31c8', 'bot-rua-binh-sua-cho-be-pineboo-500ml-91e8c5', 'nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345']],
  ['duong-hoa-dua-mat-hoa-dua-van-la-duong-tu-do', 'an-uong-lanh-manh', 'Đường hoa dừa, mật hoa dừa: nguồn gốc khác nhưng vẫn tính vào lượng đường tự do', ['duong-hoa-dua-sokfarm-hu-thuy-tinh-150g-b67af3', 'mat-co-dac-sokfarm-hop-12-goi-9139b9', 'mat-hoa-dua-co-dac-sokfarm-b0d1de']],
  ['da-tay-kho-ngua-khi-rua-chen-lau-don', 'da-tay-rua-chen', 'Da tay khô, ngứa khi rửa chén và lau dọn: nguyên nhân thường gặp và cách giảm tiếp xúc', ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'gel-rua-chen-cho-may-fuwa3e-500ml-f9915e', 'gel-rua-chen-cho-may-fuwa3e-2000ml-ea1def']],
  ['giam-nhua-dung-mot-lan-nap-lai-chai', 'song-xanh', 'Giảm nhựa dùng một lần trong nhà: nạp lại chai giúp được gì, chưa giúp được gì', ['refill-nuoc-rua-chen-fuwa3e-10l-69f244', 'refill-nuoc-giat-bac-ha-fuwa3e-10l-a5ea8f', 'refill-nuoc-lau-san-sa-chanh-fuwa3e-10l-b63811', 'refill-nuoc-rua-tay-dang-bot-fuwa3e-10l-ab8688']],
  ['ve-sinh-binh-sua-va-do-an-uong-cho-be', 'me-va-be', 'Vệ sinh bình sữa và đồ ăn uống của bé theo hướng dẫn của CDC', ['bot-rua-binh-sua-cho-be-pineboo-500ml-91e8c5', 'bot-rua-binh-sua-cho-be-pineboo-50ml-1b6f77', 'bot-rua-tay-cho-be-pineboo-300ml-de31c8']],
  ['giat-quan-ao-cho-be-co-can-nuoc-giat-rieng', 'me-va-be', 'Giặt quần áo cho bé: có cần nước giặt riêng không?', ['nuoc-giat-cho-be-pineboo-500ml-3952e8', 'nuoc-giat-cho-be-pineboo-2-1l-22a73c', 'nuoc-giat-huong-cam-fuwa3e-500ml-2d5635']],
  ['rua-rau-cu-qua-truoc-khi-an', 'an-sach-rau-cu', 'Rau củ quả: rửa thế nào trước khi ăn?', ['nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345', 'nuoc-rua-chen-fuwa3e-500ml-185d77', 'nuoc-rua-tay-dang-bot-fuwa3e-2l-361ad0']],
  ['rua-tay-5-buoc-20-giay', 'nha-sach-tre-nho', 'Rửa tay đúng cách: 5 bước, ít nhất 20 giây', ['nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345', 'bot-rua-tay-cho-be-pineboo-300ml-de31c8', 'nuoc-rua-tay-dang-gel-fuwa3e-300ml-37dfc0']],
  ['doc-nhan-san-pham-tay-rua', 'song-xanh', 'Đọc nhãn sản phẩm tẩy rửa: "không chứa", "ít VOC", "từ thiên nhiên" cho biết gì và chưa cho biết gì', ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'nuoc-giat-cho-be-pineboo-500ml-3952e8', 'refill-nuoc-rua-chen-fuwa3e-10l-69f244']],
  ['khong-khi-trong-nha-voc-xit-thom-nuoc-lau', 'song-xanh', 'Không khí trong nhà: xịt thơm, nước lau và hóa chất gia dụng thải ra điều gì?', ['nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'lau-da-nang-fuwa3e-2l-9aa0ed', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 'xit-khu-mui-o-to-fuwa3e-150ml-f33f4a']],
  ['huong-lieu-56-chat-ghi-nhan-chau-au', 'toc-da-dau', 'Hương liệu trong mỹ phẩm: vì sao châu Âu bắt ghi tên thêm 56 chất có thể gây dị ứng', ['dau-goi-fuselab-500g-072dcb', 'gel-tam-fuselab-500g-229dd5', 'dau-goi-thao-duoc-po-lang-300g-77bb42', 'sua-tam-visante-chiet-xuat-sam-400ml-2f0149']],
  ['qua-tet-ca-phe', 'qua-bieu-suc-khoe', 'Quà Tết cà phê: gợi ý hộp quà cho người mê cà phê', ['ca-phe-muoi-c-sea-dam-da-thom-beo-chuan-gu-hue-hop-16g-x-10-goi-a50737', 'ca-phe-trung-ahano-chuan-vi-ha-noi-thom-ngay-kho-cuong-4f0d97', 'ca-phe-muoi-tui-50x16g-9fbabb', 'ca-phe-sau-rieng-thom-beo-durica-le-plateau-hop-g-x-10-goi-2c9db2']],
  ['qua-tet-cho-bo-me', 'qua-bieu-suc-khoe', 'Quà Tết cho bố mẹ: gợi ý theo thói quen ăn uống', ['sua-hat-gao-lut-nay-mam-bh-nong-lon-400g-e0cafb', 'hop-thiec-banh-mam-hat-rong-bien-225g-ca06ae', 'tra-gao-lut-ray-dau-den-bh-nong-500g-0d8278', 'hop-thiec-banh-mam-hat-yen-mach-225g-091083']],
  ['giat-chan-man-cuoi-nam', 'mua-lanh', 'Giặt chăn màn cuối năm: cách giặt, phơi và cất', ['nuoc-giat-huong-bac-ha-fuwa3e-3-5l-1aa0a7', 'refill-nuoc-giat-cam-fuwa3e-10l-dc4433', 'nuoc-giat-huong-cam-fuwa3e-3-5l-a0090c']],
  ['don-nha-don-tet-lich-don-tung-phong', 'mua-lanh', 'Dọn nhà đón Tết: lịch dọn từng phòng trong 4 tuần', ['nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 'combo-3-chai-ve-sinh-nha-tam-va-toilet-fuwa3e-500ml-ff7cfb', 'nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'refill-nuoc-lau-san-que-fuwa3e-10l-fe82e8']],
  ['cach-lau-ban-tho-ngay-tet', 'mua-lanh', 'Cách lau bàn thờ ngày Tết: chuẩn bị và lưu ý', ['nuoc-lau-ban-tho-fuwa3e-500ml-2a9b22', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 'lau-san-que-500ml-258017']],
];

interface Row {
  id: string;
  slug: string;
  title: string;
  topicId: string | null;
  topic: { slug: string; name: string; isActive: boolean } | null;
  productIds: string[];
  focusKeyword: string | null;
  status: string;
  publishedAt: Date;
  [k: string]: unknown;
}

const T0 = Date.parse('2026-12-20T00:00:00.000Z');
/** Bài thứ `age` tính từ mới nhất. */
const article = (age: number, slug: string, topic: string | null, title: string, productIds: readonly string[] = [], over: Partial<Row> = {}): Row => ({
  id: `id-${slug}`,
  slug,
  title,
  description: 'Mô tả',
  coverImage: null,
  coverAlt: null,
  bodyHtml: '<p>x</p>',
  topicId: topic,
  topic: topic ? { slug: topic, name: topic, isActive: true } : null,
  productIds: [...productIds],
  focusKeyword: null,
  faq: [],
  sources: [],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: null,
  status: 'PUBLISHED',
  publishedAt: new Date(T0 - age * 3_600_000),
  contentUpdatedAt: new Date(T0),
  ...over,
});
const live = () => LIVE.map(([slug, topic, title, products], i) => article(i, slug, topic, title, products));

type Where = { status?: string; topicId?: string; id?: { not?: string; notIn?: string[]; in?: string[] } };
/** Bảng `articles` trong bộ nhớ: lọc, xếp mới nhất trước và cắt `take` như Postgres, để test đo kết quả khách thấy chứ không đo tham số truy vấn. */
function serve(rows: Row[]) {
  const findMany = jest.fn(async ({ where, take }: { where: Where; take?: number }) =>
    rows
      .filter((r) => (!where.status || r.status === where.status) && (!where.topicId || r.topicId === where.topicId))
      .filter((r) => r.id !== where.id?.not && !where.id?.notIn?.includes(r.id) && (!where.id?.in || where.id.in.includes(r.id)))
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || (a.id < b.id ? 1 : -1))
      .slice(0, take),
  );
  const findFirst = jest.fn(async ({ where }: { where: { slug: string } }) => rows.find((r) => r.slug === where.slug && r.status === 'PUBLISHED') ?? null);
  const catalog = { cardsByIds: jest.fn(async () => []), list: jest.fn(async () => ({ data: [] })) };
  const svc = new ArticlesService({ article: { findMany, findFirst } } as unknown as PrismaService, catalog as unknown as CatalogService, {} as never);
  const related = async (slug: string) => (await svc.getPublished(slug)).related.map((r) => r.slug);
  return { svc, related, findMany };
}

describe('bài liên quan: 23 bài đang đăng', () => {
  it('Quà Tết cho bố mẹ: không gợi ý bài nuốt nhầm nước rửa chén hay bài thông gió', async () => {
    expect(await serve(live()).related('qua-tet-cho-bo-me')).toEqual(['qua-tet-ca-phe']);
  });

  it('Quà Tết cà phê: chỉ bài quà Tết và bài cà phê', async () => {
    expect(await serve(live()).related('qua-tet-ca-phe')).toEqual(['qua-tet-cho-bo-me', 'caffeine-moi-ngay-bao-nhieu-la-vua-moc-cua-efsa']);
  });

  it('bài thông gió không còn là bài bù mặc định, chỉ đứng dưới bài cùng chủ đề hoặc cùng sản phẩm', async () => {
    const s = serve(live());
    const under: string[] = [];
    for (const [slug] of LIVE) if ((await s.related(slug)).includes('thong-gio-va-bao-ho-khi-don-dep')) under.push(slug);
    expect(under.sort()).toEqual([
      'giam-nhua-dung-mot-lan-nap-lai-chai',
      'khong-khi-trong-nha-voc-xit-thom-nuoc-lau',
      'khong-tron-cac-chat-tay-rua-voi-nhau',
      'nam-moc-trong-nha-lau-sach-va-giu-kho',
    ]);
  });

  it('bài không có bài nào gần nghĩa: trả rỗng, không bù bài lạ', async () => {
    const s = serve(live());
    expect(await s.related('huong-lieu-56-chat-ghi-nhan-chau-au')).toEqual([]);
    expect(await s.related('rua-rau-cu-qua-truoc-khi-an')).toEqual([]);
  });

  it('không bài nào gợi ý chính nó, trùng nhau hoặc quá 3 bài', async () => {
    const s = serve(live());
    for (const [slug] of LIVE) {
      const r = await s.related(slug);
      expect(r).not.toContain(slug);
      expect(new Set(r).size).toBe(r.length);
      expect(r.length).toBeLessThanOrEqual(3);
    }
  });
});

describe('bài liên quan: chấm điểm', () => {
  const me = (over: Partial<Row> = {}, title = 'Giặt áo len mùa lạnh', products: string[] = []) => article(0, 'me', 'giat', title, products, over);

  it('điểm cao đứng trước bài mới hơn; bằng điểm thì mới hơn đứng trước', async () => {
    const s = serve([me({}, undefined, ['p1']), article(1, 'moi', 'giat', 'Phơi đồ'), article(2, 'moi-nhi', 'giat', 'Ủi đồ'), article(3, 'cu-chung-mon', 'giat', 'Xả vải', ['p1'])]);
    expect(await s.related('me')).toEqual(['cu-chung-mon', 'moi', 'moi-nhi']);
  });

  it('khác chủ đề: một sản phẩm chung hoặc một cụm từ chung chưa đủ; hai tín hiệu thì đủ', async () => {
    const s = serve([
      me({}, undefined, ['p1', 'p2']),
      article(1, 'mot-mon', 'khac', 'Bài khác', ['p1']),
      article(2, 'mot-cum', 'khac', 'Áo len cũ'),
      article(3, 'hai-mon', 'khac', 'Bài nữa', ['p2', 'p1']),
      article(4, 'mon-va-cum', 'khac', 'Áo len mới', ['p1']),
    ]);
    expect(await s.related('me')).toEqual(['hai-mon', 'mon-va-cum']);
  });

  it('từ khoá chính cũng được tính, gõ không dấu vẫn khớp', async () => {
    const s = serve([me({ focusKeyword: 'ao len, mua lanh' }, 'Bài một'), article(1, 'kia', 'khac', 'Giữ áo len bền trong mùa lạnh')]);
    expect(await s.related('me')).toEqual(['kia']);
  });

  it('từ chung chung không tính là trùng', async () => {
    const s = serve([me({}, 'Thói quen ăn uống: những sản phẩm cần biết'), article(1, 'kia', 'khac', 'Thói quen ăn uống và những sản phẩm cần biết')]);
    expect(await s.related('me')).toEqual([]);
  });

  it('hai bài đều chưa có chủ đề không phải là cùng chủ đề', async () => {
    const s = serve([article(0, 'me', null, 'Bài một'), article(1, 'kia', null, 'Bài hai')]);
    expect(await s.related('me')).toEqual([]);
  });

  it('bài nháp không bao giờ được gợi ý', async () => {
    const s = serve([me(), article(1, 'nhap', 'giat', 'Phơi đồ', [], { status: 'DRAFT' })]);
    expect(await s.related('me')).toEqual([]);
  });

  it('bài bị gỡ giữa hai lần đọc thì rơi ra, không làm trang lỗi', async () => {
    const rows = [me(), article(1, 'con', 'giat', 'Phơi đồ'), article(2, 'vua-go', 'giat', 'Ủi đồ')];
    const s = serve(rows);
    const read = s.findMany.getMockImplementation()!;
    s.findMany.mockImplementationOnce(async (arg) => {
      const out = await read(arg);
      rows[2]!.status = 'DRAFT';
      return out;
    });
    expect(await s.related('me')).toEqual(['con']);
  });
});

describe('bài liên quan: bài tai nạn, an toàn không nằm dưới bài quà tặng', () => {
  it.each([
    'Nuốt nhầm nước rửa chén thì làm gì',
    'Hóa chất độc hại trong bếp',
    'Hoá chất độc hại trong bếp',
    'Sơ cứu khi bị bỏng',
    'Trẻ hóc dị vật',
    'An toàn điện trong nhà',
    'Đồ bảo hộ khi dọn dẹp',
    'NGỘ ĐỘC thực phẩm ngày Tết',
    'Quà Tết cho bé: đồ chơi dễ gây hóc',
    'Thông gió khi dọn nhà',
    'Trẻ bị phỏng nước sôi',
    'Không nên trộn thuốc tẩy với giấm',
    'Uống phải nước lau sàn',
    'Hít phải hơi cay',
    'Trẻ nuốt pin cúc áo',
    'Bị giật điện khi dọn nhà',
    'Rò rỉ gas',
    'Trúng độc nấm',
    'Trẻ té ngã trong nhà tắm',
    'Dị ứng đậu phộng ở trẻ',
    'Để nước lau sàn xa tầm tay trẻ em',
    'An toàn khi ăn quà vặt cổng trường',
    'An toàn thực phẩm khi chọn quà Tết',
    'Nuot nham nuoc rua chen',
  ])('"%s": cùng chủ đề, chung sản phẩm vẫn không hiện dưới bài quà', async (title) => {
    const s = serve([article(0, 'qua', 'qua-bieu', 'Hộp quà Tết', ['p1', 'p2']), article(1, 'tai-nan', 'qua-bieu', title, ['p1', 'p2'])]);
    expect(await s.related('qua')).toEqual([]);
  });

  it.each(['Phòng hoả hoạn dịp Tết', 'Phòng hỏa hoạn dịp Tết', 'HỎA HOẠN dịp Tết', 'Cất hoá chất trong nhà', 'Cất hóa chất trong nhà'].flatMap((t) => [['NFC', t.normalize('NFC')], ['NFD', t.normalize('NFD')]]))(
    'chữ cảnh báo đặt dấu kiểu nào cũng bị chặn dưới bài quà (%s "%s")',
    async (_, title) => {
      const s = serve([
        article(0, 'qua', 'qua-bieu', 'Hộp quà Tết', ['p1', 'p2']),
        article(1, 'canh-bao', 'qua-bieu', title!, ['p1', 'p2']),
        article(2, 'thuong', 'qua-bieu', 'Hoa chất lượng cho mẹ', ['p1', 'p2']),
      ]);
      expect(await s.related('qua')).toEqual(['thuong']);
    },
  );

  it.each([
    ['tiêu đề có "quà"', 'song-xanh', 'Gói quà bằng vải', null],
    ['chủ đề quà biếu', 'qua-bieu-suc-khoe', 'Trà gạo lứt cho bố mẹ', null],
    ['từ khoá gõ không dấu', 'song-xanh', 'Hộp trà cuối năm', 'qua tet'],
    ['chữ "tặng"', 'song-xanh', 'Tặng gì cho gia đình có con nhỏ', null],
    ['chữ "biếu"', 'song-xanh', 'Biếu gì cho ông bà ngày Tết', null],
    ['chữ "giỏ Tết"', 'song-xanh', 'Giỏ Tết cho gia đình có con nhỏ', null],
    ['từ khoá không dấu "set qua"', 'song-xanh', 'Chọn đồ cho mẹ bầu', 'set qua cho me bau'],
    ['từ khoá không dấu "qua sinh nhat"', 'song-xanh', 'Sinh nhật bé', 'qua sinh nhat cho be'],
  ])('nhận ra bài quà tặng qua %s', async (_, topic, title, focusKeyword) => {
    const s = serve([article(0, 'qua', topic, title, ['p1'], { focusKeyword }), article(1, 'tai-nan', topic, 'Sơ cứu khi bị bỏng', ['p1']), article(2, 'thuong', topic, 'Chọn trà ngon', ['p1'])]);
    expect(await s.related('qua')).toEqual(['thuong']);
  });

  it.each([
    ['nha-sach-tre-nho', 'Tặng gì cho gia đình có con nhỏ', []],
    ['da-tay-rua-chen', 'Set tân gia tặng bạn: nước rửa chén', ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'refill-nuoc-rua-chen-fuwa3e-10l-69f244']],
    ['me-va-be', 'Quà tặng đầy tháng cho bé', []],
  ])('thêm bài quà vào chủ đề "%s" của kho thật: không gợi ý bài cảnh báo nào', async (topic, title, products) => {
    const related = await serve([article(-1, 'moi', topic, title, products), ...live()]).related('moi');
    for (const slug of related) expect(slug).not.toMatch(/nuot-nham|khong-tron|cat-giu|thong-gio|dau-phong|kho-ngua|tay-rua/);
  });

  it('một cụm ba tiếng chung ("Tết Nguyên Đán") chỉ là một tín hiệu, chưa đủ cho bài khác chủ đề', async () => {
    const s = serve([
      article(0, 'qua', 'qua-bieu', 'Quà Tết Nguyên Đán cho bố mẹ'),
      article(1, 'thong-gio', 'song-xanh', 'Thông gió khi dọn nhà đón Tết Nguyên Đán'),
      article(2, 'ban-tho', 'mua-lanh', 'Lau bàn thờ dịp Tết Nguyên Đán'),
      article(3, 'don-nha', 'mua-lanh', 'Dọn nhà dịp Tết Nguyên Đán'),
    ]);
    expect(await s.related('qua')).toEqual([]);
    expect(await s.related('thong-gio')).toEqual([]);
  });

  it('bài quà nằm ở chủ đề thường: cùng chủ đề chưa đủ, phải là bài quà hoặc chung sản phẩm', async () => {
    const s = serve([
      article(0, 'qua', 'me-va-be', 'Quà đầy tháng', ['p1']),
      article(1, 'la', 'me-va-be', 'Giặt khăn sữa'),
      article(2, 'chung-mon', 'me-va-be', 'Chọn bình sữa', ['p1']),
      article(3, 'qua-khac', 'me-va-be', 'Quà thôi nôi'),
    ]);
    expect(await s.related('qua')).toEqual(['chung-mon', 'qua-khac']);
  });

  it('"quả" không phải "quà", "khi đọc" không phải "khí độc"', async () => {
    const s = serve([article(0, 'rau', 'an-sach', 'Rau củ quả: rửa thế nào'), article(1, 'tai-nan', 'an-sach', 'Nuốt nhầm nước rửa chén')]);
    expect(await s.related('rau')).toEqual(['tai-nan']);
    const t = serve([article(0, 'qua', 'qua-bieu', 'Hộp quà Tết'), article(1, 'nhan', 'qua-bieu', 'Điều cần nhớ khi đọc nhãn trà')]);
    expect(await t.related('qua')).toEqual(['nhan']);
  });
});

describe('bài liên quan: số truy vấn và khuôn dữ liệu', () => {
  it('nhiều nhất hai lần đọc; không có bài đạt điểm thì chỉ một', async () => {
    const s = serve(live());
    await s.related('nuoc-rua-chen-nuot-nham-dinh-mat');
    expect(s.findMany).toHaveBeenCalledTimes(2);
    s.findMany.mockClear();
    await s.related('huong-lieu-56-chat-ghi-nhan-chau-au');
    expect(s.findMany).toHaveBeenCalledTimes(1);
  });

  it('khuôn mỗi bài giữ nguyên, không lộ id, sản phẩm hay từ khoá', async () => {
    const { related } = await serve(live()).svc.getPublished('qua-tet-cho-bo-me');
    expect(Object.keys(related[0]!).sort()).toEqual(['coverAlt', 'coverImage', 'description', 'publishedAt', 'slug', 'title', 'topic', 'updatedAt']);
  });
});
