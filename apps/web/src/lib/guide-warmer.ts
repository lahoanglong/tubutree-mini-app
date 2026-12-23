/** Hạn cache của trang Cẩm nang và trang chủ đề (`revalidate` của hai trang; Next bắt trang khai số thẳng nên spec đối chiếu). */
export const GUIDE_REVALIDATE_S = 300;
/** Nhịp gọi. Hạn cache + một nhịp phải dưới 600 giây: đó là lời hứa "tối đa 10 phút" với người đăng bài. */
export const WARM_EVERY_MS = 240_000;

const REQUEST_TIMEOUT_MS = 30_000;
const LINKS_MAX = 50;
/** Đủ cho Next dựng xong trang Cẩm nang ở nền. */
const SETTLE_MS = 5_000;

type Get = (url: string) => Promise<Response>;

const defaultGet: Get = (url) => fetch(url, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

const read = async (get: Get, url: string): Promise<string> => {
  try {
    return await (await get(url)).text();
  } catch {
    // Chỉ là làm ấm: web hay API đang khởi động lại thì nhịp sau gọi tiếp, trang cũ vẫn được phục vụ.
    return '';
  }
};

/**
 * Gọi một lượt trang Cẩm nang, sitemap, rồi các trang chủ đề và trang bài có link trên trang Cẩm nang. Không bao giờ ném.
 * Lần đọc đầu nhận bản cũ và làm Next dựng bản mới ở nền; đọc lại sau `settleMs` mới thấy link của bài vừa tới giờ, nên trang của nó được làm mới ngay trong nhịp
 * này. Cần cả trang bài vì bài từng gỡ rồi hẹn lại còn bản 404 cũ trên đĩa (`isr-cache-handler.mjs`).
 */
export async function warmGuidePages(base: string, get: Get = defaultGet, settleMs = SETTLE_MS): Promise<void> {
  await Promise.all([read(get, `${base}/cam-nang`), read(get, `${base}/sitemap.xml`)]);
  await new Promise((r) => setTimeout(r, settleMs));
  const guide = await read(get, `${base}/cam-nang`);
  const links = [...new Set([...guide.matchAll(/href="(\/cam-nang\/(?:chu-de\/)?[a-z0-9-]+)(?=["?#])/g)].map((m) => m[1]!))];
  for (const path of links.filter((p) => p !== '/cam-nang/video').slice(0, LINKS_MAX)) await read(get, `${base}${path}`);
}

/**
 * Bài hẹn giờ tự hiện nhờ câu truy vấn, không có sự kiện nào để xoá cache trang. ISR lại chỉ dựng bản mới SAU một lượt vào: đêm vắng khách thì người đầu tiên
 * (hoặc Googlebot) vẫn thấy bản cũ dù đã quá hạn. Máy chủ web tự vào các trang này đều đặn để bản lưu không bao giờ cũ hơn 10 phút.
 * Trả hàm dừng.
 */
export function startGuideWarmer(base: string, get: Get = defaultGet): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void warmGuidePages(base, get).finally(() => {
      running = false;
    });
  }, WARM_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
