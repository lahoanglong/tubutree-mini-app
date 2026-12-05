import { describe, expect, it } from 'vitest';
import {
  MAX_OPEN_VIEW_CTA,
  PICKUP_ATTACH_409_RE,
  WASTE_PENDING_POINTS_SUBNOTE,
  createBlockedHint,
  createdTodayVn,
  dropOffDayLimitText,
  itemQtyMax,
  defaultPointId,
  maxOpenNotice,
  missingItemsReason,
  pausedNote,
  pendingPointsBalanceLine,
  pendingPointsText,
  requestListPendingPoints,
  warehouseOnlyPointsNote,
  parseQtyInput,
  readLastPointId,
  timelineCaption,
  wasteIntroCopy,
  wasteItemIconKey,
  wasteStepStrip,
  writeLastPointId,
} from './waste-copy';

describe('parseQtyInput', () => {
  it('chỉ giữ chữ số và kẹp vào khoảng', () => {
    expect(parseQtyInput('30', 0, 999)).toBe(30);
    expect(parseQtyInput('3o0', 0, 999)).toBe(30);
    expect(parseQtyInput('5000', 0, 999)).toBe(999);
    expect(parseQtyInput('', 0, 999)).toBe(0);
    expect(parseQtyInput('abc', 1, 9)).toBe(1);
    expect(parseQtyInput('0', 1, 9)).toBe(1);
  });
});

describe('missingItemsReason', () => {
  it('món chỉ kho nhận thì nói rõ', () => {
    expect(missingItemsReason([{ name: 'Vỏ hộp sữa', warehouseOnly: true }])).toBe('Đại lý không nhận Vỏ hộp sữa, món này chỉ kho TP.HCM nhận');
  });
  it('món khác thì như cũ, trộn thì ghi cả hai', () => {
    expect(missingItemsReason([{ name: 'Pin' }])).toBe('Điểm này không nhận: Pin');
    expect(missingItemsReason([{ name: 'Vỏ chai', warehouseOnly: true }, { name: 'Pin' }])).toBe('Đại lý không nhận Vỏ chai, món này chỉ kho TP.HCM nhận. Điểm này không nhận: Pin');
  });
});

describe('createBlockedHint', () => {
  const ok = { selected: true, needsPoint: true, pointChosen: true, consentsOk: true };
  it('nêu đúng việc khách còn thiếu theo thứ tự', () => {
    expect(createBlockedHint({ ...ok, selected: false })).toMatch(/cách giao/);
    expect(createBlockedHint({ ...ok, pointChosen: false })).toMatch(/điểm nhận/);
    expect(createBlockedHint({ ...ok, consentsOk: false })).toMatch(/đồng ý/);
    expect(createBlockedHint(ok)).toBeNull();
    expect(createBlockedHint({ ...ok, needsPoint: false, pointChosen: false })).toBeNull();
  });
});

describe('timelineCaption', () => {
  it('đánh số bước và nói hoàn tất', () => {
    const steps = ['Đã tạo', 'Mang tới điểm', 'Điểm nhận đếm', 'Cộng điểm'];
    expect(timelineCaption(steps, 1)).toBe('Bước 2/4: Mang tới điểm');
    expect(timelineCaption(steps, 4)).toBe('Hoàn tất');
  });
});

describe('điểm nhận chọn sẵn', () => {
  const pts = [
    { id: 'a', quotaFull: false, acceptedItemIds: ['x'], distanceKm: 4 },
    { id: 'b', quotaFull: false, acceptedItemIds: ['x', 'y'], distanceKm: 2 },
    { id: 'c', quotaFull: true, acceptedItemIds: ['x'], distanceKm: 1 },
    { id: 'd', quotaFull: false, acceptedItemIds: ['x'], distanceKm: null },
  ];
  it('ưu tiên điểm lần trước nếu còn dùng được', () => {
    expect(defaultPointId(pts, ['x'], 'd')).toBe('d');
    expect(defaultPointId(pts, ['x'], 'c')).toBe('b');
  });
  it('không có điểm lần trước thì lấy điểm gần nhất dùng được, bỏ điểm hết hạn mức và điểm thiếu món', () => {
    expect(defaultPointId(pts, ['x', 'y'], null)).toBe('b');
    expect(defaultPointId(pts, ['x'], null)).toBe('b');
  });
  it('không có vị trí và không có lần trước thì để khách tự chọn', () => {
    expect(defaultPointId(pts.map((p) => ({ ...p, distanceKm: null })), ['x'], null)).toBeNull();
  });
  it('lưu điểm lần trước chịu được kho lưu hỏng', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    writeLastPointId(store, 'p1');
    expect(readLastPointId(store)).toBe('p1');
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(readLastPointId(broken)).toBeNull();
    expect(() => writeLastPointId(broken, 'p1')).not.toThrow();
    expect(readLastPointId(undefined)).toBeNull();
  });
});

describe('wasteItemIconKey', () => {
  it('biểu tượng theo mã món, mã lạ không có', () => {
    expect(wasteItemIconKey('MILK_CARTON')).toBe('milk');
    expect(wasteItemIconKey('KHAC')).toBeNull();
  });
});

describe('pausedNote', () => {
  const on = { enabled: true, pickup: true, isLoaded: true };
  it('mỗi lý do một câu đúng sự thật, đều kèm hạn hết hiệu lực', () => {
    expect(pausedNote({ method: 'DROP_OFF' }, { programmeEnabled: false, cfg: on }, '25/10')).toBe('Chương trình đang tạm dừng. Yêu cầu hết hạn ngày 25/10.');
    expect(pausedNote({ method: 'DROP_OFF' }, { cfg: { ...on, enabled: false } }, '25/10')).toBe('Chương trình đang tạm dừng. Yêu cầu hết hạn ngày 25/10.');
    expect(pausedNote({ method: 'DROP_OFF' }, { blocked: true, cfg: on }, '25/10')).toBe('Tài khoản của bạn tạm không tham gia Đổi rác, liên hệ Tubu Tree. Yêu cầu hết hạn ngày 25/10.');
    expect(pausedNote({ method: 'PICKUP' }, { shipLockedAt: '2026-10-01', cfg: on }, '25/10')).toBe('Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH. Yêu cầu hết hạn ngày 25/10.');
    expect(pausedNote({ method: 'PICKUP' }, { cfg: { ...on, pickup: false } }, '25/10')).toBe('Thu kèm đơn đang tạm dừng. Yêu cầu hết hạn ngày 25/10.');
  });
  it('chương trình tắt thắng khoá; khoá gửi và kênh Thu kèm không áp cho Mang tới điểm', () => {
    expect(pausedNote({ method: 'DROP_OFF' }, { programmeEnabled: false, blocked: true, cfg: on }, '25/10')).toContain('Chương trình đang tạm dừng');
    expect(pausedNote({ method: 'DROP_OFF' }, { shipLockedAt: '2026-10-01', cfg: { ...on, pickup: false } }, '25/10')).toBe('Yêu cầu hết hạn ngày 25/10.');
  });
});

describe('warehouseOnlyPointsNote', () => {
  it('chỉ bảo chọn kho khi kho nhận được', () => {
    expect(warehouseOnlyPointsNote(['Vỏ hộp sữa', 'Vỏ chai Tubu'], true)).toContain('Vỏ hộp sữa, Vỏ chai Tubu chỉ kho TP.HCM nhận');
    expect(warehouseOnlyPointsNote(['Vỏ hộp sữa'], true)).toContain('chọn kho Tubu');
    expect(warehouseOnlyPointsNote(['Vỏ hộp sữa'], false)).toContain('Hiện chưa có điểm nào nhận món này');
    expect(warehouseOnlyPointsNote(['Vỏ hộp sữa'], false)).not.toContain('chọn kho Tubu');
  });
});

describe('itemQtyMax và dropOffDayLimitText', () => {
  it('món thường chỉ theo trần tháng; món nguy hại còn theo trần ngày còn lại; cộng phần của yêu cầu đang sửa', () => {
    expect(itemQtyMax({ monthRemainingQty: 50, dayRemainingQty: 20 }, 0, 999)).toBe(50);
    expect(itemQtyMax({ monthRemainingQty: 50, dayRemainingQty: 20, hazardous: true }, 0, 999)).toBe(20);
    expect(itemQtyMax({ monthRemainingQty: 12, dayRemainingQty: 20, hazardous: true }, 0, 999)).toBe(12);
    expect(itemQtyMax({ monthRemainingQty: null, dayRemainingQty: 20, hazardous: true }, 5, 999)).toBe(25);
    expect(itemQtyMax({ monthRemainingQty: null, dayRemainingQty: null, hazardous: true }, 0, 999)).toBe(999);
  });
  it('dòng trần ngày gộp: chỉ khi phần còn lại hôm nay đã bớt so với trần; còn nguyên trần thì để câu trần đứng một mình', () => {
    const base = { hazardous: true, dailyCapQty: 20, unitLabel: 'viên' };
    expect(dropOffDayLimitText({ ...base, dayRemainingQty: 12 })).toBe('Hôm nay còn nhận được 12 viên (tối đa 20 viên mỗi ngày)');
    expect(dropOffDayLimitText({ ...base, dayRemainingQty: 0 })).toBe('Hôm nay còn nhận được 0 viên (tối đa 20 viên mỗi ngày)');
    expect(dropOffDayLimitText({ ...base, dayRemainingQty: 20 })).toBeNull();
    expect(dropOffDayLimitText({ ...base, hazardous: false, dayRemainingQty: 12 })).toBeNull();
    expect(dropOffDayLimitText({ ...base, dayRemainingQty: null })).toBeNull();
  });
  it('trang sửa: allowance cộng lại phần đã giữ; yêu cầu không tạo hôm nay thì bỏ trần ngày; đã giữ đủ trần thì không hiện "còn 0"', () => {
    const pin = { hazardous: true, dailyCapQty: 20, unitLabel: 'viên', monthRemainingQty: 50, dayRemainingQty: 0 };
    expect(itemQtyMax(pin, 20, 999)).toBe(20);
    expect(itemQtyMax(pin, 20, 999, false)).toBe(70);
    expect(dropOffDayLimitText(pin, 20)).toBeNull();
    expect(dropOffDayLimitText(pin, 8)).toBe('Hôm nay còn nhận được 8 viên (tối đa 20 viên mỗi ngày)');
    expect(dropOffDayLimitText(pin, 8, false)).toBeNull();
  });
  it('createdTodayVn so ngày theo giờ Việt Nam', () => {
    const now = new Date('2026-10-27T18:30:00Z'); // 28/10 01:30 giờ VN
    expect(createdTodayVn('2026-10-27T17:05:00Z', now)).toBe(true); // 28/10 00:05 VN
    expect(createdTodayVn('2026-10-27T16:59:00Z', now)).toBe(false); // 27/10 23:59 VN
  });
});

describe('wasteIntroCopy', () => {
  it('cả hai đường mở: giữ lời hứa cũ', () => {
    const c = wasteIntroCopy({ dropoff: true, mailin: true });
    expect(c.intro).toContain('tới điểm nhận hoặc gửi về kho Tubu');
    expect(c.steps[1]).toBe('Mang tới điểm nhận hoặc gửi về kho Tubu');
  });
  it('tắt gửi kho: không nhắc kho', () => {
    const c = wasteIntroCopy({ dropoff: true, mailin: false });
    expect(`${c.intro} ${c.steps.join(' ')}`).not.toMatch(/kho/);
    expect(c.steps[1]).toBe('Mang tới điểm nhận');
  });
  it('tắt mang tới điểm: không nhắc điểm nhận', () => {
    const c = wasteIntroCopy({ dropoff: false, mailin: true });
    expect(`${c.intro} ${c.steps.join(' ')}`).not.toMatch(/điểm nhận/);
    expect(c.steps[1]).toBe('Gửi về kho Tubu');
  });
  it('tắt cả hai: câu trung tính, không nhắc điểm nhận hay kho', () => {
    const c = wasteIntroCopy({ dropoff: false, mailin: false });
    expect(`${c.intro} ${c.steps.join(' ')}`).not.toMatch(/điểm nhận|kho/);
  });
});

describe('wasteStepStrip', () => {
  it('ba bước cố định thứ tự chọn món, giao, nhận điểm; nhãn ngắn (≤ 26 ký tự) để ba cột vừa 360px', () => {
    for (const flags of [
      { dropoff: true, mailin: true },
      { dropoff: true, mailin: false },
      { dropoff: false, mailin: true },
      { dropoff: false, mailin: false },
    ]) {
      const s = wasteStepStrip(flags);
      expect(s.map((x) => x.kind)).toEqual(['pick', 'deliver', 'points']);
      for (const x of s) expect(x.label.length).toBeLessThanOrEqual(26);
    }
  });
  it('bước giữa theo cờ như wasteIntroCopy: không hứa đường giao đã tắt', () => {
    expect(wasteStepStrip({ dropoff: true, mailin: false })[1].label).not.toMatch(/kho/);
    expect(wasteStepStrip({ dropoff: false, mailin: true })[1].label).not.toMatch(/điểm/);
    expect(wasteStepStrip({ dropoff: false, mailin: false })[1].label).not.toMatch(/điểm nhận|kho/);
  });
});

describe('W179 Điểm tạm tính & Trần 2 yêu cầu mở', () => {
  it('chuẩn hoá nhãn Điểm tạm tính, câu phụ xác nhận kho, dòng thẻ số dư và dòng phụ danh sách', () => {
    expect(pendingPointsText('6.000 điểm')).toBe('Điểm tạm tính 6.000 điểm');
    expect(WASTE_PENDING_POINTS_SUBNOTE).toBe('Chỉ cộng khi kho Tubu xác nhận');
    expect(pendingPointsBalanceLine(0)).toBeNull();
    expect(pendingPointsBalanceLine(null)).toBeNull();
    expect(pendingPointsBalanceLine(12_000)).toBe('Điểm tạm tính 12.000 · chưa dùng được');
    expect(requestListPendingPoints({ status: 'OPEN', estimatedPoints: 5000 })).toBe('Điểm tạm tính 5.000 điểm');
    expect(requestListPendingPoints({ status: 'COMPLETED', estimatedPoints: 5000 })).toBeNull();
  });

  it('thông báo và nút khi đạt trần yêu cầu mở', () => {
    expect(maxOpenNotice(2)).toBe('Bạn đang có 2 yêu cầu đổi rác chưa xong. Xong hoặc huỷ bớt rồi tạo mới nhé.');
    expect(MAX_OPEN_VIEW_CTA).toBe('Xem yêu cầu đang mở');
  });
});

describe('PICKUP_ATTACH_409_RE: nhận câu 409 cũ lẫn mới của máy chủ, không nhận câu khác', () => {
  it.each([
    'Phiếu thu rác vừa thay đổi nên chưa đủ điều kiện miễn phí vận chuyển.',
    'Phiếu thu đồ tái chế vừa thay đổi nên chưa đủ điều kiện miễn phí vận chuyển.',
    'Yêu cầu thu rác đã hết hạn hoặc đã huỷ',
    'Yêu cầu thu đồ tái chế đã hết hạn hoặc đã huỷ',
    'YÊU CẦU THU ĐỒ TÁI CHẾ ĐÃ HẾT HẠN',
  ])('nhận: %s', (msg) => expect(PICKUP_ATTACH_409_RE.test(msg)).toBe(true));
  it.each(['Giỏ hàng đã thay đổi, bạn tải lại nhé.', 'Thu kèm đơn tạm dừng', 'Đơn không đủ tồn kho.'])('không nhận: %s', (msg) => expect(PICKUP_ATTACH_409_RE.test(msg)).toBe(false));
});
