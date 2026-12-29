import { mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { tourEntries } from './tour';
import { installVisualMode, settle } from './visual';

const KEYS = ['/feed', '/feed/events', '/feed/:id', '/recycle/rules', '/recycle/new', '/recycle/points', '/recycle/requests', '/recycle/r/:id', '/recycle/r/:id/edit', '/recycle/done/:id', '/clips/:id'];

export const ANH_ENTRIES = tourEntries().filter((e) => KEYS.includes(e.key));

const RULES = 'THỂ LỆ MẪU\n\n1. Chương trình là gì\nTubu Tree nhận lại một số loại rác sạch và cộng Điểm Xanh.\n\n2. Rác nào được nhận\n- Thùng carton: sạch, khô, gấp gọn.\n- Vỏ hộp sữa: đã rửa sạch, ép dẹt.\n\n3. Khi nào được cộng điểm\nĐiểm Xanh chỉ cộng sau khi kho nhận và kiểm đúng số lượng.';

export function themTheLe(api: MockApi): void {
  api.get('/waste/rules', { text: RULES });
}

export async function chup(page: Page, app: string, key: string, width: number): Promise<void> {
  const dir = `anh-man-con/${process.env.ANH_NHAN ?? 'sau'}`;
  mkdirSync(dir, { recursive: true });
  await settle(page);
  const name = key.replace(/^\//, '').replace(/[/:]+/g, '_');
  await page.screenshot({ path: `${dir}/${app}-${name}@${width}.jpg`, type: 'jpeg', quality: 70, scale: 'css', fullPage: true });
}

export { installVisualMode };
