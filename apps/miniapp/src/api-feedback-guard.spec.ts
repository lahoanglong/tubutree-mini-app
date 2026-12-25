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
  'components/wishlist-heart.tsx › onClick → addWishlist': 'tim đổi màu ngay lúc chạm; lỗi thì có thông báo và tim trở lại như cũ',
  'pages/cart.tsx › onRemove → removeCartItem': 'DiscontinuedNotice trao Promise cho Button "Xoá" nên nút tự quay (cart.spec.tsx)',
  'pages/cart.tsx › useMutation remove': 'dòng biến mất ngay; useOptimisticCartOptions báo lỗi và trả dòng lại',
  'pages/notifications.tsx › onPress → fetchPurchasedItems({variationId,limit:1}).then((p)=>pickReminderItem(p.items,variationId)).catch':
    'chỉ để mở đúng món; không đọc được thì vẫn mở trang sản phẩm',
  'components/game/mini/mini-round-shell.tsx › useMutation startM': 'màn chuyển sang pha "starting" ngay lúc chạm',
  'components/game/use-locked-mutation.ts › useMutation': 'hook bọc: nơi gọi đọc isPending và tự truyền onError, bộ dò soát ở nơi gọi',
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
        for (const i of scanApiFeedback(rel, fs.readFileSync(p, 'utf8'))) out.set(`${rel} › ${i.what}`, `dòng ${i.line}, thiếu ${i.missing.join(' và ')}`);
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
