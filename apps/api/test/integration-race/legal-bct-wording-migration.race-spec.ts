import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../../src/prisma/prisma.service';

/** Câu 690, 692 tới 696: sửa đúng từng câu của chính sách đã lưu cho hồ sơ Bộ Công Thương, trên Postgres THẬT. */
const SQL_PATH = join(__dirname, '../../prisma/migrations/20261229200000_bct_policy_wording/migration.sql');

const doc = (...lines: string[]) => ['Hiệu lực từ ngày 31/10/2026.', '', ...lines].join('\n');

const BEFORE: Record<string, string> = {
  'legal.doi-tra': doc(
    '- Tiền hoàn về Ví Tubu ngay khi yêu cầu được duyệt, hoặc về tài khoản ngân hàng của bạn trong 1 đến 3 ngày làm việc, miễn phí.',
    '- Tài khoản ngân hàng (chỉ với đơn bạn đã trả bằng chuyển khoản, ZaloPay, VNPAY hoặc tiền mặt khi nhận hàng): Tubu Tree chuyển khoản trong 1 đến 3 ngày làm việc kể từ khi duyệt, miễn phí, không giới hạn số tiền.',
    '- Đơn đã trả tiền trước (chuyển khoản hoặc Ví Tubu) khi huỷ được hoàn đủ số tiền đã trả. Bạn chọn nhận về Ví Tubu hoặc ngân hàng, cách xử lý như mục 7.',
  ),
  'legal.thanh-toan': doc(
    '- Hoàn về đâu: vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn. Đơn COD chưa giao chưa phát sinh khoản thu nên không có tiền cần hoàn.',
    '- Thời gian: 7 ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu (với đổi trả là kể từ khi nhận lại và kiểm tra sản phẩm). Thời gian ghi có còn phụ thuộc ngân hàng.',
  ),
  'legal.khieu-nai': doc('- Yêu cầu đổi trả được phản hồi trong 1 ngày làm việc.', '- Xác nhận: trong 1 ngày làm việc, Tubu Tree báo bạn đã nhận được.'),
  'legal.dieu-khoan': doc(
    'Tubu Tree vẫn là người bán, chịu trách nhiệm về sản phẩm.',
    '## 9. Cộng tác viên, đại lý và gian hàng',
    '- Hoa hồng được tính trên đơn do link hoặc gian hàng của bạn giới thiệu.',
    '- Gian hàng của bạn sẽ bị ẩn.',
  ),
  'legal.gia': doc('- Phần hàng giao thẳng từ kho nhà cung cấp: phí theo mức của kho đó, hiện ở giỏ hàng.'),
  'legal.van-chuyen': doc(
    '- Hàng giao từ kho nhà cung cấp: nhà cung cấp tự đóng gói và bàn giao cho đơn vị vận chuyển.',
    'Phí được tính cho từng kiện hàng và hiển thị ở giỏ hàng, bước thanh toán trước khi bạn đặt.',
    'Phí vận chuyển do nhà cung cấp đặt (nếu chưa đặt, hệ thống dùng mức mặc định hiện là 30.000đ). Nhà cung cấp có thể miễn phí khi giá trị hàng của kiện đạt mức họ quy định.',
    '- Hoàn tiền: khi yêu cầu được chấp nhận, tiền được hoàn vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn, xem [Chính sách đổi trả](/chinh-sach/doi-tra).',
  ),
  'legal.bao-mat': doc('**Nếu bạn là cộng tác viên (CTV), đại lý hoặc chủ gian hàng**', 'Với CTV, đại lý và gian hàng đối tác, chúng tôi chỉ cho xem.'),
};
const KEYS = Object.keys(BEFORE);

describe('migration bct_policy_wording (real Postgres)', () => {
  let prisma: PrismaService;
  const sql = () => readFileSync(SQL_PATH, 'utf-8');
  const put = (key: string, value: string) =>
    prisma.systemConfig.upsert({ where: { key }, create: { key, value, category: 'legal' }, update: { value } });
  const read = async (key: string) => (await prisma.systemConfig.findUniqueOrThrow({ where: { key } })).value as string;
  const history = () => prisma.systemConfigHistory.findMany({ where: { key: { in: KEYS } } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  beforeEach(async () => {
    await prisma.systemConfigHistory.deleteMany({ where: { key: { in: KEYS } } });
    for (const key of KEYS) await put(key, BEFORE[key]!);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('thay đúng từng câu, một cách ghi hạn hoàn tiền, ghi lịch sử; chạy lại không đổi gì', async () => {
    expect(await prisma.$executeRawUnsafe(sql())).toBe(KEYS.length);
    const after = Object.fromEntries(await Promise.all(KEYS.map(async (k) => [k, await read(k)] as const)));
    const all = Object.values(after).join('\n');
    for (const gone of ['1 đến 3 ngày', 'VNPAY', 'ZaloPay', 'gian hàng', 'Gian hàng']) expect(all).not.toContain(gone);
    expect(after['legal.doi-tra']).toContain('trong 7 ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu (với đổi trả là kể từ khi nhận lại và kiểm tra sản phẩm)');
    expect(after['legal.doi-tra']).toContain('Đơn trả bằng Ví Tubu hoàn về Ví Tubu');
    expect(after['legal.doi-tra']).toContain('của bạn trong 7 ngày làm việc kể từ khi nhận lại và kiểm tra hàng, miễn phí.');
    expect(after['legal.gia']).toContain('phí theo mức của kho đó, hiện ở bước thanh toán trước khi bạn đặt.');
    expect(after['legal.van-chuyen']).toContain('hiển thị ở bước thanh toán trước khi bạn đặt.');
    expect(after['legal.van-chuyen']).toContain('hiện ở bước thanh toán trước khi bạn đặt. Một số kho');
    expect(after['legal.dieu-khoan']).toContain('đơn đến từ link hoặc trang giới thiệu của bạn.');
    expect(after['legal.thanh-toan']).toContain('về Ví Tubu ngay khi yêu cầu được duyệt');
    expect(after['legal.van-chuyen']).toContain('Hoàn tiền: tiền hoàn về Ví Tubu ngay khi yêu cầu được duyệt, hoặc về tài khoản ngân hàng bạn chọn trong 7 ngày làm việc kể từ khi Tubu Tree nhận lại và kiểm tra sản phẩm; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu, xem [Chính sách đổi trả](/chinh-sach/doi-tra).');
    expect(after['legal.khieu-nai']).toContain('phản hồi trong 24 giờ');
    expect(after['legal.khieu-nai']).toContain('Xác nhận: trong 1 ngày làm việc');
    expect(after['legal.dieu-khoan']).toContain('người bán, xuất hoá đơn');
    expect(after['legal.dieu-khoan']!.startsWith('Hiệu lực từ ngày 31/10/2026. Cập nhật ngày ')).toBe(true);
    expect(await history()).toHaveLength(KEYS.length);

    expect(await prisma.$executeRawUnsafe(sql())).toBe(0);
    expect(await history()).toHaveLength(KEYS.length);
  });

  it('bản đã qua sửa chữ Mini App (câu 775) vẫn được sửa câu huỷ đơn', async () => {
    await put(
      'legal.doi-tra',
      doc('- Đơn trên website đã trả tiền trước (chuyển khoản hoặc Ví Tubu) khi huỷ được hoàn đủ số tiền đã trả. Bạn chọn nhận về Ví Tubu hoặc ngân hàng, cách xử lý như mục 7.'),
    );
    await prisma.$executeRawUnsafe(sql());
    const text = await read('legal.doi-tra');
    expect(text).toContain('Đơn trên website đã trả tiền trước');
    expect(text).toContain('Đơn trả bằng Ví Tubu hoàn về Ví Tubu');
  });

  it('bản quản trị đã viết khác thì để nguyên, không ghi lịch sử', async () => {
    for (const key of KEYS) await put(key, doc('Câu do quản trị viết lại.'));
    expect(await prisma.$executeRawUnsafe(sql())).toBe(0);
    expect(await history()).toHaveLength(0);
  });
});
