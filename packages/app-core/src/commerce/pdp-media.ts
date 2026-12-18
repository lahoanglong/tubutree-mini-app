import { youtubeVideoId } from '../video-url';

/**
 * Thư viện media của trang chi tiết (Mini App và web dùng chung): ảnh trước, video sau. Video chỉ là một ô trong dải cuộn, cùng khung
 * vuông với ảnh nên không làm trang nhảy; trình phát chỉ tải khi khách bấm (xem `PdpVideoSlide` của từng nền tảng).
 * `youtube` là video YouTube (chủ nhập link trong admin): chỉ web nhúng; Mini App bỏ qua vì logo YouTube trong khung nhúng dẫn ra ngoài Zalo,
 * trái mục 4.1 chính sách kiểm duyệt Mini App.
 */
export type PdpMediaItem =
  | { kind: 'image'; src: string; /** Nhãn nhỏ trên ảnh (vd "Ảnh thực tế"); thiếu = không nhãn. */ badge?: string }
  | { kind: 'video'; src: string; poster: string | null }
  | { kind: 'youtube'; id: string; src: string; poster: string | null };

/** Khớp trần của API (`PANCAKE_VIDEOS_MAX`): dữ liệu cũ hay đối tác nhập tay không làm dải dài vô hạn. */
export const PDP_VIDEOS_MAX = 6;

const HTTP_URL = /^https?:\/\//i;

/**
 * Thư viện ảnh món Thực phẩm Chợ Deli: đúng hai ảnh theo thứ tự, ảnh 1 là ảnh thương mại đóng logo Chợ Deli, ảnh 2 là ảnh thực tế ở kho ERP (có nhãn "Ảnh thực tế").
 * Máy chủ giữ ảnh theo thứ tự đó trong `images`; món mới chỉ có một ảnh thì thư viện một ảnh, không nhãn. Ảnh thừa bị bỏ để khách không gặp ảnh lạc đề.
 */
export function chodeliFoodImages(images: readonly string[]): string[] {
  return [...new Set(images.filter((u) => typeof u === 'string' && u.trim() !== ''))].slice(0, 2);
}


/**
 * Video hợp lệ để phát: URL http(s), bỏ trùng và mục không phải chuỗi. `javascript:`/`data:` không bao giờ vào thẻ video. `http:` nâng thành `https:`:
 * trang và webview Zalo chạy https nên trình duyệt chặn video http (mixed content), và nguồn video Pancake đều có https.
 */
export function pdpVideoUrls(videos: readonly unknown[] | null | undefined): string[] {
  const out = new Set<string>();
  for (const v of Array.isArray(videos) ? videos : []) {
    const url = typeof v === 'string' ? v.trim() : '';
    // Link YouTube là trang web, không phải tệp video: thẻ <video> không phát được (xem `pdpYoutubeIds`).
    if (HTTP_URL.test(url) && !youtubeVideoId(url)) out.add(url.replace(/^http:/i, 'https:'));
    if (out.size >= PDP_VIDEOS_MAX) break;
  }
  return [...out];
}

/** Mã các video YouTube trong danh sách video, theo thứ tự, bỏ trùng mã, chung trần `PDP_VIDEOS_MAX`. */
export function pdpYoutubeIds(videos: readonly unknown[] | null | undefined): string[] {
  const out = new Set<string>();
  for (const v of Array.isArray(videos) ? videos : []) {
    const id = typeof v === 'string' ? youtubeVideoId(v) : null;
    if (id) out.add(id);
    if (out.size >= PDP_VIDEOS_MAX) break;
  }
  return [...out];
}

/** Sản phẩm có video xem được trên nền này không (Mini App không tính YouTube). */
export function pdpHasVideo(videos: readonly unknown[] | null | undefined, opts: { youtube: boolean }): boolean {
  return pdpVideoUrls(videos).length > 0 || (opts.youtube && pdpYoutubeIds(videos).length > 0);
}

/** Video cẩm nang gắn sản phẩm (kho video riêng, đã có ảnh bìa): vào thư viện sau video Pancake. */
export interface PdpClipMedia {
  mp4Url: string;
  posterUrl: string;
}

/**
 * Ảnh trước rồi video; poster của video là ảnh đầu (không có ảnh thì không poster, ô vẫn có nút phát). YouTube (chỉ khi `youtube`: web) đứng
 * trước tệp video vì đó là video chủ chọn trong admin; tệp video đồng bộ từ Pancake theo sau, rồi video cẩm nang (`clips`, mới nhất trước, poster
 * là ảnh bìa riêng của clip). Tổng số ô video không quá `PDP_VIDEOS_MAX`; clip trùng địa chỉ với video đã có thì bỏ bản sau.
 */
export function pdpMedia(
  images: readonly string[],
  videos: readonly unknown[] | null | undefined,
  opts: {
    youtube?: boolean;
    clips?: readonly PdpClipMedia[];
    chodeliFood?: boolean;
    realPhotoBadge?: string;
    illustrativeBadge?: string;
  } = {},
): PdpMediaItem[] {
  if (opts.chodeliFood) images = chodeliFoodImages(images);
  const poster = images[0] ?? null;
  const yt = opts.youtube ? pdpYoutubeIds(videos).map((id): PdpMediaItem => ({ kind: 'youtube', id, src: `youtube:${id}`, poster })) : [];
  const files = pdpVideoUrls(videos).map((src): PdpMediaItem => ({ kind: 'video', src, poster }));
  const seen = new Set(files.map((f) => f.src));
  const clipItems: PdpMediaItem[] = [];
  for (const c of opts.clips ?? []) {
    const [src] = pdpVideoUrls([c.mp4Url]);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    clipItems.push({ kind: 'video', src, poster: HTTP_URL.test(c.posterUrl) ? c.posterUrl : poster });
  }
  const realBadge = opts.chodeliFood && images.length === 2 ? opts.realPhotoBadge : undefined;
  // Ảnh đầu là ảnh sản phẩm tương đương (`imageIllustrative`): nói rõ ngay trên ảnh, khách không tưởng đó là hàng sẽ nhận.
  // Món có ảnh minh hoạ thì ảnh thứ hai cũng chưa chắc là ảnh kho: không nói "Ảnh thực tế".
  const badgeAt = (i: number): string | undefined =>
    i === 0 ? opts.illustrativeBadge : i === 1 && !opts.illustrativeBadge ? realBadge : undefined;
  return [
    ...images.map((src, i): PdpMediaItem => {
      const badge = badgeAt(i);
      return badge ? { kind: 'image', src, badge } : { kind: 'image', src };
    }),
    ...[...yt, ...files, ...clipItems].slice(0, PDP_VIDEOS_MAX),
  ];
}

/** Vị trí ô video đầu tiên (YouTube hay tệp), -1 khi không có: nhãn "Video" trên ảnh đầu nhảy tới đó. */
export function pdpFirstVideoIndex(media: readonly PdpMediaItem[]): number {
  return media.findIndex((m) => m.kind !== 'image');
}

/** Vị trí ô ảnh của biến thể trong thư viện, -1 nếu biến thể không có ảnh riêng hoặc ảnh đó không nằm trong thư viện. */
export function pdpMediaIndexOfImage(media: readonly PdpMediaItem[], imageUrl: string | null | undefined): number {
  if (!imageUrl) return -1;
  return media.findIndex((m) => m.kind === 'image' && m.src === imageUrl);
}
