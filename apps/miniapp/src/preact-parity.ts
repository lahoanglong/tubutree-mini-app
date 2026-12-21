import { options, type VNode } from 'preact';

/**
 * Mini App chạy preact/compat thay React DOM (build-preact-alias.ts). Chỗ Preact khác React mà app dựa vào được vá ở đây; gọi một lần trước lượt render đầu.
 *
 * Ô nhập có kiểm soát (`value`/`checked` lấy từ state): sau mỗi sự kiện gõ/chọn, React đặt lại ô theo giá trị đã render (restoreControlledState), nên hàm xử lý
 * bỏ ký tự (vd `replace(/\D/g, '')`, cắt độ dài) mà state không đổi thì ô vẫn hiện giá trị cũ. Preact chỉ đặt giá trị khi render lại, và state không đổi thì
 * không render: ô giữ ký tự khách vừa gõ dù state không có. Bản vá nhớ giá trị đã render trên phần tử (móc `diffed`) và sau sự kiện, khi lượt render Preact
 * xếp trong hàm xử lý đã chạy (cả hai là microtask, của Preact xếp trước), trả ô về giá trị đó nếu lệch. Lịch trả về được đặt ngay trong hàm `onChange`
 * (gói lại ở móc `vnode`), nên hàm xử lý gọi `stopPropagation` vẫn được trả về; trình nghe trên document lo các ô có kiểm soát không có hàm xử lý.
 * Ô không có `value`/`checked`, hoặc `value={undefined}` kèm `defaultValue` (React coi là không kiểm soát), không bị đụng.
 *
 * `onChange` của ô chữ/ngày/giờ: preact/compat chỉ nghe `input`, React nghe cả `input` lẫn `change` và chỉ gọi khi giá trị khác lần trước. WebView có
 * ô ngày/giờ chỉ phát `change` khi chọn xong, nên ở đây gắn thêm trình nghe `change` gọi cùng hàm, bỏ qua khi giá trị không đổi so với lần gọi trước hoặc
 * so với giá trị vừa render.
 */
const VALUE = '__tubuValue';
const CHECKED = '__tubuChecked';
const SEEN = '__tubuSeen';
const ON_CHANGE = '__tubuOnChange';
const CHANGE_BOUND = '__tubuChangeBound';
const FOCUSED = '__tubuFocused';
const WRAPPED = '__tubuWrapped';

type Handler = ((this: unknown, e: Event) => unknown) & { [WRAPPED]?: true };
type Field = Element & {
  value?: string;
  checked?: boolean;
  focus?: () => void;
  [VALUE]?: string;
  [CHECKED]?: boolean;
  [SEEN]?: string;
  [ON_CHANGE]?: Handler;
  [CHANGE_BOUND]?: true;
  [FOCUSED]?: true;
};
type Props = Record<string, unknown>;
/** `__e` là tên rút gọn của `_dom` (nút DOM của vnode) trong bản phát hành Preact 10; preact ghim đúng phiên bản trong package.json, preact-parity.spec canh. */
type DomVNode = VNode<Props> & { __e?: Field | null };

const FIELD_TAGS = new Set(['input', 'textarea', 'select']);
/** Cùng điều kiện preact/compat dùng để giữ `onChange` là `change` (file, checkbox, radio); các loại ô khác compat đổi sang `input`. */
const KEEPS_CHANGE_EVENT = /fil|che|rad/;
/** Props (sau khi compat chuẩn hoá) của ô `value={undefined}` kèm `defaultValue`: compat chuyển `defaultValue` thành `value`, nhưng React coi ô này là không kiểm soát. */
const DEFAULT_ONLY = new WeakSet<object>();
let installed = false;

function isTextLike(type: unknown, props: Props): boolean {
  return type === 'textarea' || (type === 'input' && !KEEPS_CHANGE_EVENT.test(String(props.type ?? '')));
}

function restore(el: Field) {
  const value = el[VALUE];
  if (value !== undefined && el.value !== value) el.value = value;
  if (value !== undefined && SEEN in el) el[SEEN] = el.value;
  const checked = el[CHECKED];
  if (checked !== undefined && el.checked !== checked) el.checked = checked;
}

function scheduleRestore(el: Field) {
  if (el[VALUE] !== undefined || el[CHECKED] !== undefined) queueMicrotask(() => restore(el));
}

function wrapOnChange(props: Props, textLike: boolean) {
  const handler = props.onChange as Handler;
  const wrapped: Handler = function (this: unknown, e: Event) {
    const el = e.currentTarget as Field;
    if (textLike) {
      if (e.type === 'change' && el.value === el[SEEN]) return undefined;
      el[SEEN] = el.value;
    }
    try {
      return handler.call(this, e);
    } finally {
      scheduleRestore(el);
    }
  };
  wrapped[WRAPPED] = true;
  props.onChange = wrapped;
}

/** Trước bước chuẩn hoá của compat: còn thấy props gốc (`onChange`, `inert`, `defaultValue`). Trả về true khi ô là `value={undefined}` kèm `defaultValue`. */
function beforeCompat(vnode: VNode<Props>): boolean {
  const { type, props } = vnode;
  if (typeof type !== 'string' || !props) return false;
  if (props.inert === '') props.inert = true;
  if (!FIELD_TAGS.has(type)) return false;
  if (typeof props.onChange === 'function' && !(props.onChange as Handler)[WRAPPED]) wrapOnChange(props, isTextLike(type, props));
  return 'value' in props && props.value == null && props.defaultValue != null;
}

function onNativeChange(this: Field, e: Event) {
  const handler = this[ON_CHANGE];
  if (handler) handler.call(undefined, options.event ? (options.event(e as never) as Event) : e);
}

function afterDiff(vnode: DomVNode) {
  const el = vnode.__e;
  const { type, props } = vnode;
  if (typeof type !== 'string' || !el || !props) return;
  if (props.autoFocus && !el[FOCUSED]) {
    el[FOCUSED] = true;
    queueMicrotask(() => el.isConnected && el.focus?.());
  }
  if (!FIELD_TAGS.has(type)) return;
  const value = DEFAULT_ONLY.has(props) ? null : props.value;
  if (value == null) delete el[VALUE];
  else el[VALUE] = String(value);
  const { checked } = props;
  if (checked == null) delete el[CHECKED];
  else el[CHECKED] = Boolean(checked);
  if (!isTextLike(type, props)) return;
  const handler = [props.oninput, props.oninputCapture].find((h) => typeof h === 'function' && (h as Handler)[WRAPPED]) as Handler | undefined;
  if (!handler) {
    delete el[ON_CHANGE];
    delete el[SEEN];
    return;
  }
  el[ON_CHANGE] = handler;
  el[SEEN] = el.value;
  if (!el[CHANGE_BOUND]) {
    el[CHANGE_BOUND] = true;
    el.addEventListener('change', onNativeChange);
  }
}

function onFieldEvent(e: Event) {
  const el = e.target as Field | null;
  if (el) scheduleRestore(el);
}

/**
 * `useEffect`: Preact chạy effect sau khung hình kế (rAF, chậm nhất 35 ms). React 18 khác hai chỗ: lượt render do sự kiện rời rạc (chạm, phím, gõ…) gây ra
 * thì effect chạy ngay sau lượt render đó, trước khi trình duyệt vẽ; và trước khi xử lý một sự kiện rời rạc nó chạy nốt effect còn chờ, nên trình nghe gắn
 * trong effect (vd Escape đóng tấm, bẫy Tab) đã có mặt khi sự kiện kế tới. Ở đây: pha bắt (capture) của sự kiện rời rạc chạy effect còn chờ và đánh dấu tác vụ
 * hiện tại là rời rạc; effect xếp trong tác vụ đó chạy ở microtask ngay sau lượt render. Ngoài ra giữ nhịp sau khung hình của Preact.
 */
const DISCRETE_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'keydown', 'keyup', 'beforeinput', 'input', 'change', 'submit'];
const EFFECT_TIMEOUT_MS = 35;
/** Effect đặt state mỗi lần chạy sẽ nối microtask không dứt và trình duyệt không vẽ được; quá số lượt này trong một tác vụ thì về nhịp khung hình. 50 như giới hạn lượt cập nhật lồng nhau của React. */
const DISCRETE_FLUSH_LIMIT = 50;
let pendingEffects: (() => void) | null = null;
let effectsTicket = 0;
let inDiscreteTask = false;
let discreteFlushes = 0;

function runPendingEffects() {
  const flush = pendingEffects;
  pendingEffects = null;
  flush?.();
}

function onDiscreteEvent() {
  runPendingEffects();
  if (inDiscreteTask) return;
  inDiscreteTask = true;
  setTimeout(() => {
    inDiscreteTask = false;
    discreteFlushes = 0;
  });
}

function scheduleEffects(flush: () => void) {
  pendingEffects = flush;
  const ticket = ++effectsTicket;
  const runIfCurrent = () => {
    if (ticket === effectsTicket) runPendingEffects();
  };
  if (inDiscreteTask && discreteFlushes < DISCRETE_FLUSH_LIMIT) {
    discreteFlushes += 1;
    queueMicrotask(runIfCurrent);
    return;
  }
  const done = () => {
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    setTimeout(runIfCurrent);
  };
  const timeout = setTimeout(done, EFFECT_TIMEOUT_MS);
  const raf = requestAnimationFrame(done);
}

export function installPreactParity(doc: Document): void {
  if (installed) return;
  installed = true;
  const prevDiffed = options.diffed;
  options.diffed = (vnode) => {
    afterDiff(vnode as DomVNode);
    prevDiffed?.(vnode);
  };
  const prevVnode = options.vnode;
  options.vnode = (vnode) => {
    const defaultOnly = beforeCompat(vnode as VNode<Props>);
    prevVnode?.(vnode);
    if (defaultOnly && vnode.props) DEFAULT_ONLY.add(vnode.props);
  };
  options.requestAnimationFrame = scheduleEffects;
  for (const type of DISCRETE_EVENTS) doc.addEventListener(type, onDiscreteEvent, { capture: true, passive: true });
  doc.addEventListener('input', onFieldEvent);
  doc.addEventListener('change', onFieldEvent);
}
