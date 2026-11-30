import { describe, expect, it, vi } from 'vitest';
import { CLIP_MAX_BYTES, clipFileProblem, uploadClip, type UploadDeps } from './clip-upload';

const file = (over: { name?: string; type?: string; size?: number } = {}) => {
  const f = new File(['x'], over.name ?? 'meo.mp4', { type: over.type ?? 'video/mp4' });
  if (over.size !== undefined) Object.defineProperty(f, 'size', { value: over.size });
  return f;
};

const deps = (over: Partial<UploadDeps> = {}): UploadDeps & { order: string[] } => {
  const order: string[] = [];
  return {
    order,
    probe: vi.fn(async () => ({ durationSec: 30, width: 720, height: 1280, poster: new Blob(['jpg']) })),
    presign: vi.fn(async () => ({
      key: 'clips/2026/12/a.mp4',
      upload: { url: 'https://r2.test/v', headers: { 'Content-Type': 'video/mp4' } },
      posterKey: 'clips/2026/12/a.jpg',
      posterUpload: { url: 'https://r2.test/p', headers: { 'Content-Type': 'image/jpeg' } },
    })),
    put: vi.fn(async (t: { url: string }) => {
      order.push(`put ${t.url}`);
    }),
    create: vi.fn(async (b) => {
      order.push('create');
      return { id: 'c1', ...b } as never;
    }),
    ...over,
  };
};

describe('clipFileProblem', () => {
  it('chỉ nhận mp4, không trống, không quá 100 MB', () => {
    expect(clipFileProblem(file())).toBeNull();
    expect(clipFileProblem(file({ type: '', name: 'a.MP4' }))).toBeNull();
    expect(clipFileProblem(file({ type: 'video/quicktime', name: 'a.mov' }))).toBe('Chỉ nhận tệp mp4.');
    expect(clipFileProblem(file({ size: 0 }))).toBe('Tệp trống.');
    expect(clipFileProblem(file({ size: CLIP_MAX_BYTES + 1 }))).toBe('Tệp lớn hơn 100 MB.');
  });
});

describe('uploadClip', () => {
  it('xin chữ ký đúng cỡ, tải ảnh bìa rồi video (chữ ký chỉ sống 5 phút, video lớn tải lâu), cuối cùng mới tạo bản ghi', async () => {
    const d = deps();
    const f = file({ size: 5000 });
    await uploadClip(f, d);
    expect(d.presign).toHaveBeenCalledWith(5000, 3);
    expect(d.order).toEqual(['put https://r2.test/p', 'put https://r2.test/v', 'create']);
    expect(d.create).toHaveBeenCalledWith({ key: 'clips/2026/12/a.mp4', posterKey: 'clips/2026/12/a.jpg', durationSec: 30, width: 720, height: 1280, bytes: 5000 });
  });

  it('video dài hơn 90 giây: báo lỗi, không xin chữ ký, không tải gì', async () => {
    const d = deps({ probe: vi.fn(async () => ({ durationSec: 91, width: 720, height: 1280, poster: new Blob(['j']) })) });
    await expect(uploadClip(file(), d)).rejects.toThrow('Video dài hơn 90 giây.');
    expect(d.presign).not.toHaveBeenCalled();
    expect(d.put).not.toHaveBeenCalled();
  });

  it('tệp sai loại: dừng trước khi đọc video', async () => {
    const d = deps();
    await expect(uploadClip(file({ type: 'image/png', name: 'a.png' }), d)).rejects.toThrow('Chỉ nhận tệp mp4.');
    expect(d.probe).not.toHaveBeenCalled();
  });

  it('tải lên kho lỗi thì không tạo bản ghi (không có video nháp trỏ vào tệp chưa có)', async () => {
    const d = deps({ put: vi.fn(async () => Promise.reject(new Error('Không tải được tệp lên kho video.'))) });
    await expect(uploadClip(file(), d)).rejects.toThrow('Không tải được');
    expect(d.create).not.toHaveBeenCalled();
  });
});
