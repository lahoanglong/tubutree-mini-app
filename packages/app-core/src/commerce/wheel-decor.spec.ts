import { describe, expect, it } from 'vitest';
import { TET_BANH, TET_DAO, TET_LAT, TET_MAI, wheelDecor, wheelThemeKey, type DecorShape } from './wheel-decor';
import { wheelFacePalette, wheelStageBackground } from './wheel-face';
import { drawConfettiBit, WHEEL_THEMES, type ConfettiCtx } from './wheel-fx';

const fills = (s: readonly DecorShape[]) => new Set(s.map((x) => x.fill));

describe('trang trí theo mùa của vòng quay', () => {
  it('Tết: góc có mai, đào, bánh chưng; vành có mai và đào; hình rơi đủ ba loại', () => {
    const d = wheelDecor('tet')!;
    for (const c of [TET_MAI, TET_DAO, TET_BANH]) expect(fills(d.corners)).toContain(c);
    for (const c of [TET_MAI, TET_DAO]) expect(fills(d.rim)).toContain(c);
    expect(d.bits.map((b) => b[0]!.fill)).toEqual([TET_MAI, TET_DAO, TET_BANH]);
    for (const s of [...d.corners, ...d.rim, ...d.bits.flat()]) expect(`${s.d}${s.t}`).not.toMatch(/NaN|undefined/);
  });

  it('Noel, Tết Dương và "Khác" không có hình thêm', () => {
    for (const k of ['christmas', 'noel', 'tet-duong', 'custom', '', null]) expect(wheelDecor(k)).toBeNull();
  });

  it('8/3, 20/10: góc, vành và hình rơi chỉ dùng hoa đào có sẵn, màu hồng', () => {
    const d = wheelDecor('womens_day')!;
    for (const list of [d.corners, d.rim, d.bits.flat()]) {
      expect(fills(list)).toContain(TET_DAO);
      expect(fills(list)).not.toContain(TET_MAI);
      expect(fills(list)).not.toContain(TET_BANH);
    }
    const tetDao = new Set(wheelDecor('tet')!.corners.filter((s) => s.fill === TET_DAO).map((s) => s.d));
    expect(d.corners.some((s) => tetDao.has(s.d))).toBe(true);
  });

  it('mùa lạ về bộ "Khác", không về Noel', () => {
    for (const k of ['custom', 'mua-he', '', null]) expect(wheelThemeKey(k)).toBe('khac');
    for (const k of ['womens_day', 'womens-day', '8-3', '20-10', 'phu-nu']) expect(wheelThemeKey(k)).toBe('phu-nu');
    for (const k of ['christmas', 'noel', 'xmas-2026']) expect(wheelThemeKey(k)).toBe('noel');
  });

  it('hai mùa mới: nền không rắc chấm tuyết', () => {
    for (const k of ['womens_day', 'custom']) expect(wheelStageBackground(wheelFacePalette(k))).not.toContain('rgba(255,255,255');
  });

  it('nền Tết rắc hoa thay chấm tuyết; nền Noel vẫn là chấm tuyết', () => {
    const tet = wheelStageBackground(wheelFacePalette('tet'));
    expect(tet).toContain('data:image/svg+xml');
    expect(tet).not.toContain('rgba(255,255,255');
    const noel = wheelStageBackground(wheelFacePalette('christmas'));
    expect(noel).not.toContain('data:');
    expect(noel).toContain('rgba(255,255,255,0.5)');
  });
});

describe('hạt rơi khi trúng của mùa Tết', () => {
  function draw(color: string) {
    const calls: string[] = [];
    const ctx = {
      fillStyle: '',
      globalAlpha: 1,
      clearRect: () => undefined,
      save: () => undefined,
      restore: () => undefined,
      translate: () => undefined,
      rotate: () => undefined,
      fillRect: () => void calls.push(`rect ${String(ctx.fillStyle)}`),
      beginPath: () => undefined,
      ellipse: () => void calls.push(`ellipse ${String(ctx.fillStyle)}`),
      fill: () => undefined,
    } as ConfettiCtx;
    drawConfettiBit(ctx, { x: 0, y: 0, r: 0, size: 10, color }, WHEEL_THEMES['tet-am'].shape);
    return calls;
  }

  it('màu hoa: năm cánh và nhuỵ', () => {
    for (const color of [TET_MAI, TET_DAO]) {
      const calls = draw(color);
      expect(calls.filter((c) => c === `ellipse ${color}`)).toHaveLength(5);
      expect(calls).toHaveLength(6);
    }
  });

  it('màu lá: bánh vuông có dây lạt', () => {
    const calls = draw(TET_BANH);
    expect(calls[0]).toBe(`rect ${TET_BANH}`);
    expect(calls.filter((c) => c === `rect ${TET_LAT}`)).toHaveLength(4);
  });

  it('bảng màu hạt có cả ba loại', () => {
    for (const c of [TET_MAI, TET_DAO, TET_BANH]) expect(WHEEL_THEMES['tet-am'].confetti).toContain(c);
  });
});
