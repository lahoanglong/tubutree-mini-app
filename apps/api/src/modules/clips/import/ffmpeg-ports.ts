import { execFile } from 'child_process';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { EncodedClip } from './import-core';
import { parseFfprobeDuration, parseFfprobeSize, posterArgs, transcodeArgs } from './transcode';

/** Phần của script nhập Shorts chạm ffmpeg/ffprobe thật. Tách khỏi `import-core.ts` để phần đó test được không cần ffmpeg. */

const FFPROBE_ARGS = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams'];

/** Chạy một lệnh không qua shell. Lỗi mang dòng cuối của stderr (nguyên nhân thật) thay vì cả lệnh dài. */
function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolveRun, reject) => {
    execFile(cmd, args, { maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolveRun(stdout);
      const last = stderr.trim().split('\n').filter(Boolean).pop();
      reject(new Error(err.message.includes('ENOENT') ? `Không thấy lệnh ${cmd} trên máy này` : `${cmd}: ${last ?? err.message}`));
    });
  });
}

const ffprobe = (file: string): Promise<string> => run('ffprobe', [...FFPROBE_ARGS, file]);
const ffmpeg = (args: string[]): Promise<string> => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args]);

export async function probeSource(file: string): Promise<{ durationSec: number }> {
  const durationSec = parseFfprobeDuration(await ffprobe(file));
  if (durationSec === null) throw new Error('Không đọc được thời lượng: tệp hỏng hoặc không phải video');
  return { durationSec };
}

export async function encode(file: string, source: { durationSec: number }): Promise<EncodedClip> {
  const dir = await mkdtemp(join(tmpdir(), 'import-shorts-'));
  try {
    const mp4 = join(dir, 'out.mp4');
    const jpg = join(dir, 'poster.jpg');
    await ffmpeg(transcodeArgs(file, mp4));
    // Video dưới 1 giây lấy khung đầu.
    await ffmpeg(posterArgs(file, jpg, source.durationSec >= 1 ? 1 : 0));
    const out = await ffprobe(mp4);
    const size = parseFfprobeSize(out);
    const durationSec = parseFfprobeDuration(out);
    if (!size || durationSec === null) throw new Error('Tệp sau khi nén không đọc được bằng ffprobe');
    return { mp4: await readFile(mp4), jpg: await readFile(jpg), durationSec, ...size };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
