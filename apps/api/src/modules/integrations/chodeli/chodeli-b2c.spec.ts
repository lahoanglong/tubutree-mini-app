import { b2cCopyProblems, buildB2cMessages, curateB2c, fallbackB2cCopy, parseB2cCopy, selectB2cSources, type B2cSource } from './chodeli-b2c';

const SRC: B2cSource = {
  externalId: 'ca-chua',
  sku: 'CDL-ca-chua',
  b2bName: 'Cà chua thùng 10kg',
  unit: 'thùng',
  b2bPrice: 150_000,
  category: 'Rau củ',
  publicSummary: null,
  imageUrls: ['https://img.tubutree.com/ca-chua.jpg'],
};
const GOOD = '{"title":"Cà chua chín mọng","description":"Cà chua mọng nước, dùng nấu canh hay xào trứng. Hợp bữa cơm gia đình.","storageTip":"Để nơi thoáng mát, tránh nắng."}';

describe('parseB2cCopy', () => {
  it('đọc JSON thuần và JSON trong khung ```', () => {
    expect(parseB2cCopy(GOOD)?.title).toBe('Cà chua chín mọng');
    expect(parseB2cCopy('Đây:\n```json\n' + GOOD + '\n```')?.storageTip).toBe('Để nơi thoáng mát, tránh nắng.');
  });
  it('thiếu trường, rác, hoặc không phải JSON → null', () => {
    for (const raw of ['', 'xin chào', '{"title":"a"}', '{"title":"a","description":"b","storageTip":""}', '{hỏng']) expect(parseB2cCopy(raw)).toBeNull();
  });
});

describe('b2cCopyProblems', () => {
  const ok = { title: 'Cà chua', description: 'Mọng nước.', storageTip: 'Để thoáng mát.' };
  it('bản sạch không lỗi', () => expect(b2cCopyProblems(ok)).toEqual([]));
  it('chữ sỉ, giá, claim sức khỏe, quá dài đều bị loại', () => {
    expect(b2cCopyProblems({ ...ok, title: 'Cà chua thùng 10kg' })).toContain('B2B_WORD');
    expect(b2cCopyProblems({ ...ok, description: 'Chỉ 19.000đ một ký.' })).toContain('PRICE_IN_COPY');
    expect(b2cCopyProblems({ ...ok, description: 'Giá rẻ nhất chợ.' })).toContain('PRICE_IN_COPY');
    expect(b2cCopyProblems({ ...ok, description: 'Giúp giảm cân và detox.' })).toContain('HEALTH_CLAIM');
    expect(b2cCopyProblems({ ...ok, title: 'a'.repeat(71) })).toContain('TITLE_TOO_LONG');
  });
  it('claim sức khỏe, nguồn gốc, chứng nhận và % bị loại theo bộ chặn dùng chung (claimsIn strict)', () => {
    for (const d of ['Giúp phòng ung thư.', 'Tốt cho người tiểu đường.', 'Rau hữu cơ cho cả nhà.', 'Rau organic sạch.', 'An toàn 100% cho bé.', 'Giúp giảm cân và detox.']) {
      expect(b2cCopyProblems({ ...ok, description: d })).toContain('HEALTH_CLAIM');
    }
  });
  it('từng cụm claim thực phẩm đứng riêng (không kèm detox) đều bị loại: giảm cân, tăng cường miễn dịch, thần dược, kháng sinh, không thuốc trừ sâu, không chất bảo quản', () => {
    for (const d of ['Hỗ trợ giảm cân hiệu quả.', 'Giúp tăng cường miễn dịch.', 'Thần dược cho gia đình.', 'Không dùng kháng sinh.', 'Rau sạch không thuốc trừ sâu.', 'Không có chất bảo quản.', 'Không dùng chất bảo quản.']) {
      expect([d, b2cCopyProblems({ ...ok, description: d })]).toEqual([d, expect.arrayContaining(['HEALTH_CLAIM'])]);
    }
  });
  it('"giá trị dinh dưỡng" không bị tính là giá tiền', () => {
    expect(b2cCopyProblems({ ...ok, description: 'Giá trị dinh dưỡng quen thuộc trong bữa cơm.' })).not.toContain('PRICE_IN_COPY');
  });
  it('giá viết bằng chữ "đồng" hoặc "triệu" bị loại', () => {
    expect(b2cCopyProblems({ ...ok, description: 'Chỉ 19.000 đồng một ký.' })).toContain('PRICE_IN_COPY');
    expect(b2cCopyProblems({ ...ok, description: 'Chỉ 19000 đồng.' })).toContain('PRICE_IN_COPY');
    expect(b2cCopyProblems({ ...ok, description: 'Khoảng 1,2 triệu một thùng.' })).toContain('PRICE_IN_COPY');
  });
});

describe('buildB2cMessages cắt moTaNguon', () => {
  it('moTaNguon dài hơn 500 ký tự bị cắt còn 500', () => {
    const m = buildB2cMessages({ ...SRC, publicSummary: 'a'.repeat(900) }, [{ grams: 500, label: '500g', price: 9_500 }]);
    const data = JSON.parse(m.user.slice(m.user.indexOf('{'))) as { moTaNguon: string };
    expect([...data.moTaNguon].length).toBe(500);
  });
});

describe('buildB2cMessages', () => {
  it('chỉ đưa tên sỉ, nhóm và nhãn gói lẻ; không đưa giá', () => {
    const m = buildB2cMessages(SRC, [{ grams: 500, label: '500g', price: 9_500 }]);
    expect(m.user).toContain('Cà chua thùng 10kg');
    expect(m.user).toContain('500g');
    expect(m.user).not.toContain('9500');
    expect(m.user).not.toContain('150000');
  });
});

describe('curateB2c', () => {
  it('AI trả bản sạch: dùng, gói lẻ + giá do luật tính, ảnh ok', async () => {
    const d = await curateB2c(SRC, { complete: async () => GOOD, image: { r2Hosts: ['tubutree.com'] } });
    expect(d.copySource).toBe('AI');
    expect(d.packs.map((p) => [p.label, p.price])).toEqual([['500g', 9_500], ['1kg', 19_000]]);
    expect(d.flags).toEqual([]);
    expect(d.image.ok).toBe(true);
  });
  it('AI đặt giá trong chữ: loại, dùng chữ có sẵn, gắn AI_REJECTED', async () => {
    const bad = GOOD.replace('Hợp bữa cơm gia đình.', 'Chỉ 19.000đ/kg.');
    const d = await curateB2c(SRC, { complete: async () => bad });
    expect(d.copySource).toBe('RULES');
    expect(d.flags).toContain('AI_REJECTED');
    expect(d.copy).toEqual(fallbackB2cCopy(SRC));
    expect(d.copy.title).toBe('Cà chua');
  });
  it('AI lỗi mạng: không ném, gắn AI_FAILED, giá không đổi', async () => {
    const d = await curateB2c(SRC, { complete: async () => { throw new Error('timeout'); } });
    expect(d.flags).toContain('AI_FAILED');
    expect(d.packs).toHaveLength(2);
  });
  it('không có completer: AI_OFF; không đọc được khối lượng: NO_PACKS và không gọi AI', async () => {
    expect((await curateB2c(SRC)).flags).toContain('AI_OFF');
    const complete = jest.fn(async () => GOOD);
    const d = await curateB2c({ ...SRC, b2bName: 'Rau muống bó lớn' }, { complete });
    expect(d.flags).toContain('NO_PACKS');
    expect(complete).not.toHaveBeenCalled();
  });
  it('thiếu ảnh hoặc ảnh http: gắn cờ ảnh', async () => {
    expect((await curateB2c({ ...SRC, imageUrls: [null] }, { complete: async () => GOOD })).flags).toContain('IMAGE_MISSING');
    expect((await curateB2c({ ...SRC, imageUrls: ['http://x.vn/a.jpg'] }, { complete: async () => GOOD })).flags).toContain('IMAGE_NOT_USABLE');
  });
});

describe('selectB2cSources', () => {
  const item = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Rau ${id} thùng 10kg`, unit: 'thùng', price: 150_000, category: 'Rau củ', imageUrl: null, ...over });
  const feed = (items: unknown[], code = 'HCM') => ({ branch: { code }, source: 'DAILY', items });

  it('bỏ món catalogType khác STANDARD, Mua hộ (cuid), giá hỏng, dòng sai dạng', () => {
    const r = selectB2cSources(feed([item('a'), item('b', { catalogType: 'MUA_HO' }), item('c', { price: 12.5 }), { nope: 1 }, item('d', { catalogType: 'STANDARD' })]), 'HCM', 200);
    expect(r.sources.map((x) => x.externalId)).toEqual(['a', 'd']);
    expect(r.skipped).toBe(3);
  });
  it('--limit cắt số món (mỗi món một lượt gọi AI), mặc định 200', () => {
    const many = Array.from({ length: 250 }, (_, i) => item(`m${i}`));
    expect(selectB2cSources(feed(many), 'HCM').sources).toHaveLength(200);
    expect(selectB2cSources(feed(many), 'HCM', 5).sources).toHaveLength(5);
    expect(selectB2cSources(feed(many), 'HCM', 5).truncated).toBe(true);
  });
  it('thực đơn của chi nhánh khác thì ném lỗi', () => {
    expect(() => selectB2cSources(feed([item('a')], 'HN'), 'HCM', 200)).toThrow(/HN.*HCM/);
  });
});
