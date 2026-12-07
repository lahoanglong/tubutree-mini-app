/**
 * Bản nháp B2C cho thực đơn Chợ Deli (khu Thực phẩm "Giao bởi Chợ Deli"). CHỈ ĐỌC: đọc thực đơn Chợ Deli (GET), đổi từng món sỉ sang gói lẻ + giá lẻ
 * + tên/mô tả/mẹo bảo quản (Claude khi có ANTHROPIC_API_KEY, không thì chữ có sẵn) + soát ảnh; in tóm tắt và ghi JSON để người duyệt. Không ghi DB, không gọi PROD.
 *
 *   pnpm --filter @tubutree/api chodeli:b2c -- --branch=HCM [--out=/tmp/chodeli-b2c.json] [--r2-host=img.tubutree.com] [--no-ai]
 *
 * Cần CHODELI_BASE_URL. Thoát 0 xong, 1 lỗi, 2 thiếu tham số. Món `NO_PACKS` (không đọc được khối lượng sỉ) đứng ngoài khu cho tới khi người xem.
 */
import { writeFileSync } from 'node:fs';
import { AnthropicClient } from '../../ai-advisor/anthropic.client';
import { ChodeliMenuClient } from './chodeli-client';
import { chodeliFeedSchema, chodeliItemSchema } from './chodeli-feed.schema';
import { CHODELI_SKU_PREFIX, isMuaHoSku, toVnd } from './chodeli-plan';
import { curateB2c, type B2cDraft, type B2cSource } from './chodeli-b2c';

const argOf = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

async function main(): Promise<number> {
  const branch = argOf('branch') ?? process.env.CHODELI_BRANCH_CODE ?? '';
  if (!branch) {
    console.error('Thiếu --branch=<mã chi nhánh> (hoặc CHODELI_BRANCH_CODE).');
    return 2;
  }
  const out = argOf('out') ?? '/tmp/chodeli-b2c.json';
  const r2 = argOf('r2-host');
  const env = { get: (k: string) => process.env[k] } as never;
  const anthropic = new AnthropicClient(env);
  const useAi = !process.argv.includes('--no-ai') && anthropic.isConfigured();

  const feed = chodeliFeedSchema.parse(await new ChodeliMenuClient(process.env.CHODELI_BASE_URL).fetchMenu(branch));
  const sources: B2cSource[] = [];
  for (const raw of feed.items) {
    const item = chodeliItemSchema.safeParse(raw);
    if (!item.success) continue;
    const sku = `${CHODELI_SKU_PREFIX}${item.data.id}`;
    const price = toVnd(item.data.price);
    if (isMuaHoSku(sku) || !price.ok) continue;
    sources.push({ externalId: item.data.id, sku, b2bName: item.data.name, unit: item.data.unit, b2bPrice: price.vnd, category: item.data.category, publicSummary: item.data.publicSummary, imageUrls: [item.data.imageUrl ?? null] });
  }

  const drafts: B2cDraft[] = [];
  for (const src of sources) {
    drafts.push(await curateB2c(src, { image: r2 ? { r2Hosts: [r2] } : undefined, complete: useAi ? (system, user) => anthropic.complete(system, user, 1200, 25_000) : undefined }));
  }
  writeFileSync(out, JSON.stringify({ branch, generatedAt: new Date().toISOString(), ai: useAi, drafts }, null, 2));
  const count = (f: string) => drafts.filter((d) => (d.flags as string[]).includes(f)).length;
  console.log(`Chi nhánh ${branch} | ${drafts.length} món | AI ${useAi ? 'bật' : 'tắt'} | chữ AI ${drafts.filter((d) => d.copySource === 'AI').length} | không có gói lẻ ${count('NO_PACKS')} | thiếu ảnh ${count('IMAGE_MISSING')} | ảnh chưa dùng được ${count('IMAGE_NOT_USABLE')} | AI bị loại ${count('AI_REJECTED')} | AI lỗi ${count('AI_FAILED')}`);
  console.log(`Đã ghi ${out} (chưa ghi DB).`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`Lỗi: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
