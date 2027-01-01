'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEALER_PRICE_LOADING } from '@tubutree/app-core/client-copy';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, ClipboardList, Copy, Download, MoreHorizontal, RotateCcw,Save, Search, X } from 'lucide-react';
import { useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteTemplate, placeDealerOrder, saveTemplate, type DealerOrderRules, type PricelistRow } from '@tubutree/app-core/api/dealer';
import type { InvoiceRequest } from '@tubutree/app-core/api/checkout';
import {
  dealerInvoiceProfileQuery,
  dealerLastMonthReorderQuery,
  dealerPricelistQuery,
  dealerTemplatesQuery,
  dealerTierProgressQuery,
} from '@tubutree/app-core/queries/dealer';
import {
  DEALER_MAX_QTY,
  dealerBrands,
  dealerPricelistCsv,
  dealerPricelistFileName,
  dealerQuoteText,
  filterDealerPricelist,
  formatTierPct,
  preorderQty,
  realDiscountPct,
} from '@tubutree/app-core/dealer-pricing';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { usePublicConfig } from '@/lib/use-public-config';
import { copyText } from '@/lib/copy-text';
import { ThumbLine } from '@/components/mini/product-thumb';
import { coreHttp } from '@/lib/core-http';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { vnDateKey } from '@/lib/week';
import { newIdempotencyKey } from '@/lib/idempotency-key';
import { settleWithin } from '@/lib/settle-within';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { bankPaymentHref } from '@/lib/order-view';
import { useDebounced } from '@/lib/use-debounced';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { ui } from '@/lib/guest-ui';
import { skin } from '@/components/pro-shared/mini-skin';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { Chip } from '@/components/mini/chip';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/error-state';
import { QuantitySelector } from '@/components/ui/quantity-selector';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { errText } from './dealer-shell';
import {
  DEALER_ORDER_PLACED_KEYS,
  DEALER_ORDER_REFRESH_KEYS,
  applyReorderRequest,
  downloadCsv,
  lastMonthReorderLabel,
  type ReorderRequest,
} from './dealer-order-tools';
import { LastMonthReorderSheet } from './last-month-reorder-sheet';
import { basketMargin, basketTierLine, marginLine, overLimitText } from './dealer-tier-tools';
import { DealerInvoiceSheet } from './dealer-invoice-sheet';
import { CheckMark, miniCheckbox, miniCheckboxWrap } from '@/components/order-mobile/mobile-ui';

const OUT_OF_STOCK_PREORDER = 'Hết hàng — được đặt trước';
const preorderLine = (n: number) => `Đặt trước ${n}, giao khi hàng về`;
const preorderNote = (lines: number) =>
  `${lines} mặt hàng đặt vượt tồn: cả đơn sẽ giao khi đủ hàng, giữ giá hôm nay. Đơn trả trước vẫn thanh toán đủ ngay.`;

const IN_STOCK_ONLY = 'Còn hàng sẵn';
const ALL_BRANDS = 'Mọi thương hiệu';
const itemCount = (n: number) => `${n} mặt hàng`;
const quoteCopied = (n: number) => `Đã chép báo giá ${n} mặt hàng, dán vào Zalo hoặc tin nhắn để gửi.`;
const QUOTE_COPY_FAIL = 'Chưa chép được báo giá, hãy thử lại hoặc tải tệp Excel.';
const MORE = 'Thêm';
const MORE_ROW = 'flex min-h-12 w-full items-center gap-2.5 border-b border-stone-200 text-left text-sm font-semibold text-stone-900';

type Notice = { text: string; error: boolean };
type OrderLine = { variationId: string; quantity: number };
const DEL_TEMPLATE_KEY = ['dealer-del-template'] as const;
// Giới hạn của SaveTemplateDto.name (apps/api/src/modules/dealer/dealer.controller.ts:34): ô chặn gõ quá để không tới 400 nhập liệu của DTO.
const TEMPLATE_NAME_MAX = 120;
// Viên của hàng nút đặt nhanh (đặt lại đơn tháng trước, mẫu đơn): viền và chữ màu mực đại lý ở khổ điện thoại.
const PILL = 'flex flex-none items-center rounded-full border border-stone-900 bg-stone-0 max-md:border-[color:var(--color-dealer-ink)]';
const PILL_BUTTON = 'flex min-h-11 items-center gap-1.5 text-xs font-semibold text-stone-900 max-md:text-[var(--color-dealer-ink)]';
const INVOICE_MISSED = 'Đơn chưa kèm yêu cầu hoá đơn VAT (đã tạo ở lần đặt trước), bạn gửi yêu cầu ở tab Đơn hàng.';
const invoiceOf = (p: InvoiceRequest): InvoiceRequest => ({ taxCode: p.taxCode, companyName: p.companyName, address: p.address, email: p.email });

function PriceRow({ row, qty, onQty, hasSibling }: { row: PricelistRow; qty: number; onQty: (n: number) => void; hasSibling: boolean }) {
  const preorder = preorderQty(qty, row.stock);
  const discountPct = realDiscountPct(row.retailPrice, row.dealerPrice);
  const variation = variationLabel(row.variation);
  return (
    <li className="flex items-start gap-3 border-b border-stone-200 p-3">
      <ThumbLine src={row.thumbnail} className="min-w-0 flex-1">
        <div className="line-clamp-2 text-sm font-semibold text-stone-900">{row.product}</div>
        {/* Phân loại đậm đứng đầu dòng phụ: hai phân loại của cùng một món không trông giống nhau. */}
        <div className="text-xs text-stone-600">
          {variation && (
            <>
              <span className="font-[700] text-stone-900">{variation}</span> ·{' '}
            </>
          )}
          {/* Phân loại không tên mà món có nhiều dòng: chỉ còn SKU để phân biệt. */}
          {!variation && hasSibling && `${row.sku} · `}
          {row.stock > 0 ? `tồn ${row.stock}` : OUT_OF_STOCK_PREORDER}
        </div>
        <div data-testid="dealer-row-foot" className="mt-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            <span className="text-sm font-bold tabular-nums text-stone-900 max-md:text-[var(--color-dealer-ink)]">{formatVnd(row.dealerPrice)}</span>
            <span className="text-xs tabular-nums text-stone-600 line-through">{formatVnd(row.retailPrice)}</span>
            {discountPct > 0 && <span className="text-xs font-semibold text-forest-700 max-md:font-normal max-md:text-[var(--color-text-brand)]">-{formatTierPct(discountPct)}</span>}
          </div>
          <div className="flex-none">
            <QuantitySelector itemLabel={joinVariationLine(row.product, variation, ' ')} value={qty} min={0} max={DEALER_MAX_QTY} size="md" onChange={onQty} />
          </div>
        </div>
        {preorder > 0 && (
          <div className="mt-1">
            <Badge tone="warning" size="sm">
              {preorderLine(preorder)}
            </Badge>
          </div>
        )}
      </ThumbLine>
    </li>
  );
}

/**
 * Bảng giá đại lý + đặt nhanh: số lượng theo biến thể, đặt trước khi vượt tồn, mẫu đơn, dán đơn từ bảng tính. `reorder` (từ "Đặt lại đơn sỉ" ở tab
 * Đơn hàng) được nạp một lần khi bảng giá có dữ liệu, rồi `onReorderApplied` báo cho hub xoá.
 */
export function PriceTab({
  creditLimit,
  debt,
  rules,
  reorder,
  onReorderApplied,
}: {
  creditLimit: number;
  debt: number;
  rules?: DealerOrderRules;
  reorder?: ReorderRequest | null;
  onReorderApplied?: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const priceQ = useQuery(dealerPricelistQuery(coreHttp));
  const templatesQ = useQuery(dealerTemplatesQuery(coreHttp));
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search, 250);
  const [brand, setBrand] = useState<string | null>(null);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteResult, setPasteResult] = useState<{ matched: number; unmatched: string[] } | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [wantInvoice, setWantInvoice] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const cart = useMemo(() => Object.entries(qty).filter(([, n]) => n > 0), [qty]);
  const tierQ = useQuery(dealerTierProgressQuery(coreHttp));
  // Thông tin hoá đơn chỉ cần khi đã có hàng trong đơn (ô "Xuất hoá đơn VAT" nằm ở thanh đặt hàng).
  const invoiceQ = useQuery({ ...dealerInvoiceProfileQuery(coreHttp), enabled: cart.length > 0 });
  const savedInvoice = invoiceQ.data?.saved ? invoiceQ.data : null;
  // Bật ô khi đã lưu thông tin: một chạm. Chưa lưu: mở sheet điền sẵn từ hồ sơ đại lý, lưu xong mới bật.
  const toggleInvoice = (on: boolean) => {
    if (!on) setWantInvoice(false);
    else if (savedInvoice) setWantInvoice(true);
    else setInvoiceOpen(true);
  };
  const noticeRef = useRef<HTMLDivElement>(null);

  // Phân loại không còn trong bảng giá sỉ (ngừng bán, đổi bậc) bị bỏ và nêu tên trong lời báo; không nạp gì thì giữ giỏ như cũ.
  // Đổi tab giữ vị trí cuộn (`scroll: false`): bấm từ đơn thứ tám thì lời báo ở đầu tab nằm ngoài màn hình, nên cuộn nó vào giữa.
  const loadReorder = useCallback((r: ReorderRequest, pricelist: readonly PricelistRow[]) => {
    const res = applyReorderRequest(r, pricelist);
    if (res.added > 0) setQty(res.qty);
    setNotice(res.notice);
    noticeRef.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  useEffect(() => {
    if (!reorder || !priceQ.data) return;
    loadReorder(reorder, priceQ.data);
    onReorderApplied?.();
  }, [reorder, priceQ.data, onReorderApplied, loadReorder]);
  // "Sửa trong giỏ" của sheet đặt lại đơn tháng trước: cùng đường nạp, chờ bảng giá về nếu chưa có.
  const [sheetReorder, setSheetReorder] = useState<ReorderRequest | null>(null);
  useEffect(() => {
    if (!sheetReorder || !priceQ.data) return;
    loadReorder(sheetReorder, priceQ.data);
    setSheetReorder(null);
  }, [sheetReorder, priceQ.data, loadReorder]);

  // "Đặt lại đơn tháng trước": nút chỉ hiện khi tháng trước có đơn đã nhận; sheet tự đọc lại hạn mức mỗi lần mở rồi mới cho ghi công nợ.
  const lastMonthQ = useQuery(dealerLastMonthReorderQuery(coreHttp));
  const lastMonth = lastMonthQ.data && lastMonthQ.data.orderCodes.length > 0 ? lastMonthQ.data : null;
  const [lastMonthOpen, setLastMonthOpen] = useState(false);

  // Tên và các dòng đi theo biến mutate (chụp lúc bấm), không đọc `tplName`/giỏ mới hơn. Khoá giữ tới khi danh sách mẫu mới về, tối đa `settleWithin`.
  // Lời lỗi của lần lưu ở state riêng: `saveTpl.isError` chỉ bật sau khi `onError` (tải lại, tới 4 giây) xong, mà lời báo phải hiện ngay.
  const [saveError, setSaveError] = useState<{ value: unknown } | null>(null);
  const saveTpl = useLockedMutation({
    mutationFn: (v: { name: string; items: OrderLine[] }) => saveTemplate(coreHttp, v.name, v.items),
    onMutate: () => setSaveError(null),
    onSuccess: (_data, v) => {
      setSaveOpen(false);
      // Khách gõ tên khác trong lúc đang gửi thì giữ chữ đó, chỉ xoá khi ô vẫn là tên vừa gửi.
      setTplName((cur) => (cur === v.name ? '' : cur));
      setNotice({ text: 'Đã lưu mẫu đơn.', error: false });
      return settleWithin(qc.invalidateQueries({ queryKey: dealerTemplatesQuery(coreHttp).queryKey }));
    },
    // Máy chủ từ chối (mẫu trống, không còn là đại lý...): tải lại danh sách mẫu rồi mới nhả nút. Mất mạng, 401, 5xx không nói gì về danh sách: nhả ngay.
    onError: (e) => {
      setSaveError({ value: e });
      return serverRejectedState(e) ? settleWithin(qc.invalidateQueries({ queryKey: dealerTemplatesQuery(coreHttp).queryKey })) : undefined;
    },
  });
  // Khoá theo id mẫu: xoá hai mẫu khác nhau vẫn song song, chạm lặp vào cùng một mẫu thì bỏ qua. Giữ tới khi danh sách mới về (tối đa `settleWithin`), kẻo bấm lại trên mẫu đã xoá.
  const delTpl = useLockedMutation(
    {
      mutationKey: DEL_TEMPLATE_KEY,
      mutationFn: (id: string) => deleteTemplate(coreHttp, id),
      onSuccess: () => settleWithin(qc.invalidateQueries({ queryKey: dealerTemplatesQuery(coreHttp).queryKey })),
      // API trả 400 "Không tìm thấy mẫu đơn." khi mẫu đã bị xoá ở nơi khác (deleteTemplate): tải lại để dòng biến mất, không để nút Xoá bấm mãi ra cùng một lỗi.
      onError: (e) => {
        setNotice({ text: errText(e), error: true });
        return serverRejectedState(e) ? settleWithin(qc.invalidateQueries({ queryKey: dealerTemplatesQuery(coreHttp).queryKey })) : undefined;
      },
    },
    (id) => id,
  );
  // Mọi mẫu đang xoá (không chỉ lệnh sau cùng): nút của đúng các mẫu đó báo bận.
  const deletingTemplates = new Set(useMutationState({ filters: { mutationKey: DEL_TEMPLATE_KEY, status: 'pending' }, select: (m) => m.state.variables as string }));

  /** Dán "SKU<sep>SốLượng" mỗi dòng (sep = tab/phẩy/chấm phẩy/khoảng trắng) và khớp với bảng giá. */
  const applyPaste = () => {
    // Bảng giá chưa tải xong thì mọi SKU hợp lệ sẽ bị báo nhầm "không khớp".
    if (priceQ.isLoading) return;
    const bySku = new Map((priceQ.data ?? []).map((r) => [r.sku.toUpperCase(), r.variationId]));
    const next: Record<string, number> = { ...qty };
    let matched = 0;
    const unmatched: string[] = [];
    for (const raw of pasteText.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split(/[\t,;]+|\s{2,}|\s+(?=\d+$)/).map((p) => p.trim()).filter(Boolean);
      const sku = (parts[0] ?? '').toUpperCase();
      const q = parseInt(parts[parts.length - 1] ?? '', 10);
      const vid = bySku.get(sku);
      if (vid && q > 0) {
        next[vid] = Math.min(DEALER_MAX_QTY, (next[vid] ?? 0) + q);
        matched++;
      } else if (sku) {
        unmatched.push(sku);
      }
    }
    setQty(next);
    setPasteResult({ matched, unmatched });
  };

  const brands = useMemo(() => dealerBrands(priceQ.data ?? []), [priceQ.data]);
  // Thương hiệu đã chọn mà bảng giá mới không còn thì coi như bỏ lọc, không để danh sách trống mà không có chip nào sáng.
  const activeBrand = brand && brands.includes(brand) ? brand : null;
  const rows = useMemo(
    () => filterDealerPricelist(priceQ.data ?? [], { query: debounced, brand: activeBrand, inStockOnly }),
    [priceQ.data, debounced, activeBrand, inStockOnly],
  );
  const filtered = !!search.trim() || !!activeBrand || inStockOnly;

  /** CSV và lời báo giá lấy đúng các dòng đang hiện (theo ô tìm và bộ lọc). */
  const downloadPricelist = () => {
    downloadCsv(dealerPricelistCsv(rows, variationLabel), dealerPricelistFileName(vnDateKey(new Date())));
  };
  const copyQuote = async () => {
    const ok = await copyText(dealerQuoteText(rows, { dateLabel: formatDate(new Date()), money: formatVnd, variationName: variationLabel }));
    setNotice(ok ? { text: quoteCopied(rows.length), error: false } : { text: QUOTE_COPY_FAIL, error: true });
  };

  const total = useMemo(() => {
    const price = new Map((priceQ.data ?? []).map((r) => [r.variationId, r.dealerPrice]));
    return cart.reduce((s, [id, n]) => s + (price.get(id) ?? 0) * n, 0);
  }, [cart, priceQ.data]);
  const preorderLines = useMemo(() => {
    const stockOf = new Map((priceQ.data ?? []).map((r) => [r.variationId, r.stock]));
    return cart.filter(([id, n]) => preorderQty(n, stockOf.get(id) ?? 0) > 0).length;
  }, [cart, priceQ.data]);

  // Giữ nguyên khoá qua mọi lần bấm lại tới khi đặt thành công (bấm đúp, timeout, đổi giỏ hay phương thức), như Mini App;
  // máy chủ trả lại đơn đã tạo cho cùng khoá và không đối chiếu nội dung, nên đổi khoá giữa chừng sẽ tạo đơn công nợ thứ hai.
  const orderKey = useRef(newIdempotencyKey());
  // Trả trước và Ghi công nợ chung MỘT khoá (đơn thứ hai cùng key sẽ trả lại đơn thứ nhất): `useLockedMutation` chặn cú bấm thứ hai ngay trong khung hình,
  // và giữ tới khi công nợ, đơn, thưởng mới về (tối đa `settleWithin`). Giỏ gửi đi là biến mutate chụp lúc bấm, không phải giỏ hiện tại lúc máy chủ trả lời.
  const place = useLockedMutation({
    mutationFn: (v: { method: 'CREDIT' | 'PREPAID'; items: OrderLine[]; invoice?: InvoiceRequest }) =>
      placeDealerOrder(coreHttp, v.items, v.method, undefined, orderKey.current, v.invoice),
    // Xoá cảnh báo cũ ở đây chứ không ở nơi gọi: cú bấm bị khoá nuốt không chạy onMutate, nên không xoá nhầm lời báo vừa hiện.
    onMutate: () => setNotice(null),
    onSuccess: (order, { method, items, invoice }) => {
      const lineKey = (rows: Array<[string, number]>) => rows.map(([id, n]) => `${id}:${n}`).sort().join(',');
      const sent = lineKey(items.map((it): [string, number] => [it.variationId, it.quantity]));
      const lines = order.items ?? [];
      const got = lines.every((it) => it.variationId) ? lineKey(lines.map((it): [string, number] => [it.variationId, it.quantity])) : '';
      const refreshed = settleWithin(Promise.all(DEALER_ORDER_PLACED_KEYS.map((key) => qc.invalidateQueries({ queryKey: [key] }))));
      // Lần đặt trước đã tạo đơn dù mạng báo lỗi: máy chủ trả đơn đó (giỏ cũ), giỏ hiện tại chưa được đặt nên giữ nguyên.
      if (got !== '' && sent !== got) {
        orderKey.current = newIdempotencyKey();
        setNotice({
          text: `Đơn ${order.code} đã được tạo ở lần đặt trước (mạng lỗi). Giỏ hiện tại chưa đặt, kiểm tra tab Đơn hàng trước khi đặt lại.`,
          error: true,
        });
        return refreshed;
      }
      // Cùng giỏ nhưng khác hình thức so với nút vừa bấm: đơn là của lần trước (mạng lỗi), báo hình thức thật của đơn.
      const waitingTransfer = order.status === 'PENDING_PAYMENT';
      const earlier: 'CREDIT' | 'PREPAID' | null =
        method === 'PREPAID' && order.status && !waitingTransfer ? 'CREDIT' : method === 'CREDIT' && waitingTransfer ? 'PREPAID' : null;
      const hasPreorder = order.items?.some((it) => (it.backorderedQty ?? 0) > 0) ?? false;
      const placedNotice: Notice = earlier
        ? {
            text:
              earlier === 'CREDIT'
                ? `Đơn ${order.code} đã tạo ở lần trước theo hình thức Ghi công nợ, không cần chuyển khoản.`
                : `Đơn ${order.code} đã tạo ở lần trước theo hình thức Trả trước, cần chuyển khoản để đơn được giao.`,
            error: true,
          }
        : {
            text: hasPreorder ? 'Đã tạo đơn đại lý — đơn sẽ giao khi đủ hàng, giữ giá hôm nay.' : 'Đã tạo đơn đại lý!',
            error: false,
          };
      // Cùng khoá nên máy chủ trả đơn của lần trước, đơn đó tạo khi chưa bật "Xuất hoá đơn VAT": nói rõ để đại lý gửi yêu cầu sau.
      const invoiceMissed = !!invoice && (!order.invoiceStatus || order.invoiceStatus === 'NOT_REQUESTED');
      setNotice(invoiceMissed ? { text: `${placedNotice.text} ${INVOICE_MISSED}`, error: true } : placedNotice);
      orderKey.current = newIdempotencyKey();
      setQty({});
      // Chỉ đơn máy chủ trả về còn chờ chuyển khoản mới có trang để chuyển; đơn công nợ (CONFIRMED) cũng ghi BANK_TRANSFER nên phải xét cả trạng thái.
      if (waitingTransfer && order.paymentMethod === 'BANK_TRANSFER') router.push(bankPaymentHref(order.code));
      return refreshed;
    },
    // Máy chủ từ chối (hạn mức, giá, tồn, tối thiểu đã đổi): tải lại số liệu rồi mới nhả nút, kẻo bấm lại trên số cũ nhận đúng lỗi đó. Idempotency-Key giữ nguyên.
    onError: (e) => {
      setNotice({ text: errText(e), error: true });
      if (!serverRejectedState(e)) return undefined;
      return settleWithin(Promise.all(DEALER_ORDER_REFRESH_KEYS.map((key) => qc.invalidateQueries({ queryKey: [key] }))));
    },
  });
  const submit = (method: 'CREDIT' | 'PREPAID') => {
    place.mutate({
      method,
      items: cart.map(([variationId, quantity]) => ({ variationId, quantity })),
      invoice: wantInvoice && savedInvoice ? invoiceOf(savedInvoice) : undefined,
    });
  };

  const belowMin = !!rules && rules.minOrderValue > 0 && total < rules.minOrderValue;
  const shippingFee = rules && !belowMin && total < rules.freeShipThreshold ? rules.shippingFee : 0;
  const grandTotal = total + shippingFee;
  const overLimit = debt + grandTotal > creditLimit;
  const placing = place.isPending;
  const transferPaused = usePublicConfig().bankTransferPaused === true;
  const paused = useOrderingPaused();
  const templates = templatesQ.data ?? [];
  const margin = useMemo(() => basketMargin(cart, priceQ.data ?? []), [cart, priceQ.data]);
  // Một dòng thông tin: lãi bán lẻ của giỏ và giỏ đưa doanh số tháng tới đâu so với mốc bậc kế (tiền hàng, không gồm phí giao).
  const insight = [marginLine(margin, formatVnd), basketTierLine(tierQ.data, total, formatVnd)].filter(Boolean).join(' · ');

  const orderControls = (
    <>
      <div className="flex items-center justify-between gap-2">
        <button type="button" className={`${ui.btnText} gap-1 no-underline`} onClick={() => setSaveOpen(true)}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Lưu mẫu
        </button>
        <span className="text-lg font-bold tabular-nums text-stone-900 max-md:text-[var(--color-dealer-ink)]">{formatVnd(grandTotal)}</span>
      </div>
      {belowMin && rules && (
        <p className="flex items-center gap-1 text-xs text-danger-fg">
          <AlertTriangle className="h-4 w-4 flex-none" aria-hidden="true" />
          Đơn tối thiểu {formatVnd(rules.minOrderValue)} tiền hàng — thêm {formatVnd(rules.minOrderValue - total)} nữa để đặt.
        </p>
      )}
      {rules && !belowMin && (
        <p className="text-xs text-stone-600">
          {shippingFee > 0
            ? `Tiền hàng ${formatVnd(total)} + Phí giao ${formatVnd(shippingFee)} (miễn phí từ ${formatVnd(rules.freeShipThreshold)})`
            : `Miễn phí giao (đơn từ ${formatVnd(rules.freeShipThreshold)})`}
        </p>
      )}
      {insight && <p data-testid="dealer-basket-insight" className="text-xs text-stone-600">{insight}</p>}
      {preorderLines > 0 && <p className="text-xs text-warning-fg">{preorderNote(preorderLines)}</p>}
      {overLimit && (
        <p className="flex items-center gap-1 text-xs text-danger-fg">
          <AlertTriangle className="h-4 w-4 flex-none" aria-hidden="true" />
          {overLimitText(creditLimit, debt, transferPaused)}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-stone-900">
          <span className={miniCheckboxWrap}>
            <input
              type="checkbox"
              checked={wantInvoice}
              disabled={placing || invoiceQ.isLoading}
              onChange={(e) => toggleInvoice(e.target.checked)}
              className={miniCheckbox}
            />
            <CheckMark />
          </span>
          Xuất hoá đơn VAT
        </label>
        {wantInvoice && savedInvoice && (
          <button type="button" className={`${ui.btnText} min-w-0 no-underline`} aria-label="Sửa thông tin hoá đơn VAT" onClick={() => setInvoiceOpen(true)}>
            <span className="truncate">MST {savedInvoice.taxCode} · Sửa</span>
          </button>
        )}
      </div>
      {paused ? <ConsultButton fullWidth className="mt-1" /> : (
      <div className="mt-1 flex gap-2">
        {/* Đang đặt giữ aria-busy/aria-disabled chứ không `disabled`: nút đang giữ focus mà bị vô hiệu thì Chromium thả focus về body. */}
        {!transferPaused && (
          <button
            type="button"
            disabled={belowMin}
            aria-busy={placing || undefined}
            aria-disabled={placing || undefined}
            onClick={() => submit('PREPAID')}
            className={`${skin.btnSecondary} flex-1`}
          >
            Trả trước
          </button>
        )}
        <button
          type="button"
          disabled={overLimit || belowMin}
          aria-busy={placing || undefined}
          aria-disabled={placing || undefined}
          onClick={() => submit('CREDIT')}
          className={`${ui.btnPrimary} ${skin.dealerInkBtn} flex-1`}
        >
          {placing ? 'Đang đặt…' : 'Ghi công nợ'}
        </button>
      </div>
      )}
    </>
  );

  return (
    <div className="pb-6">
      <div ref={noticeRef} role="status" aria-live="polite">
        {notice && (
          <p role={notice.error ? 'alert' : undefined} className={`mb-3 text-sm ${notice.error ? 'text-danger-fg' : 'font-medium text-success-fg'}`}>
            {notice.text}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm sản phẩm"
            placeholder="Tìm tên, SKU"
            className={`${ui.field} pl-9`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={`${skin.btnSecondary} flex-none`}
          onClick={() => {
            setPasteResult(null);
            setPasteOpen(true);
          }}
        >
          Dán đơn
        </button>
      </div>

      {/* Một hàng chip cuộn ngang: lọc còn hàng, rồi thương hiệu (chỉ khi bảng giá có từ hai thương hiệu). */}
      {(priceQ.data?.length ?? 0) > 0 && (
        <div role="group" aria-label="Lọc bảng giá" className="scroll-x mt-3 flex gap-2 overflow-x-auto py-1">
          <Chip selected={inStockOnly} onPress={() => setInStockOnly((v) => !v)}>
            {IN_STOCK_ONLY}
          </Chip>
          {brands.length > 1 && (
            <>
              <Chip selected={!activeBrand} onPress={() => setBrand(null)}>
                {ALL_BRANDS}
              </Chip>
              {brands.map((b) => (
                <Chip key={b} selected={activeBrand === b} onPress={() => setBrand(activeBrand === b ? null : b)}>
                  {b}
                </Chip>
              ))}
            </>
          )}
        </div>
      )}

      {/* Một hàng nút đặt nhanh cuộn ngang: đặt lại đơn tháng trước (mở sheet kiểm hạn mức), rồi mẫu đơn lưu sẵn (chạm tên để nạp, X để xoá). */}
      {(lastMonth || templates.length > 0) && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {lastMonth && !paused && (
            <div className={PILL}>
              <button type="button" aria-haspopup="dialog" className={`${PILL_BUTTON} px-3`} onClick={() => setLastMonthOpen(true)}>
                <RotateCcw className="h-4 w-4 flex-none" aria-hidden="true" />
                {lastMonthReorderLabel(lastMonth.month)}
              </button>
            </div>
          )}
          {templates.length > 0 && (
            <ul aria-label="Mẫu đơn đã lưu" className="flex gap-2">
              {templates.map((t) => (
                <li key={t.id} className={PILL}>
                  <button
                    type="button"
                    className={`${PILL_BUTTON} pl-3 pr-1`}
                    onClick={() => setQty(Object.fromEntries(t.items.map((i) => [i.variationId, Math.min(DEALER_MAX_QTY, i.quantity)])))}
                  >
                    <ClipboardList className="h-4 w-4 flex-none" aria-hidden="true" />
                    {t.name} ({t.items.length})
                  </button>
                  <button
                    type="button"
                    aria-label="Xoá mẫu đơn"
                    aria-busy={deletingTemplates.has(t.id) || undefined}
                    aria-disabled={deletingTemplates.has(t.id) || undefined}
                    className={`flex min-h-11 min-w-11 items-center justify-center ${deletingTemplates.has(t.id) ? 'opacity-50' : ''}`}
                    onClick={() => delTpl.mutate(t.id)}
                  >
                    <X className="h-4 w-4 text-danger-fg" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-stone-600">{itemCount(rows.length)}</span>
          <button type="button" aria-haspopup="dialog" className={`${ui.btnText} gap-1 no-underline`} onClick={() => setMoreOpen(true)}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            {MORE}
          </button>
        </div>
      )}

      <div className={`mt-2 overflow-hidden ${skin.card}`}>
        {priceQ.isLoading ? (
          <div className="flex flex-col gap-2 p-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} height={40} />
            ))}
          </div>
        ) : priceQ.isError && !priceQ.data ? (
          <ErrorState message={errText(priceQ.error)} onRetry={() => priceQ.refetch()} />
        ) : rows.length > 0 ? (
          <ul className="md:grid md:grid-cols-2">
            {rows.map((r) => (
              <PriceRow key={r.variationId} row={r} hasSibling={(priceQ.data ?? []).some((x) => x.product === r.product && x.variationId !== r.variationId)}qty={qty[r.variationId] ?? 0} onQty={(n) => setQty((s) => ({ ...s, [r.variationId]: n }))} />
            ))}
          </ul>
        ) : (
          <p className="p-6 text-center text-sm text-stone-600">{filtered ? 'Không tìm thấy sản phẩm' : 'Chưa có hàng giá sỉ cho bậc của bạn'}</p>
        )}
      </div>

      {cart.length > 0 && (
        <>
          <section
            aria-label="Đặt hàng đại lý"
            className="mt-4 hidden rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card md:sticky md:bottom-4 md:block"
          >
            {orderControls}
          </section>
          <StickyActionBar label="Đặt hàng đại lý">{orderControls}</StickyActionBar>
        </>
      )}

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={MORE}>
        <button
          type="button"
          className={MORE_ROW}
          onClick={() => {
            setMoreOpen(false);
            downloadPricelist();
          }}
        >
          <Download className="h-5 w-5 text-forest-600" aria-hidden="true" />
          Tải tệp Excel
        </button>
        <button
          type="button"
          className={MORE_ROW}
          onClick={() => {
            setMoreOpen(false);
            void copyQuote();
          }}
        >
          <Copy className="h-5 w-5 text-forest-600" aria-hidden="true" />
          Chép báo giá
        </button>
      </Sheet>

      <Sheet
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Lưu mẫu đơn"
        dismissible={!saveTpl.isPending}
        footer={
          <button
            type="button"
            disabled={!tplName.trim()}
            aria-busy={saveTpl.isPending || undefined}
            aria-disabled={saveTpl.isPending || undefined}
            onClick={() => saveTpl.mutate({ name: tplName, items: cart.map(([variationId, quantity]) => ({ variationId, quantity })) })}
            className={`${ui.btnPrimary} ${skin.dealerInkBtn} w-full`}
          >
            {saveTpl.isPending ? 'Đang lưu…' : 'Lưu mẫu'}
          </button>
        }
      >
        <input aria-label="Tên mẫu" placeholder="Tên mẫu (vd Đơn tháng)" maxLength={TEMPLATE_NAME_MAX} className={ui.field} value={tplName} onChange={(e) => setTplName(e.target.value)} />
        {saveError && (
          <p role="alert" className={`mt-2 ${ui.error}`}>
            {errText(saveError.value)}
          </p>
        )}
      </Sheet>

      <LastMonthReorderSheet
        open={lastMonthOpen}
        onClose={() => setLastMonthOpen(false)}
        onEditInCart={(r) => {
          setLastMonthOpen(false);
          setSheetReorder(r);
        }}
        onPlaced={(n) => {
          setLastMonthOpen(false);
          setNotice(n);
          noticeRef.current?.scrollIntoView?.({ block: 'center' });
        }}
      />

      <DealerInvoiceSheet
        open={invoiceOpen}
        onClose={() => setInvoiceOpen(false)}
        onDone={(n, profile) => {
          setInvoiceOpen(false);
          if (profile?.saved) setWantInvoice(true);
          setNotice(n);
        }}
      />

      <Sheet
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Đặt nhanh — dán từ Excel/Sheet"
        footer={
          <button type="button" disabled={!pasteText.trim() || priceQ.isLoading} onClick={applyPaste} className={`${ui.btnPrimary} ${skin.dealerInkBtn} w-full`}>
            Thêm vào đơn
          </button>
        }
      >
        <p className="mb-2 text-xs text-stone-600">
          Mỗi dòng: <b>SKU</b> và <b>số lượng</b> (cách nhau bằng tab/phẩy/khoảng trắng). VD:
          <br />
          POLANG-SP-500 10
          <br />
          Mã SKU nằm trong tệp Excel bảng giá (mục Thêm).
        </p>
        <textarea
          aria-label="Danh sách SKU và số lượng"
          placeholder={'POLANG-SP-500\t10\nFUWA-DW-1L, 24'}
          rows={5}
          className={`${ui.field} py-2`}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
        />
        {priceQ.isLoading && <p className="mt-2 text-xs text-stone-600">{DEALER_PRICE_LOADING}</p>}
        {pasteResult && (
          <p role="status" className={`mt-2 flex items-center gap-1 text-xs ${pasteResult.unmatched.length ? 'text-promo-fg' : 'text-forest-700'}`}>
            <Check className="h-4 w-4 flex-none" aria-hidden="true" />
            <span>
              Khớp {pasteResult.matched} dòng
              {pasteResult.unmatched.length > 0 ? ` · Không khớp: ${pasteResult.unmatched.join(', ')}` : ''}
            </span>
          </p>
        )}
      </Sheet>
    </div>
  );
}
