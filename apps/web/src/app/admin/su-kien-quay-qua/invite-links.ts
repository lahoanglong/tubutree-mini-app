/**
 * Link mời vào trang quay theo kênh (bản nháp nội dung 20/12, phần 2): kênh Zalo mở thẳng trang quay trong Mini App, kênh khác mở web.
 * `src` theo khuôn [a-z0-9_-] mà web và Mini App đọc để bàn quản trị đếm theo nguồn.
 */
const CAMPAIGN = 'xmas-wheel-2026';

const CHANNELS = [
  { label: 'Tin Zalo bạn bè', src: 'zalo-ban-be', utmSource: 'zalo', medium: 'tin-nhan', mini: true },
  { label: 'Nhật ký / Story Zalo', src: 'zalo-nhat-ky', utmSource: 'zalo', medium: 'nhat-ky', mini: true },
  { label: 'Email', src: 'email', utmSource: 'email', medium: 'email', mini: false },
  { label: 'Facebook cá nhân', src: 'fb-ca-nhan', utmSource: 'facebook', medium: 'social', mini: false },
  { label: 'Facebook Page', src: 'fb-page', utmSource: 'facebook', medium: 'social', mini: false },
  { label: 'Quảng cáo Page', src: 'fb-ads', utmSource: 'facebook', medium: 'paid', mini: false },
] as const;

/** Mã QR in ấn: `src=qr-<nơi>`; nơi chỉ giữ [a-z0-9-] (bỏ dấu), tối đa 40 ký tự để vừa khuôn `src` của máy chủ. */
export function qrInviteLink(place: string, base: { web: string; mini: string; useMini: boolean }): { place: string; src: string; url: string } | null {
  const slug = place
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    // 37 + "qr-" = 40: khuôn nguồn của trang quay (TOKEN ở app-core) nhận tối đa 40 ký tự, dài hơn thì mất tên nơi.
    .slice(0, 37)
    .replace(/-+$/, '');
  if (!slug) return null;
  const root = (base.useMini ? base.mini : base.web).replace(/\/$/, '');
  const src = `qr-${slug}`;
  const q = new URLSearchParams({ src, utm_source: 'qr', utm_medium: 'print', utm_campaign: CAMPAIGN });
  return { place: slug, src, url: `${root}/quay-qua?${q.toString()}` };
}

export function wheelInviteLinks(base: { web: string; mini: string }): { label: string; src: string; url: string }[] {
  return CHANNELS.map((c) => {
    const root = (c.mini ? base.mini : base.web).replace(/\/$/, '');
    const q = new URLSearchParams({ src: c.src, utm_source: c.utmSource, utm_medium: c.medium, utm_campaign: CAMPAIGN });
    return { label: c.label, src: c.src, url: `${root}/quay-qua?${q.toString()}` };
  });
}
