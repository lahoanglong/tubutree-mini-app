import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { MAX_POSTER_BYTES, MAX_UPLOAD_BYTES, VideoStorage, newClipKey } from './video-storage.service';

const FULL: Record<string, string> = {
  R2_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'AKIATEST',
  R2_SECRET_ACCESS_KEY: 'secret-test-key',
  R2_BUCKET: 'tubu-video',
  VIDEO_PUBLIC_BASE: 'https://video.tubutree.com',
  R2_ENDPOINT: '',
};

function make(env: Record<string, string> = FULL, client?: { send: jest.Mock }) {
  const config: any = { get: (k: string) => env[k] ?? '' };
  return new VideoStorage(config, client as any);
}

describe('newClipKey', () => {
  it('khoá theo năm/tháng UTC của lúc tạo', () => {
    expect(newClipKey(new Date('2026-12-05T00:00:00Z'), 'abc', 'mp4')).toBe('clips/2026/12/abc.mp4');
    expect(newClipKey(new Date('2026-01-31T23:59:59Z'), 'abc', 'jpg')).toBe('clips/2026/01/abc.jpg');
  });
});

describe('VideoStorage.isConfigured', () => {
  it('đủ biến → true', () => {
    expect(make().isConfigured()).toBe(true);
  });

  it('có R2_ENDPOINT thì không cần R2_ACCOUNT_ID', () => {
    expect(make({ ...FULL, R2_ACCOUNT_ID: '', R2_ENDPOINT: 'http://localhost:59000' }).isConfigured()).toBe(true);
  });

  it.each(['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'VIDEO_PUBLIC_BASE'])('thiếu %s → false', (k) => {
    expect(make({ ...FULL, [k]: '' }).isConfigured()).toBe(false);
  });

  it('không đặt biến nào → false', () => {
    expect(make({}).isConfigured()).toBe(false);
  });
});

describe('VideoStorage khi tắt (thiếu biến)', () => {
  const off = () => make({});

  it('presignUpload ném 503 có lời báo', async () => {
    const p = off().presignUpload('clips/2026/12/a.mp4', 'video/mp4', 1000);
    await expect(p).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(p).rejects.toThrow('Chưa cấu hình kho video');
  });

  it('putObject ném 503, không gọi mạng', async () => {
    const send = jest.fn();
    const s = make({}, { send });
    await expect(s.putObject('clips/2026/12/a.mp4', Buffer.from('x'), 'video/mp4')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('VideoStorage.presignUpload', () => {
  const KEY = 'clips/2026/12/abc123.mp4';

  it('trả URL PUT ký trước 15 phút trỏ đúng bucket và khoá, kèm header phải gửi lại', async () => {
    const r = await make().presignUpload(KEY, 'video/mp4', 5_000_000);
    const u = new URL(r.url);
    expect(u.host).toContain('r2.cloudflarestorage.com');
    expect(u.host).toContain('acct123');
    expect(decodeURIComponent(u.pathname + u.host)).toContain(KEY);
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(r.headers['Content-Type']).toBe('video/mp4');
    expect(r.headers['Cache-Control']).toContain('immutable');
  });

  it('ký cả Content-Type, Cache-Control và độ dài để khách không đổi loại hay cỡ tệp', async () => {
    const r = await make().presignUpload(KEY, 'video/mp4', 5_000_000);
    const signed = (new URL(r.url).searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
    expect(signed).toEqual(expect.arrayContaining(['content-type', 'cache-control', 'content-length', 'host']));
  });

  it('dùng R2_ENDPOINT khi có (MinIO), đường dẫn kiểu path', async () => {
    const r = await make({ ...FULL, R2_ENDPOINT: 'http://localhost:59000' }).presignUpload(KEY, 'video/mp4', 1000);
    const u = new URL(r.url);
    expect(u.origin).toBe('http://localhost:59000');
    expect(u.pathname).toBe(`/tubu-video/${KEY}`);
  });

  it('ảnh bìa image/jpeg khoá .jpg', async () => {
    const r = await make().presignUpload('clips/2026/12/abc123.jpg', 'image/jpeg', 80_000);
    expect(r.headers['Content-Type']).toBe('image/jpeg');
  });

  it('bytes vượt giới hạn tải từ admin (100 MB) → 400', async () => {
    await expect(make().presignUpload(KEY, 'video/mp4', MAX_UPLOAD_BYTES + 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(make().presignUpload(KEY, 'video/mp4', MAX_UPLOAD_BYTES)).resolves.toBeDefined();
  });

  it('ảnh bìa vượt giới hạn riêng → 400', async () => {
    await expect(make().presignUpload('clips/2026/12/a.jpg', 'image/jpeg', MAX_POSTER_BYTES + 1)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([0, -5, 1.5, Number.NaN])('bytes %p không hợp lệ → 400', async (bytes) => {
    await expect(make().presignUpload(KEY, 'video/mp4', bytes)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['../etc/passwd.mp4', 'clips/2026/12/../a.mp4', 'other/2026/12/a.mp4', 'clips/2026/12/a b.mp4', '/clips/2026/12/a.mp4'])('khoá lạ %p → 400', async (key) => {
    await expect(make().presignUpload(key, 'video/mp4', 1000)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('đuôi khoá không khớp loại nội dung → 400', async () => {
    await expect(make().presignUpload('clips/2026/12/a.jpg', 'video/mp4', 1000)).rejects.toBeInstanceOf(BadRequestException);
    await expect(make().presignUpload('clips/2026/12/a.mp4', 'image/jpeg', 1000)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('VideoStorage.putObject', () => {
  it('gửi PutObject tới đúng bucket với Cache-Control immutable và loại nội dung', async () => {
    const send = jest.fn().mockResolvedValue({});
    const s = make(FULL, { send });
    await s.putObject('clips/2026/12/a.mp4', Buffer.from('abc'), 'video/mp4');
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0][0];
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({ Bucket: 'tubu-video', Key: 'clips/2026/12/a.mp4', ContentType: 'video/mp4' });
    expect(cmd.input.CacheControl).toContain('immutable');
    expect(cmd.input.CacheControl).toContain('max-age=31536000');
    expect(Buffer.isBuffer(cmd.input.Body)).toBe(true);
  });

  it('nhận luồng đọc: gom thành Buffer có độ dài rõ để S3 không từ chối luồng không biết cỡ', async () => {
    const send = jest.fn().mockResolvedValue({});
    const s = make(FULL, { send });
    await s.putObject('clips/2026/12/a.jpg', Readable.from([Buffer.from('ab'), Buffer.from('cd')]), 'image/jpeg');
    const body = send.mock.calls[0][0].input.Body as Buffer;
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(body.toString()).toBe('abcd');
  });

  it('lỗi từ S3 được ném tiếp để script ghi lỗi dòng đó', async () => {
    const send = jest.fn().mockRejectedValue(new Error('AccessDenied'));
    await expect(make(FULL, { send }).putObject('clips/2026/12/a.mp4', Buffer.from('x'), 'video/mp4')).rejects.toThrow('AccessDenied');
  });
});

describe('VideoStorage.publicUrl', () => {
  it('ghép gốc và khoá, không có // ngoài https://', () => {
    const url = make().publicUrl('clips/a.mp4');
    expect(url).toBe('https://video.tubutree.com/clips/a.mp4');
    expect(url.replace('https://', '')).not.toContain('//');
  });

  it('gốc có / cuối hay khoá có / đầu vẫn không ra //', () => {
    expect(make({ ...FULL, VIDEO_PUBLIC_BASE: 'https://video.tubutree.com/' }).publicUrl('/clips/a.mp4')).toBe('https://video.tubutree.com/clips/a.mp4');
  });
});
