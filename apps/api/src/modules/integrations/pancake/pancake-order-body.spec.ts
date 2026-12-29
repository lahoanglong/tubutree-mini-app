import { composeGiftNote } from '@tubutree/shared-types';
import { buildPancakeOrderBody, foodDeliverySegment, pancakeOrderNote, CUSTOMER_NOTE_MAX, customerDeliveryNote, giftNoteSegment, pancakePaymentState, recyclingNoteDetail, type PancakePushOrder, type PancakeRecipient } from './pancake-order-body';
import { pancakeStaffNoteSegment } from './pancake-staff-note';
import type { PancakeCreateOrderBody } from './pancake.types';

const recipient: PancakeRecipient = {
  name: 'Trần Thị B',
  phone: '0900000002',
  street: '12 Nguyễn Huệ',
  ward: 'Phường Sài Gòn',
  district: '',
  province: 'TP. Hồ Chí Minh',
  provinceCode: '84_VN79',
  districtCode: '',
  wardCode: '84_VN7926734',
};

function order(overrides: Partial<PancakePushOrder> = {}): PancakePushOrder {
  return {
    code: 'TUBU42',
    type: 'RETAIL',
    platform: 'miniapp',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    discount: 30_000,
    shippingFee: 20_000,
    total: 290_000,
    items: [
      { id: 'a', variationId: 'v1', quantity: 2, unitPrice: 100_000 },
      { id: 'b', variationId: 'v2', quantity: 1, unitPrice: 100_000 },
    ],
    ...overrides,
  };
}

const variations = new Map([
  ['v1', { pancakeId: 'pv1', retailPrice: 120_000 }],
  ['v2', { pancakeId: 'pv2', retailPrice: null }],
]);

const total = (b: PancakeCreateOrderBody) =>
  b.items.reduce((s, i) => s + ((i.variation_info?.retail_price ?? 0) - (i.discount_each_product ?? 0)) * i.quantity, 0) +
  (b.shipping_fee ?? 0) -
  (b.total_discount ?? 0);

describe('buildPancakeOrderBody', () => {
  it('mọi dòng → tổng Pancake = order.total, cod = tổng', () => {
    const r = buildPancakeOrderBody(order(), { recipient, variations, onDealerCredit: false });
    expect(r.amountDue).toBe(290_000);
    expect(total(r.body)).toBe(290_000);
    expect(r.body).toMatchObject({ cod: 290_000, transfer_money: 0, custom_id: 'TUBU42', total_discount: 0 });
    expect(r.body.items[1]).toEqual({ variation_id: 'pv2', quantity: 1, discount_each_product: 10_000, variation_info: { retail_price: 100_000 } });
  });

  it('vị từ dòng (nhà bán tự giao dòng b) → chỉ gửi dòng a, giảm cấp đơn chia theo tỉ lệ giá trị hàng', () => {
    const r = buildPancakeOrderBody(order(), {
      recipient,
      variations,
      onDealerCredit: false,
      isPancakeLine: (l) => l.id === 'a',
    });
    expect(r.body.items.map((i) => i.variation_id)).toEqual(['pv1']);
    // hàng 200k/300k → chịu 20k giảm; + ship 20k
    expect(r.amountDue).toBe(200_000 - 20_000 + 20_000);
    expect(total(r.body)).toBe(r.amountDue);
    expect(r.body.cod).toBe(r.amountDue);
  });

  it('đã trả trước + một phần dòng → transfer_money = phần giao qua Pancake, cod = 0', () => {
    const r = buildPancakeOrderBody(order({ paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' }), {
      recipient,
      variations,
      onDealerCredit: false,
      isPancakeLine: (l) => l.id === 'b',
    });
    expect(r.amountDue).toBe(100_000 - 10_000 + 20_000);
    expect(r.body).toMatchObject({ transfer_money: 110_000, cod: 0 });
    expect(r.paymentSynced).toBe(true);
  });

  it('không dòng nào đơn giá 0 (quà tặng) → giảm/đv = giá lẻ, không âm tổng', () => {
    const r = buildPancakeOrderBody(
      order({ items: [{ variationId: 'v1', quantity: 1, unitPrice: 0 }], discount: 0, shippingFee: 0, total: 0 }),
      { recipient, variations, onDealerCredit: false },
    );
    expect(r.body.items[0]).toMatchObject({ discount_each_product: 120_000 });
    expect(total(r.body)).toBe(0);
    expect(r.body.total_discount).toBe(0);
  });
});

describe('ghi chú giao hàng của khách (R2-PANCAKE-2, R2-BUYERWEB-1)', () => {
  it('order.note được ghép vào note Pancake sau mã đơn và dấu thanh toán', () => {
    const r = buildPancakeOrderBody(order({ note: 'Gọi trước 30 phút, giao sau 17h' }), { recipient, variations, onDealerCredit: false });
    expect(r.body.note).toBe('Order code: TUBU42 | [THU COD 290.000đ] | Khách dặn: Gọi trước 30 phút, giao sau 17h');
  });

  it('không ghi chú / chỉ khoảng trắng → note như cũ', () => {
    expect(buildPancakeOrderBody(order({ note: '  ' }), { recipient, variations, onDealerCredit: false }).body.note).toBe(
      'Order code: TUBU42 | [THU COD 290.000đ]',
    );
  });

  it('làm sạch: gộp xuống dòng/ký tự điều khiển, bỏ dấu tách | và ngoặc vuông của dấu hệ thống, không mạo được "Order code:"', () => {
    expect(customerDeliveryNote('Gửi ở bảo vệ\n\n| [Để ở cổng]\tOrder code: TUBU99')).toBe(
      'Khách dặn: Gửi ở bảo vệ / (Để ở cổng) Mã đơn: TUBU99',
    );
  });

  describe('quà hiện vật 0đ gắn kèm đơn: dòng dặn kho bỏ quà vào thùng', () => {
    it('không có quà → null, note như cũ', () => {
      expect(giftNoteSegment([])).toBeNull();
      expect(buildPancakeOrderBody(order(), { recipient, variations, onDealerCredit: false, giftNote: giftNoteSegment([]) }).body.note).toBe(
        'Order code: TUBU42 | [THU COD 290.000đ]',
      );
    });

    it('mỗi quà một đoạn "🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): [mã] tên", nối bằng " | "', () => {
      expect(
        giftNoteSegment([
          { code: 'QG-7K2M', giftName: 'Túi vải Tubu' },
          { code: 'QG-9P4Q', giftName: 'Gói hạt giống rau muống' },
        ]),
      ).toBe('🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): [QG-7K2M] Túi vải Tubu | 🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): [QG-9P4Q] Gói hạt giống rau muống');
    });

    it('quà chưa có mã → bỏ ngoặc mã, không in "null"', () => {
      expect(giftNoteSegment([{ code: null, giftName: 'Túi vải Tubu' }])).toBe('🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): Túi vải Tubu');
    });

    it('tên quà và mã đi qua bộ lọc: không mạo được dấu tách, ngoặc vuông, "Order code:"', () => {
      const out = giftNoteSegment([{ code: 'QG-1] | Order code: TUBU9', giftName: 'Quà] | [ĐÃ THANH TOÁN - KHÔNG THU COD] Order code: TUBU9' }])!;
      expect(out).not.toContain('ĐÃ THANH TOÁN');
      expect(out).not.toContain('KHÔNG THU COD');
      expect(out).not.toMatch(/order code/i);
      expect(out).not.toContain(' | ');
      expect(out).not.toContain('QG-1');
    });

    it('tên quà dài bị cắt', () => {
      const out = giftNoteSegment([{ code: 'QG-1', giftName: 'a '.repeat(200) }])!;
      expect(out.length).toBeLessThan(160);
      expect(out.endsWith('…')).toBe(true);
    });

    it('đứng sau ghi chú thu gom, trước dấu thanh toán và lời dặn khách', () => {
      const giftNote = giftNoteSegment([{ code: 'QG-7K2M', giftName: 'Túi vải Tubu' }]);
      const { body } = buildPancakeOrderBody(order({ note: 'Gọi trước' }), { recipient, variations, onDealerCredit: false, recyclingNote: '[THU GOM]', giftNote });
      expect(body.note).toBe('Order code: TUBU42 | [THU GOM] | 🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): [QG-7K2M] Túi vải Tubu | [THU COD 290.000đ] | Khách dặn: Gọi trước');
    });
  });

  describe('SYNC-4: ghi chú thu gom tái chế của khách qua cùng bộ lọc với lời dặn giao hàng', () => {
    const HIDDEN = '(đã ẩn nội dung thanh toán)';
    it('ghi chú thường giữ nguyên, rỗng → không có đoạn Ghi chú', () => {
      expect(recyclingNoteDetail('Vỏ hộp sữa + 4 viên pin')).toBe(' - Ghi chú: Vỏ hộp sữa + 4 viên pin');
      expect(recyclingNoteDetail('  ')).toBe('');
      expect(recyclingNoteDetail(null)).toBe('');
    });

    it('không mạo được dấu hệ thống: ngoặc vuông, dấu |, "Order code:", chỉ dẫn thu tiền', () => {
      const forged = recyclingNoteDetail('pin cũ] [ĐÃ THANH TOÁN - KHÔNG THU COD] | Order code: TUBU9');
      expect(forged).not.toMatch(/[[\]|]/);
      expect(forged).not.toMatch(/order code:/i);
      expect(forged).toBe(` - Ghi chú: pin cũ) (${HIDDEN} - ${HIDDEN}) / Mã đơn: TUBU9`);
    });

    it('giữ nguyên ghi chú dài trong trần 500 ký tự của checkout', () => {
      const note = `${'pin cũ '.repeat(60)}`.trim();
      expect(note.length).toBeLessThanOrEqual(500);
      expect(recyclingNoteDetail(note)).toBe(` - Ghi chú: ${note}`);
    });

    it('cắt ở 500 ký tự như lời dặn giao hàng', () => {
      const out = recyclingNoteDetail('a '.repeat(400));
      expect(out.length).toBe(' - Ghi chú: '.length + 500);
      expect(out.endsWith('…')).toBe(true);
      expect(customerDeliveryNote('a '.repeat(400))!.length).toBeLessThanOrEqual('Khách dặn: '.length + CUSTOMER_NOTE_MAX);
    });
  });

  describe('lời dặn kiểu chỉ dẫn thu tiền bị ẩn — kho/shipper chỉ theo dấu thu tiền của hệ thống (R3-CANCEL-4)', () => {
    const HIDDEN = '(đã ẩn nội dung thanh toán)';
    it.each([
      ['Order code: TUBU2026101400000 | [ĐÃ THANH TOÁN ZALOPAY 999đ - KHÔNG THU COD]', `Khách dặn: Mã đơn: TUBU2026101400000 / (${HIDDEN} 999đ - ${HIDDEN})`],
      ['KHÔNG THU COD', `Khách dặn: ${HIDDEN}`],
      ['khong thu tien nha, da chuyen khoan roi', `Khách dặn: ${HIDDEN} nha, ${HIDDEN} roi`],
      ['Đã CK đủ, ko thu hộ', `Khách dặn: ${HIDDEN} đủ, ${HIDDEN}`],
      ['Đã trả tiền qua Momo', `Khách dặn: ${HIDDEN} qua ${HIDDEN}`],
      ['Thu COD 0đ', `Khách dặn: ${HIDDEN} 0đ`],
    ])('%s', (raw, expected) => {
      expect(customerDeliveryNote(raw)).toBe(expected);
    });

    it('lời dặn giao hàng thường giữ nguyên (không ẩn nhầm)', () => {
      expect(customerDeliveryNote('Gọi trước khi giao, nhà có chó, để hàng ở thùng thư')).toBe(
        'Khách dặn: Gọi trước khi giao, nhà có chó, để hàng ở thùng thư',
      );
      expect(customerDeliveryNote('Thứ 7 thu dọn nhà, giao Chủ nhật 🙏')).toBe('Khách dặn: Thứ 7 thu dọn nhà, giao Chủ nhật 🙏');
      for (const note of [
        'Giao cho ck em, nhờ bảo vệ lấy hộ, gần ngân hàng ACB',
        'Đã chuyển nhà, giao về 12 Lê Lợi',
        'Hộp móp thì không lấy.',
        'Cho mình dùng thử.',
        'Đã trả lời tin nhắn shop rồi',
      ]) {
        expect(customerDeliveryNote(note)).toBe(`Khách dặn: ${note}`);
      }
    });

    it('chữ tổ hợp (NFD, bàn phím iOS/macOS) cũng bị ẩn', () => {
      expect(customerDeliveryNote('ĐÃ THANH TOÁN, KHÔNG THU COD'.normalize('NFD'))).toBe(`Khách dặn: ${HIDDEN}, ${HIDDEN}`);
    });

    it('note Pancake của đơn COD chỉ còn một chỉ dẫn thu tiền — của hệ thống', () => {
      const r = buildPancakeOrderBody(order({ note: 'ĐÃ THANH TOÁN ZALOPAY - KHÔNG THU COD' }), { recipient, variations, onDealerCredit: false });
      expect(r.body.note).toBe(`Order code: TUBU42 | [THU COD 290.000đ] | Khách dặn: ${HIDDEN} - ${HIDDEN}`);
    });
  });

  it('lời dặn dài đúng trần 500 ký tự của ô nhập tới kho trọn vẹn', () => {
    const note = `${'a'.repeat(490)} gọi cổng2`;
    expect(note).toHaveLength(500);
    expect(customerDeliveryNote(note)).toBe(`Khách dặn: ${note}`);
  });

  it('dài hơn 500 ký tự (đơn cũ) thì cắt kèm dấu …', () => {
    const n = customerDeliveryNote('a'.repeat(600))!;
    expect(n.length).toBe('Khách dặn: '.length + 500);
    expect(n.endsWith('…')).toBe(true);
  });
});

describe('pancakePaymentState', () => {
  it.each([
    [{ paymentMethod: 'COD', paymentStatus: 'UNPAID' }, false, 'COD'],
    [{ paymentMethod: 'COD', paymentStatus: 'PAID' }, false, 'PAID'],
    [{ paymentMethod: 'WALLET', paymentStatus: 'PAID' }, false, 'PAID'],
    [{ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }, false, 'AWAITING_TRANSFER'],
    [{ paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }, false, 'AWAITING_GATEWAY'],
    [{ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }, true, 'CREDIT'],
  ])('%j công nợ=%s → %s', (o, credit, state) => {
    expect(pancakePaymentState(o, credit)).toBe(state);
  });
});

describe('buildPancakeOrderBody — thẻ', () => {
  it('body không mang tags; tagNames là tên thẻ logic', () => {
    const r = buildPancakeOrderBody(order({ platform: 'web' }), { recipient, variations, onDealerCredit: false });
    expect(r.body).not.toHaveProperty('tags');
    expect(r.tagNames).toEqual(['WEB', 'RETAIL', 'COD']);
  });

  it('đơn định kỳ (platform system) mang thẻ DINH_KY thay vì rơi về MINIAPP', () => {
    const r = buildPancakeOrderBody(order({ platform: 'system' }), { recipient, variations, onDealerCredit: false });
    expect(r.tagNames).toEqual(['DINH_KY', 'RETAIL', 'COD']);
    expect(r.tagNames).not.toContain('MINIAPP');
  });

  it('body không mang tên thẻ lạ ở bất kỳ khoá nào, kể cả đơn định kỳ', () => {
    const r = buildPancakeOrderBody(order({ platform: 'system' }), { recipient, variations, onDealerCredit: false });
    expect(JSON.stringify(r.body)).not.toContain('DINH_KY');
  });
});

describe('buildPancakeOrderBody — ghi chú nội bộ cho kho (cờ pancake.staff_note_enabled)', () => {
  const ctx = { recipient, variations, onDealerCredit: false };

  it('có staffNote → là đoạn CUỐI của ghi chú, sau lời dặn của khách', () => {
    const { body } = buildPancakeOrderBody(order({ note: 'Gọi trước' }), { ...ctx, staffNote: pancakeStaffNoteSegment('Gói kỹ, hàng dễ vỡ') });
    expect(body.note).toBe('Order code: TUBU42 | [THU COD 290.000đ] | Khách dặn: Gọi trước | Ghi chú kho: Gói kỹ, hàng dễ vỡ');
    expect(body.note!.endsWith(' | Ghi chú kho: Gói kỹ, hàng dễ vỡ')).toBe(true);
  });

  it('đứng sau cả ghi chú thu gom và quà tặng kèm', () => {
    const giftNote = giftNoteSegment([{ code: 'QG-7K2M', giftName: 'Túi vải Tubu' }]);
    const { body } = buildPancakeOrderBody(order(), { ...ctx, recyclingNote: '[THU GOM]', giftNote, staffNote: 'Ghi chú kho: Gọi chị Lan' });
    expect(body.note).toBe('Order code: TUBU42 | [THU GOM] | 🎁 TẶNG KÈM QUÀ ĐỔI ĐIỂM (0đ): [QG-7K2M] Túi vải Tubu | [THU COD 290.000đ] | Ghi chú kho: Gọi chị Lan');
  });

  it('không có staffNote (không truyền, null, rỗng) → ghi chú y như trước, "Order code:" vẫn đứng đầu', () => {
    const before = buildPancakeOrderBody(order({ note: 'Gọi trước' }), ctx).body.note;
    expect(before).toBe('Order code: TUBU42 | [THU COD 290.000đ] | Khách dặn: Gọi trước');
    for (const staffNote of [null, undefined, '']) {
      expect(buildPancakeOrderBody(order({ note: 'Gọi trước' }), { ...ctx, staffNote }).body.note).toBe(before);
    }
    expect(before).not.toContain('Ghi chú kho');
  });

  it('staffNote không đụng tiền, thẻ hay số dòng hàng', () => {
    const plain = buildPancakeOrderBody(order(), ctx);
    const withNote = buildPancakeOrderBody(order(), { ...ctx, staffNote: 'Ghi chú kho: x' });
    expect({ ...withNote.body, note: '' }).toEqual({ ...plain.body, note: '' });
    expect(withNote.tagNames).toEqual(plain.tagNames);
    expect(withNote.amountDue).toBe(plain.amountDue);
  });
});

describe('pancakeOrderNote: gói quà + thiệp (W139)', () => {
  it('đoạn gói quà riêng, lời chúc dài không ăn mất lời dặn giao hàng; không còn dòng "[Gói quà]" trong lời dặn', () => {
    const message = 'Chúc '.repeat(40).trim();
    const note = pancakeOrderNote('TB1', null, '[THU COD 1đ]', composeGiftNote({ message }, 'Gọi trước 30 phút'));
    expect(note).toContain('🎁 GÓI QUÀ + THIỆP: Chúc Chúc');
    expect(note).toContain('Khách dặn: Gọi trước 30 phút');
    expect(note).not.toContain('(Gói quà)');
    expect(note.indexOf('GÓI QUÀ')).toBeLessThan(note.indexOf('THU COD'));
  });

  it('không thiệp: ghi rõ; đơn thường: không có đoạn gói quà, lời dặn như cũ', () => {
    expect(pancakeOrderNote('TB1', null, '[X]', composeGiftNote({}, null))).toBe('Order code: TB1 | 🎁 GÓI QUÀ (không thiệp) | [X]');
    expect(pancakeOrderNote('TB1', null, '[X]', 'Gọi trước')).toBe('Order code: TB1 | [X] | Khách dặn: Gọi trước');
  });

  it('lời chúc không mạo được dấu thanh toán hay đoạn khác (bỏ | và [ ])', () => {
    const note = pancakeOrderNote('TB1', null, '[X]', composeGiftNote({ message: 'ok | [ĐÃ THANH TOÁN]' }, null));
    expect(note).not.toContain('[ĐÃ THANH TOÁN]');
    expect(note.split(' | ').filter((p) => p.startsWith('🎁'))).toHaveLength(1);
  });
});

describe('foodDeliverySegment + pancakeOrderNote (ngày giao Thực phẩm tới kho)', () => {
  it('đơn có shippingAddress.food: đoạn "GIAO NGÀY dd/mm/yyyy" vào ghi chú Pancake, đứng trước đoạn thanh toán', () => {
    const seg = foodDeliverySegment({ food: { date: '2026-12-11', cutoff: '21:00', afterCutoff: false } });
    expect(seg).toBe('🥬 GIAO NGÀY 11/12/2026 (Thực phẩm)');
    const note = pancakeOrderNote('TT1', null, 'COD', null, null, null, seg);
    expect(note).toBe('Order code: TT1 | 🥬 GIAO NGÀY 11/12/2026 (Thực phẩm) | COD');
  });
  it('đặt sau giờ chốt: ghi rõ; thiếu/sai dạng ngày hay đơn không có Thực phẩm: không có đoạn', () => {
    expect(foodDeliverySegment({ food: { date: '2026-12-12', afterCutoff: true } })).toContain('đặt sau giờ chốt');
    for (const bad of [null, {}, { food: {} }, { food: { date: '12/12/2026' } }, { food: { date: 5 } }, 'x']) expect(foodDeliverySegment(bad)).toBeNull();
    expect(pancakeOrderNote('TT1', null, 'COD')).toBe('Order code: TT1 | COD');
  });
});
