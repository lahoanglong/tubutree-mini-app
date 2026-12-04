import { jumpOf, SOLD_JUMP_CEILING, SOLD_JUMP_MIN_ABS } from './sold-external-guard';

describe('jumpOf (số "đã bán" nhập tay)', () => {
  it('thay đổi nhỏ (dưới ngưỡng tuyệt đối) không bao giờ bị giữ, dù tỉ lệ lớn', () => {
    expect(jumpOf(10, 150)).toBeNull();
    expect(jumpOf(5, SOLD_JUMP_MIN_ABS + 4)).toBeNull();
  });
  it('tăng hơn gấp đôi và ≥ ngưỡng tuyệt đối → UP', () => {
    expect(jumpOf(1000, 2500)).toBe('UP');
    expect(jumpOf(1000, 1900)).toBeNull();
  });
  it('giảm quá nửa và ≥ ngưỡng tuyệt đối → DOWN (nhập nhầm dòng hoặc đặt lại)', () => {
    expect(jumpOf(1000, 300)).toBe('DOWN');
    expect(jumpOf(1000, 600)).toBeNull();
    expect(jumpOf(1000, 0)).toBe('DOWN');
  });
  it('lần nhập đầu từ 0 không bị giữ, trừ khi vượt trần hợp lý', () => {
    expect(jumpOf(0, 5000)).toBeNull();
    expect(jumpOf(0, SOLD_JUMP_CEILING + 1)).toBe('UP');
    expect(jumpOf(900_000, SOLD_JUMP_CEILING + 1)).toBe('UP');
  });
  it('không đổi thì không phải bước nhảy', () => {
    expect(jumpOf(500, 500)).toBeNull();
  });
});
