/* global fetch */
// Luồng chủ dùng: nhập 9 bài NHÁP → /admin/cam-nang xem trước, sửa, Đăng, Gỡ → bình luận chờ duyệt → duyệt/ẩn/xoá/ghim → quyền ADMIN vs MARKETING vs CSKH.
// Cần hạ tầng local tạm (xem /tmp/t4-infra-up2.sh) và /tmp/t4-admin-tokens.json. KHÔNG dùng với PROD.
import { chromium, asRole, guestContext, COVER, shot, WEB, API, tokens, note } from './admin-publish-shots.mjs';

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); note(`${ok ? 'OK ' : 'LỖI'} ${name}${extra ? ' | ' + extra : ''}`); };
const api = async (role, method, path, body) => {
  const res = await fetch(`${API}/api${path}`, { method, headers: { authorization: `Bearer ${tokens[role].token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* bỏ qua */ }
  return { status: res.status, json };
};
const pub = async (slug) => (await fetch(`${API}/api/articles/${slug}`)).status;
const wait = (p, ms = 1200) => p.waitForTimeout(ms);
const publicComments = async (slug) => (await fetch(`${API}/api/articles/${slug}/comments`)).json();

const browser = await chromium.launch({ headless: true });
const SLUG4 = 'rua-tay-5-buoc-20-giay';
const SLUG1 = 'huong-lieu-56-chat-ghi-nhan-chau-au';

async function openEditor(p, titlePart) {
  await p.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p);
  await p.locator('li', { hasText: titlePart }).first().getByRole('button', { name: 'Sửa' }).click();
  await wait(p, 2000);
}
async function fillPublishFields(p, topicLabel) {
  await p.getByLabel(/Chủ đề \(cần có/).selectOption({ label: topicLabel });
  await p.getByLabel(/Ảnh đại diện/).fill(COVER);
  await p.getByLabel(/Chữ thay thế ảnh/).fill('Biểu tượng Tubu Tree (ảnh thử)');
  for (const c of await p.getByLabel(/Đã xem lại từ/).all()) await c.check();
}
const confirmDialog = async (p, accept = true) => { await p.locator(`[role="alertdialog"] [data-confirm="${accept ? 'accept' : 'cancel'}"]`).click(); await wait(p, 1500); };

// ───────────── 1. ADMIN: danh sách nháp, xem trước, sửa, đăng, gỡ
{
  const ctx = await asRole(browser, 'admin');
  const p = await ctx.newPage();
  await p.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p);
  const rows = await p.locator('li', { hasText: 'Nháp' }).count();
  check('1.1 danh sách bài ở /admin/cam-nang: 9 bài trạng thái Nháp', rows >= 9, `đếm ${rows}`);
  await shot(p, '01-danh-sach-9-bai-nhap');

  await openEditor(p, 'Rửa tay đúng cách');
  await shot(p, '02-mo-bai-de-sua');
  await p.getByRole('button', { name: 'Xem trước' }).click();
  await wait(p, 1500);
  check('1.2 xem trước hiện thân bài (có đề mục "Khi nào nên rửa tay")', (await p.getByText('Khi nào nên rửa tay').count()) > 0);
  await shot(p, '03-xem-truoc');
  await p.getByRole('button', { name: 'Sửa HTML' }).click();

  const publishBtn = p.getByRole('button', { name: 'Đăng', exact: true });
  check('1.3 chưa đủ điều kiện: nút Đăng bị khoá', await publishBtn.isDisabled());
  const why = await p.locator('text=/Chưa đăng được, còn thiếu/').first().innerText().catch(() => '');
  check('1.4 lời báo thiếu gì (ảnh bìa, chủ đề...) hiện rõ', why.includes('ảnh bìa') && why.includes('chủ đề'), why);
  await shot(p, '04-chua-dang-duoc-vi-thieu');

  await fillPublishFields(p, 'Da tay & rửa chén');
  await p.getByLabel('Từ khoá chính').fill('rửa tay đúng cách');
  await shot(p, '05-dien-chu-de-anh-bia-tich-tu-canh-bao');
  check('1.5 điền chủ đề + ảnh bìa + tích các từ cảnh báo: nút Đăng mở', await publishBtn.isEnabled());
  await p.getByRole('button', { name: 'Lưu nháp' }).click();
  await wait(p, 1800);
  await shot(p, '06-sau-khi-luu-nhap');
  check('1.6 lưu nháp xong, khách VẪN chưa thấy bài (API công khai 404)', (await pub(SLUG4)) === 404, `status ${await pub(SLUG4)}`);

  await publishBtn.click();
  await wait(p, 2500);
  await shot(p, '07-sau-khi-bam-dang');
  check('1.7 bấm Đăng: API công khai trả 200', (await pub(SLUG4)) === 200, `status ${await pub(SLUG4)}`);

  const guest = await (await guestContext(browser)).newPage();
  await guest.goto(`${WEB}/cam-nang/${SLUG4}`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(guest);
  check('1.8 trang /cam-nang/<slug> của khách mở được, có tiêu đề bài', (await guest.locator('h1').first().innerText()).includes('Rửa tay'));
  await shot(guest, '08-trang-bai-cua-khach-sau-khi-dang');
  const listGuest = await (await fetch(`${API}/api/articles`)).json();
  check('1.9 bài xuất hiện ở danh sách /cam-nang của khách', listGuest.data.some((a) => a.slug === SLUG4));

  await openEditor(p, 'Rửa tay đúng cách');
  await shot(p, '09-bai-dang-hien-nut-go-bai');
  await p.getByRole('button', { name: 'Gỡ bài' }).click();
  await wait(p, 800);
  await shot(p, '10-hoi-xac-nhan-go-bai');
  await confirmDialog(p, true);
  check('1.10 Gỡ bài: khách không còn thấy (API công khai 404)', (await pub(SLUG4)) === 404, `status ${await pub(SLUG4)}`);
  await shot(p, '11-sau-khi-go-bai');
  await ctx.close();
}

// ───────────── 2. Đăng lại 2 bài để có chỗ bình luận (admin)
{
  const ctx = await asRole(browser, 'admin');
  const p = await ctx.newPage();
  await openEditor(p, 'Rửa tay đúng cách');
  await p.getByRole('button', { name: 'Đăng', exact: true }).click();
  await wait(p, 2500);
  check('2.1 đăng lại bài rửa tay', (await pub(SLUG4)) === 200);
  await openEditor(p, 'Hương liệu trong mỹ phẩm');
  await fillPublishFields(p, 'Sống xanh');
  await p.getByRole('button', { name: 'Đăng', exact: true }).click();
  await wait(p, 2500);
  check('2.2 đăng bài hương liệu (đủ chủ đề, ảnh bìa, 4 sản phẩm)', (await pub(SLUG1)) === 200);
  await ctx.close();
}

// ───────────── 3. Khách bình luận: cờ duyệt trước BẬT → chờ duyệt
const cmts = {};
{
  const ctx = await asRole(browser, 'khach1');
  const p = await ctx.newPage();
  await p.goto(`${WEB}/cam-nang/${SLUG4}`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p, 2000);
  await p.locator('textarea[data-comment-composer="root"]').fill('Bài viết rõ ràng, cảm ơn Tubu Tree đã tóm tắt từ nguồn gốc.');
  await shot(p, '12-khach-dang-nhap-viet-binh-luan');
  await p.getByRole('button', { name: 'Gửi bình luận' }).click();
  await wait(p, 2000);
  const pendingNote = await p.locator('[role="status"]').allInnerTexts();
  check('3.1 duyệt trước BẬT: khách thấy lời "đang chờ duyệt"', pendingNote.join(' ').includes('chờ duyệt'), pendingNote.join(' '));
  await shot(p, '13-binh-luan-cho-duyet-khach-thay-loi-bao');
  const publicList = await publicComments(SLUG4);
  check('3.2 bình luận CHƯA hiện công khai', publicList.total === 0, `total ${publicList.total}`);
  await ctx.close();
}
for (const [role, body] of [['khach2', 'Mình thấy phần 5 bước rất dễ nhớ.'], ['khach2', 'Gọi mình 0900000999 hoặc xem http://spam.example/khuyen-mai nhé.']]) {
  const r = await api(role, 'POST', `/articles/${SLUG4}/comments`, { body });
  check(`3.3 ${role} gửi bình luận qua API → ${r.json?.status}`, r.json?.status === 'PENDING', `status ${r.status}`);
}

// ───────────── 4. ADMIN duyệt bình luận
{
  const ctx = await asRole(browser, 'admin');
  const p = await ctx.newPage();
  await p.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p);
  await p.getByRole('button', { name: 'Bình luận' }).first().click();
  await wait(p, 1800);
  const items = await p.locator('[data-testid="admin-comment"]').count();
  check('4.1 tab Bình luận / Chờ duyệt: có 3 bình luận chờ', items === 3, `đếm ${items}`);
  const spamText = await p.locator('[data-testid="admin-comment"]', { hasText: 'spam.example' }).first().innerText().catch(() => '');
  check('4.2 bình luận có SĐT: số đã bị che trước khi lưu (không còn 0900000999 đầy đủ)', spamText !== '' && !spamText.includes('0900000999'), spamText.replace(/\s+/g, ' ').slice(0, 160));
  check('4.3 bình luận có link lạ mang nhãn "Có link lạ"', spamText.includes('Có link lạ'));
  await shot(p, '14-tab-binh-luan-cho-duyet');

  await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).getByRole('button', { name: 'Hiện' }).click();
  await wait(p, 1500);
  const afterShow = await publicComments(SLUG4);
  check('4.4 bấm Hiện: bình luận xuất hiện công khai', afterShow.total === 1, `total ${afterShow.total}`);
  cmts.first = afterShow.items[0]?.id;
  await shot(p, '15-sau-khi-bam-hien');

  await p.locator('[data-testid="admin-comment"]', { hasText: 'spam.example' }).getByRole('button', { name: 'Xoá' }).click();
  await wait(p, 700);
  await shot(p, '16-hoi-xac-nhan-xoa');
  await confirmDialog(p, true);
  check('4.5 Xoá có hộp xác nhận; xoá xong bình luận rời hàng chờ', (await p.locator('[data-testid="admin-comment"]', { hasText: 'spam.example' }).count()) === 0);
  await shot(p, '17-sau-khi-xoa');

  await p.getByRole('button', { name: 'Đang hiện' }).click();
  await wait(p, 1500);
  await shot(p, '18-muc-dang-hien');
  await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).getByRole('button', { name: 'Ghim' }).click();
  await wait(p, 1500);
  const pinned = await publicComments(SLUG4);
  check('4.6 Ghim: bình luận có isPinned = true công khai', pinned.items[0]?.isPinned === true);
  await shot(p, '19-sau-khi-ghim');

  for (const role of ['khach2', 'marketing', 'cskh']) await api(role, 'POST', `/articles/comments/${cmts.first}/report`, { reason: 'spam' });
  await p.getByRole('button', { name: 'Bị báo' }).click();
  await wait(p, 1500);
  const reported = await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).count();
  check('4.7 bình luận ĐANG GHIM đủ 3 báo cáo: vào mục "Bị báo" nhưng KHÔNG bị ẩn', reported === 1 && (await publicComments(SLUG4)).total === 1);
  await shot(p, '20-muc-bi-bao');
  await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).getByRole('button', { name: 'Bỏ qua báo cáo' }).click();
  await wait(p, 1500);
  check('4.8 "Bỏ qua báo cáo": rời mục Bị báo', (await p.locator('[data-testid="admin-comment"]').count()) === 0);

  await p.getByRole('button', { name: 'Đang hiện' }).click();
  await wait(p, 1500);
  await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).getByRole('button', { name: 'Ẩn' }).click();
  await wait(p, 1500);
  check('4.9 Ẩn: bình luận biến khỏi trang công khai', (await publicComments(SLUG4)).total === 0);
  await p.getByRole('button', { name: 'Đã ẩn' }).click();
  await wait(p, 1500);
  await shot(p, '21-muc-da-an');
  await p.locator('[data-testid="admin-comment"]', { hasText: 'Bài viết rõ ràng' }).getByRole('button', { name: 'Hiện' }).click();
  await wait(p, 1500);
  check('4.10 Hiện lại từ mục Đã ẩn: bình luận hiện công khai trở lại', (await publicComments(SLUG4)).total === 1);
  await ctx.close();
}

// ───────────── 5. Quyền: MARKETING, CSKH, khách
{
  const ctx = await asRole(browser, 'marketing');
  const p = await ctx.newPage();
  await p.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p, 2000);
  const tabs = await p.locator('div[role="group"] button').allInnerTexts();
  check('5.1 MARKETING thấy tab Bài viết và Bình luận, KHÔNG thấy Video/Hiệu quả', tabs.includes('Bình luận') && !tabs.includes('Video') && !tabs.includes('Hiệu quả'), tabs.join(','));
  await shot(p, '22-marketing-vao-cam-nang');
  await openEditor(p, 'Giặt quần áo cho bé');
  const btns = (await p.locator('button').allInnerTexts()).map((x) => x.trim());
  check('5.2 MARKETING trong bài nháp: có "Gửi duyệt", KHÔNG có nút "Đăng"', btns.includes('Gửi duyệt') && !btns.includes('Đăng'), btns.filter((b) => /Gửi|Đăng|Lưu/.test(b)).join(' | '));
  await shot(p, '23-marketing-soan-bai-chi-gui-duyet');
  const adminList = await api('admin', 'GET', '/admin/articles');
  const target = adminList.json.find((a) => a.slug.startsWith('giat-quan-ao'));
  const pubTry = await api('marketing', 'POST', `/admin/articles/${target.id}/publish`, { warnAck: [] });
  check('5.3 API: MARKETING gọi Đăng bị từ chối (403)', pubTry.status === 403, `status ${pubTry.status}`);
  await ctx.close();

  const c2 = await asRole(browser, 'marketing');
  const pm = await c2.newPage();
  await pm.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(pm, 1500);
  await api('khach1', 'POST', `/articles/${SLUG4}/comments`, { body: 'Câu hỏi: nước ấm hay lạnh đều được phải không?' });
  await pm.getByRole('button', { name: 'Bình luận' }).first().click();
  await wait(pm, 1800);
  check('5.4 MARKETING thấy hàng chờ duyệt bình luận', (await pm.locator('[data-testid="admin-comment"]').count()) >= 1);
  await pm.locator('[data-testid="admin-comment"]').first().getByRole('button', { name: 'Hiện' }).click();
  await wait(pm, 1500);
  check('5.5 MARKETING duyệt (Hiện) được bình luận chờ duyệt', (await publicComments(SLUG4)).total === 2);
  await shot(pm, '24-marketing-duyet-binh-luan');
  await c2.close();
}
{
  const ctx = await asRole(browser, 'cskh');
  const p = await ctx.newPage();
  await p.goto(`${WEB}/admin/cam-nang`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p, 2500);
  check('5.6 nhân viên CSKH: bị từ chối bằng câu rõ ràng', (await p.getByText('Chỉ quản trị viên và nhân viên nhóm Marketing').count()) > 0);
  await shot(p, '25-cskh-bi-tu-choi');
  const mod = await api('cskh', 'GET', '/admin/article-comments?status=PENDING');
  check('5.7 API: CSKH gọi danh sách duyệt bình luận bị từ chối (403)', mod.status === 403, `status ${mod.status}`);
  const guestMod = await fetch(`${API}/api/admin/article-comments?status=PENDING`);
  check('5.8 API: không đăng nhập bị từ chối (401)', guestMod.status === 401, `status ${guestMod.status}`);
  await ctx.close();
}

// ───────────── 6. Trang bài của khách sau khi duyệt
{
  const ctx = await guestContext(browser);
  const p = await ctx.newPage();
  await p.goto(`${WEB}/cam-nang/${SLUG4}`, { waitUntil: 'networkidle', timeout: 120000 });
  await wait(p, 2000);
  check('6.1 trang bài của khách hiện số bình luận ở tiêu đề khối', (await p.locator('[data-testid="article-comments"] h2').innerText()).includes('2'));
  await shot(p, '26-trang-bai-sau-khi-duyet-binh-luan');
  await p.goto(`${WEB}/cam-nang`, { waitUntil: 'networkidle' });
  await wait(p, 1500);
  check('6.2 thẻ bài ở danh sách /cam-nang hiện "N bình luận"', (await p.locator('[data-testid="article-card-comments"]').count()) >= 1);
  await shot(p, '27-danh-sach-cam-nang-co-so-binh-luan');
  await ctx.close();
}

await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\nTỔNG: ${results.length - bad.length}/${results.length} bước đạt${bad.length ? '; LỖI: ' + bad.map((b) => b.name).join(' ; ') : ''}`);
process.exitCode = bad.length ? 1 : 0;
