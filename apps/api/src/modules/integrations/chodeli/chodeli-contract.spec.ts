import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { chodeliItemSchema } from './chodeli-feed.schema';
import { planChodeliSync, type ChodeliPlanOptions } from './chodeli-plan';

/**
 * Hợp đồng với ERP Chợ Deli: GET /api/public/storefront-menu.
 * `fixtures/storefront-menu.schema.json` là bản sao NGUYÊN VĂN của chodeli-ai-oder docs/contracts/storefront-menu.schema.json (JSON Schema draft-7, sinh từ zod strict).
 * Khi Chợ Deli đổi hợp đồng: chép lại tệp đó, sửa `storefront-menu.sample.json`, chạy lại spec này; ca "trường Tubu đọc" báo nếu trường bị xoá hoặc đổi kiểu.
 * Hợp đồng đó CHƯA có `priceB2c`, ảnh kênh B2C và `catalogType` (xem storefront-menu.md mục "Not yet in the contract"): các ca phần 3 khoá hành vi hiện có của Tubu với chúng.
 */
const dir = join(__dirname, 'fixtures');
const schema = JSON.parse(readFileSync(join(dir, 'storefront-menu.schema.json'), 'utf8')) as ContractSchema;
const sample = JSON.parse(readFileSync(join(dir, 'storefront-menu.sample.json'), 'utf8')) as Sample;

interface Prop { type?: string; anyOf?: { type: string }[]; enum?: string[]; pattern?: string }
interface ObjSchema { properties: Record<string, Prop & Partial<ObjSchema>>; required: string[]; additionalProperties: boolean }
interface ContractSchema extends ObjSchema { properties: Record<string, never> & { items: { items: ObjSchema }; delivery: ObjSchema; shipping: ObjSchema; branch: ObjSchema } }
interface Sample { branch: { code: string; name: string }; source: string; items: Record<string, unknown>[]; shipping: Record<string, unknown>; delivery: Record<string, unknown> }

const itemSchema = schema.properties.items.items;
const base = (): Sample => JSON.parse(JSON.stringify(sample)) as Sample;
const opts = (over: Partial<ChodeliPlanOptions> = {}): ChodeliPlanOptions => ({ storefrontId: 'sf_chodeli', branchCode: 'HCM', takenSkus: new Set(), ...over });
const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const allowed = (p: Prop): string[] => (p.anyOf ? p.anyOf.map((a) => a.type) : [p.type ?? '']);

function conforms(obj: Record<string, unknown>, s: ObjSchema, path: string): string[] {
  const errs: string[] = [];
  for (const k of s.required) if (!(k in obj)) errs.push(`${path}.${k} thiếu`);
  for (const [k, v] of Object.entries(obj)) {
    const p = s.properties[k];
    if (!p) { if (s.additionalProperties === false) errs.push(`${path}.${k} không có trong hợp đồng`); continue; }
    const t = typeOf(v);
    const ok = allowed(p).some((a) => a === t || (a === 'number' && t === 'number'));
    if (!ok) errs.push(`${path}.${k}: ${t}, hợp đồng ${allowed(p).join('|')}`);
    if (p.enum && !p.enum.includes(v as string)) errs.push(`${path}.${k}: ${String(v)} ngoài enum`);
  }
  return errs;
}

describe('chodeli:sync ↔ hợp đồng storefront-menu', () => {
  describe('1. fixture mẫu đúng hợp đồng (chống fixture tự lệch)', () => {
    it('phong bì, shipping, delivery, từng món', () => {
      const errs = [
        ...conforms(sample.branch, schema.properties.branch, 'branch'),
        ...conforms(sample.shipping, schema.properties.shipping, 'shipping'),
        ...conforms(sample.delivery, schema.properties.delivery, 'delivery'),
        ...sample.items.flatMap((it, i) => conforms(it, itemSchema, `items[${i}]`)),
      ];
      expect(errs).toEqual([]);
      expect(sample.source).toBe('DAILY');
      expect(sample.delivery.cutoff).toMatch(new RegExp(schema.properties.delivery.properties.cutoff!.pattern as string));
    });

    it('bộ kiểm tự thân bắt được lệch: thiếu trường, thừa trường, sai kiểu, ngoài enum', () => {
      const bad = { ...sample.items[0]!, group: 'Cake', price: '12000' } as Record<string, unknown>;
      delete bad.unit;
      bad.extra = 1;
      const errs = conforms(bad, itemSchema, 'x');
      expect(errs).toEqual(expect.arrayContaining(['x.unit thiếu', 'x.extra không có trong hợp đồng', 'x.group: Cake ngoài enum']));
      expect(errs.some((e) => e.startsWith('x.price: string'))).toBe(true);
    });
  });

  describe('2. trường Tubu đọc vẫn còn trong hợp đồng, đúng kiểu', () => {
    const READS: Record<string, string[]> = {
      id: ['string'], name: ['string'], unit: ['string'], price: ['number'], category: ['string'],
      imageUrl: ['string', 'null'], publicSummary: ['string', 'null'],
    };
    for (const [field, types] of Object.entries(READS)) {
      it(`items[].${field}: ${types.join('|')}`, () => {
        expect(itemSchema.properties[field]).toBeDefined();
        expect(allowed(itemSchema.properties[field]!).sort()).toEqual([...types].sort());
        expect(itemSchema.required).toContain(field);
      });
    }
    it('phong bì: branch.code, source "DAILY", items[]', () => {
      expect(schema.properties.branch.required).toContain('code');
      expect(schema.required).toEqual(expect.arrayContaining(['branch', 'source', 'items']));
    });
    it('Tubu không đọc hợp đồng một trường nào khác ngoài danh sách trên (trường mới của Chợ Deli bị bỏ qua có chủ ý)', () => {
      const ignored = Object.keys(itemSchema.properties).filter((k) => !(k in READS)).sort();
      expect(ignored).toEqual(['group', 'hasDetail', 'isPremium', 'nameTranslations', 'publicSpecs', 'vatRate']);
    });
  });

  describe('3. kế hoạch đồng bộ từ phản hồi theo hợp đồng', () => {
    it('hai món mẫu: tạo 2 SKU CDL-<id>, đúng giá, tên, đơn vị, mô tả, ảnh; món không ảnh vào missingImage', () => {
      const p = planChodeliSync(sample, [], opts());
      expect(p.reject).toEqual([]);
      expect(p.create.map((c) => c.sku)).toEqual(['CDL-cm1rau001', 'CDL-cm1ca002']);
      expect(p.create[0]).toMatchObject({ productName: 'Rau muống', price: 12000, priceSource: 'PRICE', unit: 'kg', category: 'Rau củ', description: 'Rau muống ngọt, nhặt sẵn.', images: ['https://cdn.example.test/rau-muong.jpg'], approvalStatus: 'PENDING_REVIEW', fulfilment: 'MERCHANT' });
      expect(p.create[1]).toMatchObject({ price: 45000, images: [], description: '', unit: 'khay 500g' });
      expect(p.missingImage).toEqual([{ externalId: 'cm1ca002', sku: 'CDL-cm1ca002' }]);
    });

    it('trường ngoài danh sách Tubu đọc (group, vatRate, hasDetail, nameTranslations…) không làm hỏng món và không rò vào kế hoạch', () => {
      const p = planChodeliSync(sample, [], opts());
      const text = JSON.stringify(p);
      for (const leak of ['Veggie', 'Water spinach', '공심채', 'Củ Chi', 'vatRate']) expect(text).not.toContain(leak);
    });

    it('giá là số nguyên đồng: 12499.5 hoặc chuỗi "12000" bị từ chối đúng lý do, món khác vẫn đi', () => {
      const f = base();
      f.items[0]!.price = 12499.5;
      f.items[1]!.price = '45000';
      const p = planChodeliSync(f, [], opts());
      expect(p.create).toEqual([]);
      expect(p.reject.map((r) => r.reason)).toEqual(['PRICE_NOT_INTEGER', 'PRICE_NOT_A_NUMBER']);
    });

    it('priceB2c (CHƯA trong hợp đồng): có thì là giá bán của Tubu, nguồn B2C; null hoặc không có thì dùng price', () => {
      const f = base();
      f.items[0]!.priceB2c = 15000;
      f.items[1]!.priceB2c = null;
      const p = planChodeliSync(f, [], opts());
      // Feed đã nói tới giá lẻ: dòng null không rơi về giá sỉ (Q-T28).
      expect(p.create.map((c) => [c.price, c.priceSource])).toEqual([[15000, 'B2C']]);
      expect(p.reject.map((r) => r.reason)).toEqual(['PRICE_B2C_MISSING']);
    });

    it('priceB2c hỏng: từ chối dòng, KHÔNG lặng lẽ rơi về giá sỉ', () => {
      const f = base();
      f.items[0]!.priceB2c = 'free';
      const p = planChodeliSync(f, [], opts());
      expect(p.reject.map((r) => [r.externalId, r.reason])).toEqual([['cm1rau001', 'PRICE_NOT_A_NUMBER'], ['cm1ca002', 'PRICE_B2C_MISSING']]);
      expect(p.create).toEqual([]);
    });

    it('ảnh: chỉ https được nhận; http, chuỗi rác, mảng ảnh kênh B2C lạ đều không thành ảnh (Tubu đọc đúng một trường imageUrl)', () => {
      const f = base();
      f.items[0]!.imageUrl = 'http://cdn.example.test/a.jpg';
      f.items[1]!.imageUrl = 'https://cdn.example.test/b.jpg';
      f.items[1]!.imagesB2c = ['https://cdn.example.test/b2c.jpg'];
      const p = planChodeliSync(f, [], opts());
      expect(p.create[0]!.images).toEqual([]);
      expect(p.create[1]!.images).toEqual(['https://cdn.example.test/b.jpg']);
      expect(p.missingImage.map((m) => m.externalId)).toEqual(['cm1rau001']);
    });

    it('imageUrl hỏng kiểu (số) hạ về không ảnh, không bỏ cả món (giữ giá mới đang bán)', () => {
      const f = base();
      f.items[0]!.imageUrl = 42;
      const p = planChodeliSync(f, [], opts());
      expect(p.reject).toEqual([]);
      expect(p.create[0]!.images).toEqual([]);
    });

    it('tên có ký tự vô hình và Unicode rời: chuẩn hoá NFC, bỏ zero-width, cắt khoảng trắng', () => {
      const f = base();
      f.items[0]!.name = '  Rau​ muống  ';
      const p = planChodeliSync(f, [], opts());
      expect(p.create[0]!.productName).toBe('Rau muống'.normalize('NFC'));
      expect(p.create[0]!.productName).toBe(p.create[0]!.productName.normalize('NFC'));
    });

    it('món catalogType khác STANDARD và id tiền tố MH (Mua hộ) bị loại, không tạo SKU', () => {
      const f = base();
      f.items.push({ ...f.items[0]!, id: 'cm1mua9', catalogType: 'MUA_HO' }, { ...f.items[0]!, id: 'MH123' });
      const p = planChodeliSync(f, [], opts());
      expect(p.excluded.map((e) => e.reason).sort()).toEqual(['CATALOG_TYPE', 'MUA_HO']);
      expect(p.create.map((c) => c.sku)).toEqual(['CDL-cm1rau001', 'CDL-cm1ca002']);
    });

    it('id lạ (dấu cách, quá 64 ký tự) bị từ chối ở dòng đó, không thành SKU', () => {
      const f = base();
      f.items[0]!.id = 'rau muong';
      f.items[1]!.id = 'a'.repeat(65);
      const p = planChodeliSync(f, [], opts());
      expect(p.create).toEqual([]);
      expect(p.reject.map((r) => r.reason)).toEqual(['INVALID_ITEM', 'INVALID_ITEM']);
    });

    it('phong bì sai: nguồn không phải DAILY, chi nhánh lệch hoặc items không phải mảng → ném lỗi (không bao giờ hiểu là "mọi món đã rời thực đơn")', () => {
      expect(() => planChodeliSync({ ...sample, source: 'PITCHING' }, [], opts())).toThrow();
      expect(() => planChodeliSync(sample, [], opts({ branchCode: 'HN' }))).toThrow(/branch/);
      expect(() => planChodeliSync({ ...sample, items: null }, [], opts())).toThrow();
    });

    it('trường phong bì thừa (shipping, delivery, trường mới tương lai) được bỏ qua', () => {
      const f = { ...base(), futureBlock: { a: 1 } };
      expect(() => planChodeliSync(f, [], opts())).not.toThrow();
    });
  });

  describe('4. schema một món (chodeliItemSchema) khớp danh sách Tubu đọc', () => {
    it('món mẫu parse được; cờ vô hình trong id không qua; priceB2c giữ nguyên để toVnd phán', () => {
      expect(chodeliItemSchema.safeParse(sample.items[0]).success).toBe(true);
      expect(chodeliItemSchema.safeParse({ ...sample.items[0], id: 'a​b' }).success).toBe(false);
      const r = chodeliItemSchema.parse({ ...sample.items[0], priceB2c: 7 });
      expect(r.priceB2c).toBe(7);
    });
  });
});
