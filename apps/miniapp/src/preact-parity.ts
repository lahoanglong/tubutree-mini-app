import { options, type VNode } from 'preact';

/**
 * Mini App chạy preact/compat thay React DOM (build-preact-alias.ts). Chỗ Preact khác React mà app dựa vào được vá ở đây; gọi một lần trước lượt render đầu.
 *
 * Ô nhập có kiểm soát (`value`/`checked` lấy từ state): sau mỗi sự kiện gõ/chọn, React đặt lại ô theo giá trị đã render (restoreControlledState), nên hàm xử lý
 * bỏ ký tự (vd `replace(/\D/g, '')`, cắt độ dài) mà state không đổi thì ô vẫn hiện giá trị cũ. Preact chỉ đặt giá trị khi render lại, và state không đổi thì
 * không render: ô giữ ký tự khách vừa gõ dù state không có. Bản vá nhớ giá trị đã render trên phần tử (móc `diffed`) và sau sự kiện, khi lượt render Preact
 * xếp trong hàm xử lý đã chạy (cả hai là microtask, của Preact xếp trước), trả ô về giá trị đó nếu lệch. Ô không có `value`/`checked` (không kiểm soát) không bị đụng.
 */
const VALUE = '__tubuValue';
const CHECKED = '__tubuChecked';

type Field = Element & { value?: string; checked?: boolean; [VALUE]?: string; [CHECKED]?: boolean };
/** `__e` là tên rút gọn của `_dom` (nút DOM của vnode) trong bản phát hành Preact 10; preact ghim đúng phiên bản trong package.json, preact-parity.spec canh. */
type DomVNode = VNode<Record<string, unknown>> & { __e?: Field | null };

const FIELD_TAGS = new Set(['input', 'textarea', 'select']);
let installed = false;

function remember(vnode: DomVNode) {
  const el = vnode.__e;
  if (typeof vnode.type !== 'string' || !FIELD_TAGS.has(vnode.type) || !el) return;
  const { value, checked } = vnode.props;
  if (value == null) delete el[VALUE];
  else el[VALUE] = String(value);
  if (checked == null) delete el[CHECKED];
  else el[CHECKED] = Boolean(checked);
}

function restore(el: Field) {
  const value = el[VALUE];
  if (value !== undefined && el.value !== value) el.value = value;
  const checked = el[CHECKED];
  if (checked !== undefined && el.checked !== checked) el.checked = checked;
}

function onFieldEvent(e: Event) {
  const el = e.target as Field | null;
  if (!el || (el[VALUE] === undefined && el[CHECKED] === undefined)) return;
  queueMicrotask(() => restore(el));
}

/**
 * `useEffect`: Preact chạy effect sau khung hình kế (rAF, chậm nhất 100 ms). React 18 cũng vậy, trừ một điều: trước khi xử lý một sự kiện rời rạc
 * (chạm, phím, gõ…) nó chạy nốt effect còn chờ, nên trình nghe gắn trong effect của lượt render vừa xong (vd Escape đóng tấm, bẫy Tab) đã có mặt
 * khi sự kiện kế tới. Ở đây giữ nhịp sau khung hình của Preact, và ở pha bắt (capture) của sự kiện rời rạc thì chạy luôn effect còn chờ.
 */
const DISCRETE_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'keydown', 'keyup', 'beforeinput', 'input', 'change', 'submit'];
const EFFECT_TIMEOUT_MS = 100;
let pendingEffects: (() => void) | null = null;
let effectsTicket = 0;

function runPendingEffects() {
  const flush = pendingEffects;
  pendingEffects = null;
  flush?.();
}

function scheduleEffects(flush: () => void) {
  pendingEffects = flush;
  const ticket = ++effectsTicket;
  const done = () => {
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    setTimeout(() => {
      if (ticket === effectsTicket) runPendingEffects();
    });
  };
  const timeout = setTimeout(done, EFFECT_TIMEOUT_MS);
  const raf = requestAnimationFrame(done);
}

/** `inert: ""` là cách viết cho React 18 (chưa biết `inert`, ghi nguyên chuỗi thành `inert=""`). Preact gán thuộc tính DOM `el.inert = ""` là false. */
function inertAsReact(vnode: VNode<Record<string, unknown>>) {
  if (typeof vnode.type === 'string' && vnode.props && vnode.props.inert === '') vnode.props.inert = true;
}

export function installPreactParity(doc: Document): void {
  if (installed) return;
  installed = true;
  const prevDiffed = options.diffed;
  options.diffed = (vnode) => {
    remember(vnode as DomVNode);
    prevDiffed?.(vnode);
  };
  const prevVnode = options.vnode;
  options.vnode = (vnode) => {
    inertAsReact(vnode as VNode<Record<string, unknown>>);
    prevVnode?.(vnode);
  };
  options.requestAnimationFrame = scheduleEffects;
  for (const type of DISCRETE_EVENTS) doc.addEventListener(type, runPendingEffects, { capture: true, passive: true });
  doc.addEventListener('input', onFieldEvent);
  doc.addEventListener('change', onFieldEvent);
}
