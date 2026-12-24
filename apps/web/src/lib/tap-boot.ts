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
 *
 * React đã nhận cú chạm hay chưa: chạm vào chỗ đang hydrate thì React hydrate ngay rồi chạy handler trong chính cú chạm đó, nên bấm lại là làm hai lần. Chỗ chưa hydrate
 * được (khối Suspense còn chờ mã) thì React chặn sự kiện ở gốc và bỏ hẳn. Vậy sự kiện TỚI ĐƯỢC nút (listener capture trên chính nút) và nút có props của React nghĩa là
 * đã làm; chỉ nhìn props thì không đủ, vì lượt hydrate dở cũng gắn props. Lần bấm lại cũng qua phép thử đó: chưa tới được nút thì giữ tiếp.
 * Khung trang đã sống thì chỉ giữ cú chạm bị React chặn; trang quản trị thì không, vì có chỗ cố ý chặn click ở pha capture.
 */
export function tapBootScript(): string {
  return (
    '(function(){try{var d=document,h=d.documentElement,W=' + JSON.stringify(TAP_WAIT_ATTR) + ',N=' + JSON.stringify(NAV_PENDING_ATTR) + ',held=null,timer=0,self=0;' +
    "function live(){return !!d.body&&d.body.dataset.hydrated==='true'}" +
    'function drop(){if(held)held.el.removeAttribute(W);held=null;clearInterval(timer);timer=0}' +
    "function wired(el){for(var k in el)if(k.indexOf('__reactProps$')===0)return true;return false}" +
    'function reach(el,type,fn){el.addEventListener(type,fn,{capture:true,once:true});return function(){el.removeEventListener(type,fn,true)}}' +
    'function done(el){return function(){if(held&&held.el===el&&wired(el))drop()}}' +
    'function tick(){if(!held)return drop();var t=held,el=t.el;' +
    `if(!el.isConnected||Date.now()-t.at>${EARLY_TAP_KEEP_MS})return drop();` +
    'if(!live()||!wired(el))return;if(!t.ready){t.ready=1;return}' +
    // Form thiếu ô thì trình duyệt không phát submit: gửi lại một lần rồi thôi, không lặp lời nhắc của trình duyệt.
    "var ok=t.form,off=reach(el,t.form?'submit':'click',function(){ok=true});held=null;el.removeAttribute(W);self=1;" +
    'try{if(!t.form)el.click();else if(el.requestSubmit)el.requestSubmit()}finally{self=0;off()}' +
    "if(ok)drop();else{held=t;el.setAttribute(W,'')}}" +
    "function hold(el,form){drop();held={el:el,form:form,at:Date.now()};el.setAttribute(W,'');timer=setInterval(tick,60)}" +
    "d.addEventListener('click',function(e){if(self||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;" +
    "var t=e.target,el=t&&t.closest?t.closest('a[href],button,[role=button],[role=tab]'):null;if(!el)return;var on=live();drop();" +
    "if(el.tagName==='A'){if(on||el.target&&el.target!=='_self'||el.hasAttribute('download')||el.origin!==location.origin||el.pathname+el.search===location.pathname+location.search)return;" +
    "h.setAttribute(N,'');el.setAttribute(W,'');reach(el,'click',function(){if(wired(el)){h.removeAttribute(N);el.removeAttribute(W)}});return}" +
    "if(el.disabled||el.getAttribute('aria-disabled')==='true'||(el.type==='submit'&&el.form))return;" +
    'if(!on){hold(el,false);reach(el,' + "'click',done(el));return}" +
    "if(location.pathname.indexOf('/admin')===0)return;" +
    "var ok=0,off=reach(el,'click',function(){ok=1});setTimeout(function(){off();if(!ok&&!held)hold(el,false)},0)},true);" +
    "d.addEventListener('submit',function(e){var f=e.target;if(self||!f||f.hasAttribute('action')||live()&&wired(f))return;" +
    "e.preventDefault();hold(f,true);reach(f,'submit',done(f))},true);" +
    // Quay lại trang bằng Back (bfcache): trang sống lại nguyên trạng, gồm cả thanh tiến độ bật lúc rời đi.
    "addEventListener('pageshow',function(e){if(!e.persisted)return;h.removeAttribute(N);var a=d.querySelectorAll('['+W+']');for(var i=0;i<a.length;i++)a[i].removeAttribute(W)})" +
    '}catch(e){}})()'
  );
}
