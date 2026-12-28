#!/usr/bin/env -S npx tsx
/**
 * Kiểm ảnh của mọi câu chuyện viết sẵn (chỉ đọc, gọi HEAD tới máy chủ ảnh công khai). Ảnh `/public-image/...?v=` trỏ theo ô ảnh của món:
 * catalog thay ảnh ở ô đó thì API vẫn trả 200 nhưng là ảnh khác, và chỉ nhận ra qua `Cache-Control` không còn `immutable`.
 *   npx tsx scripts/audit/story-images.ts [https://api.tubutree.com/api]
 */
import { storyParts } from '../../packages/app-core/src/commerce/story-parts';
import { FIVE_PART_STORIES } from '../../packages/app-core/src/commerce/story-presets-launch';

const api = process.argv[2] ?? 'https://api.tubutree.com/api';

async function main(): Promise<void> {
  const users = new Map<string, string[]>();
  for (const [slug, config] of Object.entries(FIVE_PART_STORIES)) {
    for (const p of storyParts(config) ?? []) users.set(p.photoUrl, [...(users.get(p.photoUrl) ?? []), `${slug}:${p.part}`]);
  }
  let bad = 0;
  for (const [url, by] of users) {
    const own = url.startsWith('/');
    const res = await fetch(own ? `${api}${url}` : url, { method: 'HEAD' }).catch(() => null);
    const problem = !res?.ok ? `không mở được (${res?.status ?? 'mạng'})` : own && !res.headers.get('cache-control')?.includes('immutable') ? 'ảnh ở ô này đã đổi' : null;
    if (!problem) continue;
    bad += 1;
    console.log(`${problem}: ${url} ← ${by.join(', ')}`);
  }
  console.log(`${users.size} ảnh, ${bad} ảnh hỏng`);
  if (bad > 0) process.exitCode = 1;
}

void main();
