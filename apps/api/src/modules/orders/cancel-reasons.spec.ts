import { cancelReasonNote, recordedCancelReason } from './cancel-reasons';

describe('recordedCancelReason', () => {
  it('mã người huỷ chọn đi trước; hàng hoàn về và gian hàng huỷ tự có mã; còn lại là không rõ (null)', () => {
    expect(recordedCancelReason({ actorType: 'ADMIN', cancelReasonCode: 'OUT_OF_STOCK' })).toBe('OUT_OF_STOCK');
    expect(recordedCancelReason({ actorType: 'MERCHANT', returnedToSender: true })).toBe('RETURNED_TO_SENDER');
    expect(recordedCancelReason({ actorType: 'PANCAKE', returnedToSender: true })).toBe('RETURNED_TO_SENDER');
    expect(recordedCancelReason({ actorType: 'MERCHANT' })).toBe('SELLER');
    expect(recordedCancelReason({ actorType: 'PANCAKE' })).toBeNull();
    expect(recordedCancelReason({ actorType: 'ADMIN' })).toBeNull();
    expect(recordedCancelReason({})).toBeNull();
  });
});

describe('cancelReasonNote', () => {
  it('mã hợp lệ → ghi chú; thiếu mã → null', () => {
    expect(cancelReasonNote('CHANGED_MIND', undefined)).toMatch(/^Khách huỷ: /);
    expect(cancelReasonNote(undefined, 'x')).toBeNull();
  });

  it('tên thuộc tính của Object (constructor, toString, __proto__) không phải mã lý do', () => {
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(cancelReasonNote(code, 'x')).toBeNull();
    }
  });
});
