import { DEFAULT_HEALTH_THRESHOLDS as T, judgeArticles, milestoneOf, type HealthInput } from './article-health.rules';

const G = (impressions: number, clicks: number) => ({ impressions, clicks });

/** Bài 100 ngày tuổi, khoẻ: đủ lượt xem, có người bấm sản phẩm, Google hiện nhiều và bấm đều. */
const base: HealthInput = {
  id: 'a',
  title: 'Bài A',
  focusKeyword: 'rửa bình sữa',
  ageDays: 100,
  unchangedDays: 100,
  productCount: 2,
  views: 500,
  measuredViews: 500,
  recentViews: 100,
  productTaps: 20,
  addToCarts: 5,
  orders: 0,
  longOrders: 0,
  google: G(5_000, 200),
  recentClicks: 50,
};
const NO_TOUCH = { productTaps: 0, addToCarts: 0 };
const views = (n: number) => ({ views: n, measuredViews: n });
const judge = (patch: Partial<HealthInput>, others: Partial<HealthInput>[] = [], t = T) =>
  judgeArticles([{ ...base, ...patch }, ...others.map((o, i) => ({ ...base, id: `o${i}`, title: `Bài O${i}`, focusKeyword: `từ khoá riêng số ${i}`, ...o }))], t).get(patch.id ?? 'a')!;
const codes = (patch: Partial<HealthInput>, others: Partial<HealthInput>[] = [], t = T) => judge(patch, others, t).reasons.map((r) => r.code);

describe('mốc tuổi', () => {
  it.each([
    [0, null],
    [27, null],
    [28, 28],
    [55, 28],
    [56, 56],
    [89, 56],
    [90, 90],
    [400, 90],
  ])('%d ngày → mốc %s', (days, want) => expect(milestoneOf(days)).toBe(want));
});

describe('luật đề xuất ở từng ngưỡng', () => {
  it.each<[string, Partial<HealthInput>, string, string[]]>([
    ['bài khoẻ', {}, 'KEEP', ['HEALTHY']],
    ['27 ngày dù số rất xấu', { ageDays: 27, unchangedDays: 27, google: G(0, 0), ...NO_TOUCH }, 'NOT_ENOUGH_DATA', ['TOO_NEW']],
    ['đúng 28 ngày, số xấu', { ageDays: 28, unchangedDays: 28, ...NO_TOUCH }, 'REFRESH', ['NO_PRODUCT_TAP']],
    ['bài cũ vừa sửa 27 ngày trước: đo lại từ đầu', { unchangedDays: 27, google: G(0, 0), ...NO_TOUCH }, 'NOT_ENOUGH_DATA', ['JUST_EDITED']],

    ['lượt hiện dưới ngưỡng 1', { google: G(T.minImpressions - 1, 0) }, 'KEEP', ['HEALTHY']],
    ['lượt hiện đúng ngưỡng, 0 lượt bấm', { google: G(T.minImpressions, 0) }, 'REFRESH', ['LOW_CTR']],
    ['tỉ lệ bấm đúng ngưỡng 1%', { google: G(1_000, 10) }, 'KEEP', ['HEALTHY']],
    ['tỉ lệ bấm ngay dưới 1%', { google: G(1_000, 9) }, 'REFRESH', ['LOW_CTR']],

    ['lượt xem đúng ngưỡng, không ai bấm', { ...views(T.minViews), ...NO_TOUCH }, 'REFRESH', ['NO_PRODUCT_TAP']],
    ['lượt xem dưới ngưỡng 1, không ai bấm', { ...views(T.minViews - 1), ...NO_TOUCH }, 'KEEP', ['HEALTHY']],
    ['lượt xem đúng ngưỡng, 1 người bấm', { ...views(T.minViews), productTaps: 1, addToCarts: 0 }, 'KEEP', ['HEALTHY']],
    ['không bấm nhưng có thêm giỏ', { ...views(T.minViews), productTaps: 0, addToCarts: 1 }, 'KEEP', ['HEALTHY']],
    ['không bấm nhưng có đơn', { ...NO_TOUCH, orders: 1 }, 'KEEP', ['HEALTHY']],
    ['cả hai lỗi cùng lúc', { google: G(1_000, 1), ...NO_TOUCH }, 'REFRESH', ['LOW_CTR', 'NO_PRODUCT_TAP']],

    ['90 ngày, lượt hiện đúng ngưỡng gần như không có', { google: G(T.nearZeroImpressions, 0), ...NO_TOUCH }, 'HIDE', ['NO_IMPRESSIONS']],
    ['90 ngày, hơn ngưỡng 1 lượt', { google: G(T.nearZeroImpressions + 1, 0), ...NO_TOUCH }, 'REFRESH', ['NO_PRODUCT_TAP']],
    ['89 ngày, 0 lượt hiện: chưa đề xuất ẩn', { ageDays: 89, unchangedDays: 89, google: G(0, 0), ...NO_TOUCH }, 'REFRESH', ['NO_PRODUCT_TAP']],
    ['200 ngày nhưng sửa 89 ngày trước: chưa đề xuất ẩn', { ageDays: 200, unchangedDays: 89, google: G(0, 0), ...NO_TOUCH }, 'REFRESH', ['NO_PRODUCT_TAP']],
    ['90 ngày, 0 lượt hiện nhưng có đơn', { google: G(0, 0), ...NO_TOUCH, orders: 1 }, 'KEEP', ['HEALTHY']],
    ['90 ngày, 0 lượt hiện nhưng khách nơi khác vẫn bấm sản phẩm', { google: G(0, 0), productTaps: 1, addToCarts: 0 }, 'KEEP', ['HEALTHY']],

    ['ít lượt ở mọi chỗ', { ...views(3), ...NO_TOUCH, google: G(50, 1) }, 'NOT_ENOUGH_DATA', ['LOW_TRAFFIC']],
    ['ít xem nhưng Google hiện nhiều, bấm đều', { ...views(3), ...NO_TOUCH, google: G(1_000, 50) }, 'KEEP', ['HEALTHY']],
  ])('%s', (_name, patch, verdict, want) => {
    expect(judge(patch).verdict).toBe(verdict);
    expect(codes(patch)).toEqual(want);
  });

  it('ngưỡng lấy từ tham số, không nằm chết trong luật', () => {
    const patch = { google: G(1_000, 20) };
    expect(judge(patch).verdict).toBe('KEEP');
    expect(judge(patch, [], { ...T, lowCtrPct: 3 }).verdict).toBe('REFRESH');
    expect(judge({ google: G(40, 0), ...NO_TOUCH }, [], { ...T, nearZeroImpressions: 40 }).verdict).toBe('HIDE');
    expect(judge({ ...views(60), ...NO_TOUCH }, [], { ...T, minViews: 61 }).verdict).toBe('KEEP');
    expect(judge({ google: G(300, 0) }, [], { ...T, minImpressions: 301 }).verdict).toBe('KEEP');
  });

  it('lý do nêu đúng số để người đọc tự kiểm', () => {
    expect(judge({ google: G(1_200, 5) }).reasons[0]!.text).toBe('Google hiện 1.200 lần, chỉ 5 lượt bấm (0,4%). Sửa tiêu đề và mô tả.');
    expect(judge({ google: G(10_000, 99) }).reasons[0]!.text).toContain('(0,9%)');
    expect(judge(NO_TOUCH).reasons[0]!.text).toBe('500 lượt xem, chưa ai bấm thẻ sản phẩm. Sửa đoạn dẫn và sản phẩm gắn kèm.');
    expect(judge({ ...NO_TOUCH, productCount: 0 }).reasons[0]!.text).toBe('500 lượt xem nhưng bài chưa gắn sản phẩm nào. Gắn sản phẩm và viết đoạn dẫn.');
  });

  it('đề xuất ẩn nói rõ khi bài vẫn có người đọc từ nơi khác', () => {
    expect(judge({ google: G(0, 0), ...NO_TOUCH }).reasons[0]!.text).toContain('Bài vẫn có 500 lượt xem từ nơi khác, đừng gỡ bài.');
    expect(judge({ google: G(0, 0), ...NO_TOUCH, ...views(3) }).reasons[0]!.text).not.toContain('đừng gỡ');
  });
});

describe('chưa đo đủ lượt bấm sản phẩm', () => {
  const unmeasured = { ...NO_TOUCH, measuredViews: T.minViews - 1 };

  it('không được nói "chưa ai bấm": thiếu Google thì chưa kết luận, có Google tốt thì giữ', () => {
    const r = judge({ ...unmeasured, google: null });
    expect(r).toMatchObject({ verdict: 'NOT_ENOUGH_DATA', reasons: [{ code: 'TAPS_UNMEASURED' }] });
    expect(r.reasons[0]!.text).toBe('500 lượt xem nhưng chưa đo đủ kỳ lượt bấm sản phẩm. Chưa đủ để kết luận.');
    expect(judge(unmeasured)).toMatchObject({ verdict: 'KEEP', reasons: [{ code: 'HEALTHY' }] });
  });

  it('không đề xuất ẩn bài đông người đọc khi chưa biết họ có bấm sản phẩm không', () => {
    expect(judge({ ...unmeasured, google: G(0, 0) })).toMatchObject({ verdict: 'NOT_ENOUGH_DATA', reasons: [{ code: 'TAPS_UNMEASURED' }] });
  });

  it('đủ lượt xem đã đo thì mới xét, và nêu đúng số đã đo', () => {
    expect(judge({ ...NO_TOUCH, measuredViews: T.minViews }).reasons[0]!.text).toContain('50 lượt xem, chưa ai bấm');
  });
});

describe('gộp bài', () => {
  it('hai bài cùng từ khoá chính: cả hai đều đề xuất gộp, giữ bài mạnh hơn', () => {
    const rows = [
      { ...base, id: 'yeu', title: 'Bài yếu', recentClicks: 1 },
      { ...base, id: 'manh', title: 'Bài mạnh', focusKeyword: '  Rửa BÌNH sữa ', recentClicks: 9 },
    ];
    const out = judgeArticles(rows, T);
    expect(out.get('yeu')).toMatchObject({ verdict: 'MERGE', mergeInto: 'manh' });
    expect(out.get('yeu')!.reasons[0]!.text).toBe('Cùng từ khoá chính “rửa bình sữa” với bài “Bài mạnh”. Gộp bài này vào bài đó.');
    expect(out.get('manh')).toMatchObject({ verdict: 'MERGE', mergeInto: null });
    expect(out.get('manh')!.reasons[0]!.text).toBe('Cùng từ khoá chính “Rửa BÌNH sữa” với bài “Bài yếu”. Giữ bài này, gộp bài kia vào.');
  });

  it('giữ bài đang ra đơn dù bài kia nhiều lượt xem và lượt bấm Google hơn', () => {
    const out = judgeArticles([{ ...base, id: 'xem', recentViews: 900, recentClicks: 900 }, { ...base, id: 'don', longOrders: 1, recentViews: 1, recentClicks: 0 }], T);
    expect(out.get('xem')!.mergeInto).toBe('don');
    expect(out.get('don')!.mergeInto).toBeNull();
  });

  it('trùng từ khoá: không gộp bài còn sống vào bài không ai thấy trên Google', () => {
    const out = judgeArticles([{ ...base, id: 'chet', google: G(0, 0), ...NO_TOUCH, recentViews: 900, recentClicks: 0 }, { ...base, id: 'song', recentViews: 1, recentClicks: 0 }], T);
    expect(out.get('chet')!.mergeInto).toBe('song');
    expect(out.get('song')).toMatchObject({ verdict: 'MERGE', mergeInto: null });
  });

  it('ba bài cùng từ khoá: chỉ một bài được giữ', () => {
    const out = judgeArticles(['x', 'y', 'z'].map((id, i) => ({ ...base, id, title: id, recentClicks: i })), T);
    expect([...out.values()].map((v) => v.mergeInto)).toEqual(['z', 'z', null]);
    expect(out.get('z')!.reasons[0]!.text).toContain('và 1 bài nữa');
  });

  it.each<[string, string | null, string | null, boolean]>([
    ['khác dấu là từ khác', 'mứt dừa', 'mứt dứa', false],
    ['một bên gõ không dấu', 'mut dua', 'mứt dừa', true],
    ['khoẻ và khỏe', 'sống khoẻ', 'sống khỏe', true],
    ['cả hai để trống', '', null, false],
    ['toàn dấu câu', '...', '???', false],
  ])('so từ khoá: %s', (_n, a, b, same) => {
    expect(judge({ focusKeyword: a }, [{ focusKeyword: b }]).verdict).toBe(same ? 'MERGE' : 'KEEP');
  });

  it('từ khoá không dấu khớp hai từ có dấu khác nhau: không đoán, không kéo hai bài khác chủ đề vào nhau', () => {
    const out = judgeArticles(['mứt dừa', 'mut dua', 'mứt dứa'].map((focusKeyword, i) => ({ ...base, id: `m${i}`, focusKeyword, recentClicks: 9 - i })), T);
    expect([...out.values()].map((v) => v.verdict)).toEqual(['KEEP', 'KEEP', 'KEEP']);
  });

  it.each([[1], [999]])('trùng từ khoá với bài dưới 28 ngày (%d lượt xem): chấm như thường và báo trùng, chưa chọn bài giữ', (recentViews) => {
    const out = judgeArticles([{ ...base, id: 'moi', title: 'Bài mới', ageDays: 5, unchangedDays: 5, recentViews, recentClicks: recentViews }, { ...base, id: 'cu' }], T);
    expect(out.get('moi')).toMatchObject({ verdict: 'NOT_ENOUGH_DATA', reasons: [{ code: 'TOO_NEW' }] });
    expect(out.get('cu')).toMatchObject({ verdict: 'KEEP', mergeInto: null, reasons: [{ code: 'HEALTHY' }, { code: 'SAME_KEYWORD' }] });
    expect(out.get('cu')!.reasons[1]!.text).toBe('Trùng từ khoá chính với bài mới “Bài mới”. Chờ bài đó đủ 28 ngày rồi chọn bài giữ lại.');
  });

  it('bài cũ vừa sửa vẫn báo trùng từ khoá: sửa bài không làm hết trùng', () => {
    expect(judge({ unchangedDays: 3 }, [{ focusKeyword: 'rửa bình sữa' }]).verdict).toBe('MERGE');
  });
});

describe('90 ngày gần như không ai thấy trên Google: gộp hoặc ẩn', () => {
  const dead = { ...NO_TOUCH, focusKeyword: 'cách rửa bình sữa cho bé', google: G(0, 0), recentClicks: 0 };

  it('có bài còn sống gần chủ đề thì gộp vào bài đó, không thì ẩn', () => {
    expect(judge(dead, [{ focusKeyword: 'rửa bình sữa bằng gì' }])).toMatchObject({ verdict: 'MERGE', mergeInto: 'o0', reasons: [{ code: 'NO_IMPRESSIONS' }] });
    expect(judge(dead, [{ focusKeyword: 'rửa bình nước' }]).verdict).toBe('HIDE');
  });

  it('bài chết nhiều lượt xem hơn vẫn là bài bị gộp', () => {
    expect(judge({ ...dead, recentViews: 9_999 }, [{ focusKeyword: 'rửa bình sữa bằng gì', recentViews: 1, recentClicks: 0 }])).toMatchObject({ mergeInto: 'o0' });
  });

  it('cụm mở đầu chung chung không làm hai bài thành gần chủ đề', () => {
    for (const [a, b] of [['cách làm sạch máy giặt', 'cách làm sạch bếp từ'], ['hướng dẫn cách rửa bát', 'hướng dẫn cách rửa xe']])
      expect(judge({ ...dead, focusKeyword: a }, [{ focusKeyword: b }]).verdict).toBe('HIDE');
  });

  it.each([
    ['máy lọc nước loại nào tốt', 'kem chống nắng loại nào tốt'],
    ['may loc nuoc loai nao tot', 'kem chong nang loai nao tot'],
    ['nồi chiên không dầu loại nào tốt nhất', 'sữa tắm loại nào tốt nhất hiện nay'],
    ['tinh dầu sả có tốt không', 'nước rửa chén hữu cơ có tốt không'],
    ['bột giặt hữu cơ giá bao nhiêu', 'máy hút ẩm giá bao nhiêu'],
    ['sữa hạt mua ở đâu uy tín', 'nến thơm mua ở đâu uy tín'],
    ['tẩy tế bào chết tại nhà đơn giản', 'làm sữa chua tại nhà đơn giản'],
    ['quà tết cho bố mẹ', 'thực phẩm bổ sung cho bố mẹ'],
    ['baking soda dùng để làm gì', 'giấm trắng dùng để làm gì'],
    ['tinh dầu tràm có tác dụng gì', 'giấm táo có tác dụng gì'],
    ['nến thơm có độc không', 'nhựa pp có độc không'],
    ['kem chống nắng cho trẻ sơ sinh', 'nước giặt cho trẻ sơ sinh'],
    ['kem chống nắng cho da nhạy cảm', 'nước giặt cho da nhạy cảm'],
    ['kem chống nắng cho mẹ và bé', 'quà tặng cho mẹ và bé'],
    ['túi rác thân thiện môi trường', 'quà tặng thân thiện môi trường'],
    ['làm sao để giặt áo trắng', 'làm sao để rửa chén nhanh'],
    ['dấu hiệu nhận biết da dầu', 'dấu hiệu nhận biết mật ong giả'],
  ])('cụm hỏi chung không làm hai bài thành gần chủ đề: %s / %s', (a, b) => {
    expect(judge({ ...dead, focusKeyword: a }, [{ focusKeyword: b }]).verdict).toBe('HIDE');
  });

  it.each([
    ['nước rửa chén loại nào tốt', 'nước rửa chén có tốt không'],
    ['cách chọn máy lọc nước', 'máy lọc nước giá bao nhiêu'],
    ['bao bì giấy tái chế là gì', 'bao bì giấy tái chế mua ở đâu'],
  ])('cùng chủ đề thật, khác câu hỏi thì vẫn gần nhau: %s / %s', (a, b) => {
    expect(judge({ ...dead, focusKeyword: a }, [{ focusKeyword: b }]).verdict).toBe('MERGE');
  });

  it('không gộp vào bài cũng đang chết, bài dưới 28 ngày, hay bài sắp gộp vào bài khác', () => {
    const near = { focusKeyword: 'rửa bình sữa bằng gì' };
    expect(judge(dead, [{ ...near, ...NO_TOUCH, google: G(0, 0) }]).verdict).toBe('HIDE');
    expect(judge(dead, [{ ...near, ageDays: 5, unchangedDays: 5 }]).verdict).toBe('HIDE');
    expect(judge(dead, [{ ...near, recentClicks: 1 }, { ...near, recentClicks: 2 }]).mergeInto).toBe('o1');
  });
});

describe('thiếu dữ liệu Google', () => {
  const none = { google: null, recentClicks: null };

  it('không bao giờ đề xuất ẩn, dù tuổi, lượt xem, lượt bấm thế nào', () => {
    for (const ageDays of [27, 28, 56, 90, 1_000])
      for (const n of [0, 49, 50, 5_000])
        for (const productTaps of [0, 1])
          for (const orders of [0, 1])
            for (const nearZeroImpressions of [0, 1_000])
              expect(judge({ ...none, ageDays, unchangedDays: ageDays, ...views(n), productTaps, addToCarts: 0, orders }, [], { ...T, nearZeroImpressions }).verdict).not.toBe('HIDE');
  });

  it('ít lượt xem thì chưa kết luận và nói rõ thiếu dữ liệu Google', () => {
    const r = judge({ ...none, ...views(3), ...NO_TOUCH });
    expect(r.verdict).toBe('NOT_ENOUGH_DATA');
    expect(r.reasons[0]!.text).toContain('chưa có dữ liệu Google');
  });

  it('luật không cần Google vẫn chạy', () => {
    expect(judge({ ...none, ...NO_TOUCH }).verdict).toBe('REFRESH');
    expect(judge(none).verdict).toBe('KEEP');
    expect(judge(none, [{ ...none, focusKeyword: 'rửa bình sữa' }]).verdict).toBe('MERGE');
  });
});

describe('gợi ý đổi tiêu đề khi ít người xem (cờ tự soạn bài)', () => {
  const verdict = (patch: Partial<HealthInput>, suggestTitle?: boolean) =>
    judgeArticles([{ ...base, google: null, ...views(3), ...NO_TOUCH, ...patch }], T, { suggestTitle }).get('a')!;

  it('đủ 28 ngày mà ít lượt xem thì đề xuất làm mới; cờ tắt thì giữ như cũ', () => {
    expect(verdict({ ageDays: 28, unchangedDays: 28 }, true)).toMatchObject({ verdict: 'REFRESH', reasons: [{ code: 'LOW_VIEWS', text: '28 ngày qua chỉ có 3 lượt xem. Nên đổi tiêu đề.' }] });
    // Bài 50 ngày chỉ đếm 28 ngày gần nhất.
    expect(verdict({ ageDays: 50, unchangedDays: 50 }, true).reasons[0]!.text).toContain('28 ngày qua chỉ có 3 lượt xem');
    expect(verdict({ ageDays: 28, unchangedDays: 28 }).verdict).toBe('NOT_ENOUGH_DATA');
  });

  it('chưa đủ 28 ngày từ lần đăng hoặc sửa, đủ lượt xem hoặc đã có đơn thì không gợi ý', () => {
    for (const patch of [{ ageDays: 27, unchangedDays: 27 }, { ageDays: 90, unchangedDays: 5 }, views(T.minViews), { orders: 1 }])
      expect(verdict(patch, true).reasons.map((r) => r.code)).not.toContain('LOW_VIEWS');
  });
});

it('500 bài cùng lúc: chấm dưới 100 ms, không so từng cặp', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ ...base, ...NO_TOUCH, id: `a${i}`, focusKeyword: `cách làm sạch món đồ số ${i} trong nhà`, google: G(i % 2 ? 0 : 5_000, 0) }));
  // Lấy lần nhanh nhất: máy CI chạy nhiều tiến trình có thể khựng ở một lần đo, còn thuật toán chậm thì chậm ở mọi lần.
  const times = Array.from({ length: 5 }, () => {
    const t0 = performance.now();
    expect(judgeArticles(rows, T).size).toBe(500);
    return performance.now() - t0;
  });
  expect(Math.min(...times)).toBeLessThan(100);
});
