/** Id ô tìm ở thanh đầu: `SiteSearch` và script dưới cùng dùng. Tệp này không import gì để ô tìm không kéo route-map vào chunk chung. */
export const SITE_SEARCH_INPUT_ID = 'site-search-q';

/**
 * Script chạy ở cuối <body>, trước khi React hydrate: điền `?q=` vào ô tìm thanh đầu. HTML máy chủ để ô trống (trang tĩnh không biết URL);
 * chờ hydrate mới điền thì khách máy chậm gõ thêm vào ô trống sẽ mất từ khoá cũ. Không đè chữ khách đã gõ; React giữ giá trị này khi hydrate.
 */
export function searchQueryBootScript(): string {
  return (
    `(function(){try{var i=document.getElementById(${JSON.stringify(SITE_SEARCH_INPUT_ID)}),` +
    "q=new URLSearchParams(location.search).get('q');if(i&&q&&!i.value)i.value=q}catch(e){}})()"
  );
}
