import { describe, expect, it, vi } from 'vitest';

vi.mock('./not-found-view', () => ({ NotFoundView: () => null }));

import { metadata } from './not-found';

describe('404 của web', () => {
  it('có tiêu đề riêng, không dùng tiêu đề mặc định của trang chủ', () => {
    expect(metadata.title).toBe('Không tìm thấy trang');
  });
});
