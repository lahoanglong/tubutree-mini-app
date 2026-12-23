import { Prisma } from '@prisma/client';
import type { FoodDelivery, InvoiceRequest, StoredFlower } from '@tubutree/shared-types';
import type { DealerShippingSnapshot } from '../dealer/dealer-recipient';

export const ANONYMIZED_NAME = 'Người dùng đã xoá';

/**
 * Luật của một khoá JSON trong đơn khi khách xoá tài khoản:
 * - KEEP: giữ, chỉ khi giá trị là chữ, số, đúng/sai hoặc null (đối tượng lồng phải khai bằng `fields`);
 * - DROP: bỏ khoá;
 * - set: luôn ghi giá trị này;
 * - fields: đối tượng lồng, xét từng khoá con; giá trị không phải đối tượng thì bỏ khoá.
 */
export type ErasureRule = 'KEEP' | 'DROP' | { set: string | null } | { fields: ErasureFields };
export type ErasureFields = Readonly<Record<string, ErasureRule>>;

const NAME: ErasureRule = { set: ANONYMIZED_NAME };
const BLANK: ErasureRule = { set: '' };

const FLOWER = {
  fulfillmentPartner: 'KEEP',
  cardMessage: { set: null },
  recipient: { fields: { name: NAME, phone: BLANK } satisfies Record<keyof StoredFlower['recipient'], ErasureRule> },
  delivery: { fields: { date: 'KEEP', slot: 'KEEP' } satisfies Record<keyof StoredFlower['delivery'], ErasureRule> },
  photoBeforeDelivery: 'KEEP',
  hideSender: 'KEEP',
} satisfies Record<keyof StoredFlower, ErasureRule>;

const FOOD = { date: 'KEEP', cutoff: 'KEEP', afterCutoff: 'KEEP' } satisfies Record<keyof FoodDelivery, ErasureRule>;

const ADDRESS = {
  recipient: NAME,
  phone: BLANK,
  street: BLANK,
  ward: 'KEEP',
  district: 'KEEP',
  province: 'KEEP',
  provinceCode: 'KEEP',
  districtCode: 'KEEP',
  wardCode: 'KEEP',
  note: 'DROP',
} satisfies Record<keyof DealerShippingSnapshot, ErasureRule>;

/**
 * `orders.shippingAddress`. Khoá không có ở đây BỊ BỎ khi xoá tài khoản, nên quên khai một khoá mới thì mất khoá chứ không lộ dữ liệu.
 * Tỉnh, quận, phường giữ vì thống kê vùng giao còn dùng và một mình chúng không chỉ ra được ai.
 */
export const SHIPPING_ADDRESS_ERASURE: ErasureFields = {
  ...ADDRESS,
  flower: { fields: FLOWER },
  // Ảnh bó hoa có thể chụp cả thiệp ghi tên và lời chúc; giữ mốc gửi ảnh cho bảng đối soát tiệm hoa.
  flowerPhoto: { fields: { url: 'DROP', at: 'KEEP', by: 'KEEP' } },
  food: { fields: FOOD },
};

/** `orders.invoiceRequest`: chứng từ thuế phải lưu, nên khoá lạ được giữ và chỉ khoá DROP bị bỏ (ngược với địa chỉ giao). */
export const INVOICE_REQUEST_ERASURE: ErasureFields = {
  taxCode: 'KEEP',
  companyName: 'KEEP',
  address: 'KEEP',
  email: 'DROP',
} satisfies Record<keyof InvoiceRequest, ErasureRule>;

/** Một mốc của `orders.shippingHistory`: trạng thái và mã vận đơn của hãng, `note` là câu cố định trong mã. Không bị sửa khi xoá tài khoản. */
export const SHIPPING_HISTORY_ENTRY: ErasureFields = { at: 'KEEP', status: 'KEEP', carrier: 'KEEP', code: 'KEEP', pancakeAt: 'KEEP', note: 'KEEP' };

/** Mọi cột Json của bảng orders. Test so danh sách này với schema Prisma. */
export const ORDER_JSON_ERASURE = {
  shippingAddress: SHIPPING_ADDRESS_ERASURE,
  invoiceRequest: INVOICE_REQUEST_ERASURE,
  shippingHistory: SHIPPING_HISTORY_ENTRY,
};

export const droppedKeys = (fields: ErasureFields): string[] => Object.keys(fields).filter((k) => fields[k] === 'DROP');

/** Biểu thức jsonb của `source` sau khi áp luật. Người gọi phải bảo đảm `source` là đối tượng jsonb. */
export function erasedJsonSql(source: Prisma.Sql, fields: ErasureFields): Prisma.Sql {
  const keep: string[] = [];
  const set: Record<string, string | null> = {};
  const nested: Prisma.Sql[] = [];
  for (const [key, rule] of Object.entries(fields)) {
    if (rule === 'DROP') continue;
    if (rule === 'KEEP') keep.push(key);
    else if ('set' in rule) set[key] = rule.set;
    else {
      const child = Prisma.sql`(${source} -> ${key}::text)`;
      nested.push(
        Prisma.sql` || CASE WHEN jsonb_typeof(${child}) = 'object' THEN jsonb_build_object(${key}::text, ${erasedJsonSql(child, rule.fields)}) ELSE '{}'::jsonb END`,
      );
    }
  }
  const kept = Prisma.sql`(SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(${source}) e
    WHERE e.key = ANY(${keep}::text[]) AND jsonb_typeof(e.value) NOT IN ('object', 'array'))`;
  return Prisma.sql`(${kept} || ${JSON.stringify(set)}::jsonb${nested.length > 0 ? Prisma.join(nested, '') : Prisma.empty})`;
}
