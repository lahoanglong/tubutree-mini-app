import { variationLabel } from './variation-label';

/**
 * Các dòng món trên thẻ đơn gọn (danh sách Đơn hàng của Mini App và web, khối "Đơn của tôi" ở Cá nhân trên web): tên, dung tích hay phân loại, số
 * lượng; tối đa 2 món rồi "+n món". Mỗi món một dòng, tên dài thì cắt, nên phần khách cần để nhận ra đơn (dung tích, số lượng) tách khỏi tên.
 *
 * Phần lớn sản phẩm có một phân loại không tên và ghi dung tích ở cuối tên ("Bọt tắm gội cho bé Pineboo 500ml"): cắt đuôi tên là mất dung tích.
 */
const MAX_LINES = 2;
/** Phân loại dài hơn chỗ này thì xuống dòng riêng để không đẩy tên ra khỏi dòng ở khổ 360px. */
const NOTE_MAX = 18;

const HAS_SIZE = /\d\s*(?:ml|lít|lit|l|kg|gram|gr|g)(?!\p{L})/iu;

const SIZE_AT_END =
  /\s((?:\d+\s*x\s*)?\d+(?:[.,]\d+)?\s*(?:ml|lít|lit|l|kg|gram|gr|g)(?:\s*x\s*\d+(?:\s*(?:gói|chai|lọ|hộp|túi|lon))?)?)$/iu;

export interface OrderCardLine {
  /** Phần được cắt khi hết chỗ. */
  name: string;
  /** Phần không bao giờ cắt, đứng ngay sau tên; rỗng khi không có. */
  note: string;
  /** Phân loại dài, vẽ ở dòng riêng ngay dưới tên. */
  detail?: string;
  quantity: number;
}

function splitSize(text: string): [string, string] {
  const hit = SIZE_AT_END.exec(text);
  const head = hit ? text.slice(0, hit.index).replace(/[\s·–-]+$/u, '') : '';
  return hit && head ? [head, hit[1]!] : [text, ''];
}

function toLine(item: { productName: string; variationName?: string | null; quantity: number }): OrderCardLine {
  const product = item.productName.trim();
  const label = variationLabel(item.variationName);
  const { quantity } = item;
  if (!label || label === product) {
    const [name, note] = splitSize(product);
    return { name, note, quantity };
  }
  if (label.length > NOTE_MAX) return { name: product, note: '', detail: label, quantity };
  const [head, size] = splitSize(product);
  if (size && !HAS_SIZE.test(label)) return { name: head, note: `${size} · ${label}`, quantity };
  return { name: size.toLowerCase() === label.toLowerCase() ? head : product, note: `· ${label}`, quantity };
}

export function orderCardItems(items: readonly { productName: string; variationName?: string | null; quantity: number }[]): {
  lines: OrderCardLine[];
  more: string | null;
} {
  const rest = items.length - MAX_LINES;
  return { lines: items.slice(0, MAX_LINES).map(toLine), more: rest > 0 ? `+${rest} món` : null };
}
