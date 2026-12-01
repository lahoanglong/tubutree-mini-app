import type { ClipPresign, CreateClipInput, AdminClip } from './clips-api';

/** Khớp giới hạn của API (`video-storage.service.ts`, `clip.dto.ts`): sai thì báo ngay ở máy, khỏi tải lên rồi mới bị từ chối. */
export const CLIP_MAX_BYTES = 100 * 1024 * 1024;
export const CLIP_MAX_SECONDS = 90;
const POSTER_MAX_WIDTH = 720;

export interface ProbedClip {
  durationSec: number;
  width: number;
  height: number;
  poster: Blob;
}

export interface UploadDeps {
  probe: (file: File) => Promise<ProbedClip>;
  presign: (bytes: number, posterBytes: number) => Promise<ClipPresign>;
  put: (target: { url: string; headers: Record<string, string> }, body: Blob) => Promise<void>;
  create: (body: CreateClipInput) => Promise<AdminClip>;
}

/** Lý do tệp không tải lên được (null = được). Chỉ nhận mp4; độ dài kiểm sau khi đọc video. */
export function clipFileProblem(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) return 'Chỉ nhận tệp mp4.';
  if (file.size <= 0) return 'Tệp trống.';
  if (file.size > CLIP_MAX_BYTES) return `Tệp lớn hơn ${CLIP_MAX_BYTES / 1024 / 1024} MB.`;
  return null;
}

/**
 * Tải một video lên: đọc độ dài, kích thước và cắt ảnh bìa ở máy, xin chữ ký, PUT thẳng lên kho (ảnh bìa rồi video), rồi tạo bản nháp.
 * Bước nào lỗi thì dừng ở đó và ném lỗi; không có gì bị xoá (tệp đã lên kho mà chưa tạo bản ghi chỉ là tệp mồ côi, tên khoá không đụng ai).
 */
export async function uploadClip(file: File, deps: UploadDeps): Promise<AdminClip> {
  const problem = clipFileProblem(file);
  if (problem) throw new Error(problem);
  const probed = await deps.probe(file);
  if (probed.durationSec > CLIP_MAX_SECONDS) throw new Error(`Video dài hơn ${CLIP_MAX_SECONDS} giây.`);
  const signed = await deps.presign(file.size, probed.poster.size);
  // Chữ ký chỉ sống vài phút và R2 kiểm hạn lúc bắt đầu PUT: ảnh bìa (nhỏ) đi trước để video lớn tải chậm không làm ảnh bìa hết hạn chữ ký.
  await deps.put(signed.posterUpload, probed.poster);
  await deps.put(signed.upload, file);
  return deps.create({ key: signed.key, posterKey: signed.posterKey, durationSec: probed.durationSec, width: probed.width, height: probed.height, bytes: file.size });
}

/** PUT có chữ ký: gửi đúng các header đã ký, không thêm gì (R2 từ chối chữ ký lệch). */
export async function putToStorage(target: { url: string; headers: Record<string, string> }, body: Blob): Promise<void> {
  const res = await fetch(target.url, { method: 'PUT', headers: target.headers, body });
  if (!res.ok) throw new Error('Không tải được tệp lên kho video.');
}

/** Đọc video bằng thẻ video trong trình duyệt: độ dài, kích thước, và ảnh bìa JPG cắt ở giây đầu (hoặc giữa video nếu ngắn hơn 2 giây). */
export function probeVideo(file: File): Promise<ProbedClip> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const done = (fn: () => void) => {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      fn();
    };
    const fail = () => done(() => reject(new Error('Không đọc được video này.')));
    video.muted = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.onerror = fail;
    video.onloadedmetadata = () => {
      video.currentTime = video.duration > 2 ? 1 : video.duration / 2;
    };
    video.onseeked = () => {
      const { videoWidth: w, videoHeight: h, duration } = video;
      if (!w || !h || !Number.isFinite(duration)) return fail();
      const scale = Math.min(1, POSTER_MAX_WIDTH / w);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => (blob ? done(() => resolve({ durationSec: Math.max(1, Math.ceil(duration)), width: w, height: h, poster: blob })) : fail()),
        'image/jpeg',
        0.82,
      );
    };
    video.src = url;
  });
}
