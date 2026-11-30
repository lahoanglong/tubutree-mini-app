const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

/**
 * Mã video YouTube (11 ký tự) của một link YouTube, hoặc null. Nhận các dạng chủ hay dán: `youtube.com/watch?v=`, `youtu.be/`, `youtube.com/shorts/`,
 * `/live/`, `/embed/` (cả `youtube-nocookie.com`). Link kênh, danh sách phát hay trang khác không phải một video nên trả null.
 */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  let id: string | null | undefined = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') id = parts[0];
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed') id = parts[1];
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

/** Link nhúng của YouTube ở chế độ không cookie (`youtube-nocookie.com`), tự phát vì chỉ dựng sau khi khách bấm, phát ngay trong trang trên iOS. */
export function youtubeEmbedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
}

/** Dạng lưu chuẩn của một video YouTube trong `Product.videos`: admin dán dạng nào cũng lưu về một dạng, nên bỏ trùng và so sánh được. */
export function youtubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}
