import { planMuaHoAdoption, planMuaHoAdoptionUndo, type AdoptRow } from './chodeli-muaho-adopt';

const ID = 'cmo1abcdefgh12345678';
const row = (sku: string, over: Partial<AdoptRow> = {}): AdoptRow => ({
  productId: `p-${sku}`,
  variationId: `v-${sku}`,
  sku,
  variations: 1,
  attributes: {},
  ...over,
});
const erp = (sku: string, catalogType: unknown = 'MUA_HO') => ({ sku, name: `Món ${sku}`, catalogType });
const feed = (items: unknown[], branch = 'HCM') => ({ branch, items });
const opts = { branchCode: 'HCM', takenSkus: new Set<string>() };

describe('planMuaHoAdoption: mã cũ CDL-<8 ký tự> về CDL-MH-<mã ERP>', () => {
  it('khớp đúng một dòng Mua hộ thì nhận; món thường và món không có ở ERP để yên', () => {
    const p = planMuaHoAdoption(
      feed([erp(ID), erp('cmo1abcdefgh87654321', 'STANDARD')]),
      [row('CDL-12345678'), row('CDL-87654321'), row('CDL-ZZZZZZZZ')],
      opts,
    );
    expect(p.adopt).toEqual([
      expect.objectContaining({ from: 'CDL-12345678', to: `CDL-MH-${ID}`, externalId: ID }),
    ]);
    expect(p.ambiguous).toEqual([]);
    expect(p.untouched).toBe(2);
    // Mã cũ không có dòng ERP nào (ERP gỡ hay giữ món): không biết là hàng gì, phải nêu tên để người xem.
    expect(p.notInFeed).toEqual(['CDL-ZZZZZZZZ']);
  });

  it('không chắc thì không đổi, có lý do: hai dòng ERP cùng đuôi, mã đích có chủ, món nhiều phân loại', () => {
    const run = (items: unknown[], rows: AdoptRow[], taken: string[] = []) =>
      planMuaHoAdoption(feed(items), rows, { ...opts, takenSkus: new Set(taken) });
    const reasons = (p: ReturnType<typeof run>) => {
      expect(p.adopt).toEqual([]);
      return p.ambiguous.map((a) => a.reason);
    };
    const old = row('CDL-12345678');
    expect(reasons(run([erp(ID), erp('cmo1zzzzzzzz12345678', 'STANDARD')], [old]))).toEqual(['ERP_TAIL_SHARED']);
    expect(reasons(run([erp(ID), erp(ID)], [old]))).toEqual(['ERP_TAIL_SHARED']);
    expect(reasons(run([erp(ID)], [old], [`CDL-MH-${ID}`]))).toEqual(['TARGET_TAKEN']);
    expect(reasons(run([erp(ID)], [{ ...old, variations: 2 }]))).toEqual(['MULTI_VARIATION']);
  });

  it('đã nhận rồi thì chạy lại không còn việc; chi nhánh khác hay vỏ hỏng thì ném', () => {
    expect(planMuaHoAdoption(feed([erp(ID)]), [row(`CDL-MH-${ID}`)], opts).adopt).toEqual([]);
    expect(() => planMuaHoAdoption(feed([], 'HN'), [], opts)).toThrow('chi nhánh');
    expect(() => planMuaHoAdoption({ error: 'x' }, [], opts)).toThrow();
  });
});

describe('planMuaHoAdoptionUndo', () => {
  it('trả về đúng mã cũ đã ghi; món Mua hộ tạo mới (không có legacySku), dấu lệch đuôi hay mã cũ đã có chủ thì để yên', () => {
    const p = planMuaHoAdoptionUndo(
      [
        row(`CDL-MH-${ID}`, { attributes: { legacySku: 'CDL-12345678' } }),
        row('CDL-MH-moi'),
        row('CDL-MH-cmo1abcdefgh87654321', { attributes: { legacySku: 'CDL-87654321' } }),
        row('CDL-MH-cmo1abcdefgh11112222', { attributes: { legacySku: 'CDL-SAIDUOI1' } }),
      ],
      new Set(['CDL-87654321']),
    );
    expect(p.adopt.map((a) => [a.from, a.to])).toEqual([[`CDL-MH-${ID}`, 'CDL-12345678']]);
    expect(p.ambiguous).toEqual([
      { sku: 'CDL-MH-cmo1abcdefgh87654321', reason: 'TARGET_TAKEN' },
    ]);
    expect(p.untouched).toBe(2);
  });
});
