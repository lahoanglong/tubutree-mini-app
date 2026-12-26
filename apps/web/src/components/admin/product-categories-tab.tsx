'use client';

import { useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PriceAnomaly } from '@tubutree/shared-types';
import {
  ASSIGN_MAX,
  assignCategory,
  listAdminCategories,
  listCategoryProducts,
  listPancakeCategories,
  type CategoryOption,
  type CategoryProduct,
} from '@/lib/product-categories';
import { buildCategoryTree } from '@/lib/category-tree';
import { invalidateInbox, type InboxKey } from '@/lib/admin-client';
import { useOpsInbox } from './use-ops-inbox';
import { CategoryTreePanel } from './category-tree-panel';
import { ProductEditDrawer } from './product-edit-drawer';
import { PRODUCT_SECTIONS } from './product-section-tabs';
import { useSection } from './section-hash';
import { RefillUnpairedChip, RefillUnpairedPanel } from './refill-pairs/refill-unpaired';
import { useConfirm } from './confirm-dialog';
import { useDebounced } from './search-picker';
import { useToastedMessage } from './admin-toast';
import { BTN_LINK, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_XS, ListSkeleton, LoadError, Notice, ToneBadge, chipClass } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const PRICE_ISSUE_BADGE: Record<PriceAnomaly, string> = { low_price: 'Có phân loại giá lỗi', invalid_discount: 'Giảm giá sai' };

const LIST_KEY = ['admin-category-products'] as const;
const OPTIONS_KEY = ['admin-category-options'] as const;
/** Sản phẩm đã đủ danh mục tối đa bị lệnh gán bỏ qua: nêu tên vài sản phẩm đầu để admin gỡ bớt rồi gán lại. */
function overLimitText(over: { name: string }[] | undefined): string {
  if (!over || over.length === 0) return '';
  const names = over.slice(0, 3).map((o) => `"${o.name}"`).join(', ');
  return ` ${over.length} sản phẩm đã đủ danh mục tối đa nên chưa gán được: ${names}${over.length > 3 ? '…' : ''}. Gỡ bớt danh mục của chúng rồi gán lại.`;
}

const errText = (e: unknown, fallback: string) => (e instanceof Error ? actionErrorText(e) : fallback);

/**
 * "Sản phẩm", hai tab con theo dấu #. Món: tìm, sửa từng sản phẩm, gán/gỡ danh mục hàng loạt. Danh mục: dựng cây hai tầng (≤8 gốc × ≤8 con).
 * Hai tab con chung một component để món đã chọn, chữ đang tìm và bộ lọc còn nguyên khi sang Danh mục rồi quay lại. Chỉ gán vào danh mục
 * lá (mục không có mục con). Đồng bộ Pancake không gán danh mục, nên đây cũng là nơi xử lý "đang bán mà chưa có danh mục"
 * (thẻ hộp việc mở thẳng chip đó), lọc theo tên/thương hiệu/SKU, và sửa ảnh, mô tả từng sản phẩm. Đồng bộ không ghi đè danh mục đã gán ở đây.
 */
export function ProductCategoriesTab({
  initialMissingImage = false,
  initialUncategorized = false,
  canPairRefill = false,
  onOpenImages,
}: {
  initialMissingImage?: boolean;
  initialUncategorized?: boolean;
  /** Vai trò mở được thẻ "Cặp Refill" (cùng quyền `GET /admin/refill-pairs`): chỉ khi đó mới hỏi bảng cặp và hiện chip "Chưa ghép Refill", vai trò khác không gây log 403. */
  canPairRefill?: boolean;
  /** Mở tab Thiếu ảnh của Kiểm tra sản phẩm; không truyền khi vai trò không mở được mục đó. */
  onOpenImages?: () => void;
} = {}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [typed, setTyped] = useState('');
  const [uncategorized, setUncategorized] = useState(initialUncategorized);
  const [pancakeOnly, setPancakeOnly] = useState(false);
  const [missingImage, setMissingImage] = useState(initialMissingImage);
  const [refillOnly, setRefillOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterBtn = useRef<HTMLButtonElement>(null);
  const [section] = useSection(PRODUCT_SECTIONS);
  const [treeOpened, setTreeOpened] = useState(section === 'danh-muc');
  if (section === 'danh-muc' && !treeOpened) setTreeOpened(true);
  const inbox = useOpsInbox().data;
  const inboxCount = (key: InboxKey) => inbox?.items.find((i) => i.key === key)?.count;
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [categoryId, setCategoryId] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Gán danh mục xong ở hàng dưới cùng của danh sách dài: thông báo đứng đầu tab đã ra khỏi màn hình, nên đẩy lên toast.
  const inlineMsg = useToastedMessage(msg);
  const q = useDebounced(typed.trim(), 300);

  // "Chưa có danh mục" luôn đi cùng onSale: số trên chip là số hàng đang bán, danh sách phải khớp với số đó.
  const list = useInfiniteQuery({
    queryKey: [...LIST_KEY, q, uncategorized, pancakeOnly, missingImage],
    queryFn: ({ pageParam }) => listCategoryProducts({ q, uncategorized, onSale: uncategorized, pancakeOnly, missingImage, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const cats = useQuery({ queryKey: OPTIONS_KEY, queryFn: listAdminCategories, staleTime: 30_000 });
  // Thứ tự cây: gốc rồi các con ngay sau; tên mục con kèm tên cha để hai mục con cùng tên không lẫn nhau.
  const options = useMemo(
    () =>
      buildCategoryTree(cats.data?.items ?? []).flatMap((root) => [
        { id: root.id, name: root.name, label: root.children.length ? `${root.name} (có mục con)` : `${root.name} (${root.productCount})`, productCount: root.productCount, hasChildren: root.children.length > 0 },
        ...root.children.map((c) => ({ id: c.id, name: `${root.name} › ${c.name}`, label: `— ${c.name} (${c.productCount})`, productCount: c.productCount, hasChildren: false })),
      ]),
    [cats.data],
  );
  const catName = useMemo(() => new Map(options.map((c) => [c.id, c.name])), [options]);
  const drawerCategories = useMemo<CategoryOption[]>(
    () => options.map((c) => ({ id: c.id, name: c.name, productCount: c.productCount, hasChildren: c.hasChildren })),
    [options],
  );
  const products: CategoryProduct[] = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  const picked = products.filter((p) => selected.has(p.id));
  const allShown = products.length > 0 && picked.length === products.length;
  const chosen = options.find((c) => c.id === categoryId);
  const canAdd = !!chosen && !chosen.hasChildren && picked.length > 0;
  const catsErrorText = errText(cats.error, 'Không tải được danh sách danh mục.');
  const listErrorText = errText(list.error, 'Không tải được danh sách sản phẩm.');

  const filters: { label: string; on: boolean; set: (on: boolean) => void; count?: number }[] = [
    { label: 'Đang bán, chưa có danh mục', on: uncategorized, set: setUncategorized, count: inboxCount('productsUncategorized') },
    { label: 'Đang bán, thiếu ảnh', on: missingImage, set: setMissingImage, count: inboxCount('productsMissingImage') },
    { label: 'Chỉ hàng Pancake', on: pancakeOnly, set: setPancakeOnly },
  ];
  const showRefill = canPairRefill && refillOnly;
  const active = [...filters, { label: 'Chưa ghép Refill', on: showRefill, set: setRefillOnly }].filter((f) => f.on);

  const refreshAfterTreeChange = () =>
    Promise.all([qc.invalidateQueries({ queryKey: OPTIONS_KEY }), qc.invalidateQueries({ queryKey: LIST_KEY }), invalidateInbox(qc)]);

  const mut = useMutation({
    mutationFn: (v: { mode: 'ADD' | 'REMOVE' }) => assignCategory(picked.map((p) => p.id), categoryId, v.mode),
    onSuccess: (r, v) => {
      setMsg({
        ok: true,
        text: `${v.mode === 'ADD' ? 'Đã gán' : 'Đã gỡ'} "${r.category.name}": ${r.changed} sản phẩm đổi${r.unchanged ? `, ${r.unchanged} không đổi (đã đúng sẵn)` : ''}.${overLimitText(r.overLimit)}`,
      });
      setSelected(new Set());
      void qc.invalidateQueries({ queryKey: LIST_KEY });
      void qc.invalidateQueries({ queryKey: OPTIONS_KEY });
      void invalidateInbox(qc);
    },
    onError: (e) => setMsg({ ok: false, text: errText(e, 'Không lưu được danh mục.') }),
  });

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (mode: 'ADD' | 'REMOVE') => {
    if (!chosen || picked.length === 0 || mut.isPending) return;
    if (mode === 'ADD' && chosen.hasChildren) return;
    if (picked.length > ASSIGN_MAX) return setMsg({ ok: false, text: `Mỗi lần chỉ gán tối đa ${ASSIGN_MAX} sản phẩm.` });
    setMsg(null);
    const ok = await confirm({
      title: mode === 'ADD' ? 'Gán danh mục' : 'Gỡ danh mục',
      message:
        mode === 'ADD'
          ? `Gán danh mục "${chosen.name}" cho ${picked.length} sản phẩm đã chọn? Danh mục khác của các sản phẩm này giữ nguyên.`
          : `Gỡ danh mục "${chosen.name}" khỏi ${picked.length} sản phẩm đã chọn?`,
      confirmLabel: mode === 'ADD' ? 'Gán' : 'Gỡ',
      tone: mode === 'ADD' ? 'default' : 'danger',
    });
    if (ok) mut.mutate({ mode });
  };

  // Sang Món thì ẩn chứ không gỡ: tên đang gõ và lỗi máy chủ trả về muộn nằm trong panel, gỡ ra là mất.
  const tree = treeOpened && (
    <div hidden={section !== 'danh-muc'} className="space-y-4">
      <h2 className="sr-only">Danh mục sản phẩm</h2>
      <CategoryTreePanel
        data={cats.data}
        loading={cats.isLoading}
        error={cats.isError ? catsErrorText : null}
        onRetry={() => void cats.refetch()}
        onChanged={refreshAfterTreeChange}
      />
      <PancakeCategoryHelper catName={catName} />
      <p className="text-xs text-stone-600">Sản phẩm chưa có danh mục thì chưa hiện trong trang danh mục của Mini App.</p>
    </div>
  );

  const productList = section === 'mon' && (
    <div className="space-y-2">
      {dialog}
      <h2 className="sr-only">Sản phẩm</h2>

      <div className="flex items-center gap-2">
        {!showRefill && (
          <label className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center sm:min-h-[36px] sm:min-w-[36px]">
            <input
              type="checkbox"
              aria-label={`Chọn tất cả ${products.length} sản phẩm đang hiện`}
              disabled={products.length === 0}
              checked={allShown}
              onChange={() => setSelected(allShown ? new Set() : new Set(products.map((p) => p.id)))}
            />
          </label>
        )}
        <input
          type="search"
          aria-label="Tìm theo tên, thương hiệu hoặc SKU"
          placeholder="Tìm tên, thương hiệu hoặc SKU"
          maxLength={64}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={`${FIELD_XS} min-w-0 flex-1 sm:max-w-md`}
        />
        <button
          ref={filterBtn}
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="product-filters"
          onClick={() => setFiltersOpen((v) => !v)}
          className={`${BTN_XS_SECONDARY} shrink-0`}
        >
          Lọc{active.length > 0 ? ` (${active.length})` : ''}
        </button>
      </div>

      <div id="product-filters" role="group" aria-label="Lọc sản phẩm" hidden={!filtersOpen}>
        {filtersOpen && (
          <div className="flex flex-wrap items-center gap-2">
            {filters.map((f) => (
              <button key={f.label} type="button" aria-pressed={f.on} onClick={() => f.set(!f.on)} className={chipClass(f.on)}>
                {f.label}
                {f.count !== undefined ? ` (${f.count})` : ''}
              </button>
            ))}
            {canPairRefill && <RefillUnpairedChip on={refillOnly} onToggle={() => setRefillOnly((v) => !v)} />}
          </div>
        )}
      </div>

      {(active.length > 0 || q !== '') && (
        <div className="flex flex-wrap items-center gap-2">
          {!filtersOpen &&
            active.map((f) => (
              <button
                key={f.label}
                type="button"
                aria-label={`Bỏ lọc: ${f.label}`}
                onClick={() => {
                  f.set(false);
                  filterBtn.current?.focus();
                }}
                className={chipClass(true)}
              >
                {f.label} <span aria-hidden="true">×</span>
              </button>
            ))}
          {total !== undefined && !showRefill && <span className="text-xs text-stone-600">{total} sản phẩm khớp bộ lọc</span>}
          {missingImage && !showRefill && onOpenImages && (
            <button type="button" onClick={onOpenImages} className={`${BTN_LINK} text-sm`}>
              Thêm ảnh hàng loạt
            </button>
          )}
        </div>
      )}

      {/* Chip "Chưa ghép Refill" đổi danh sách: chai chờ ghép gói Refill thay cho danh sách gán danh mục. */}
      {showRefill ? (
        <RefillUnpairedPanel />
      ) : (
        <>
          {inlineMsg && <Notice tone={inlineMsg.ok ? 'success' : 'danger'} role={inlineMsg.ok ? 'status' : 'alert'}>{inlineMsg.text}</Notice>}

          {cats.isError && !list.isError && <LoadError onRetry={() => void cats.refetch()}>{catsErrorText}</LoadError>}
          {list.isLoading && <ListSkeleton label="Đang tải danh sách sản phẩm" rows={5} className="h-14" />}
          {list.isError && (
            <p role="alert" className="text-sm text-danger-fg">
              {listErrorText}{' '}
              <button
                type="button"
                onClick={() => {
                  void list.refetch();
                  if (cats.isError) void cats.refetch();
                }}
                className="min-h-[44px] font-medium underline sm:min-h-0"
              >
                Thử lại
              </button>
            </p>
          )}
          {list.isSuccess && products.length === 0 && (
            <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
              {q ? `Không có sản phẩm nào khớp "${q}".` : uncategorized ? 'Không còn sản phẩm đang bán nào chưa có danh mục.' : 'Chưa có sản phẩm nào.'}
            </p>
          )}
          <ul className="space-y-2">
            {products.map((p) => (
              <li key={p.id} className="flex items-start gap-1 rounded-card border border-stone-200 bg-stone-0 p-3 pl-1 sm:gap-3 sm:pl-3">
                {/* Ô tích trần chỉ 13px: nhãn bao quanh cho vùng chạm 44px trên điện thoại (cùng cách ở catalog-issue-list). */}
                <label className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center sm:min-h-0 sm:min-w-0 sm:pt-1">
                  <input type="checkbox" aria-label={`Chọn ${p.name}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                </label>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium text-stone-900">{p.name}</span>
                    {!p.isActive && <ToneBadge tone="neutral">Đang tắt</ToneBadge>}
                    {p.priceIssue && (
                      <ToneBadge tone={p.priceIssue === 'low_price' ? 'danger' : 'warning'}>{PRICE_ISSUE_BADGE[p.priceIssue]}</ToneBadge>
                    )}
                    <button type="button" onClick={() => setEditing(p.id)} aria-label={`Sửa ${p.name}`} className={`${BTN_XS_SECONDARY} ml-auto`}>
                      Sửa
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1 text-xs text-stone-600">
                    {p.categoryIds.length === 0 ? (
                      <span className="text-warning-fg">Chưa có danh mục</span>
                    ) : (
                      p.categoryIds.map((id) => (
                        <span key={id} className="rounded-control bg-stone-100 px-2 py-0.5">
                          {catName.get(id) ?? id}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="text-center">
              <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={BTN_SECONDARY}>
                {list.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
              </button>
              <p className="mt-1 text-xs text-stone-600">
                Đang hiện {products.length}/{total} sản phẩm
              </p>
            </div>
          )}

          {/* Dính ở đáy màn hình và đứng sau danh sách: tích món đầu tiên không đẩy các dòng đang chạm xuống. */}
          {picked.length > 0 && (
            <div className="sticky bottom-0 z-10 space-y-2 rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-stone-700">Đã chọn {picked.length}</span>
                <select aria-label="Danh mục" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={`${FIELD_XS} min-w-0 flex-1 sm:max-w-xs`}>
                  <option value="">Chọn danh mục…</option>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button type="button" disabled={!canAdd || mut.isPending} onClick={() => void run('ADD')} aria-describedby={chosen?.hasChildren ? 'assign-leaf-hint' : undefined} className={BTN_XS_PRIMARY}>
                  Gán danh mục
                </button>
                <button type="button" disabled={!chosen || mut.isPending} onClick={() => void run('REMOVE')} className={BTN_XS_DANGER}>
                  Gỡ danh mục
                </button>
              </div>
              {chosen?.hasChildren && (
                <p id="assign-leaf-hint" role="status" className="text-xs text-warning-fg">
                  Mục này có mục con. Chọn một mục con để gán.
                </p>
              )}
            </div>
          )}
        </>
      )}

      {editing && (
        <ProductEditDrawer
          id={editing}
          categories={drawerCategories}
          onClose={() => setEditing(null)}
          onSaved={() => void refreshAfterTreeChange()}
        />
      )}
    </div>
  );

  return (
    <>
      {tree}
      {productList}
    </>
  );
}

/** Nhóm hàng Pancake của shop + danh mục Tubu đang ánh xạ: để điền `pancake.category_map` ở tab Cấu hình. */
function PancakeCategoryHelper({ catName }: { catName: Map<string, string> }) {
  const [open, setOpen] = useState(false);
  const rows = useQuery({ queryKey: ['admin-pancake-categories'], queryFn: listPancakeCategories, enabled: open, staleTime: 60_000 });
  return (
    <section aria-label="Nhóm hàng Pancake" className="space-y-2 rounded-card border border-stone-200 bg-stone-0 p-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex min-h-[44px] items-center text-left text-sm font-medium text-forest-700 underline sm:min-h-0">
        {open ? 'Ẩn' : 'Xem'} nhóm hàng Pancake và bản đồ tự gán
      </button>
      {open && (
        <>
          <p className="text-xs text-stone-600">
            Tab Cấu hình, khoá <code>pancake.category_map</code>:{' '}
            <code>{'{ "mã hoặc tên nhóm Pancake": "id danh mục Tubu" }'}</code>. Chỉ áp cho sản phẩm chưa có danh mục, ở các lần đồng bộ sau.
          </p>
          {rows.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
          {rows.isError && <Notice tone="danger" role="alert">{errText(rows.error, 'Không đọc được nhóm hàng Pancake.')}</Notice>}
          {rows.data && rows.data.length === 0 && <p className="text-sm text-stone-500">Shop Pancake chưa có nhóm hàng.</p>}
          {rows.data && rows.data.length > 0 && (
            <ul className="space-y-1 text-xs">
              {rows.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline gap-x-2">
                  <code>{r.id}</code>
                  <span className="text-stone-900">{r.path}</span>
                  <span className={r.mappedTo ? 'text-success-fg' : 'text-stone-500'}>
                    {r.mappedTo ? `→ ${catName.get(r.mappedTo) ?? r.mappedTo}` : 'chưa ánh xạ'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
