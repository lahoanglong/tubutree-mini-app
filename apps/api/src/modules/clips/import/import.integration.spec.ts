import { execFileSync, spawnSync } from 'child_process';
import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { newClipId } from '../clip-id';
import { VideoStorage } from '../video-storage.service';
import { encode, probeSource } from './ffmpeg-ports';
import { runImport, type NewClipRecord } from './import-core';

/**
 * Kiểm tích hợp với ffmpeg thật và một kho S3 tương thích (MinIO, S3 Ninja...). Chạy khi đặt đủ biến:
 *   CLIPS_IT_S3_ENDPOINT=http://127.0.0.1:59000 CLIPS_IT_S3_KEY=... CLIPS_IT_S3_SECRET=... CLIPS_IT_S3_BUCKET=clips-test
 * và máy có ffmpeg. Thiếu một trong hai thì cả khối bị bỏ qua (CI không có kho S3 nên không chạy ở đó).
 * Chạy tay với `npx jest src/modules/clips/import/import.integration --forceExit`: client S3 của VideoStorage giữ kết nối mở nên Jest không tự thoát.
 */
const { CLIPS_IT_S3_ENDPOINT: endpoint, CLIPS_IT_S3_KEY: key, CLIPS_IT_S3_SECRET: secret, CLIPS_IT_S3_BUCKET: bucket } = process.env;
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const enabled = Boolean(endpoint && key && secret && bucket) && hasFfmpeg;
const suite = enabled ? describe : describe.skip;

/** Tên các hộp ở cấp ngoài cùng của tệp MP4, theo thứ tự trong tệp. */
function topLevelBoxes(buf: Buffer): string[] {
  const out: string[] = [];
  for (let i = 0; i + 8 <= buf.length; ) {
    let size = buf.readUInt32BE(i);
    out.push(buf.toString('latin1', i + 4, i + 8));
    if (size === 1) size = Number(buf.readBigUInt64BE(i + 8));
    if (size === 0) size = buf.length - i;
    i += size;
  }
  return out;
}

suite('nhập Shorts: ffmpeg thật + kho S3 tương thích', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'clips-it-'));
    const sample = (name: string, src: string) =>
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', src, '-f', 'lavfi', '-i', 'sine=duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, name)]);
    sample('a.mp4', 'testsrc=duration=3:size=1080x1920:rate=30');
    sample('b.mov', 'testsrc2=duration=3:size=1080x1920:rate=30');
    await writeFile(join(dir, 'rac.mp4'), 'không phải video');
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('2 video nhập, 1 tệp rác vào lỗi; tệp tải về là H.264 720×1280 có moov đứng trước mdat, kèm Cache-Control immutable', async () => {
    const config = new ConfigService({ R2_ENDPOINT: endpoint, R2_ACCESS_KEY_ID: key, R2_SECRET_ACCESS_KEY: secret, R2_BUCKET: bucket, VIDEO_PUBLIC_BASE: `${endpoint}/${bucket}` });
    const storage = new VideoStorage(config as never);
    const records: NewClipRecord[] = [];
    const logs: string[] = [];
    const files = (await readdir(dir)).sort().map((f) => join(dir, f));

    const summary = await runImport(
      files,
      { dryRun: false, titles: new Map(), products: [] },
      {
        probeSource,
        encode,
        youtubeIdExists: async () => false,
        signatureExists: async () => false,
        upload: (k, body, type) => storage.putObject(k, body, type),
        createRecord: async (r) => {
          records.push(r);
        },
        publicUrl: (k) => storage.publicUrl(k),
        newId: newClipId,
        now: () => new Date(),
        log: (l) => logs.push(l),
      },
    );

    expect(summary).toEqual({ imported: 2, skipped: 0, failed: 1 });
    expect(logs.filter((l) => l.startsWith('LỖI'))).toHaveLength(1);
    expect(records).toHaveLength(2);

    const s3 = new S3Client({ region: 'auto', endpoint, forcePathStyle: true, credentials: { accessKeyId: key!, secretAccessKey: secret! } });
    for (const r of records) {
      expect(r).toMatchObject({ width: 720, height: 1280 });
      const mp4 = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: r.storageKey }));
      const boxes = topLevelBoxes(Buffer.from(await mp4.Body!.transformToByteArray()));
      expect(boxes.indexOf('moov')).toBeGreaterThanOrEqual(0);
      expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
      expect(mp4.ContentType).toBe('video/mp4');
      expect(mp4.CacheControl).toContain('immutable');
      const jpg = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: r.storageKey.replace(/\.mp4$/, '.jpg') }));
      expect(jpg.ContentType).toBe('image/jpeg');
    }
    s3.destroy();
  }, 120_000);
});
