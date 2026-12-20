import { NotFoundException } from '@nestjs/common';
import { LegalConfigController, LEGAL_CONFIG_KEYS } from './legal-config.controller';
import type { SystemConfigService } from './system-config.service';

function makeConfig(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn(async (key: string, fallback?: unknown) => (key in values ? values[key] : fallback)),
  } as unknown as SystemConfigService;
}

describe('LegalConfigController.get — nội dung điều khoản/chính sách cho web (D5-01)', () => {
  it('chỉ nhận tám loại: điều khoản, bảo mật, đổi trả, vận chuyển, thanh toán, giá, khiếu nại, điều kiện cung cấp', () => {
    expect(Object.keys(LEGAL_CONFIG_KEYS).sort()).toEqual(['bao-mat', 'dieu-khoan', 'dieu-kien-cung-cap', 'doi-tra', 'gia', 'khieu-nai', 'thanh-toan', 'van-chuyen']);
  });

  it('ba chính sách bổ sung đọc đúng khoá legal.<loại>', async () => {
    for (const loai of ['gia', 'khieu-nai', 'dieu-kien-cung-cap']) {
      const config = makeConfig({ [`legal.${loai}`]: '## 1. Nội dung đã duyệt' });
      const out = await new LegalConfigController(config).get(loai);
      expect(out.content).toBe('## 1. Nội dung đã duyệt');
      expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledWith(`legal.${loai}`, '');
    }
  });

  it('loại lạ → 404, không đọc khoá nào (không cho dò khoá cấu hình qua đường dẫn)', async () => {
    const config = makeConfig();
    await expect(new LegalConfigController(config).get('system.secret')).rejects.toBeInstanceOf(NotFoundException);
    await expect(new LegalConfigController(config).get('constructor')).rejects.toBeInstanceOf(NotFoundException);
    expect((config as unknown as { get: jest.Mock }).get).not.toHaveBeenCalled();
  });

  it('admin chưa nhập → content null để web dùng bản nháp mặc định', async () => {
    const out = await new LegalConfigController(makeConfig()).get('dieu-khoan');
    expect(out.loai).toBe('dieu-khoan');
    expect(out.content).toBeNull();
  });

  it('admin nhập → trả đúng nội dung của loại đó (khoá legal.<loại>)', async () => {
    const config = makeConfig({ 'legal.doi-tra': '# Đổi trả\n\nTrong 7 ngày.', 'legal.bao-mat': 'khác' });
    const out = await new LegalConfigController(config).get('doi-tra');
    expect(out.content).toBe('# Đổi trả\n\nTrong 7 ngày.');
    expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledWith('legal.doi-tra', '');
  });

  it('chính sách thanh toán đọc đúng khoá legal.thanh-toan', async () => {
    const config = makeConfig({ 'legal.thanh-toan': '## 1. Phạm vi\n\nCOD, chuyển khoản.' });
    const out = await new LegalConfigController(config).get('thanh-toan');
    expect(out.loai).toBe('thanh-toan');
    expect(out.content).toBe('## 1. Phạm vi\n\nCOD, chuyển khoản.');
    expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledWith('legal.thanh-toan', '');
  });

  it('để trống/toàn khoảng trắng hoặc sai kiểu → coi như chưa nhập', async () => {
    expect((await new LegalConfigController(makeConfig({ 'legal.bao-mat': '   \n ' })).get('bao-mat')).content).toBeNull();
    expect((await new LegalConfigController(makeConfig({ 'legal.bao-mat': { a: 1 } })).get('bao-mat')).content).toBeNull();
  });

  it('kèm các số mà bản nháp nhắc tới (hạn đổi trả, ngưỡng freeship) lấy từ đúng khoá hệ thống đang dùng', async () => {
    const config = makeConfig({ 'returns.window_days': 10, 'shipping.free_threshold': 300000 });
    const out = await new LegalConfigController(config).get('doi-tra');
    expect(out.vars).toMatchObject({ returnWindowDays: 10, freeshipThreshold: 300000 });
    const def = await new LegalConfigController(makeConfig()).get('doi-tra');
    expect(def.vars).toMatchObject({ returnWindowDays: 7, freeshipThreshold: 199000 });
  });

  it('ngưỡng freeship 0 là giá trị hợp lệ (mọi đơn miễn phí vận chuyển) và hạn đổi trả 0 cũng vậy: giữ nguyên số 0, không tự đổi về mặc định', async () => {
    const config = makeConfig({ 'shipping.free_threshold': 0, 'returns.window_days': 0 });
    const out = await new LegalConfigController(config).get('van-chuyen');
    expect(out.vars).toMatchObject({ returnWindowDays: 0, freeshipThreshold: 0 });
  });

  it('số cấu hình null/rỗng/đúng kiểu sai: về mặc định, không bị Number(null) = 0 đổi thành "miễn phí mọi đơn"', async () => {
    for (const bad of [null, '', '  ', true, [], {}]) {
      const config = makeConfig({ 'shipping.free_threshold': bad, 'returns.window_days': bad });
      const out = await new LegalConfigController(config).get('van-chuyen');
      expect(out.vars).toMatchObject({ returnWindowDays: 7, freeshipThreshold: 199000 });
    }
  });

  it('số cấu hình hỏng (chuỗi, âm, NaN) → rơi về mặc định thay vì in "NaN ngày" lên trang chính sách', async () => {
    const config = makeConfig({ 'returns.window_days': 'abc', 'shipping.free_threshold': -5 });
    const out = await new LegalConfigController(config).get('van-chuyen');
    expect(out.vars).toMatchObject({ returnWindowDays: 7, freeshipThreshold: 199000 });
  });
});

describe('LegalConfigController.get — đơn vị vận hành và phí giao cố định', () => {
  it('mặc định: phí giao cố định 19.000, thông tin công ty null', async () => {
    const out = await new LegalConfigController(makeConfig()).get('van-chuyen');
    expect(out.vars).toEqual({
      returnWindowDays: 7,
      freeshipThreshold: 199000,
      shippingFlatFee: 19000,
      legalName: null,
      taxCode: null,
      address: null,
      delivery: { cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], hcmDays: [1, 2], provinceDays: [2, 4] },
    });
  });

  it('thời gian giao lấy từ lịch kho đang chạy (shipping.warehouse_schedule), không gửi ngày lễ; trường hỏng về lịch chuẩn', async () => {
    const config = makeConfig({
      'shipping.warehouse_schedule': { cutoff: '14:00', workDays: [1, 2, 3, 4, 5], holidays: ['2026-12-25'], hcmDays: [1, 1], provinceDays: [3, 5] },
    });
    const out = await new LegalConfigController(config).get('van-chuyen');
    expect(out.vars.delivery).toEqual({ cutoff: '14:00', workDays: [1, 2, 3, 4, 5], hcmDays: [1, 1], provinceDays: [3, 5] });
    expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledWith('shipping.warehouse_schedule', null);
    const broken = await new LegalConfigController(makeConfig({ 'shipping.warehouse_schedule': { cutoff: '25:00', hcmDays: [3, 1] } })).get('van-chuyen');
    expect(broken.vars.delivery).toEqual({ cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], hcmDays: [1, 2], provinceDays: [2, 4] });
  });

  it('lấy phí giao cố định và thông tin công ty (cắt khoảng trắng) từ khoá hệ thống', async () => {
    const config = makeConfig({
      'shipping.flat_fee_below_threshold': 25000,
      'company.legal_name': ' Công ty TNHH A ',
      'company.tax_code': '0312345678',
      'company.address': '1 Đường B, Quận C',
    });
    const out = await new LegalConfigController(config).get('dieu-khoan');
    expect(out.vars).toMatchObject({ shippingFlatFee: 25000, legalName: 'Công ty TNHH A', taxCode: '0312345678', address: '1 Đường B, Quận C' });
  });

  it('phí giao 0 hợp lệ; hỏng thì mặc định; công ty rỗng hoặc sai kiểu là null', async () => {
    expect((await new LegalConfigController(makeConfig({ 'shipping.flat_fee_below_threshold': 0 })).get('van-chuyen')).vars.shippingFlatFee).toBe(0);
    expect((await new LegalConfigController(makeConfig({ 'shipping.flat_fee_below_threshold': -1 })).get('van-chuyen')).vars.shippingFlatFee).toBe(19000);
    const out = await new LegalConfigController(makeConfig({ 'company.legal_name': '  ', 'company.tax_code': 5 })).get('van-chuyen');
    expect(out.vars).toMatchObject({ legalName: null, taxCode: null });
  });
});
