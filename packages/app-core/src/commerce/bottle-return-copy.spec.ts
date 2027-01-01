import { describe, expect, it } from 'vitest';
import { bottleReturnBody } from './bottle-return-copy';

describe('bottleReturnBody', () => {
  it('nêu đúng số đang cấu hình', () => {
    expect(bottleReturnBody(5_000)).toContain('đủ 5.000 điểm thì miễn phí giao hàng');
    expect(bottleReturnBody(5_000)).not.toContain('3.000');
  });

  it('chưa có số (API cũ) hoặc số hỏng thì không nêu số', () => {
    for (const v of [undefined, 0, -1]) expect(bottleReturnBody(v)).toContain('đủ điểm tối thiểu thì');
  });
});
