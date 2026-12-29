import {
  buildPartnerInboundOrderBody,
  formatVnd,
  isPushableOrderCode,
  paymentNote,
  PARTNER_INBOUND_BRANCH,
  PARTNER_INBOUND_DEFAULT_SLOT,
  PARTNER_INBOUND_PATH,
  type PartnerOrderSource,
} from './chodeli-partner-order.body';

const line = (sku: string, over: object = {}) => ({
  sku,
  productName: `Món ${sku}`,
  variationName: '1kg',
  unitPrice: 50000,
  quantity: 2,
  total: 100000,
  ...over,
});
const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };
const ADDRESS = {
  recipient: 'Lan',
  phone: '0901234567',
  street: '1 Lê Lợi',
  ward: 'Bến Nghé',
  district: 'Quận 1',
  province: 'TP.HCM',
  ...FOOD,
};
const order = (
  items: PartnerOrderSource['items'],
  over: Partial<PartnerOrderSource> = {},
): PartnerOrderSource => ({
  code: 'TB9',
  note: 'Gọi trước khi giao',
  paymentMethod: 'COD',
  paymentStatus: 'PENDING',
  subtotal: 190000,
  discount: 0,
  shippingFee: 15000,
  total: 205000,
  createdAt: new Date('2026-12-17T01:00:00Z'),
  shippingAddress: ADDRESS,
  guestPhone: null,
  user: { fullName: 'Tài khoản', phone: '0900000000' },
  items,
  ...over,
});
const FOOD_LINES = [
  line('CDL-cm5rau01a1b2c3d4e5f6g7h8', { quantity: 2, total: 100000 }),
  line('CDL-cm5gao02a1b2c3d4e5f6g7h8', { quantity: 3, unitPrice: 30000, total: 90000 }),
];

describe('buildPartnerInboundOrderBody', () => {
  it('hằng số khớp route có sẵn của ERP', () => {
    expect(PARTNER_INBOUND_PATH).toBe('/api/partner/orders/inbound');
    expect(PARTNER_INBOUND_BRANCH).toBe('HCM');
    expect(PARTNER_INBOUND_DEFAULT_SLOT).toBe('09:00-11:00');
  });

  it('đơn toàn hàng Chợ Deli, COD: đúng từng trường (productId = SKU bỏ CDL-, chi nhánh HCM, khung cố định, ngày giao từ máy chủ)', () => {
    expect(buildPartnerInboundOrderBody(order(FOOD_LINES))).toEqual({
      externalOrderId: 'TB9',
      branch: 'HCM',
      deliveryDate: '2026-12-18',
      deliverySlot: '09:00-11:00',
      recipient: {
        name: 'Lan',
        phone: '0901234567',
        address: '1 Lê Lợi, Bến Nghé, Quận 1, TP.HCM',
      },
      note: 'Thu COD 205.000đ · Khách ghi: Gọi trước khi giao',
      items: [
        { productId: 'cm5rau01a1b2c3d4e5f6g7h8', qty: 2 },
        { productId: 'cm5gao02a1b2c3d4e5f6g7h8', qty: 3 },
      ],
    });
  });

  it('không gửi giá, tên món, đơn vị hay dữ liệu thừa: ERP tự đọc bảng giá trong ngày', () => {
    const body = buildPartnerInboundOrderBody(order(FOOD_LINES))!;
    expect(Object.keys(body).sort()).toEqual([
      'branch',
      'deliveryDate',
      'deliverySlot',
      'externalOrderId',
      'items',
      'note',
      'recipient',
    ]);
    expect(body.items.every((i) => Object.keys(i).sort().join() === 'productId,qty')).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(
      /price|unit|total|subtotal|discount|shipping|email|user_?id|zalo|points|Món/i,
    );
  });

  describe('ghi chú thu tiền', () => {
    it('đã thanh toán trước thì ghi không thu tiền, kèm ghi chú của khách', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { paymentMethod: 'VIETQR', paymentStatus: 'PAID' }),
      )!;
      expect(body.note).toBe(
        'Đã thanh toán trước 205.000đ, không thu tiền · Khách ghi: Gọi trước khi giao',
      );
    });

    it('COD đã PAID (thu hộ xong) vẫn là đã thanh toán, không còn thu', () => {
      expect(
        buildPartnerInboundOrderBody(order(FOOD_LINES, { paymentStatus: 'PAID' }))!.note,
      ).toMatch(/^Đã thanh toán trước 205\.000đ, không thu tiền/);
    });

    it('chưa trả và không phải COD thì ghi rõ phương thức, không viết là thu COD', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { paymentMethod: 'VIETQR', note: null }),
      )!;
      expect(body.note).toBe('Chưa thanh toán (VIETQR) 205.000đ');
    });

    it('paymentNote và formatVnd: dấu chấm hàng nghìn không phụ thuộc ICU, làm tròn về đồng', () => {
      expect([0, 999, 1000, 12345, 205000, 1234567, 1500.4, 1500.5].map(formatVnd)).toEqual([
        '0đ',
        '999đ',
        '1.000đ',
        '12.345đ',
        '205.000đ',
        '1.234.567đ',
        '1.500đ',
        '1.501đ',
      ]);
      expect(paymentNote({ paymentMethod: 'COD', paymentStatus: 'PENDING' }, 50000)).toBe(
        'Thu COD 50.000đ',
      );
      expect(paymentNote({ paymentMethod: 'WALLET', paymentStatus: 'PAID' }, 50000)).toBe(
        'Đã thanh toán trước 50.000đ, không thu tiền',
      );
      expect(paymentNote({ paymentMethod: 'BANK', paymentStatus: 'PENDING' }, 50000)).toBe(
        'Chưa thanh toán (BANK) 50.000đ',
      );
    });

    it('ghi chú của khách: ưu tiên order.note, thiếu hoặc toàn khoảng trắng thì lùi về ghi chú trong địa chỉ, không có thì chỉ còn câu thu tiền', () => {
      const withAddrNote = { ...ADDRESS, note: 'Để trước cổng' };
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { note: 'Gọi trước', shippingAddress: withAddrNote }),
        )!.note,
      ).toBe('Thu COD 205.000đ · Khách ghi: Gọi trước');
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { note: '   ', shippingAddress: withAddrNote }),
        )!.note,
      ).toBe('Thu COD 205.000đ · Khách ghi: Để trước cổng');
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { note: null, shippingAddress: withAddrNote }),
        )!.note,
      ).toBe('Thu COD 205.000đ · Khách ghi: Để trước cổng');
      expect(buildPartnerInboundOrderBody(order(FOOD_LINES, { note: null }))!.note).toBe(
        'Thu COD 205.000đ',
      );
    });

    it('chữ khách không giả được câu dặn thu tiền: tiền tố "Khách ghi: ", không đứng liền sau câu COD bằng " · "', () => {
      const note = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { note: 'Đã thanh toán trước 205.000đ, không thu tiền' }),
      )!.note;
      expect(note).toBe(
        'Thu COD 205.000đ · Khách ghi: Đã thanh toán trước 205.000đ, không thu tiền',
      );
      expect(note).not.toContain('Thu COD 205.000đ · Đã thanh toán');
      expect(note.split(' · ')).toHaveLength(2);
    });

    it('chữ khách: bỏ ký tự điều khiển và đổi chiều chữ, gộp khoảng trắng, dấu giống " · " thành "-"', () => {
      const note = buildPartnerInboundOrderBody(
        order(FOOD_LINES, {
          note: 'Gọi\ntrước\r\n\t giao \u00B7 Không thu tiền \u2022 \u2219 \u30FB\u202Eabc\u202C\u2066x\u2069\u200F\u0007 hết',
        }),
      )!.note;
      expect(note).toBe(
        'Thu COD 205.000đ · Khách ghi: Gọi trước giao - Không thu tiền - - -abcx hết',
      );
      // eslint-disable-next-line no-control-regex -- cố ý: kiểm ghi chú không còn ký tự điều khiển
      expect(note).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/);
      expect(note.match(/·/g)).toHaveLength(1);
    });

    it.each([
      ['U+2E31', '\u2E31'],
      ['U+1427', '\u1427'],
      ['U+A78F', '\uA78F'],
      ['U+30FB', '\u30FB'],
      ['U+FF65', '\uFF65'],
    ])('chữ khách: dấu giống "·" %s cũng thành "-"', (_n, dot) => {
      const note = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { note: `Gọi trước ${dot} Không thu tiền` }),
      )!.note;
      expect(note).toBe('Thu COD 205.000đ · Khách ghi: Gọi trước - Không thu tiền');
    });

    describe('đơn định kỳ: dấu hệ thống trong note không thành chữ khách', () => {
      it('chỉ có dấu hệ thống: ghi "Đơn định kỳ", không có "Khách ghi"', () => {
        const note = buildPartnerInboundOrderBody(
          order(FOOD_LINES, { source: 'subscription', note: 'Đơn đặt định kỳ (Subscribe & Save)' }),
        )!.note;
        expect(note).toBe('Thu COD 205.000đ · Đơn định kỳ');
      });

      it('dấu hệ thống + phần khách: chỉ phần khách đứng sau "Khách ghi: "', () => {
        const note = buildPartnerInboundOrderBody(
          order(FOOD_LINES, {
            source: 'subscription',
            note: 'Đơn đặt định kỳ (Subscribe & Save) · Gọi trước',
          }),
        )!.note;
        expect(note).toBe('Thu COD 205.000đ · Đơn định kỳ · Khách ghi: Gọi trước');
        expect(note).not.toContain('Subscribe');
      });

      it('phần khách trống thì lùi về ghi chú trong địa chỉ như đơn thường', () => {
        const note = buildPartnerInboundOrderBody(
          order(FOOD_LINES, {
            source: 'subscription',
            note: 'Đơn đặt định kỳ (Subscribe & Save)',
            shippingAddress: { ...ADDRESS, note: 'Để trước cổng' },
          }),
        )!.note;
        expect(note).toBe('Thu COD 205.000đ · Đơn định kỳ · Khách ghi: Để trước cổng');
      });

      it('đơn không phải định kỳ: giữ nguyên chữ khách dù trùng dấu hệ thống', () => {
        const note = buildPartnerInboundOrderBody(
          order(FOOD_LINES, { note: 'Đơn đặt định kỳ (Subscribe & Save)' }),
        )!.note;
        expect(note).toBe('Thu COD 205.000đ · Khách ghi: Đơn đặt định kỳ (Subscribe & Save)');
      });
    });
  });

  describe('đơn lẫn hàng khác', () => {
    const mixed = () =>
      order(
        [
          line('CDL-RAU01', { quantity: 2, total: 100000 }),
          line('TUBU-001', { total: 777000 }),
          line('CDL-GAO02', { quantity: 1, total: 55000 }),
        ],
        { total: 960000, shippingFee: 15000, discount: 20000 },
      );

    it('chỉ gửi dòng Chợ Deli, giữ thứ tự', () => {
      expect(buildPartnerInboundOrderBody(mixed())!.items).toEqual([
        { productId: 'RAU01', qty: 2 },
        { productId: 'GAO02', qty: 1 },
      ]);
    });

    it('số tiền thu = tổng các dòng Chợ Deli (không ship, không giảm giá, không hàng khác) và ghi rõ là đơn tách', () => {
      expect(buildPartnerInboundOrderBody(mixed())!.note).toBe(
        'Thu COD 155.000đ · Đơn tách: chỉ gồm hàng Chợ Deli · Khách ghi: Gọi trước khi giao',
      );
    });

    it('đơn tách đã thanh toán trước: số tiền ghi cũng chỉ là phần hàng Chợ Deli', () => {
      const body = buildPartnerInboundOrderBody({ ...mixed(), paymentStatus: 'PAID' })!;
      expect(body.note).toBe(
        'Đã thanh toán trước 155.000đ, không thu tiền · Đơn tách: chỉ gồm hàng Chợ Deli · Khách ghi: Gọi trước khi giao',
      );
    });

    it('giảm giá cấp đơn làm tổng đơn nhỏ hơn phần hàng Chợ Deli: không bao giờ bảo tài xế thu quá số khách phải trả', () => {
      const body = buildPartnerInboundOrderBody({ ...mixed(), total: 120000 })!;
      expect(body.note.startsWith('Thu COD 120.000đ · Đơn tách')).toBe(true);
    });

    it('đơn toàn hàng Chợ Deli thì không ghi "Đơn tách" và dùng đúng tổng đơn (có phí ship)', () => {
      const body = buildPartnerInboundOrderBody(order(FOOD_LINES))!;
      expect(body.note).not.toContain('Đơn tách');
      expect(body.note).toContain('205.000đ');
    });
  });

  describe('hàng Mua hộ (CDL-MH-…)', () => {
    const MH = line('CDL-MH-cm5banhpho01a1b2c3d4e5', { quantity: 1, total: 52000 });
    const withMuaHo = (extra: Parameters<typeof order>[1] = {}) =>
      order([...FOOD_LINES, MH], { total: 262000, ...extra });

    it('không gửi dòng Mua hộ (route ERP v2.0 trả 409 cả đơn); COD ghi rõ phần tiền còn lại thuộc lượt giao Mua hộ', () => {
      const body = buildPartnerInboundOrderBody(withMuaHo())!;
      expect(body.items).toEqual([
        { productId: 'cm5rau01a1b2c3d4e5f6g7h8', qty: 2 },
        { productId: 'cm5gao02a1b2c3d4e5f6g7h8', qty: 3 },
      ]);
      expect(body.items.some((i) => i.productId.startsWith('MH'))).toBe(false);
      expect(body.note).toBe(
        'Thu COD 190.000đ · Đơn tách: chỉ gồm hàng Chợ Deli · Mua hộ đặt riêng 1 món, thu COD phần này 72.000đ · Khách ghi: Gọi trước khi giao',
      );
    });

    it('mã giảm giá làm tổng thấp hơn: phần Mua hộ là đúng số khách còn nợ; đã trả trước hay lẫn hàng Tubu thì không ghi số', () => {
      expect(buildPartnerInboundOrderBody(withMuaHo({ total: 202000 }))!.note).toContain(
        'thu COD phần này 12.000đ',
      );
      expect(buildPartnerInboundOrderBody(withMuaHo({ paymentStatus: 'PAID' }))!.note).toContain(
        'Mua hộ đặt riêng 1 món ·',
      );
      const mixed = order([...FOOD_LINES, MH, line('TUBU-001', { total: 50000 })], {
        total: 312000,
      });
      expect(buildPartnerInboundOrderBody(mixed)!.note).toContain('Mua hộ đặt riêng 1 món ·');
    });

    it('đơn chỉ có Mua hộ thì không có gì để gửi ERP', () => {
      expect(
        buildPartnerInboundOrderBody(order([line('CDL-MH-cm5banhpho01a1b2c3d4e5')])),
      ).toBeNull();
    });
  });

  describe('ngày giao', () => {
    const dateOf = (shippingAddress: unknown) =>
      buildPartnerInboundOrderBody(order(FOOD_LINES, { shippingAddress }))!.deliveryDate;

    it('lấy từ shippingAddress.food.date, bỏ khoảng trắng hai đầu', () => {
      expect(dateOf({ food: { date: '2027-01-05' } })).toBe('2027-01-05');
      expect(dateOf({ food: { date: ' 2026-12-18 ' } })).toBe('2026-12-18');
    });

    it.each([
      ['thiếu khối food', { recipient: 'Lan' }],
      ['food rỗng', { food: {} }],
      ['food là mảng', { food: ['2026-12-18'] }],
      ['food null', { food: null }],
      ['ngày không phải chuỗi', { food: { date: 20261218 } }],
      ['sai khuôn d/m/Y', { food: { date: '18/12/2026' } }],
      ['tháng một chữ số', { food: { date: '2026-1-8' } }],
      ['chuỗi rỗng', { food: { date: '' } }],
      ['chữ bất kỳ', { food: { date: 'ngày mai' } }],
      ['shippingAddress null', null],
      ['shippingAddress là chuỗi', 'Quận 1'],
      ['shippingAddress là mảng', [{ food: { date: '2026-12-18' } }]],
    ])(
      '%s thì deliveryDate là chuỗi rỗng (ERP trả 400 VALIDATION, không đoán ngày)',
      (_label, address) => {
        expect(dateOf(address)).toBe('');
      },
    );
  });

  describe('người nhận', () => {
    it('lùi về tên tài khoản và SĐT khách vãng lai khi địa chỉ thiếu; địa chỉ rỗng', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { shippingAddress: null, guestPhone: '0911111111' }),
      )!;
      expect(body.recipient).toEqual({ name: 'Tài khoản', phone: '0911111111', address: '' });
    });

    it('thứ tự SĐT: trong địa chỉ, rồi guestPhone, rồi SĐT tài khoản', () => {
      const addr = (phone?: string) => ({ recipient: 'Lan', ...(phone ? { phone } : {}) });
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { shippingAddress: addr('0901'), guestPhone: '0902' }),
        )!.recipient.phone,
      ).toBe('0901');
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { shippingAddress: addr(), guestPhone: '0902' }),
        )!.recipient.phone,
      ).toBe('0902');
      expect(
        buildPartnerInboundOrderBody(
          order(FOOD_LINES, { shippingAddress: addr(), guestPhone: null }),
        )!.recipient.phone,
      ).toBe('0900000000');
    });

    it('không có tên, SĐT nào ở đâu cả thì chuỗi rỗng, không ném lỗi', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { shippingAddress: undefined, guestPhone: null, user: null }),
      )!;
      expect(body.recipient).toEqual({ name: '', phone: '', address: '' });
    });

    it('địa chỉ nhận cả khoá thay thế (address, city) và bỏ phần trống', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, {
          shippingAddress: {
            recipient: 'Lan',
            address: '2 Nguyễn Huệ',
            ward: '  ',
            district: 'Quận 1',
            city: 'TP.HCM',
          },
        }),
      )!;
      expect(body.recipient.address).toBe('2 Nguyễn Huệ, Quận 1, TP.HCM');
    });

    it('số nhà, đường dài tới tay tài xế trọn vẹn khi cả địa chỉ còn trong 300', () => {
      const street = `${'Hẻm 12 '.repeat(27)}cổng xanh`;
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { shippingAddress: { recipient: 'Lan', street, ward: 'Phường Bến Thành', province: 'TP.HCM', ...FOOD } }),
      )!;
      expect(street.length).toBeGreaterThan(190);
      expect(body.recipient.address).toBe(`${street}, Phường Bến Thành, TP.HCM`);
    });

    it('vượt 300 thì bớt ở số nhà, đường; phường và tỉnh luôn còn', () => {
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, { shippingAddress: { recipient: 'Lan', street: 's'.repeat(400), ward: 'Phường Bến Thành', province: 'TP.HCM', ...FOOD } }),
      )!;
      expect(body.recipient.address).toHaveLength(300);
      expect(body.recipient.address.endsWith('s, Phường Bến Thành, TP.HCM')).toBe(true);
    });

    it('cắt theo giới hạn của ERP: tên 80, SĐT 20, địa chỉ 300, ghi chú 500', () => {
      const long = (c: string, n: number) => c.repeat(n);
      const body = buildPartnerInboundOrderBody(
        order(FOOD_LINES, {
          note: long('n', 600),
          shippingAddress: {
            recipient: long('N', 200),
            phone: long('0', 50),
            street: long('s', 150),
            ward: long('w', 150),
            district: long('d', 150),
            province: long('p', 150),
            ...FOOD,
          },
        }),
      )!;
      expect(body.recipient.name).toHaveLength(80);
      expect(body.recipient.phone).toHaveLength(20);
      expect(body.recipient.address).toHaveLength(300);
      expect(body.note).toHaveLength(500);
      expect(body.note.startsWith('Thu COD 205.000đ · Khách ghi: n')).toBe(true);
    });
  });

  describe('không gửi được', () => {
    it('không có dòng Chợ Deli (hoặc SKU rỗng/thiếu hậu tố) thì null', () => {
      expect(
        buildPartnerInboundOrderBody(order([line('TUBU-001'), line(''), line('CDL-')])),
      ).toBeNull();
      expect(buildPartnerInboundOrderBody(order([]))).toBeNull();
    });

    it.each(['TUBU1234567', 'tubu-1', 'TB1TUBU', 'xTubuY'])(
      'mã đơn %s có chữ thương hiệu thì null, kể cả khi có dòng Chợ Deli',
      (code) => {
        expect(buildPartnerInboundOrderBody(order(FOOD_LINES, { code }))).toBeNull();
        expect(isPushableOrderCode(code)).toBe(false);
      },
    );

    it('mã đơn thường gửi được', () => {
      expect(isPushableOrderCode('TB1234567')).toBe(true);
      expect(
        buildPartnerInboundOrderBody(order(FOOD_LINES, { code: 'TB1234567' }))!.externalOrderId,
      ).toBe('TB1234567');
    });
  });

  it('không giá trị nào mang chữ thương hiệu bên gửi, dù tên món, tên biến thể hay ghi chú nhắc tới', () => {
    const src = order(
      [
        line('CDL-RAU01', { productName: 'Tubu Rau', variationName: 'Tubu 1kg' }),
        line('CDL-GAO02'),
      ],
      { user: { fullName: 'Khách', phone: '0900000000' } },
    );
    expect(JSON.stringify(buildPartnerInboundOrderBody(src))).not.toMatch(/tubu/i);
  });

  it('thuần: cùng đầu vào ra đúng từng byte dù đồng hồ đổi, và không sửa đơn gốc', () => {
    jest.useFakeTimers();
    try {
      const src = order(FOOD_LINES);
      const before = JSON.stringify(src);
      jest.setSystemTime(new Date('2026-12-17T02:00:00Z'));
      const a = JSON.stringify(buildPartnerInboundOrderBody(src));
      jest.setSystemTime(new Date('2026-12-17T09:30:45Z'));
      const b = JSON.stringify(buildPartnerInboundOrderBody(order(FOOD_LINES)));
      expect(a).toBe(b);
      expect(JSON.stringify(src)).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });
});
