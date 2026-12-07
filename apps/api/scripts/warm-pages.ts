/**
 * Làm ấm trang web sau mỗi lần deploy (và trước 00:00 12/12): CHỈ gửi GET tới `/`, `/san-pham` và 20 trang sản phẩm bán chạy nhất (danh sách lấy từ API công khai,
 * không đăng nhập, không ghi gì), in TTFB từng trang. Chạy 2 lượt: lượt 1 làm ấm, lượt 2 là số đo; mọi trang lượt 2 phải dưới 300 ms.
 *
 *   pnpm --filter @tubutree/api exec tsx scripts/warm-pages.ts [--web=https://tubutree.com] [--api=https://api.tubutree.com/api] [--count=20] [--runs=2] [--max-ms=300] [--strict]
 *
 * Thoát 1 nếu có trang lỗi (không 2xx/3xx); thoát 3 nếu `--strict` và lượt cuối còn trang chậm hơn `--max-ms`.
 */
import { fetchBestSellerSlugs, formatRows, getOnly, isFailed, isSlow, pageUrls, parseWarmArgs, warmAll, type FetchLike } from '../src/modules/ops/warm-pages.core';

async function main(): Promise<void> {
  const args = parseWarmArgs(process.argv.slice(2));
  const fetchImpl = getOnly(fetch as unknown as FetchLike);
  const now = () => performance.now();
  const slugs = await fetchBestSellerSlugs(fetchImpl, args.api, args.count);
  const urls = pageUrls(args.web, slugs);
  console.log(`Làm ấm ${urls.length} trang trên ${args.web} (chỉ GET), ${args.runs} lượt\n`);
  let last = [] as Awaited<ReturnType<typeof warmAll>>;
  for (let run = 1; run <= args.runs; run += 1) {
    last = await warmAll(fetchImpl, urls, now);
    console.log(`--- Lượt ${run}/${args.runs}`);
    console.log(formatRows(last, args.maxMs));
    console.log('');
  }
  const failed = last.filter(isFailed);
  const slow = last.filter((r) => isSlow(r, args.maxMs));
  console.log(`Lượt cuối: ${last.length - failed.length}/${last.length} trang trả được, ${slow.length} trang chậm hơn ${args.maxMs} ms, ${failed.length} lỗi.`);
  if (failed.length > 0) process.exitCode = 1;
  else if (args.strict && slow.length > 0) process.exitCode = 3;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
