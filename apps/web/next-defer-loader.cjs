/**
 * Webpack loader cho gói trình duyệt: sửa lời gọi `useDeferredValue(cuối, đầu)` trong bộ định tuyến của Next 15.5.28.
 *
 * Không có bản tải trước thì Next truyền `đầu` chính là `cuối`. React vẫn hẹn thêm một lượt vẽ trì hoãn dù hai giá trị giống nhau. Lúc hydrate mà thân trang còn đợi
 * tệp mã (không có Suspense bọc ngoài), lượt trì hoãn cũng phải đợi, lại hẹn lượt khác: khung trang bị dựng lại hàng nghìn lần tới khi mã về, máy khách bận suốt
 * thời gian đó ở mọi trang. Trùng nhau thì không truyền `đầu`: React vẽ thẳng `cuối`, kết quả hiện ra như cũ.
 *
 * Không bọc nội dung trang bằng Suspense để chữa: HTML lớn trong Suspense có thể bị React đưa ra sau thân trang, và 404 đổi thành 200 ở route động.
 */
const CALL = /(useDeferredValue\)?\()(cacheNode\.rsc|head), resolvedPrefetchRsc\)/g;

function deferOnlyWhenDifferent(source, file) {
  let count = 0;
  const out = source.replace(CALL, (_, call, value) => {
    count += 1;
    return `${call}${value}, resolvedPrefetchRsc === ${value} ? undefined : resolvedPrefetchRsc)`;
  });
  if (count !== 1) throw new Error(`next-defer-loader: ${file} có ${count} lời gọi useDeferredValue cần sửa, chờ đúng 1. Next đã đổi mã: chạy src/next-defer-loader.spec.ts để biết còn cần loader không.`);
  return out;
}

module.exports = function nextDeferLoader(source) {
  return deferOnlyWhenDifferent(source, this.resourcePath);
};
module.exports.deferOnlyWhenDifferent = deferOnlyWhenDifferent;
module.exports.ROUTER_FILES = /[\\/]next[\\/]dist[\\/](?:esm[\\/])?client[\\/]components[\\/](?:layout-router|app-router)\.js$/;
