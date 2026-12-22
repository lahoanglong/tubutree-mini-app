import { CatalogService } from './catalog.service';
import { ECO_HOME_QUIZ_KEY, ECO_QUIZ_SIZE, ecoQuizCandidates, ecoQuizSegments, ecoQuizSettle, ecoQuizSlots, parseEcoQuizAnswers } from './eco-home-quiz';

const row = (id: string, name: string, ...forSegment: string[]) => ({ id, name, forSegment: ['eco', ...forSegment] });
const NONE = { kids: false, skin: false, cook: false };

// Thứ tự pool = thứ tự bán chạy (máy chủ đã xếp).
const POOL = [
  row('dish', 'Nước rửa chén bồ hòn 500ml', 'home_clean'),
  row('wash', 'Nước giặt sinh học 1L', 'home_clean'),
  row('floor', 'Nước lau sàn tinh dầu sả', 'home_clean'),
  row('bottle', 'Nước rửa bình sữa cho bé', 'mom_baby', 'home_clean'),
  row('serum', 'Serum dưỡng ẩm', 'skincare'),
  row('gentle', 'Sữa tắm dịu nhẹ da nhạy cảm', 'skincare'),
  row('dish2', 'Nước rửa chén hương chanh', 'home_clean'),
];

const pick = (pool: typeof POOL, answers = NONE, ok: (id: string) => boolean = () => true) => ecoQuizSettle(ecoQuizCandidates(pool, answers), ok);

describe('ecoQuizSlots', () => {
  it('trả lời "có" lấy chỗ trước, phần còn lại bù bằng đồ vệ sinh nhà, luôn đủ 3 chỗ khác nhau', () => {
    expect(ecoQuizSlots(NONE)).toEqual(['laundry', 'floor', 'kitchen']);
    expect(ecoQuizSlots({ kids: true, skin: true, cook: true })).toEqual(['baby', 'skin', 'kitchen']);
    expect(ecoQuizSlots({ kids: false, skin: false, cook: true })).toEqual(['kitchen', 'laundry', 'floor']);
    expect(ecoQuizSlots({ kids: true, skin: false, cook: false })).toEqual(['baby', 'laundry', 'floor']);
  });
});

describe('ecoQuizSegments', () => {
  it('chỉ đọc nhóm cần cho câu trả lời', () => {
    expect(ecoQuizSegments(NONE)).toEqual(['home_clean']);
    expect(ecoQuizSegments({ kids: true, skin: true, cook: true })).toEqual(['mom_baby', 'skincare', 'home_clean']);
  });
});

describe('ecoQuizCandidates + ecoQuizSettle', () => {
  it('ba câu "có": món bé, món da (ưu tiên dịu nhẹ), món bếp', () => {
    expect(pick(POOL, { kids: true, skin: true, cook: true })).toEqual(['bottle', 'gentle', 'dish']);
  });

  it('không câu nào "có": giặt, lau sàn, rửa chén bán chạy nhất', () => {
    expect(pick(POOL)).toEqual(['wash', 'floor', 'dish']);
  });

  it('mỗi món chỉ một lần dù khớp nhiều chỗ', () => {
    const picked = pick([row('both', 'Nước giặt và rửa chén cho bé', 'mom_baby', 'home_clean'), ...POOL], { kids: true, skin: false, cook: true });
    expect(new Set(picked).size).toBe(picked.length);
    expect(picked[0]).toBe('both');
  });

  it('món bếp phải đúng loại, không lấy món lau sàn thay chỗ bếp', () => {
    expect(pick([row('floor', 'Nước lau sàn', 'home_clean')], { kids: false, skin: false, cook: true })).toEqual(['floor']);
  });

  it('không món da nào có chữ dịu nhẹ thì lấy món chăm sóc da bán chạy nhất', () => {
    const pool = POOL.filter((r) => r.id !== 'gentle');
    expect(pick(pool, { kids: false, skin: true, cook: false })[0]).toBe('serum');
  });

  it('món ứng viên đầu bị loại (hết hàng, hàng đặt trước) thì lấy món kế cùng chỗ', () => {
    expect(pick(POOL, { kids: false, skin: false, cook: true }, (id) => id !== 'dish')[0]).toBe('dish2');
  });

  it('chỗ không có món được bù bằng chỗ dự phòng, tối đa 3 món', () => {
    const pool = [row('wash', 'Nước giặt', 'home_clean'), row('w2', 'Nước giặt xả', 'home_clean'), row('f', 'Lau kính', 'home_clean')];
    const picked = pick(pool, { kids: true, skin: true, cook: false });
    expect(picked.length).toBeLessThanOrEqual(ECO_QUIZ_SIZE);
    expect(picked).toEqual(['wash', 'f', 'w2']);
  });

  it('tên chứa chữ của chỗ khác không bị xếp nhầm: tẩy lồng máy giặt không là nước giặt, rửa chén "đa năng" và đồ rửa bình sữa không là lau sàn', () => {
    const tricky = [
      row('drum', 'Viên tẩy lồng máy giặt Fuwa3e', 'home_clean'),
      row('dishAll', 'Nước rửa chén đa năng', 'home_clean'),
      row('bottleClean', 'Nước rửa bình sữa vệ sinh', 'home_clean'),
      ...POOL,
    ];
    expect(pick(tricky)).toEqual(['wash', 'floor', 'dishAll']);
  });

  it('pool rỗng trả rỗng', () => {
    expect(pick([])).toEqual([]);
  });
});

describe('CatalogService.ecoHomeQuiz', () => {
  const card = (id: string, over: object = {}) => ({ id, repVariationId: `v-${id}`, inStock: true, fulfiller: { kind: 'TUBU' }, ...over });
  function setup(opts: { flag?: unknown; pool?: ReturnType<typeof row>[]; cards?: object[] }) {
    const findMany = jest.fn().mockResolvedValueOnce(opts.pool ?? []).mockResolvedValue([]);
    const config = { get: jest.fn().mockResolvedValue(opts.flag ?? true) };
    const svc: any = new CatalogService({ product: { findMany } } as never, config as never);
    svc.withoutClosedZones = jest.fn((w: unknown) => Promise.resolve(w));
    svc.zoneExcluded = jest.fn().mockResolvedValue([]);
    svc.toCards = jest.fn().mockResolvedValue(opts.cards ?? []);
    return { svc, findMany, config };
  }
  const ALL = { kids: true, skin: true, cook: true };

  it('cờ tắt (hoặc không đúng boolean true): trả rỗng, không truy vấn', async () => {
    for (const flag of [false, 'true', 1]) {
      const { svc, findMany, config } = setup({ flag });
      expect(await svc.ecoHomeQuiz(ALL)).toEqual([]);
      expect(findMany).not.toHaveBeenCalled();
      expect(config.get).toHaveBeenCalledWith(ECO_HOME_QUIZ_KEY, false);
    }
  });

  it('pool chỉ món công khai, Tubu giao, còn hàng, đúng nhóm khách; có trần và thứ tự cố định', async () => {
    const { svc, findMany } = setup({ pool: [] });
    await svc.ecoHomeQuiz(ALL);
    const q = findMany.mock.calls[0][0];
    expect(q.where).toEqual(
      expect.objectContaining({
        isActive: true,
        approvalStatus: 'APPROVED',
        fulfilment: 'TUBU',
        forSegment: { hasSome: ['mom_baby', 'skincare', 'home_clean'] },
        variations: { some: expect.objectContaining({ stock: { gt: 0 } }) },
      }),
    );
    expect(q.select).toEqual({ id: true, name: true, forSegment: true });
    expect(q.take).toBe(200);
    expect(q.orderBy.at(-1)).toEqual({ id: 'asc' });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('hai truy vấn: dựng thẻ một lần cho mọi ứng viên, bỏ món hết hàng / đặt trước / gian hàng tự giao / thiếu phân loại', async () => {
    const { svc, findMany } = setup({
      pool: POOL,
      cards: [
        card('bottle', { inStock: false }),
        card('gentle', { preorder: true }),
        card('serum'),
        card('dish', { fulfiller: { kind: 'MERCHANT' } }),
        card('dish2', { repVariationId: undefined }),
        card('wash'),
        card('floor'),
      ],
    });
    const out = await svc.ecoHomeQuiz(ALL);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(svc.toCards).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[1][0].where.AND[1].id.in.length).toBeLessThanOrEqual(24);
    expect(out.map((c: { id: string }) => c.id)).toEqual(['serum', 'wash', 'floor']);
  });

  it('khu đang đóng: thêm điều kiện loại hàng khu', async () => {
    const { svc, findMany } = setup({ pool: [] });
    svc.zoneExcluded.mockResolvedValue(['khu-thuc-pham']);
    await svc.ecoHomeQuiz(ALL);
    expect(JSON.stringify(findMany.mock.calls[0][0].where.AND[1])).toContain('khu-thuc-pham');
  });
});

describe('parseEcoQuizAnswers', () => {
  it('chỉ nhận đúng "0" hoặc "1" cho cả ba câu', () => {
    expect(parseEcoQuizAnswers({ kids: '1', skin: '0', cook: '1' })).toEqual({ kids: true, skin: false, cook: true });
    expect(parseEcoQuizAnswers({ kids: '1', skin: '0' })).toBeNull();
    expect(parseEcoQuizAnswers({ kids: 'true', skin: '0', cook: '1' })).toBeNull();
    expect(parseEcoQuizAnswers({ kids: ['1', '0'], skin: '0', cook: '1' })).toBeNull();
  });
});
