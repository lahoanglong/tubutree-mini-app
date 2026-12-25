import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

/** Trần tổng gói ZMP của dự án: 2.44 MB = 2 442 240 B (2385 KiB). Nâng trần phải sửa số này CÙNG LÚC ở bundle-budget.cjs và ở đây, có chủ duyệt. */
const ZMP_TOTAL_MAX = 2_442_240;
/** Trần file JS lớn nhất (entry) = 312 KiB. */
const ENTRY_MAX = 319_488;

function runBudget(entryBytes, totalBytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-guard-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.js'), Buffer.alloc(entryBytes, 97));
    fs.writeFileSync(path.join(dir, 'mini-a.js'), Buffer.alloc(100, 97));
    fs.writeFileSync(path.join(dir, 'pad.png'), Buffer.alloc(totalBytes - entryBytes - 100, 1));
    const env = { ...process.env, BUNDLE_BUDGET_STRICT: '1' };
    delete env.MINIAPP_TOTAL_WARN_KB;
    delete env.MINIAPP_ENTRY_WARN_KB;
    delete env.GITHUB_STEP_SUMMARY;
    return spawnSync('node', [path.join(root, 'scripts/ci/bundle-budget.cjs'), dir], { env, encoding: 'utf8' }).status;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('bundle-budget strict: đúng trần 2.44 MB thì qua, hơn 1 byte thì đỏ', () => {
  assert.equal(runBudget(200_000, ZMP_TOTAL_MAX), 0);
  assert.equal(runBudget(200_000, ZMP_TOTAL_MAX + 1), 1);
});

test('bundle-budget strict: entry đúng 312 KiB thì qua, hơn 1 byte thì đỏ', () => {
  assert.equal(runBudget(ENTRY_MAX, 1_000_000), 0);
  assert.equal(runBudget(ENTRY_MAX + 1, 1_000_000), 1);
});

test('bundle-budget không bị nâng trần mặc định trên 2.44 MB một cách lặng lẽ', () => {
  const src = fs.readFileSync(path.join(root, 'scripts/ci/bundle-budget.cjs'), 'utf8');
  assert.match(src, /threshold\('MINIAPP_TOTAL_WARN_KB', 2385\)/);
  assert.match(src, /threshold\('MINIAPP_ENTRY_WARN_KB', 312\)/);
});

/**
 * Ảnh `<img>` không có `loading`: dải ảnh ngoài màn đầu phải `loading="lazy"` (LCP và băng thông Mini App).
 * Bảng dưới là số thẻ đã được xét (ảnh đầu trang, QR, xem trước tải lên, lightbox, trang quản trị): thẻ MỚI thiếu `loading` làm test đỏ.
 * Ảnh ngoài màn đầu thì thêm `loading="lazy" decoding="async"`; ảnh LCP thì `loading="eager"`; chỉ khi đúng là ảnh phải hiện ngay mới thêm dòng vào bảng.
 */
const EXEMPT = {
  'apps/miniapp/src/components/avatar-crop-modal.tsx': 1,
  'apps/miniapp/src/components/home/home-header.tsx': 1,
  'apps/miniapp/src/components/image-upload.tsx': 2,
  'apps/miniapp/src/components/qr-code.tsx': 1,
  'apps/miniapp/src/components/recycle-home-pickup.tsx': 1,
  'apps/miniapp/src/components/review-media-lightbox.tsx': 1,
  'apps/miniapp/src/components/share-poster.tsx': 1,
  'apps/miniapp/src/components/ui/avatar.tsx': 1,
  'apps/miniapp/src/components/ui/shop-header.tsx': 1,
  'apps/miniapp/src/pages/about.tsx': 1,
  'apps/miniapp/src/pages/bank-payment.tsx': 1,
  'apps/miniapp/src/pages/guide-article.tsx': 1,
  'apps/web/src/app/admin/catalog-wp-images/wp-image-triage.tsx': 1,
  'apps/web/src/app/admin/link-ngan/short-links-desk.tsx': 1,
  'apps/web/src/app/gio/[code]/og-card.tsx': 1,
  'apps/web/src/app/gioi-thieu/about-view.tsx': 1,
  'apps/web/src/app/hoan-tien/page.tsx': 1,
  'apps/web/src/app/merchant/image-url-field.tsx': 1,
  'apps/web/src/app/merchant/page.tsx': 3,
  'apps/web/src/app/s/[slug]/og-card.tsx': 2,
  'apps/web/src/app/thanh-toan/bank-transfer-panel.tsx': 1,
  'apps/web/src/components/account/avatar-crop-sheet.tsx': 1,
  'apps/web/src/components/account/profile-avatar.tsx': 1,
  'apps/web/src/components/admin/admin-image.tsx': 2,
  'apps/web/src/components/admin/articles-card.tsx': 1,
  'apps/web/src/components/admin/campaigns-tab.tsx': 1,
  'apps/web/src/components/admin/clips-card.tsx': 1,
  'apps/web/src/components/admin/dealer-app-image.tsx': 1,
  'apps/web/src/components/admin/external-insert-qr-card.tsx': 1,
  'apps/web/src/components/admin/external-photo-claims.tsx': 2,
  'apps/web/src/components/admin/payroll-admin-tab.tsx': 1,
  'apps/web/src/components/admin/product-story-studio.tsx': 2,
  'apps/web/src/components/admin/reviews-tab.tsx': 2,
  'apps/web/src/components/admin/storefronts-tab.tsx': 2,
  'apps/web/src/components/admin/story-roi-cutout.tsx': 1,
  'apps/web/src/components/admin/support-chat/bridge-card.tsx': 1,
  'apps/web/src/components/admin/support-chat/conversation-detail.tsx': 1,
  'apps/web/src/components/admin/support-chat/qr-modal.tsx': 1,
  'apps/web/src/components/affiliate/share-poster.tsx': 1,
  'apps/web/src/components/affiliate/storefront-image-upload.tsx': 1,
  'apps/web/src/components/affiliate/storefront-share.tsx': 1,
  'apps/web/src/components/affiliate/storefront-sheets.tsx': 1,
  'apps/web/src/components/articles/article-image.tsx': 1,
  'apps/web/src/components/badge-image.tsx': 1,
  'apps/web/src/components/brand-owner/brand-image-field.tsx': 1,
  'apps/web/src/components/community/image-upload.tsx': 1,
  'apps/web/src/components/evidence-upload.tsx': 1,
  'apps/web/src/components/mini/shop-header.tsx': 1,
  'apps/web/src/components/recycle/recycle-home-pickup.tsx': 1,
  'apps/web/src/components/review-media-lightbox.tsx': 1,
  'apps/web/src/components/staff/payroll-hub.tsx': 1,
  'apps/web/src/components/support-chat/message-list.tsx': 1,
  'apps/web/src/components/ui/qr-code.tsx': 1,
};

test('không có thẻ <img> mới thiếu thuộc tính loading', () => {
  const files = execFileSync('git', ['ls-files', 'apps/web/src/**/*.tsx', 'apps/miniapp/src/**/*.tsx'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !/spec|test/.test(f));
  const found = {};
  for (const f of files) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of s.matchAll(/<img\b[\s\S]*?\/>/g)) if (!/loading=/.test(m[0])) found[f] = (found[f] ?? 0) + 1;
  }
  const over = Object.entries(found).filter(([f, n]) => n > (EXEMPT[f] ?? 0)).map(([f, n]) => `${f}: ${n} thẻ, cho phép ${EXEMPT[f] ?? 0}`);
  assert.deepEqual(over, []);
});
