/** Một dòng giải thích vì sao khách vừa bị đưa đi nơi khác; khung hiện (`RouteNotice`) sống ở gốc nên còn nguyên qua lần chuyển trang. */
type Listener = (text: string) => void;
let listener: Listener | null = null;
let waiting: string | null = null;

export function setRouteNotice(text: string): void {
  if (listener) listener(text);
  else waiting = text;
}

export function listenRouteNotice(next: Listener): () => void {
  listener = next;
  if (waiting) {
    next(waiting);
    waiting = null;
  }
  return () => {
    if (listener === next) listener = null;
  };
}
