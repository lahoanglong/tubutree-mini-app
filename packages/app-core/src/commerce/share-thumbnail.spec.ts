import { describe, expect, it } from 'vitest';
import { shareThumbnailUrl } from './share-thumbnail';

describe('shareThumbnailUrl', () => {
  it('giữ URL http(s), bỏ khoảng trắng', () => expect(shareThumbnailUrl(' https://cdn.x/a.jpg ')).toBe('https://cdn.x/a.jpg'));
  it('khoảng trắng trong đường dẫn được mã hoá', () => expect(shareThumbnailUrl('https://cdn.x/a b.jpg')).toBe('https://cdn.x/a%20b.jpg'));
  it('//cdn thành https', () => expect(shareThumbnailUrl('//cdn.x/a.jpg')).toBe('https://cdn.x/a.jpg'));
  it.each(['', '   ', null, undefined, '/uploads/a.jpg', 'data:image/png;base64,AA', 'javascript:alert(1)', 'not a url'])(
    '%p: null để dùng ảnh mặc định',
    (v) => expect(shareThumbnailUrl(v as string)).toBeNull(),
  );
});
