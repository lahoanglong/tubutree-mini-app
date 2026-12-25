import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanApiFeedback } from './api-feedback-guard.scan';

const kinds = (code: string) => scanApiFeedback('x.tsx', code).map((i) => i.missing.join('+'));
const IMPORTS = "import { claim } from '@tubutree/app-core/api/coupon';\nimport { coreHttp } from '@/lib/core-http';\n";

describe('bộ dò nút gọi API im lặng', () => {
  it('đỏ: bấm là gọi API, không trạng thái chờ, không bắt lỗi', () => {
    expect(kinds(`${IMPORTS}export const A = () => <button onClick={async () => { await claim(coreHttp); }}>Nhận</button>;`)).toEqual(['chờ+lỗi']);
  });
  it('đỏ: lỗi bị nuốt', () => {
    expect(kinds(`${IMPORTS}export function A() { const [busy, setBusy] = useState(false); const go = async () => { setBusy(true); try { await claim(coreHttp); } catch {} setBusy(false); }; return <button onClick={go} />; }`)).toEqual(['lỗi']);
    expect(kinds(`${IMPORTS}export function A() { const [busy, setBusy] = useState(false); const go = () => { setBusy(true); claim(coreHttp).catch(() => undefined); }; return <button onClick={go} />; }`)).toEqual(['lỗi']);
  });
  it('đỏ: đi qua hàm trung gian cùng tệp cũng thấy', () => {
    expect(kinds(`${IMPORTS}export function A() { const send = async () => { await claim(coreHttp); }; const go = () => { void send(); }; return <Button onPress={() => go()} />; }`)).toEqual(['chờ+lỗi']);
  });
  it('đỏ: useMutation không ai đọc isPending, không onError', () => {
    expect(kinds(`${IMPORTS}export function A() { const m = useMutation({ mutationFn: () => claim(coreHttp) }); return <button onClick={() => m.mutate()} />; }`)).toEqual(['chờ+lỗi']);
    expect(kinds(`${IMPORTS}export function A() { const m = useLockedMutation({ mutationFn: () => claim(coreHttp), onError: show }); return <button onClick={() => m.mutate()} />; }`)).toEqual(['chờ']);
  });
  it.each([
    ['onError trả undefined', 'const m = useMutation({ mutationFn: () => claim(coreHttp), onError: () => undefined });', 'm.mutate()'],
    ['onError rỗng', 'const m = useMutation({ mutationFn: () => claim(coreHttp), onError: () => {} });', 'm.mutate()'],
    ['onError dạng phương thức rỗng', 'const m = useMutation({ mutationFn: () => claim(coreHttp), onError() {} });', 'm.mutate()'],
    ['onError chỉ ghi log', 'const m = useMutation({ mutationFn: () => claim(coreHttp), onError: (e) => console.error(e) });', 'm.mutate()'],
    ['onError rỗng ở chỗ gọi', 'const m = useMutation({ mutationFn: () => claim(coreHttp) });', 'm.mutate(undefined, { onError: () => undefined })'],
    ['mutateAsync, catch chỉ có chú thích', 'const m = useMutation({ mutationFn: () => claim(coreHttp) }); const go = async () => { try { await m.mutateAsync(); } catch { /* bỏ qua */ } };', 'go()'],
    ['mutateAsync không bắt, catch ở việc khác', 'const m = useMutation({ mutationFn: () => claim(coreHttp) }); const other = () => { try { read(); } catch { show(); } };', 'm.mutateAsync()'],
  ])('đỏ: %s', (_name, body, call) => {
    expect(kinds(`${IMPORTS}export function A() { ${body} return <button disabled={m.isPending} onClick={() => ${call}} />; }`)).toEqual(['lỗi']);
  });
  it.each([
    ['chỉ có chú thích', '/* bỏ qua */'],
    ['chỉ ghi log', 'console.log(e);'],
    ['chỉ return', 'return;'],
  ])('đỏ: gọi thẳng, catch %s', (_name, body) => {
    expect(kinds(`${IMPORTS}export function A() { const go = async () => { setBusy(true); try { await claim(coreHttp); } catch (e) { ${body} } }; return <button onClick={go} />; }`)).toEqual(['lỗi']);
  });
  it.each([
    ['fetch gọi thẳng', 'await fetch(url);'],
    ['window.fetch', 'await window.fetch(url);'],
  ])('đỏ: %s', (_name, body) => {
    expect(kinds(`export const A = () => <button onClick={async () => { ${body} }}>Tải</button>;`)).toEqual(['chờ+lỗi']);
  });
  it('đỏ: prop onUse của nút dùng mã', () => {
    expect(kinds(`${IMPORTS}export const A = () => <Ticket onUse={async () => { await claim(coreHttp); }} />;`)).toEqual(['chờ+lỗi']);
  });
  it.each(['@/lib/guest-checkout/api', '../lib/guest-checkout/api'])('đỏ: mô-đun API nằm trong thư mục con (%s)', (from) => {
    expect(kinds(`import { guestReorder } from '${from}';\nexport const A = () => <button onClick={async () => { await guestReorder(code); }} />;`)).toEqual(['chờ+lỗi']);
  });
  it('xanh: refetch và hàm tự đặt tên gần giống không phải fetch', () => {
    expect(kinds('export const A = () => <button onClick={() => { void refetch(); prefetch(url); }} />;')).toEqual([]);
  });
  it('xanh: lỗi có người lo ở chỗ gọi', () => {
    const m = 'const m = useMutation({ mutationFn: () => claim(coreHttp) });';
    const tapped = (call: string) => kinds(`${IMPORTS}export function A() { ${m} return <button disabled={m.isPending} onClick={async () => { ${call} }} />; }`);
    expect(tapped('m.mutate(undefined, { onError: (e) => setMsg(e) });')).toEqual([]);
    expect(tapped('try { await m.mutateAsync(); } catch (e) { setMsg(e); }')).toEqual([]);
    expect(tapped('m.mutateAsync().catch(show);')).toEqual([]);
  });
  it('xanh: có trạng thái chờ và có chỗ cho lỗi', () => {
    expect(kinds(`${IMPORTS}export function A() { const m = useMutation({ mutationFn: () => claim(coreHttp), onError: show }); return <button aria-busy={m.isPending} onClick={() => m.mutate()} />; }`)).toEqual([]);
    expect(kinds(`${IMPORTS}export function A() { const go = async () => { setBusy(true); try { await claim(coreHttp); } catch (e) { setError(e); } finally { setBusy(false); } }; return <button onClick={go} />; }`)).toEqual([]);
    expect(kinds(`${IMPORTS}export const A = () => <button onClick={() => setOpen(true)} />;`)).toEqual([]);
  });
});

/** Khu nội bộ (quản trị, gian hàng, nhân viên) và trang mẫu: không phải màn của khách mua. */
const INTERNAL = /(^|\/)(admin|merchant|staff|nhan-vien|ds-gallery|test-utils)(\/|$)|(^|\/)(admin|merchant)-/;
/**
 * Chỗ đã xem và cố ý để vậy, theo `tệp › việc`. Thêm dòng mới phải kèm lý do khách thấy gì; dòng hết đúng thì test đỏ để gỡ.
 */
const KNOWN: Record<string, string> = {
  'app/tai-khoan/thong-bao/page.tsx › useMutation readMut': 'Đánh dấu đã đọc là việc nền khi khách mở tin; hỏng thì danh sách và số chưa đọc tải lại theo máy chủ.',
  'components/game/arcade-game-overlay.tsx › onPress → startArcade(coreHttp, gameId).then': 'Ván chạy ngay trên máy, không chờ mã; xin mã hỏng thì màn kết quả báo chưa lưu được điểm.',
  'components/game/home-quiz-sheet.tsx › onPress → completeHomeQuiz': 'Trạng thái chờ nằm ở `claim` = "saving", khối lỗi có nút thử lại biến mất ngay khi bấm.',
  'components/game/mini/mini-round-shell.tsx › useMutation startM': 'Trạng thái chờ là pha "starting" của máy trạng thái ván chơi.',
  'components/game/use-locked-mutation.ts › useMutation': 'Chính là hook bọc: `isPending` trả ra ngoài qua `...rest`.',
  'components/game-album/album-screen.tsx › onRetry → submitAlbumReview(coreHttp, r.roundId!, answers).then': 'Bấm là màn chuyển sang pha "submitting" có dòng đang nộp bài.',
};
/** Thư mục đang được sửa ở nhánh khác (vòng quay, 24/12): bỏ dòng này khi nhánh đó đã vào main và soát xanh. */
const EDITED_ELSEWHERE = /^components\/event-wheel(\/|$)/;

function scanAll(): Map<string, string> {
  const out = new Map<string, string>();
  const go = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      const rel = path.relative(__dirname, p);
      if (INTERNAL.test(rel) || EDITED_ELSEWHERE.test(rel)) continue;
      if (f.isDirectory()) go(p);
      else if (/\.tsx?$/.test(f.name) && !/\.spec\./.test(f.name))
        for (const i of scanApiFeedback(rel, fs.readFileSync(p, 'utf8'))) out.set(`${rel} › ${i.what}`, `dòng ${i.line}, thiếu ${i.missing.join(' và ')}`);
    }
  };
  for (const d of ['app', 'components', 'lib']) go(path.join(__dirname, d));
  return out;
}

describe('màn của khách', () => {
  const found = scanAll();
  it('nút gọi API nào cũng có trạng thái chờ và có chỗ báo lỗi', () => {
    const fresh = [...found].filter(([key]) => !(key in KNOWN)).map(([key, why]) => `${key}: ${why}`);
    expect(fresh, 'Dùng useLockedMutation (isPending + onError), hoặc usePressLock kèm ErrorState').toEqual([]);
  });
  it('danh sách ngoại lệ không giữ dòng đã hết', () => {
    expect(Object.keys(KNOWN).filter((key) => !found.has(key))).toEqual([]);
  });
});
