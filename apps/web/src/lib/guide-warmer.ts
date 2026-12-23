/** Hạn cache của trang Cẩm nang và trang chủ đề (`revalidate` của hai trang; Next bắt trang khai số thẳng nên spec đối chiếu). */
export const GUIDE_REVALIDATE_S = 300;
/** Nhịp gọi. Hạn cache + một nhịp phải dưới 600 giây: đó là lời hứa "tối đa 10 phút" với người đăng bài. */
export const WARM_EVERY_MS = 240_000;

const REQUEST_TIMEOUT_MS = 30_000;
const TOPICS_MAX = 50;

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

/** Gọi một lượt trang Cẩm nang, các trang chủ đề có link trên đó và sitemap. Không bao giờ ném. */
export async function warmGuidePages(base: string, get: Get = defaultGet): Promise<void> {
  const [guide] = await Promise.all([read(get, `${base}/cam-nang`), read(get, `${base}/sitemap.xml`)]);
  const topics = [...new Set([...guide.matchAll(/\/cam-nang\/chu-de\/([a-z0-9-]+)/g)].map((m) => m[1]!))].slice(0, TOPICS_MAX);
  for (const slug of topics) await read(get, `${base}/cam-nang/chu-de/${slug}`);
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
