// Tham số ffmpeg cho video ngắn: dựng bằng mảng đối số (spawn, không qua shell) nên tên tệp có khoảng trắng hay ký tự lạ vẫn an toàn.

/** Không phóng to video nhỏ, giữ tỉ lệ, cạnh chẵn (H.264 yuv420p không nhận cạnh lẻ). Dấu nháy đơn để ffmpeg không tách biểu thức ở dấu phẩy. */
const VIDEO_SCALE = "scale=w='min(720,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";

export function transcodeArgs(input: string, outMp4: string): string[] {
  return [
    '-y',
    '-i', input,
    // Chỉ giữ một luồng hình và một luồng tiếng (nếu có): tệp .mov hay mang luồng dữ liệu timecode làm mp4 không ghi được.
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vf', VIDEO_SCALE,
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-crf', '26',
    '-preset', 'medium',
    '-c:a', 'aac',
    '-b:a', '96k',
    // moov lên đầu tệp để trình phát bắt đầu ngay khi mới tải vài chục KB.
    '-movflags', '+faststart',
    outMp4,
  ];
}

export function posterArgs(input: string, outJpg: string, atSec: number): string[] {
  const at = Number.isFinite(atSec) && atSec > 0 ? atSec : 0;
  return [
    '-y',
    // -ss trước -i: tua nhanh theo khung khoá thay vì giải mã từ đầu.
    '-ss', String(at),
    '-i', input,
    '-frames:v', '1',
    '-vf', 'scale=720:-2',
    '-q:v', '3',
    outJpg,
  ];
}

interface FfprobeStream {
  codec_type?: unknown;
  duration?: unknown;
}

function positiveSeconds(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Đọc đầu ra `ffprobe -print_format json -show_format -show_streams`. Null khi hỏng, không đọc được thời lượng hoặc không có luồng hình. */
export function parseFfprobeDuration(json: string): number | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const { format, streams } = data as { format?: { duration?: unknown }; streams?: unknown };

  const list: FfprobeStream[] = Array.isArray(streams) ? (streams as FfprobeStream[]) : [];
  const video = list.find((s) => s?.codec_type === 'video');
  if (list.length > 0 && !video) return null;

  // WebM thường để duration của format là "N/A" và chỉ ghi ở luồng.
  return positiveSeconds(format?.duration) ?? positiveSeconds(video?.duration);
}

/** Kích thước luồng hình đầu tiên trong đầu ra của ffprobe. Null khi không có luồng hình hoặc kích thước không hợp lệ. */
export function parseFfprobeSize(json: string): { width: number; height: number } | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const streams = data && typeof data === 'object' ? (data as { streams?: unknown }).streams : undefined;
  if (!Array.isArray(streams)) return null;
  const video = (streams as { codec_type?: unknown; width?: unknown; height?: unknown }[]).find((s) => s?.codec_type === 'video');
  const { width, height } = video ?? {};
  return typeof width === 'number' && typeof height === 'number' && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 ? { width, height } : null;
}
