import { describe, expect, it } from 'vitest';
import { withoutPausedTransfer } from './transfer-pause';

const ALL = ['COD', 'BANK_TRANSFER', 'WALLET'] as const;

describe('withoutPausedTransfer', () => {
  it('tạm dừng: bỏ chuyển khoản, giữ thứ tự các cách còn lại', () => {
    expect(withoutPausedTransfer(ALL, { bankTransferPaused: true })).toEqual(['COD', 'WALLET']);
  });

  it('gói đang trả bằng chuyển khoản vẫn thấy cách đang dùng', () => {
    expect(withoutPausedTransfer(ALL, { bankTransferPaused: true }, 'BANK_TRANSFER')).toEqual(ALL);
    expect(withoutPausedTransfer(ALL, { bankTransferPaused: true }, 'COD')).toEqual(['COD', 'WALLET']);
  });

  it('cờ tắt, API cũ hay cấu hình chưa về: giữ nguyên', () => {
    for (const cfg of [undefined, {}, { bankTransferPaused: false }]) expect(withoutPausedTransfer(ALL, cfg)).toBe(ALL);
  });
});
