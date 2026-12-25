import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanApiFeedback } from './api-feedback-guard.scan';

const kinds = (code: string) => scanApiFeedback('x.tsx', code).map((i) => i.missing.join('+'));
const IMPORTS = "import { claim } from '../services/shop-api';\nimport { coreHttp } from '../services/core-http';\n";

describe('bộ dò nút gọi API im lặng', () => {
  it('đỏ: bấm là gọi API, không trạng thái chờ, không bắt lỗi (kể cả prop tự đặt và fetch gọi thẳng)', () => {
    expect(kinds(`${IMPORTS}export const A = () => <button onClick={async () => { await claim(); }}>Nhận</button>;`)).toEqual(['chờ+lỗi']);
    expect(kinds(`${IMPORTS}export const A = () => <Card onUse={() => { claim(); }} />;`)).toEqual(['chờ+lỗi']);
    expect(kinds('export const A = () => <button onClick={() => { fetch("/x"); }} />;')).toEqual(['chờ+lỗi']);
    expect(kinds(`import { api } from '../services/api';\nexport const A = () => <button onClick={() => { api.post('/x'); }} />;`)).toEqual(['chờ+lỗi']);
  });
  it('đỏ: lỗi bị nuốt', () => {
    expect(kinds(`${IMPORTS}export function A() { const go = async () => { setBusy(true); try { await claim(); } catch {} setBusy(false); }; return <button onClick={go} />; }`)).toEqual(['lỗi']);
    expect(kinds(`${IMPORTS}export function A() { const go = () => { setBusy(true); claim().catch(() => undefined); }; return <button onClick={go} />; }`)).toEqual(['lỗi']);
  });
  it('đỏ: đi qua hàm trung gian cùng tệp cũng thấy', () => {
    expect(kinds(`${IMPORTS}export function A() { const send = async () => { await claim(); }; const go = () => { void send(); }; return <Card onPress={() => go()} />; }`)).toEqual(['chờ+lỗi']);
  });
  it.each([
    ['không ai đọc isPending', 'const m = useMutation({ mutationFn: () => claim(), onError: show });', 'm.mutate()', false, 'chờ'],
    ['onError rỗng', 'const m = useMutation({ mutationFn: () => claim(), onError: () => {} });', 'm.mutate()', true, 'lỗi'],
    ['onError chỉ ghi log', 'const m = useMutation({ mutationFn: () => claim(), onError: (e) => console.error(e) });', 'm.mutate()', true, 'lỗi'],
    ['mutateAsync, catch chỉ có chú thích', 'const m = useMutation({ mutationFn: () => claim() }); const go = async () => { try { await m.mutateAsync(); } catch { /* bỏ qua */ } };', 'go()', true, 'lỗi'],
  ])('đỏ: useMutation %s', (_name, body, call, reads, want) => {
    expect(kinds(`${IMPORTS}export function A() { ${body} return <button ${reads ? 'disabled={m.isPending}' : ''} onClick={() => ${call}} />; }`)).toEqual([want]);
  });
  it('đỏ: nút dùng chung bị giấu Promise bằng `void` nên không tự quay được', () => {
    expect(kinds('export const A = () => <Button onPress={() => void login()}>Đăng nhập</Button>;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <ErrorState onRetry={() => void q.refetch()} />;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <EmptyState onCta={() => { void login(); }} />;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <Button onPress={bad ? () => void q.refetch() : retry} />;')).toEqual(['chờ']);
    expect(kinds("export const A = () => <Button onPress={() => (on ? go('/chat') : void openOAChat())} />;")).toEqual(['chờ']);
  });
  it('đỏ: tải lại hoặc đăng nhập bị bỏ Promise ở nút thô, ở nhánh if, ở giữa thân hàm, hay giấu trong prop của thành phần con', () => {
    expect(kinds('export const A = () => <button onClick={() => void q.refetch()}>Thử lại</button>;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <button onClick={() => q.refetch()}>Thử lại</button>;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <Button onPress={() => { if (a) go(); else void openOAChat(); }} />;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <Button onPress={() => { void login(); close(); }} />;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <Button onPress={() => { login().then(go); }} />;')).toEqual(['chờ']);
    expect(kinds('export const A = () => <MiniResult onLogin={() => void login()} />;')).toEqual(['chờ']);
  });
  it('đỏ: trao coreHttp cho hàm của mô-đun khác cũng là gọi API', () => {
    expect(kinds("import { startMiniRound } from '@tubutree/app-core/mini-round';\nexport const A = () => <button onClick={() => { startMiniRound(coreHttp, 'x'); }} />;")).toEqual(['chờ+lỗi']);
  });
  it('xanh: nút thô đọc isFetching; ghi số liệu và làm mới nền không tính', () => {
    expect(kinds('export const A = () => <button aria-busy={q.isFetching} onClick={() => void q.refetch()} />;')).toEqual([]);
    expect(kinds("export const A = () => <Button onPress={() => { void trackEvent('x'); go(); }} />;")).toEqual([]);
    expect(kinds("export const A = () => <Button onPress={() => { close(); void qc.invalidateQueries({ queryKey: ['cart'] }); }} />;")).toEqual([]);
    expect(kinds('export const A = () => <MiniResult onLogin={() => login()} />;')).toEqual([]);
  });
  it('xanh: có trạng thái chờ và có chỗ cho lỗi', () => {
    expect(kinds(`${IMPORTS}export function A() { const m = useMutation({ mutationFn: () => claim(), onError: show }); return <button aria-busy={m.isPending} onClick={() => m.mutate()} />; }`)).toEqual([]);
    expect(kinds(`${IMPORTS}export function A() { const go = async () => { setBusy(true); try { await claim(); } catch (e) { setError(e); } finally { setBusy(false); } }; return <button onClick={go} />; }`)).toEqual([]);
    expect(kinds(`${IMPORTS}export function A() { const go = () => { setView({ kind: 'submitting' }); claim().catch(show); }; return <button onClick={go} />; }`)).toEqual([]);
    expect(kinds('export const A = () => <Button onPress={() => login()} />;')).toEqual([]);
    expect(kinds('export const A = () => <Button loading={busy} onPress={() => void login()} />;')).toEqual([]);
    expect(kinds(`${IMPORTS}export const A = () => <button onClick={() => setOpen(true)} />;`)).toEqual([]);
  });
  it('xanh: Button nhận Promise của lời gọi API thì tự quay, chỉ còn phải bắt lỗi', () => {
    expect(kinds(`${IMPORTS}export const A = () => <Button onPress={() => claim().catch(show)} />;`)).toEqual([]);
    expect(kinds(`${IMPORTS}export const A = () => <Button onPress={() => claim()} />;`)).toEqual(['lỗi']);
  });
});

/** Trang mẫu của bản dev. */
const INTERNAL = /(^|\/)ds-gallery/;
/** Chỗ đã xem và cố ý để vậy, theo `tệp › việc`. Thêm dòng mới phải kèm lý do khách thấy gì; dòng hết đúng thì test đỏ để gỡ. */
const KNOWN: Record<string, string> = {
  // Ba nút dưới chỉ vẽ khi truy vấn lỗi mà chưa có dữ liệu: react-query đưa truy vấn về `pending` ngay lúc tải lại, nên dòng lỗi đổi thành khung chờ.
  'components/geo-picker.tsx › onClick → void provincesQ.refetch(): thiếu chờ': 'ô Tỉnh ghi "Đang tải…" ngay (geo-picker.spec.tsx)',
  'components/geo-picker.tsx › onClick → void communesQ.refetch(): thiếu chờ': 'ô Phường ghi "Đang tải…" ngay (geo-picker.spec.tsx)',
  'components/home/member-card.tsx › onClick → void loyaltyQ.refetch(): thiếu chờ': 'câu lỗi và nút nhường chỗ cho dòng điểm đang tải',
  'components/offers/offers-points-strip.tsx › onClick → void loyalty.refetch(): thiếu chờ': 'câu lỗi và nút nhường chỗ cho khung chờ',
  'components/wishlist-heart.tsx › onClick → void login().catch(()=>undefined).then(()=>{pendingLike.current=f: thiếu chờ':
    'tim đổi màu ngay lúc chạm, lỗi thì có thông báo và tim về như cũ; chưa đăng nhập thì useLoginWithNotice bật thanh trên đỉnh',
  'components/orders/order-csat-card.tsx › onPress → submitOrderCsat: thiếu lỗi': 'câu trả lời 👍 không bắt buộc, khách được cảm ơn và đi tiếp ngay',
  'components/orders/order-csat-card.tsx › onPress → submitOrderCsat: thiếu lỗi (2)': 'như trên, nút 👎',
  'pages/cart.tsx › onRemove → removeCartItem: thiếu chờ': 'DiscontinuedNotice trao Promise cho Button "Xoá" nên nút tự quay (cart.spec.tsx)',
  'pages/cart.tsx › useMutation remove: thiếu lỗi': 'dòng biến mất ngay; useOptimisticCartOptions báo lỗi và trả dòng lại',
  'pages/clips.tsx › onNearEnd → void fetchNextPage(): thiếu chờ': 'tự tải thêm khi lướt gần hết, không phải nút',
  'pages/notifications.tsx › onPress → fetchPurchasedItems({variationId,limit:1}).then((p)=>pickReminderItem(p.items,variationId)).catch: thiếu lỗi':
    'chỉ để mở đúng món; không đọc được thì vẫn mở trang sản phẩm',
  'pages/order-detail.tsx › onPress → void setOaPromptState({promptSeen:true}): thiếu chờ': 'ghi vào bộ nhớ máy, lời mời ẩn ngay',
  'components/game/mini/mini-round-shell.tsx › useMutation startM: thiếu chờ': 'màn chuyển sang pha "starting" ngay lúc chạm',
  'components/game/use-locked-mutation.ts › useMutation: thiếu chờ': 'hook bọc: nơi gọi đọc isPending và tự truyền onError, bộ dò soát ở nơi gọi',
};
/** Thư mục đang được sửa ở nhánh khác (vòng quay, PR 477): bỏ dòng này khi nhánh đó đã vào main và soát xanh. */
const EDITED_ELSEWHERE = /^(components\/event-(wheel|quests)\/|pages\/event-wheel\.tsx$)/;

function scanAll(): Map<string, string> {
  const out = new Map<string, string>();
  const go = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      const rel = path.relative(__dirname, p);
      if (f.isDirectory()) go(p);
      else if (/\.tsx?$/.test(f.name) && !/\.spec\./.test(f.name) && !INTERNAL.test(rel) && !EDITED_ELSEWHERE.test(rel))
        for (const i of scanApiFeedback(rel, fs.readFileSync(p, 'utf8'))) {
          const key = `${rel} › ${i.what}: thiếu ${i.missing.join('+')}`;
          // Nút thứ hai trùng tên việc phải có dòng riêng, không núp sau ngoại lệ của nút thứ nhất.
          let nth = 1;
          while (out.has(nth > 1 ? `${key} (${nth})` : key)) nth += 1;
          out.set(nth > 1 ? `${key} (${nth})` : key, `dòng ${i.line}`);
        }
    }
  };
  for (const d of ['pages', 'components', 'hooks']) go(path.join(__dirname, d));
  return out;
}

describe('màn của khách trong Mini App', () => {
  const found = scanAll();
  it('nút gọi API nào cũng có trạng thái chờ và có chỗ báo lỗi', () => {
    const fresh = [...found].filter(([key]) => !(key in KNOWN)).map(([key, why]) => `${key}: ${why}`);
    expect(fresh, 'Trả Promise cho Button (nút tự quay) hoặc dùng useLockedMutation, và báo lỗi bằng useNotify hay ErrorState').toEqual([]);
  });
  it('danh sách ngoại lệ không giữ dòng đã hết', () => {
    expect(Object.keys(KNOWN).filter((key) => !found.has(key))).toEqual([]);
  });
  it('app gắn NetStatus và mọi request đi qua trackRequest', () => {
    expect(fs.readFileSync(path.join(__dirname, 'components/app.tsx'), 'utf8')).toContain('<NetStatus />');
    expect(fs.readFileSync(path.join(__dirname, 'services/api.ts'), 'utf8')).toMatch(/return trackRequest\(/);
  });
});
