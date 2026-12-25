/** `(?<!cu)`: Cubot là hãng điện thoại Android, tên máy nằm trong User-Agent của khách thật. */
const DECLARED_BOT =
  /(?<!cu)bot|crawl|spider|slurp|headless|lighthouse|facebookexternalhit|meta-external|googleother|google-inspectiontool|mediapartners-google|google-read-aloud/i;

/**
 * Máy quét không xưng tên: đếm trên log 18-25/12/2026, đúng một bản Chrome ra từ 2022, 65 địa chỉ thuộc 2 dải /16, 54 phiên không có thao tác
 * nào. So cả chuỗi để không bỏ nhầm khách dùng Chrome 99 bản khác.
 */
const UNDECLARED_BOTS: ReadonlySet<string> = new Set([
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.51 Safari/537.36',
]);

/**
 * Máy quét có chạy JS (Baidu, Google...) gửi sự kiện web y như khách và từng chiếm khoảng chín phần mười số phiên. Chỉ dùng để loại chúng
 * khỏi số đo, không dùng để chặn truy cập: User-Agent giả được.
 */
export function isBotUserAgent(userAgent: string | undefined): boolean {
  return !!userAgent && (DECLARED_BOT.test(userAgent) || UNDECLARED_BOTS.has(userAgent));
}
