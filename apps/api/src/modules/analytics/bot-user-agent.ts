/** `(?<!cu)`: Cubot là hãng điện thoại Android, tên máy nằm trong User-Agent của khách thật. */
const DECLARED_BOT =
  /(?<!cu)bot|crawl|spider|slurp|headless|lighthouse|facebookexternalhit|meta-external|googleother|google-inspectiontool|mediapartners-google|google-read-aloud/i;

/**
 * Máy quét không xưng tên, so cả chuỗi để không bỏ nhầm khách dùng bản khác:
 * - Chrome 99: đếm trên log 18-25/12/2026, đúng một bản Chrome ra từ 2022, 65 địa chỉ thuộc 2 dải /16, 54 phiên không có thao tác nào.
 * - Chrome 146 trên Windows: đếm 11-25/12/2026, 43 phiên từ 28 dải /16, phiên nào cũng tải trang ở một địa chỉ rồi gửi sự kiện từ địa chỉ khác,
 *   0 thao tác. Chrome giấu số bản nhỏ nên khách thật còn ở bản 146 cũng ra đúng chuỗi này và không được đếm; 14 ngày đó không có ai.
 */
const UNDECLARED_BOTS: ReadonlySet<string> = new Set([
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.51 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
]);

/**
 * Máy quét có chạy JS (Baidu, Google...) gửi sự kiện web y như khách và từng chiếm khoảng chín phần mười số phiên. Chỉ dùng để loại chúng
 * khỏi số đo, không dùng để chặn truy cập: User-Agent giả được. `signedIn`: khách đã đăng nhập chỉ xét tên tự xưng, vì nhiệm vụ "Xem 3 sản phẩm"
 * của vòng quay và nhiệm vụ ngày đếm `product_viewed` theo tài khoản; khách thật trùng chuỗi mà bị bỏ là mất lượt.
 */
export function isBotUserAgent(userAgent: string | undefined, signedIn = false): boolean {
  return !!userAgent && (DECLARED_BOT.test(userAgent) || (!signedIn && UNDECLARED_BOTS.has(userAgent)));
}
