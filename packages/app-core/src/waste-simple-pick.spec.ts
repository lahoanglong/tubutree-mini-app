import { describe, expect, it } from 'vitest';
import type { WasteMethod } from '@tubutree/shared-types';
import { simplePickDefaultQty, simplePickMethod, simplePickMinLines, simplePickUsable, dropOffCreditNote } from './waste-simple-pick';

const UNCAPPED = 9999;
const item = (over: Record<string, unknown> = {}) => ({ unitsPerPoint: 10, monthRemainingQty: null, dayRemainingQty: null, hazardous: false, ...over });

describe('simplePickDefaultQty (tick = một nhóm đổi điểm, kẹp trần)', () => {
  it('không bị kẹp: đúng một nhóm (unitsPerPoint)', () => {
    expect(simplePickDefaultQty(item(), 0, UNCAPPED)).toBe(10);
  });
  it('trần tháng còn ít hơn một nhóm: kẹp xuống phần còn lại', () => {
    expect(simplePickDefaultQty(item({ monthRemainingQty: 4 }), 0, UNCAPPED)).toBe(4);
  });
  it('hết trần: 0 (không tick được)', () => {
    expect(simplePickDefaultQty(item({ monthRemainingQty: 0 }), 0, UNCAPPED)).toBe(0);
  });
  it('allowance của yêu cầu đang sửa cộng vào trần', () => {
    expect(simplePickDefaultQty(item({ monthRemainingQty: 0 }), 6, UNCAPPED)).toBe(6);
  });
  it('món nguy hại chỉ mang tới: kẹp theo trần ngày còn lại; dayCap sai thì bỏ trần ngày', () => {
    const pin = item({ hazardous: true, monthRemainingQty: 50, dayRemainingQty: 3 });
    expect(simplePickDefaultQty(pin, 0, UNCAPPED)).toBe(3);
    expect(simplePickDefaultQty(pin, 0, UNCAPPED, false)).toBe(10);
  });
  it('không bao giờ vượt itemQtyMax và không âm', () => {
    for (const month of [null, 0, 1, 9, 10, 11, 500]) {
      for (const allowance of [0, 2]) {
        const q = simplePickDefaultQty(item({ monthRemainingQty: month }), allowance, UNCAPPED);
        expect(q).toBeGreaterThanOrEqual(0);
        expect(q).toBeLessThanOrEqual((month ?? UNCAPPED) + allowance);
      }
    }
  });
  it('unitsPerPoint hỏng (0, âm, NaN): ít nhất 1 nếu còn trần, không ném', () => {
    expect(simplePickDefaultQty(item({ unitsPerPoint: 0 }), 0, UNCAPPED)).toBe(1);
    expect(simplePickDefaultQty(item({ unitsPerPoint: Number.NaN }), 0, UNCAPPED)).toBe(1);
    expect(simplePickDefaultQty(item({ unitsPerPoint: 0, monthRemainingQty: 0 }), 0, UNCAPPED)).toBe(0);
  });
});

describe('simplePickMethod (chỉ chọn sẵn cách giao miễn phí khi là cách duy nhất còn lại)', () => {
  const ALL: WasteMethod[] = ['DROP_OFF', 'MAIL_IN', 'PICKUP', 'HOME_PICKUP'];
  const subsets = <T,>(xs: readonly T[]): T[][] => xs.reduce<T[][]>((acc, x) => [...acc, ...acc.map((s) => [...s, x])], [[]]);
  it('mọi tổ hợp bật/khoá: kết quả chỉ có thể null, DROP_OFF hoặc PICKUP; không bao giờ MAIL_IN hay HOME_PICKUP', () => {
    for (const enabled of subsets(ALL)) {
      for (const locked of subsets(ALL)) {
        const m = simplePickMethod(enabled, locked);
        expect([null, 'DROP_OFF', 'PICKUP']).toContain(m);
        if (m !== null) {
          const open = enabled.filter((e) => !locked.includes(e));
          expect(open).toEqual([m]);
        }
      }
    }
  });
  it('chỉ còn gửi kho hoặc chỉ còn thu tận nhà: không chọn sẵn', () => {
    expect(simplePickMethod(['MAIL_IN'], [])).toBeNull();
    expect(simplePickMethod(['HOME_PICKUP'], [])).toBeNull();
    expect(simplePickMethod(['MAIL_IN', 'DROP_OFF'], ['DROP_OFF'])).toBeNull();
  });
  it('chỉ còn một cách miễn phí: chọn nó', () => {
    expect(simplePickMethod(['DROP_OFF'], [])).toBe('DROP_OFF');
    expect(simplePickMethod(['PICKUP', 'MAIL_IN'], ['MAIL_IN'])).toBe('PICKUP');
  });
  it('còn nhiều cách: không chọn thay khách', () => {
    expect(simplePickMethod(['DROP_OFF', 'PICKUP'], [])).toBeNull();
  });
});

describe('simplePickMinLines (mức tối thiểu điểm theo me.thresholds)', () => {
  const th = { mailinMinPoints: 15_000, pickupMinPoints: 3_000 };
  const fmt = (n: number) => n.toLocaleString('vi-VN');
  it('đủ ở mọi đường: nói đã đủ; mang tới điểm không có mức tối thiểu', () => {
    const lines = simplePickMinLines(20_000, th, fmt);
    expect(lines.map((l) => l.method)).toEqual(['MAIL_IN', 'PICKUP', 'DROP_OFF']);
    expect(lines[0]).toMatchObject({ method: 'MAIL_IN', min: 15_000, missing: 0 });
    expect(lines[0]!.text).toBe('Gửi về kho Tubu HCM: tối thiểu 15.000 điểm');
    expect(lines[1]!.text).toBe('Thu kèm đơn mua hoặc Shipper lấy tận nhà: tối thiểu 3.000 điểm');
    expect(lines[2]!.text).toBe('Mang tới điểm nhận: không có mức tối thiểu');
    expect(lines[2]).toMatchObject({ method: 'DROP_OFF', min: 0, missing: 0 });
  });
  it('thiếu: nêu số còn thiếu theo từng đường', () => {
    const lines = simplePickMinLines(5_000, th, fmt);
    expect(lines[0]).toMatchObject({ missing: 10_000 });
    expect(lines[0]!.text).toBe('Gửi về kho Tubu HCM: tối thiểu 15.000 điểm, còn thiếu 10.000 điểm');
    expect(lines[0]!.text).not.toMatch(/điểm điểm/);
    expect(lines[1]).toMatchObject({ missing: 0 });
  });
  it('chưa có ước tính (null): chỉ nêu mức tối thiểu, không số thiếu', () => {
    const lines = simplePickMinLines(null, th, fmt);
    expect(lines[0]!.missing).toBeNull();
    expect(lines[0]!.text).not.toMatch(/thiếu/);
  });
  it('trần điểm tháng thấp hơn mức tối thiểu: nói rõ tháng này chỉ còn nhận tối đa Y điểm, không bảo "còn thiếu" vô nghĩa', () => {
    const lines = simplePickMinLines(5_000, th, fmt, undefined, undefined, 4_000);
    expect(lines[0]!.text).toBe('Gửi về kho Tubu HCM: tối thiểu 15.000 điểm, nhưng tháng này bạn chỉ còn nhận được tối đa 4.000 điểm nên chưa đủ');
    expect(lines[0]).toMatchObject({ missing: 11_000, reachable: false });
    expect(lines[1]!.text).toBe('Thu kèm đơn mua hoặc Shipper lấy tận nhà: tối thiểu 3.000 điểm');
    expect(lines[2]!.text).toBe('Mang tới điểm nhận: không có mức tối thiểu');
  });
  it('trần điểm tháng: điểm ước tính bị kẹp theo phần còn lại khi tính còn thiếu', () => {
    const lines = simplePickMinLines(9_000, th, fmt, undefined, undefined, 3_500);
    expect(lines[1]!.text).toBe('Thu kèm đơn mua hoặc Shipper lấy tận nhà: tối thiểu 3.000 điểm');
    expect(lines[1]).toMatchObject({ missing: 0, reachable: true });
  });
  it('không truyền trần tháng (null): giữ chữ cũ', () => {
    expect(simplePickMinLines(5_000, th, fmt, undefined, undefined, null)[0]!.text).toBe(
      'Gửi về kho Tubu HCM: tối thiểu 15.000 điểm, còn thiếu 10.000 điểm',
    );
  });
  it('chữ không có số ngày, không hứa cộng điểm', () => {
    for (const l of simplePickMinLines(1_000, th, fmt)) expect(l.text).not.toMatch(/ngày|chắc chắn|sẽ được cộng/);
  });
  it('chỉ nêu đường khách dùng được: khoá gửi kho thì không có dòng Gửi kho', () => {
    expect(simplePickMinLines(5_000, th, fmt, ['DROP_OFF']).map((l) => l.method)).toEqual(['DROP_OFF']);
    expect(simplePickMinLines(5_000, th, fmt, ['HOME_PICKUP', 'DROP_OFF']).map((l) => l.method)).toEqual(['PICKUP', 'DROP_OFF']);
    expect(simplePickMinLines(5_000, th, fmt, [])).toEqual([]);
  });
});

describe('simplePickUsable (tick chỉ khai được khi đủ MỘT nhóm, không khai dòng trị 0 điểm)', () => {
  it('đủ nhóm: dùng được; bị kẹp dưới một nhóm: không', () => {
    expect(simplePickUsable(item(), 0, UNCAPPED)).toBe(true);
    expect(simplePickUsable(item({ monthRemainingQty: 10 }), 0, UNCAPPED)).toBe(true);
    expect(simplePickUsable(item({ monthRemainingQty: 9 }), 0, UNCAPPED)).toBe(false);
    expect(simplePickUsable(item({ monthRemainingQty: 0 }), 0, UNCAPPED)).toBe(false);
  });
  it('nhãn cách giao lấy từ bảng chữ truyền vào (đồng bộ với thẻ cách giao)', () => {
    const labels = { DROP_OFF: 'A', MAIL_IN: 'B', PICKUP: 'C', HOME_PICKUP: 'D' } as Record<WasteMethod, string>;
    expect(simplePickMinLines(null, { mailinMinPoints: 1, pickupMinPoints: 2 }, (n) => String(n), undefined, labels).map((l) => l.text)).toEqual([
      'B: tối thiểu 1 điểm',
      'C hoặc D: tối thiểu 2 điểm',
      'A: không có mức tối thiểu',
    ]);
  });
});

describe('dropOffCreditNote', () => {
  it('cờ tắt hoặc API cũ: giữ câu "không vượt số đã khai"; bật: nói cộng cả phần mang dư, tới hết trần tháng', () => {
    expect(dropOffCreditNote(undefined)).toBe('Điểm chỉ cộng sau khi điểm nhận đếm xong theo số thực nhận, không vượt số đã khai');
    expect(dropOffCreditNote(true)).toBe('Điểm cộng sau khi điểm nhận đếm xong theo số thực nhận, kể cả bạn mang nhiều hơn số đã khai, tới hết trần điểm tháng');
  });
});
