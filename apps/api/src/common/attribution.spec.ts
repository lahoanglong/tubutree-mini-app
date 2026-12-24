import { firstTouchColumns, normalizeEntryToken, orderSellerLink, sanitizeFirstTouch } from './attribution';

describe('orderSellerLink: link người bán gửi tay đi kèm đơn', () => {
  it.each(['ban-zalo-khach-refill', 'ban-nhom-q7', 'ban-the-hop-12', 'ban-fb-tet'])('nhận %s, kể cả khi chạm đầu đã hết hạn', (link) => {
    expect(orderSellerLink({ source: 'zalo', link })).toBe(link);
    expect(orderSellerLink({ link })).toBe(link);
  });

  it.each([
    ['không có link', { source: 'zalo' }],
    ['chuỗi trần', 'ban-zalo-a'],
    ['mảng', ['ban-zalo-a']],
    ['null', null],
    ['undefined', undefined],
    ['kênh lạ', { link: 'ban-sms-a' }],
    ['chiến dịch khác', { link: 'xmas-wheel-2026' }],
    ['thiếu tên', { link: 'ban-zalo-' }],
    ['quá dài', { link: `ban-zalo-${'a'.repeat(31)}` }],
    ['ký tự lạ', { link: "ban-zalo-a';--" }],
    ['số điện thoại', { link: 'ban-zalo-0912345678' }],
    ['số điện thoại có gạch', { link: 'ban-zalo-0912-345-678' }],
    ['không phải chuỗi', { link: { a: 1 } }],
  ])('%s: bỏ qua', (_label, raw) => {
    expect(orderSellerLink(raw)).toBeNull();
  });
});

describe('normalizeEntryToken', () => {
  it.each([
    ['shopee', 'shopee'],
    ['  Shopee ', 'shopee'],
    ['card-2610', 'card-2610'],
    ['utm_tiktok-live', 'utm_tiktok-live'],
    ['a', 'a'],
    ['x'.repeat(40), 'x'.repeat(40)],
  ])('%j → %j', (raw, out) => {
    expect(normalizeEntryToken(raw)).toBe(out);
  });

  it.each([['google'], ['coccoc'], ['bing'], ['facebook'], ['instagram'], ['zalo'], ['tiktok'], ['youtube'], ['chatgpt'], ['perplexity'], ['blog'], ['web-khac']])(
    'nhãn web suy ra từ trang giới thiệu (%s) qua khuôn, giữ nguyên',
    (source) => {
      expect(normalizeEntryToken(source)).toBe(source);
      expect(sanitizeFirstTouch({ source, medium: 'organic', inferred: true })).toMatchObject({ source, campaign: null });
    },
  );

  it.each([
    [''],
    ['   '],
    ['-shopee'],
    ['_shopee'],
    ['x'.repeat(41)],
    ['shopee/../x'],
    ['shopee;drop table'],
    ['<script>'],
    ['sàn'],
    ['a b'],
    [42],
    [null],
    [undefined],
    [{}],
    [['shopee']],
  ])('giá trị bẩn %j → null', (raw) => {
    expect(normalizeEntryToken(raw)).toBeNull();
  });
});

describe('sanitizeFirstTouch', () => {
  const now = new Date('2026-10-18T05:00:00.000Z');

  it('nguồn + chiến dịch hợp lệ → giữ nguyên, chuẩn hoá chữ thường', () => {
    expect(sanitizeFirstTouch({ source: 'Shopee', campaign: 'Hop-Hang_2610' }, now)).toEqual({
      source: 'shopee',
      campaign: 'hop-hang_2610',
      at: now,
    });
  });

  it('không có chiến dịch → campaign null', () => {
    expect(sanitizeFirstTouch({ source: 'oa' }, now)).toEqual({ source: 'oa', campaign: null, at: now });
  });

  it('chiến dịch bẩn → bỏ riêng chiến dịch, vẫn giữ nguồn', () => {
    expect(sanitizeFirstTouch({ source: 'lazada', campaign: 'a b!' }, now)).toEqual({
      source: 'lazada',
      campaign: null,
      at: now,
    });
  });

  it.each([
    ['nguồn bẩn', { source: 'x y' }],
    ['nguồn quá dài', { source: 'x'.repeat(41) }],
    ['thiếu nguồn', { campaign: 'abc' }],
    ['nguồn không phải chuỗi', { source: 7 }],
    ['chuỗi trần', 'shopee'],
    ['mảng', ['shopee']],
    ['null', null],
    ['undefined', undefined],
    ['số', 5],
  ])('%s → null (bỏ cả lần chạm)', (_label, raw) => {
    expect(sanitizeFirstTouch(raw, now)).toBeNull();
  });

  describe('thời điểm chạm do client khai (at)', () => {
    it('hợp lệ trong 90 ngày gần nhất → dùng', () => {
      const at = '2026-10-10T01:02:03.000Z';
      expect(sanitizeFirstTouch({ source: 'tiktok', at }, now)?.at).toEqual(new Date(at));
    });

    it.each([
      ['không phải ngày', 'hôm qua'],
      ['tương lai xa', '2026-10-20T00:00:00.000Z'],
      ['số', 1_760_000_000_000],
    ])('%s → dùng giờ máy chủ', (_label, at) => {
      expect(sanitizeFirstTouch({ source: 'tiktok', at }, now)?.at).toEqual(now);
    });

    it('đúng 90 ngày vẫn nhận, quá 90 ngày thì bỏ cả lần chạm (máy lưu cũ không được tính như vừa chạm)', () => {
      const edge = new Date(now.getTime() - 90 * 86_400_000).toISOString();
      expect(sanitizeFirstTouch({ source: 'tiktok', at: edge }, now)?.at).toEqual(new Date(edge));
      expect(sanitizeFirstTouch({ source: 'tiktok', at: '2026-06-01T00:00:00.000Z' }, now)).toBeNull();
      expect(firstTouchColumns({ source: 'tiktok', at: '2026-06-01T00:00:00.000Z' }, now)).toEqual({});
    });

    it('lệch đồng hồ vài phút về tương lai vẫn nhận', () => {
      const at = '2026-10-18T05:03:00.000Z';
      expect(sanitizeFirstTouch({ source: 'tiktok', at }, now)?.at).toEqual(new Date(at));
    });
  });
});

describe('firstTouchColumns', () => {
  const now = new Date('2026-10-18T05:00:00.000Z');

  it('chạm hợp lệ → ba cột của User', () => {
    expect(firstTouchColumns({ source: 'fb', campaign: 'livestream' }, now)).toEqual({
      firstTouchSource: 'fb',
      firstTouchCampaign: 'livestream',
      firstTouchAt: now,
    });
  });

  it('bẩn hoặc vắng → {} (không ghi gì, không làm hỏng lệnh tạo user)', () => {
    expect(firstTouchColumns({ source: '??' }, now)).toEqual({});
    expect(firstTouchColumns(undefined, now)).toEqual({});
  });
});
