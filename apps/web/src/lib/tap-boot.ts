/** Phần tử khách vừa chạm mà trang chưa làm được ngay: CSS (`globals.css`) làm nó mờ nhịp nhàng. */
export const TAP_WAIT_ATTR = 'data-tap-wait';
/** Đặt lên <html> khi một lượt chuyển trang đang chờ: CSS vẽ thanh tiến độ ở mép trên. */
export const NAV_PENDING_ATTR = 'data-nav-pending';
/** Quá mức này mà trang chưa chạy được thì bỏ cú chạm: làm muộn hơn nữa là bất ngờ, không phải phản hồi. */
export const EARLY_TAP_KEEP_MS = 15_000;

/**
 * Script ở <head>, chạy trước React. Máy tầm trung mạng 4G nhìn thấy trang sau khoảng 1 giây nhưng nút chỉ sống sau 3 tới 4,5 giây; cú chạm rơi vào khoảng đó
 * bị nuốt, không dấu hiệu gì. Script này:
 *  - nút: giữ cú chạm CUỐI CÙNG, đánh dấu `data-tap-wait`, rồi bấm lại đúng một lần khi React đã gắn xong (`body[data-hydrated]`, và nút có props của React);
 *  - link: trình duyệt tự chuyển trang, chỉ bật thanh tiến độ;
 *  - form không khai `action`: chặn lần gửi của trình duyệt (nó đưa chữ khách vừa gõ, kể cả số điện thoại và mật khẩu, lên thanh địa chỉ) rồi gửi lại khi trang sống.
 * Nút `disabled` không phát click nên không bao giờ được giữ. Trang đã sống thì mọi nhánh thoát ngay ở dòng đầu.
 */
export function tapBootScript(): string {
  return (
    '(function(){try{var d=document,h=d.documentElement,W=' + JSON.stringify(TAP_WAIT_ATTR) + ',N=' + JSON.stringify(NAV_PENDING_ATTR) + ',held=null,timer=0;' +
    "function live(){return !!d.body&&d.body.dataset.hydrated==='true'}" +
    'function drop(){if(held)held.el.removeAttribute(W);held=null;clearInterval(timer);timer=0}' +
    "function wired(el){for(var k in el)if(k.indexOf('__reactProps$')===0)return true;return false}" +
    'function tick(){if(!held)return drop();' +
    `if(!held.el.isConnected||Date.now()-held.at>${EARLY_TAP_KEEP_MS})return drop();` +
    'if(!live()||!wired(held.el))return;var t=held;drop();setTimeout(function(){if(!t.el.isConnected)return;' +
    'if(t.form)t.el.requestSubmit?t.el.requestSubmit():0;else t.el.click()},50)}' +
    "function hold(el,form){drop();held={el:el,form:form,at:Date.now()};el.setAttribute(W,'');timer=setInterval(tick,60)}" +
    "d.addEventListener('click',function(e){if(live()||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;" +
    "var t=e.target,el=t&&t.closest?t.closest('a[href],button,[role=button],[role=tab]'):null;if(!el)return;" +
    "if(el.tagName==='A'){if(el.target&&el.target!=='_self'||el.hasAttribute('download')||el.origin!==location.origin||el.pathname+el.search===location.pathname+location.search)return;drop();" +
    "h.setAttribute(N,'');el.setAttribute(W,'');return}" +
    "if(el.disabled||el.getAttribute('aria-disabled')==='true'||(el.type==='submit'&&el.form))return;hold(el,false)},true);" +
    "d.addEventListener('submit',function(e){var f=e.target;if(live()||!f||f.hasAttribute('action'))return;e.preventDefault();hold(f,true)},true);" +
    // Quay lại trang bằng Back (bfcache): trang sống lại nguyên trạng, gồm cả thanh tiến độ bật lúc rời đi.
    "addEventListener('pageshow',function(e){if(!e.persisted)return;h.removeAttribute(N);var a=d.querySelectorAll('['+W+']');for(var i=0;i<a.length;i++)a[i].removeAttribute(W)})" +
    '}catch(e){}})()'
  );
}
