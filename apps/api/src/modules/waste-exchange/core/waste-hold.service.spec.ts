import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { formatVnDate } from '../../../common/vn-time';
import { WasteHoldService, type WasteCapUsage, type WasteHoldInput } from './waste-hold.service';

const NOW = new Date('2026-10-17T03:00:00.000Z');
const at = (province: string) => ({ province, ward: 'Phường Bến Thành', wardCode: /đồng nai|hà nội|bình dương/i.test(province) ? '' : '84_VN12903' });
const CFG = { laneDropoff: true, laneMailin: true, lanePickup: true, mailinMinPoints: 15_000, pickupMinPoints: 10_000, customerMonthlyCapPoints: 60_000, maxOpenRequests: 2, requestHoldDays: 7, receivedCredit: false };
const carton = { id: 'carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1_000, dropsPerUnit: 2, gramsPerUnit: 300, dailyCapQty: 20, monthlyCapQty: 60, status: 'ACTIVE', hazardous: false, warehouseOnly: false };
const milk = { ...carton, id: 'milk', code: 'MILK_CARTON', name: 'Vỏ hộp sữa', unitLabel: 'vỏ', unitsPerPoint: 5, dailyCapQty: null, monthlyCapQty: null, warehouseOnly: true };
const battery = { ...carton, id: 'pin', code: 'PIN', name: 'Pin đã dùng', unitLabel: 'viên', status: 'COMING_SOON', hazardous: true };
function setup(o: { items?: unknown[]; storedLines?: unknown[]; flags?: unknown; partner?: unknown; links?: string[]; usageRow?: unknown; usage?: Partial<WasteCapUsage>; available?: boolean } = {}) {
  const tx = {
    wasteItem: { findMany: jest.fn().mockResolvedValue(o.items ?? [carton]) },
    wasteRequestLine: { findMany: jest.fn().mockResolvedValue(o.storedLines ?? ((o.items ?? [carton]) as (typeof carton)[]).map((i) => ({ itemId: i.id, unitsPerPoint: i.unitsPerPoint, pointsPerGroup: i.pointsPerGroup, dropsPerUnit: i.dropsPerUnit, gramsPerUnit: i.gramsPerUnit }))) },
    wasteUserFlags: { findUnique: jest.fn().mockResolvedValue(o.flags ?? null) },
    wastePoint: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (where.id === 'wh' ? { id: 'wh', kind: 'WAREHOUSE', monthlyQuotaPoints: null } : (o.partner === undefined ? { id: where.id, kind: 'PARTNER', monthlyQuotaPoints: 100_000 } : o.partner))) },
    wastePointItem: { findMany: jest.fn().mockResolvedValue((o.links ?? ['carton']).map((itemId) => ({ itemId }))) },
    wastePointUsage: { findUnique: jest.fn().mockResolvedValue(o.usageRow ?? null) },
  };
  const access = { availablePointIds: jest.fn(async (_db: unknown, ids: string[]) => new Set(o.available === false ? [] : ids)), warehousePoint: jest.fn().mockResolvedValue({ id: 'wh' }) };
  const svc = new WasteHoldService(access as never);
  jest.spyOn(svc, 'capUsage').mockResolvedValue({ itemDay: new Map(), itemMonth: new Map(), pointsMonth: 0, openCount: 0, pickupPendingCode: null, pickupPendingId: null, ...o.usage });
  return { svc, tx: tx as never, access, raw: tx };
}
const input = (o: Partial<WasteHoldInput> = {}): WasteHoldInput => ({ path: 'CREATE', userId: 'u1', method: 'DROP_OFF', lines: [{ itemId: 'carton', declaredQty: 5 }], pointId: 'p1', now: NOW, ...o });
const existing = { id: 'r1', pointId: 'p1', capDayKey: '2026-10-15', capMonthKey: '2026-10' };

describe('WasteHoldService, warehouse-only items', () => {
  const milkLines = [{ itemId: 'milk', declaredQty: 50 }];
  const POINT_REFUSES = 'Điểm nhận này không nhận: Vỏ hộp sữa';

  it('DROP_OFF at a PARTNER refuses a warehouse-only line even when the point is linked to the item', async () => {
    const { svc, tx } = setup({ items: [milk], links: ['milk'] });
    const call = svc.validateAndHold(tx, input({ lines: milkLines }), CFG);
    await expect(call).rejects.toThrow(new ConflictException(POINT_REFUSES));
    await expect(call).rejects.toBeInstanceOf(ConflictException);
  });
  it('EDIT keeps the same refusal for a PARTNER request that predates the rule', async () => {
    const { svc, tx } = setup({ items: [carton, milk], links: ['carton', 'milk'] });
    await expect(
      svc.validateAndHold(tx, input({ path: 'EDIT', existing, lines: [{ itemId: 'carton', declaredQty: 5 }, ...milkLines] }), CFG),
    ).rejects.toThrow(POINT_REFUSES);
  });
  it('preview reports POINT_MISSING_ITEMS for that line', async () => {
    const { svc, tx } = setup({ items: [carton, milk], links: ['carton', 'milk'] });
    const r = await svc.evaluate(tx, input({ lines: [{ itemId: 'carton', declaredQty: 5 }, ...milkLines] }), CFG);
    expect(r.blocks).toEqual([{ code: 'POINT_MISSING_ITEMS', itemId: 'milk' }]);
  });
  it('the WAREHOUSE (MAIL_IN, and DROP_OFF at the warehouse point) takes them', async () => {
    const a = setup({ items: [milk], links: [] });
    await expect(a.svc.validateAndHold(a.tx, input({ method: 'MAIL_IN', pointId: null, lines: [{ itemId: 'milk', declaredQty: 100 }] }), CFG)).resolves.toMatchObject({
      pointId: 'wh',
      estimatedPoints: 20_000,
    });
    const b = setup({ items: [milk], links: [] });
    await expect(b.svc.validateAndHold(b.tx, input({ pointId: 'wh', lines: milkLines }), CFG)).resolves.toMatchObject({ pointId: 'wh', estimatedPoints: 10_000 });
  });
});

describe('WasteHoldService, pin (hazardous = xử lý riêng, chỉ mang tới điểm)', () => {
  const pin = { ...battery, status: 'ACTIVE', unitsPerPoint: 10, pointsPerGroup: 1_000, dailyCapQty: 20, monthlyCapQty: 50 };
  const pinLines = (declaredQty: number) => [{ itemId: 'pin', declaredQty }];
  const SHIP_REFUSED = 'Pin cũ cần xử lý an toàn riêng nên hiện chỉ nhận tại điểm thu gom hoặc lấy tận nơi ở khu vực TP.HCM';
  const HCM = 'Thành phố Hồ Chí Minh';

  it('DROP_OFF tới điểm có nhận pin: 25 viên = 2 nhóm = 2.000 điểm', async () => {
    const { svc, tx } = setup({ items: [pin], links: ['pin'] });
    await expect(svc.validateAndHold(tx, input({ lines: pinLines(20) }), CFG)).resolves.toMatchObject({ estimatedPoints: 2_000 });
    const grams = setup({ items: [{ ...pin, dailyCapQty: null }], links: ['pin'] });
    await expect(grams.svc.validateAndHold(grams.tx, input({ lines: pinLines(25) }), CFG)).resolves.toMatchObject({ estimatedPoints: 2_000 });
  });
  it('điểm không gắn pin thì vẫn từ chối (pin không tự gắn vào điểm nào)', async () => {
    const { svc, tx } = setup({ items: [pin], links: [] });
    await expect(svc.validateAndHold(tx, input({ lines: pinLines(10) }), CFG)).rejects.toThrow('Điểm nhận này không nhận: Pin đã dùng');
  });
  it.each([
    ['MAIL_IN', { method: 'MAIL_IN' as const, pointId: null }],
    ['MAIL_IN dù địa chỉ ở TP.HCM', { method: 'MAIL_IN' as const, pointId: null, pickupAddress: at(HCM) }],
    ['PICKUP chưa biết tỉnh', { method: 'PICKUP' as const, pointId: null }],
    ['PICKUP ngoài TP.HCM', { method: 'PICKUP' as const, pointId: null, pickupAddress: at('Tỉnh Đồng Nai') }],
    ['HOME_PICKUP chưa biết tỉnh', { method: 'HOME_PICKUP' as const, pointId: null }],
    ['HOME_PICKUP ngoài TP.HCM', { method: 'HOME_PICKUP' as const, pointId: null, pickupAddress: at('Thành phố Hà Nội') }],
  ])('%s có pin bị chặn kèm lý do, cả lúc tạo lẫn lúc xem trước', async (_n, over) => {
    const a = setup({ items: [carton, pin], links: [] });
    const lines = [{ itemId: 'carton', declaredQty: 20 }, ...pinLines(10)];
    const call = a.svc.validateAndHold(a.tx, input({ ...over, lines }), CFG);
    await expect(call).rejects.toThrow(new ConflictException(SHIP_REFUSED));
    const b = setup({ items: [carton, pin], links: [] });
    expect((await b.svc.evaluate(b.tx, input({ ...over, lines }), CFG)).blocks).toContainEqual({ code: 'ITEM_DROPOFF_ONLY', itemId: 'pin' });
  });
  it.each([
    ['PICKUP', { method: 'PICKUP' as const }],
    ['HOME_PICKUP', { method: 'HOME_PICKUP' as const }],
  ])('%s lấy tận nơi ở TP.HCM thì nhận pin (mọi cách viết TP.HCM)', async (_n, over) => {
    for (const province of [HCM, 'TP. Hồ Chí Minh', 'TP.HCM', 'Hồ Chí Minh']) {
      const a = setup({ items: [carton, pin], links: [] });
      const lines = [{ itemId: 'carton', declaredQty: 20 }, ...pinLines(10)];
      await expect(a.svc.validateAndHold(a.tx, input({ ...over, pointId: null, pickupAddress: at(province), lines }), CFG)).resolves.toMatchObject({ pointId: 'wh' });
      const b = setup({ items: [carton, pin], links: [] });
      expect((await b.svc.evaluate(b.tx, input({ ...over, pointId: null, pickupAddress: at(province), lines }), CFG)).blocks).toEqual([]);
    }
  });
  it('địa chỉ có chữ Hồ Chí Minh lẫn trong tỉnh khác không được tính là TP.HCM', async () => {
    const { svc, tx } = setup({ items: [carton, pin], links: [] });
    await expect(
      svc.validateAndHold(tx, input({ method: 'HOME_PICKUP', pointId: null, pickupAddress: at('Tỉnh Bình Dương, gần Hồ Chí Minh'), lines: [{ itemId: 'carton', declaredQty: 20 }, ...pinLines(10)] }), CFG),
    ).rejects.toThrow(SHIP_REFUSED);
  });
  it('EDIT một yêu cầu gửi kho để thêm pin cũng bị chặn', async () => {
    const { svc, tx } = setup({ items: [carton, pin], links: [] });
    await expect(
      svc.validateAndHold(tx, input({ path: 'EDIT', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 20 }, ...pinLines(10)] }), CFG),
    ).rejects.toThrow(SHIP_REFUSED);
  });
  it('trần ngày 20 viên và trần tháng 50 viên', async () => {
    const day = setup({ items: [pin], links: ['pin'], usage: { itemDay: new Map([['pin', 15]]) } });
    expect((await day.svc.evaluate(day.tx, input({ lines: pinLines(10) }), CFG)).blocks).toContainEqual({ code: 'ITEM_DAY_CAP', itemId: 'pin' });
    const over = setup({ items: [pin], links: ['pin'] });
    expect((await over.svc.evaluate(over.tx, input({ lines: pinLines(21) }), CFG)).blocks).toContainEqual({ code: 'ITEM_DAY_CAP', itemId: 'pin' });
    const ok = setup({ items: [pin], links: ['pin'] });
    expect((await ok.svc.evaluate(ok.tx, input({ lines: pinLines(20) }), CFG)).blocks).toEqual([]);
    const month = setup({ items: [pin], links: ['pin'], usage: { itemMonth: new Map([['pin', 45]]) } });
    expect((await month.svc.evaluate(month.tx, input({ lines: pinLines(10) }), CFG)).blocks).toContainEqual({ code: 'ITEM_MONTH_CAP', itemId: 'pin' });
  });
});

describe('WasteHoldService.validateAndHold', () => {
  it('CREATE DROP_OFF: snapshot lines, totals, VN cap keys, expiresAt = hết ngày VN của now + requestHoldDays', async () => {
    const { svc, tx } = setup();
    await expect(svc.validateAndHold(tx, input(), CFG)).resolves.toEqual({
      pointId: 'p1', capDayKey: '2026-10-17', capMonthKey: '2026-10', expiresAt: new Date('2026-10-24T16:59:59.999Z'),
      lines: [{ itemId: 'carton', itemCode: 'CARTON', itemName: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1_000, dropsPerUnit: 2, gramsPerUnit: 300, declaredQty: 5, hazardous: false }],
      estimatedPoints: 5_000, estimatedDrops: 10,
    });
  });
  it('hạn giữ chỗ là hết ngày D giờ VN: tạo 01:00 ngày 01/11 với 7 ngày còn quét được tới 23:59 ngày 08/11, cron 03:30 ngày 09/11 đóng', async () => {
    const { svc, tx } = setup();
    const created = new Date('2026-10-31T18:00:00.000Z'); // 01:00 01/11 giờ VN
    const { expiresAt } = await svc.validateAndHold(tx, input({ now: created }), CFG);
    const at = (iso: string) => new Date(`${iso}+07:00`).getTime();
    expect(expiresAt!.getTime()).toBeGreaterThanOrEqual(at('2026-11-08T23:59:00'));
    expect(expiresAt!.getTime()).toBeLessThan(at('2026-11-09T00:00:00'));
    expect(expiresAt!.getTime()).toBeLessThan(at('2026-11-09T03:30:00'));
    expect(formatVnDate(expiresAt!)).toBe('08/11/2026');
    const late = await svc.validateAndHold(tx, input({ now: new Date('2026-11-01T16:59:00.000Z') }), CFG); // 23:59 01/11 giờ VN
    expect(formatVnDate(late.expiresAt!)).toBe('08/11/2026');
  });
  it('MAIL_IN and PICKUP resolve the warehouse; the body pointId is ignored', async () => {
    const { svc, tx } = setup();
    await expect(svc.validateAndHold(tx, input({ method: 'MAIL_IN', pointId: 'p9', lines: [{ itemId: 'carton', declaredQty: 15 }] }), CFG)).resolves.toMatchObject({ pointId: 'wh' });
  });
  it.each<[string, Parameters<typeof setup>[0], Partial<WasteHoldInput>, unknown]>([
    ['duplicate itemId lines', {}, { lines: [{ itemId: 'carton', declaredQty: 1 }, { itemId: 'carton', declaredQty: 2 }] }, new BadRequestException('Mỗi món chỉ khai một dòng')],
    ['DROP_OFF without point', {}, { pointId: null }, new BadRequestException('Hãy chọn điểm nhận')],
    ['over 2000000 points', { items: [{ ...carton, pointsPerGroup: 1_000_000, dailyCapQty: null, monthlyCapQty: null }] }, { lines: [{ itemId: 'carton', declaredQty: 3 }] }, new ConflictException('Một yêu cầu tối đa 2.000.000 điểm, hãy tách thành nhiều yêu cầu')],
    ['blockedAt', { flags: { blockedAt: NOW, shipLockedAt: null } }, {}, new ForbiddenException('Tài khoản của bạn tạm không tham gia Đổi rác, liên hệ Tubu Tree.')],
    ['ship-locked MAIL_IN', { flags: { blockedAt: null, shipLockedAt: NOW } }, { method: 'MAIL_IN', lines: [{ itemId: 'carton', declaredQty: 15 }] }, new ForbiddenException('Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH.')],
    ['lane off', {}, {}, new ConflictException('Cách giao này đang tạm tắt, hãy chọn cách khác')],
    ['max open', { usage: { openCount: 2 } }, {}, new ConflictException('Bạn đang có 2 yêu cầu chưa xong, hãy hoàn tất hoặc huỷ bớt trước khi tạo thêm')],
    ['second unattached PICKUP', { usage: { pickupPendingCode: 'TR-AAAAA' } }, { method: 'PICKUP', lines: [{ itemId: 'carton', declaredQty: 10 }] }, new ConflictException('Bạn đã có yêu cầu thu kèm TR-AAAAA, hãy gắn vào đơn kế tiếp')],
    ['battery line while still COMING_SOON', { items: [carton, battery], links: ['carton', 'pin'] }, { lines: [{ itemId: 'carton', declaredQty: 1 }, { itemId: 'pin', declaredQty: 1 }] }, new ConflictException('Món này hiện chưa nhận, hãy bỏ khỏi danh sách')],
    ['unknown item id', { items: [] }, { lines: [{ itemId: 'gone', declaredQty: 1 }] }, new ConflictException('Món này hiện chưa nhận, hãy bỏ khỏi danh sách')],
    ['point unavailable', { available: false }, {}, new ConflictException('Điểm nhận đang tạm ngừng, hãy chọn điểm khác')],
    ['quota full', { usageRow: { pointsUsed: 100_000 } }, {}, new ConflictException('Điểm nhận đã hết hạn mức tháng này, hãy chọn điểm khác')],
    ['point lacks an item', { links: [] }, {}, new ConflictException('Điểm nhận này không nhận: Thùng carton')],
    ['day cap DROP_OFF', { usage: { itemDay: new Map([['carton', 16]]) } }, {}, new ConflictException('Thùng carton: hôm nay bạn chỉ còn mang tới điểm nhận được 4 thùng')],
    ['month cap', { usage: { itemMonth: new Map([['carton', 58]]) } }, {}, new ConflictException('Thùng carton: tháng này bạn chỉ còn gửi được 2 thùng')],
    ['points cap', { usage: { pointsMonth: 57_000 } }, {}, new ConflictException('Tháng này bạn chỉ còn 3.000 Điểm Xanh trong trần đổi rác')],
    ['MAIL_IN below min', {}, { method: 'MAIL_IN', lines: [{ itemId: 'carton', declaredQty: 10 }] }, new ConflictException('Gói gửi về kho cần tối thiểu 15.000 điểm, bạn cần thêm 5.000 điểm nữa')],
    ['PICKUP below min', {}, { method: 'PICKUP', lines: [{ itemId: 'carton', declaredQty: 9 }] }, new ConflictException('Thu kèm đơn cần tối thiểu 10.000 điểm, bạn cần thêm 1.000 điểm nữa')],
    ['MAIL_IN min does not fit the month cap', { usage: { pointsMonth: 50_000 } }, { method: 'MAIL_IN', lines: [{ itemId: 'carton', declaredQty: 5 }] }, new ConflictException('Tháng này bạn không đủ trần tháng cho gói gửi kho')],
  ])('CREATE %s', async (name, o, inp, err) => {
    const { svc, tx } = setup(o);
    const cfg = name === 'lane off' ? { ...CFG, laneDropoff: false } : CFG;
    const call = svc.validateAndHold(tx, input(inp), cfg);
    await expect(call).rejects.toThrow(err as Error);
    await expect(call).rejects.toBeInstanceOf((err as Error).constructor);
  });
  it('the quota hint reads the usage row by (pointId, VN month key)', async () => {
    const { svc, tx, raw } = setup({ usageRow: { pointsUsed: 100_000 } });
    await expect(svc.validateAndHold(tx, input(), CFG)).rejects.toThrow('Điểm nhận đã hết hạn mức tháng này, hãy chọn điểm khác');
    expect(raw.wastePointUsage.findUnique).toHaveBeenCalledWith({ where: { pointId_monthKey: { pointId: 'p1', monthKey: '2026-10' } }, select: { pointsUsed: true } });
  });
  it('day cap is not checked for MAIL_IN (only DROP_OFF)', async () => {
    const { svc, tx } = setup({ usage: { itemDay: new Map([['carton', 20]]) } });
    await expect(svc.validateAndHold(tx, input({ method: 'MAIL_IN', lines: [{ itemId: 'carton', declaredQty: 15 }] }), CFG)).resolves.toMatchObject({ estimatedPoints: 15_000 });
  });
  it('an unknown point id or a missing warehouse is 409 POINT_UNAVAILABLE, never a 500', async () => {
    const a = setup({ available: false, partner: null });
    const call = a.svc.validateAndHold(a.tx, input({ pointId: 'nope' }), CFG);
    await expect(call).rejects.toThrow(new ConflictException('Điểm nhận đang tạm ngừng, hãy chọn điểm khác'));
    await expect(call).rejects.toBeInstanceOf(ConflictException);
    const b = setup({ available: false, partner: null });
    await expect(b.svc.evaluate(b.tx, input({ pointId: 'nope' }), CFG)).resolves.toMatchObject({ blocks: [{ code: 'POINT_UNAVAILABLE' }] });
    const c = setup();
    c.access.warehousePoint.mockResolvedValue(null);
    await expect(c.svc.validateAndHold(c.tx, input({ method: 'MAIL_IN', pointId: null, lines: [{ itemId: 'carton', declaredQty: 15 }] }), CFG)).rejects.toThrow('Điểm nhận đang tạm ngừng, hãy chọn điểm khác');
  });
  it('a PARTNER hidden from the customer lists for inactivity is still accepted on CREATE (spec 5.5: hiding affects only the two customer lists)', async () => {
    const { svc, tx, access } = setup({ partner: { id: 'p1', kind: 'PARTNER', monthlyQuotaPoints: 100_000, lastConfirmedAt: new Date('2026-07-01T00:00:00Z'), activatedAt: new Date('2026-06-01T00:00:00Z') } });
    await expect(svc.validateAndHold(tx, input(), CFG)).resolves.toMatchObject({ pointId: 'p1' });
    expect(access.availablePointIds).toHaveBeenCalled();
  });

  describe('EDIT path matrix (spec 11.2; 17.3 permission list)', () => {
    it('ignores lane flags and max open; keeps stored keys; expiresAt null; excludes itself from usage', async () => {
      const { svc, tx } = setup({ usage: { openCount: 3 } });
      const r = await svc.validateAndHold(tx, input({ path: 'EDIT', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 15 }] }), { ...CFG, laneMailin: false });
      expect(r).toMatchObject({ pointId: 'wh', capDayKey: '2026-10-15', capMonthKey: '2026-10', expiresAt: null });
      expect(svc.capUsage).toHaveBeenCalledWith(tx, 'u1', '2026-10-15', '2026-10', 'r1');
    });
    it('keeping an unavailable point is allowed; switching to an unavailable point is 409', async () => {
      const keep = setup({ available: false });
      await expect(keep.svc.validateAndHold(keep.tx, input({ path: 'EDIT', existing }), CFG)).resolves.toMatchObject({ pointId: 'p1' });
      expect(keep.access.availablePointIds).not.toHaveBeenCalled();
      const sw = setup({ available: false });
      await expect(sw.svc.validateAndHold(sw.tx, input({ path: 'EDIT', existing, pointId: 'p2' }), CFG)).rejects.toThrow('Điểm nhận đang tạm ngừng, hãy chọn điểm khác');
    });
    it('still checks ship lock, ACTIVE items, point items, day cap and min', async () => {
      const locked = setup({ flags: { blockedAt: null, shipLockedAt: NOW } });
      await expect(locked.svc.validateAndHold(locked.tx, input({ path: 'EDIT', method: 'PICKUP', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 10 }] }), CFG)).rejects.toBeInstanceOf(ForbiddenException);
      const pin = setup({ items: [battery], links: ['pin'] });
      await expect(pin.svc.validateAndHold(pin.tx, input({ path: 'EDIT', existing, lines: [{ itemId: 'pin', declaredQty: 1 }] }), CFG)).rejects.toThrow('Món này hiện chưa nhận, hãy bỏ khỏi danh sách');
      const day = setup({ usage: { itemDay: new Map([['carton', 18]]) } });
      await expect(day.svc.validateAndHold(day.tx, input({ path: 'EDIT', existing }), CFG)).rejects.toThrow('Thùng carton: hôm nay bạn chỉ còn mang tới điểm nhận được 2 thùng');
      const min = setup();
      await expect(min.svc.validateAndHold(min.tx, input({ path: 'EDIT', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 10 }] }), CFG)).rejects.toThrow('Gói gửi về kho cần tối thiểu 15.000 điểm, bạn cần thêm 5.000 điểm nữa');
      const pts = setup({ usage: { pointsMonth: 57_000 } });
      await expect(pts.svc.validateAndHold(pts.tx, input({ path: 'EDIT', existing }), CFG)).rejects.toThrow('Tháng này bạn chỉ còn 3.000 Điểm Xanh trong trần đổi rác');
    });
  });

  describe('REOPEN checks month caps only (spec 11.2)', () => {
    it('lane off, ship lock, item no longer ACTIVE, below min, max open: still passes', async () => {
      const { svc, tx } = setup({ flags: { blockedAt: null, shipLockedAt: NOW }, items: [{ ...carton, status: 'HIDDEN' }], usage: { openCount: 3 } });
      await expect(svc.validateAndHold(tx, input({ path: 'REOPEN', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 2 }] }), { ...CFG, laneMailin: false, mailinMinPoints: 50_000 })).resolves.toMatchObject({ estimatedPoints: 2_000, expiresAt: null });
    });
    it('month cap hit is 409', async () => {
      const { svc, tx } = setup({ usage: { itemMonth: new Map([['carton', 59]]) } });
      await expect(svc.validateAndHold(tx, input({ path: 'REOPEN', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 2 }] }), CFG)).rejects.toThrow('Thùng carton: tháng này bạn chỉ còn gửi được 1 thùng');
    });
    it('REOPEN prices its own share with the stored line rates, not the current item rates (spec 5.1, 11.2)', async () => {
      const { svc, tx } = setup({
        items: [{ ...carton, unitsPerPoint: 2 }],
        storedLines: [{ itemId: carton.id, unitsPerPoint: 1, pointsPerGroup: carton.pointsPerGroup, dropsPerUnit: carton.dropsPerUnit, gramsPerUnit: carton.gramsPerUnit }],
        usage: { pointsMonth: 45_000 },
      });
      await expect(svc.validateAndHold(tx, input({ path: 'REOPEN', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 20 }] }), CFG)).rejects.toThrow('Tháng này bạn chỉ còn 15.000 Điểm Xanh trong trần đổi rác');
    });
    it('REOPEN line without a stored snapshot is a programming error', async () => {
      const { svc, tx } = setup({ storedLines: [] });
      await expect(svc.validateAndHold(tx, input({ path: 'REOPEN', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 2 }] }), CFG)).rejects.toThrow('REOPEN line without stored snapshot');
    });
    it('REOPEN line whose item has neither a row nor a stored line throws instead of being skipped', async () => {
      const { svc, tx } = setup({
        storedLines: [{ itemId: carton.id, unitsPerPoint: carton.unitsPerPoint, pointsPerGroup: carton.pointsPerGroup, dropsPerUnit: carton.dropsPerUnit, gramsPerUnit: carton.gramsPerUnit }],
      });
      await expect(svc.validateAndHold(tx, input({ path: 'REOPEN', method: 'MAIL_IN', pointId: null, existing: { ...existing, pointId: 'wh' }, lines: [{ itemId: 'carton', declaredQty: 2 }, { itemId: 'ghost', declaredQty: 1 }] }), CFG)).rejects.toThrow('REOPEN line without stored snapshot');
    });
  });
});

describe('WasteHoldService.evaluate', () => {
  it('collects every block in check order with DTO fields, never throws for caps', async () => {
    const { svc, tx } = setup({ usage: { openCount: 3, pickupPendingCode: 'TR-BBBBB', itemMonth: new Map([['carton', 58]]), pointsMonth: 51_000 } });
    const { blocks, result } = await svc.evaluate(tx, input({ method: 'PICKUP', pointId: null, lines: [{ itemId: 'carton', declaredQty: 4 }] }), { ...CFG, lanePickup: false });
    expect(blocks).toEqual([
      { code: 'LANE_DISABLED' }, { code: 'MAX_OPEN', openCount: 3 }, { code: 'PICKUP_PENDING', pickupRequestCode: 'TR-BBBBB' },
      { code: 'ITEM_MONTH_CAP', itemId: 'carton' }, { code: 'MONTH_CAP_FOR_MIN', pointsRemaining: 9_000 },
    ]);
    expect(result).toMatchObject({ pointId: 'wh', estimatedPoints: 4_000, estimatedDrops: 8 });
  });
  it('DROP_OFF without a point skips the point checks and returns pointId empty', async () => {
    const { svc, tx } = setup();
    await expect(svc.evaluate(tx, input({ pointId: null }), CFG)).resolves.toMatchObject({ blocks: [], result: { pointId: '' } });
  });
  it('BELOW_MIN carries missingPoints; POINTS_MONTH_CAP carries pointsRemaining; ship lock is a block', async () => {
    const { svc, tx } = setup({ flags: { blockedAt: null, shipLockedAt: NOW }, usage: { pointsMonth: 40_000 } });
    const { blocks } = await svc.evaluate(tx, input({ method: 'MAIL_IN', pointId: null, lines: [{ itemId: 'carton', declaredQty: 12 }] }), CFG);
    expect(blocks).toEqual([{ code: 'SHIP_LOCKED' }, { code: 'BELOW_MIN', missingPoints: 3_000 }]);
    const p = setup({ usage: { pointsMonth: 58_000 } });
    expect((await p.svc.evaluate(p.tx, input(), CFG)).blocks).toEqual([{ code: 'POINTS_MONTH_CAP', pointsRemaining: 2_000 }]);
  });
  it('item and point blocks carry their DTO fields in COLLECT mode', async () => {
    const day = setup({ usage: { itemDay: new Map([['carton', 18]]) } });
    expect((await day.svc.evaluate(day.tx, input(), CFG)).blocks).toEqual([{ code: 'ITEM_DAY_CAP', itemId: 'carton' }]);
    const pin = setup({ items: [carton, battery], links: ['carton', 'pin'] });
    expect((await pin.svc.evaluate(pin.tx, input({ lines: [{ itemId: 'carton', declaredQty: 1 }, { itemId: 'pin', declaredQty: 1 }] }), CFG)).blocks).toEqual([{ code: 'ITEM_NOT_ACTIVE', itemId: 'pin' }]);
    const gone = setup({ available: false });
    expect((await gone.svc.evaluate(gone.tx, input(), CFG)).blocks).toEqual([{ code: 'POINT_UNAVAILABLE' }]);
    const full = setup({ usageRow: { pointsUsed: 100_000 } });
    expect((await full.svc.evaluate(full.tx, input(), CFG)).blocks).toEqual([{ code: 'POINT_QUOTA_FULL' }]);
    const missing = setup({ links: [] });
    expect((await missing.svc.evaluate(missing.tx, input(), CFG)).blocks).toEqual([{ code: 'POINT_MISSING_ITEMS', itemId: 'carton' }]);
  });
});

describe('WasteHoldService, HOME_PICKUP (shipper lấy rác tận nhà) cùng luật PICKUP', () => {
  const HP = (over: Partial<WasteHoldInput> = {}) => input({ method: 'HOME_PICKUP', pointId: null, pickupAddress: at('Thành phố Hồ Chí Minh'), lines: [{ itemId: 'carton', declaredQty: 10 }], ...over });

  it('ngưỡng điểm tối thiểu dùng pickupMinPoints (10.000), không phải mailinMinPoints (15.000)', async () => {
    const ok = setup();
    await expect(ok.svc.validateAndHold(ok.tx, HP(), CFG)).resolves.toMatchObject({ pointId: 'wh', estimatedPoints: 10_000 });
    const low = setup();
    await expect(low.svc.validateAndHold(low.tx, HP({ lines: [{ itemId: 'carton', declaredQty: 9 }] }), CFG)).rejects.toThrow(
      new ConflictException('Đơn shipper lấy tận nhà cần tối thiểu 10.000 điểm, bạn cần thêm 1.000 điểm nữa'),
    );
    const pv = setup();
    expect((await pv.svc.evaluate(pv.tx, HP({ lines: [{ itemId: 'carton', declaredQty: 9 }] }), CFG)).blocks).toEqual([{ code: 'BELOW_MIN', missingPoints: 1_000 }]);
  });

  it('đi theo công tắc làn pickup: tắt lanePickup thì chặn dù laneMailin còn bật', async () => {
    const { svc, tx } = setup();
    await expect(svc.validateAndHold(tx, HP(), { ...CFG, lanePickup: false })).rejects.toThrow(new ConflictException('Cách giao này đang tạm tắt, hãy chọn cách khác'));
    const on = setup();
    await expect(on.svc.validateAndHold(on.tx, HP(), { ...CFG, laneMailin: false })).resolves.toMatchObject({ pointId: 'wh' });
  });

  it('tài khoản bị khoá đường ship (shipLockedAt): bị chặn, kèm block SHIP_LOCKED khi xem trước', async () => {
    const a = setup({ flags: { blockedAt: null, shipLockedAt: NOW } });
    await expect(a.svc.validateAndHold(a.tx, HP(), CFG)).rejects.toThrow(
      new ForbiddenException('Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH.'),
    );
    const b = setup({ flags: { blockedAt: null, shipLockedAt: NOW } });
    expect((await b.svc.evaluate(b.tx, HP(), CFG)).blocks).toEqual([{ code: 'SHIP_LOCKED' }]);
  });

  it('tài khoản bị chặn hẳn (blockedAt): ForbiddenException', async () => {
    const { svc, tx } = setup({ flags: { blockedAt: NOW, shipLockedAt: null } });
    await expect(svc.validateAndHold(tx, HP(), CFG)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('DROP_OFF không bị khoá ship chặn (khoá chỉ áp cho đường vận chuyển)', async () => {
    const { svc, tx } = setup({ flags: { blockedAt: null, shipLockedAt: NOW } });
    await expect(svc.validateAndHold(tx, input(), CFG)).resolves.toMatchObject({ pointId: 'p1' });
  });

  it('tính vào trần điểm tháng và số phiếu đang mở như các cách giao khác', async () => {
    const cap = setup({ usage: { pointsMonth: 55_000 } });
    await expect(cap.svc.validateAndHold(cap.tx, HP(), CFG)).rejects.toThrow('Tháng này bạn chỉ còn 5.000 Điểm Xanh trong trần đổi rác');
    const open = setup({ usage: { openCount: 2 } });
    await expect(open.svc.validateAndHold(open.tx, HP(), CFG)).rejects.toMatchObject({
      response: {
        statusCode: 409,
        code: 'WASTE_MAX_OPEN',
        openCount: 2,
        max: 2,
        message: expect.stringContaining('Bạn đang có 2 yêu cầu chưa xong'),
      },
    });
  });

  it('không dính luật "mỗi khách một phiếu PICKUP chưa gắn đơn" (HOME_PICKUP không gắn vào đơn nào)', async () => {
    const { svc, tx } = setup({ usage: { pickupPendingCode: 'TR-AAAAA' } });
    await expect(svc.validateAndHold(tx, HP(), CFG)).resolves.toMatchObject({ pointId: 'wh' });
  });
});

describe('WasteHoldService.capUsage: phần mang dư của phiếu tự mang tới không tính vào trần điểm tháng (W424b)', () => {
  it('dòng điểm tháng kẹp điểm đã cộng của DROP_OFF ở mức điểm ước tính; đường khác giữ nguyên', async () => {
    const sqls: string[] = [];
    const db = {
      $queryRaw: jest.fn(async (q: readonly string[]) => {
        sqls.push(q.join(' ?'));
        return sqls.length === 2 ? [{ points: 0 }] : [];
      }),
      wasteRequest: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
    };
    const svc = new WasteHoldService({} as never);
    await svc.capUsage(db as never, 'u1', '2026-12-05', '2026-12');
    const pointsSql = sqls[1]!;
    expect(pointsSql).toMatch(/LEAST\(/);
    expect(pointsSql).toContain('DROP_OFF');
    expect(pointsSql).toMatch(/ELSE\s+COALESCE\(r\."pointsAwarded", r\."estimatedPoints"\)/);
  });
});

describe('WasteHoldService: cờ received_credit bỏ trần điểm tháng cho phiếu tự mang tới (W424c)', () => {
  const ON = { ...CFG, receivedCredit: true };
  const capped = (blocks: { code: string }[]) => blocks.some((b) => b.code === 'POINTS_MONTH_CAP');

  it('cờ BẬT + DROP_OFF: khách đã hết trần tháng (60.000/60.000) vẫn tạo/sửa được phiếu', async () => {
    const p = setup({ usage: { pointsMonth: 60_000 } });
    expect(capped((await p.svc.evaluate(p.tx, input(), ON)).blocks)).toBe(false);
    const e = setup({ usage: { pointsMonth: 60_000 } });
    expect(capped((await e.svc.evaluate(e.tx, input({ path: 'EDIT', existing }), ON)).blocks)).toBe(false);
  });

  it('cờ TẮT hoặc thiếu: DROP_OFF vẫn bị trần tháng như cũ', async () => {
    for (const cfg of [CFG, { ...CFG, receivedCredit: false }]) {
      const p = setup({ usage: { pointsMonth: 60_000 } });
      expect(capped((await p.svc.evaluate(p.tx, input(), cfg)).blocks)).toBe(true);
    }
  });

  it('cờ BẬT nhưng đường gửi (MAIL_IN): trần tháng vẫn áp', async () => {
    const p = setup({ usage: { pointsMonth: 58_000 } });
    const { blocks } = await p.svc.evaluate(p.tx, input({ method: 'MAIL_IN', pointId: null, lines: [{ itemId: 'carton', declaredQty: 12 }] }), ON);
    expect(capped(blocks)).toBe(true);
  });
});
