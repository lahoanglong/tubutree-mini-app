import { planChodeliSync, swapFeedImage, toVnd, type ChodeliExistingProduct, type ChodeliPlan, type ChodeliPlanOptions } from './chodeli-plan';

const SF = 'sf_chodeli';
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Rau ${id}`,
  category: 'Rau củ',
  unit: 'kg',
  price: 12000,
  vatRate: null,
  imageUrl: null,
  isPremium: false,
  hasDetail: false,
  publicSummary: null,
  publicSpecs: [],
  ...over,
});
const feed = (...items: unknown[]) => ({ branch: { code: 'HCM', name: 'HCM' }, source: 'DAILY', items });
const plan = (f: unknown, existing: ChodeliExistingProduct[] = [], over: Partial<ChodeliPlanOptions> = {}) =>
  planChodeliSync(f, existing, { storefrontId: SF, branchCode: 'HCM', takenSkus: new Set(), ...over });

/** Applies a plan to the in-memory existing list the way an applier would (no deletes exist to apply). */
function apply(p: ChodeliPlan, existing: ChodeliExistingProduct[]): ChodeliExistingProduct[] {
  const out = existing.map((e) => ({ ...e, variations: e.variations.map((v) => ({ ...v })) }));
  for (const c of p.create) {
    out.push({
      id: `p_${c.externalId}`,
      storefrontId: SF,
      fulfilment: c.fulfilment,
      approvalStatus: c.approvalStatus,
      isActive: true,
      name: c.productName,
      basePrice: c.price,
      salePrice: null,
      chodeliHold: null,
      variations: [{ id: `v_${c.externalId}`, sku: c.sku, name: c.variationName, retailPrice: c.price, salePrice: null, isActive: true }],
    });
  }
  for (const u of p.update) {
    const prod = out.find((e) => e.id === u.productId)!;
    const variation = prod.variations[0]!;
    if (u.changes.name !== undefined) prod.name = u.changes.name;
    if (u.changes.price !== undefined) {
      prod.basePrice = u.changes.price;
      variation.retailPrice = u.changes.price;
    }
    if (u.changes.variationName !== undefined) variation.name = u.changes.variationName;
    if (u.changes.clearSalePrice) {
      prod.salePrice = null;
      variation.salePrice = null;
    }
    if (u.changes.reactivate) {
      prod.isActive = true;
      variation.isActive = true;
      prod.chodeliHold = null;
    }
  }
  for (const d of p.deactivate) {
    const prod = out.find((e) => e.id === d.productId)!;
    prod.isActive = false;
    prod.chodeliHold = d.hold;
  }
  return out;
}

const existingOf = (id: string, over: Partial<ChodeliExistingProduct> = {}): ChodeliExistingProduct => ({
  id: `p_${id}`,
  storefrontId: SF,
  fulfilment: 'MERCHANT',
  approvalStatus: 'PENDING_REVIEW',
  isActive: true,
  name: `Rau ${id}`,
  basePrice: 12000,
  salePrice: null,
  chodeliHold: null,
  variations: [{ id: `v_${id}`, sku: `CDL-${id}`, name: '1 kg', retailPrice: 12000, salePrice: null, isActive: true }],
  ...over,
});

describe('toVnd', () => {
  it('keeps a whole positive number of dong', () => {
    expect(toVnd(12000)).toEqual({ ok: true, vnd: 12000 });
    expect(toVnd(1001)).toEqual({ ok: true, vnd: 1001 });
    expect(toVnd(100_000_000)).toEqual({ ok: true, vnd: 100_000_000 });
  });
  it.each([
    [12499.5, 'NOT_INTEGER'],
    [0, 'NOT_POSITIVE'],
    [-5000, 'NOT_POSITIVE'],
    [Number.NaN, 'NOT_FINITE'],
    [Number.POSITIVE_INFINITY, 'NOT_FINITE'],
    [800, 'BELOW_MIN'],
    [1000, 'BELOW_MIN'],
    [100_000_001, 'TOO_LARGE'],
    [2 ** 31, 'TOO_LARGE'],
    ['12000', 'NOT_A_NUMBER'],
    [null, 'NOT_A_NUMBER'],
    [undefined, 'NOT_A_NUMBER'],
  ])('rejects %p without rounding (%s)', (value, reason) => {
    expect(toVnd(value)).toEqual({ ok: false, reason });
  });
});

describe('planChodeliSync', () => {
  it('creates a MERCHANT product waiting for review with one variation CDL-<id> named "1 <unit>"', () => {
    const p = plan(feed(item('a1', { unit: 'bó', price: 15000, imageUrl: 'https://x/y.jpg', publicSummary: 'Rau sạch' })));
    expect(p.create).toEqual([
      {
        externalId: 'a1',
        storefrontId: SF,
        sku: 'CDL-a1',
        productName: 'Rau a1',
        variationName: '1 bó',
        price: 15000,
        priceSource: 'PRICE',
        category: 'Rau củ',
        unit: 'bó',
        description: 'Rau sạch',
        images: ['https://x/y.jpg'],
        fulfilment: 'MERCHANT',
        approvalStatus: 'PENDING_REVIEW',
      },
    ]);
    expect(p.update).toEqual([]);
    expect(p.deactivate).toEqual([]);
    expect(p.reject).toEqual([]);
  });

  it('rejects bad prices with a reason and creates nothing for them', () => {
    const p = plan(feed(item('ok'), item('half', { price: 12499.5 }), item('zero', { price: 0 }), item('nan', { price: Number.NaN })));
    expect(p.create.map((c) => c.externalId)).toEqual(['ok']);
    expect(p.reject.map((r) => [r.externalId, r.reason])).toEqual([
      ['half', 'PRICE_NOT_INTEGER'],
      ['zero', 'PRICE_NOT_POSITIVE'],
      ['nan', 'PRICE_NOT_FINITE'],
    ]);
  });

  it('rejects an item that fails the schema (missing name, empty id) instead of throwing', () => {
    const p = plan(feed({ id: '', name: 'x', unit: 'kg', price: 1000 }, item('noname', { name: '' }), 42, null));
    expect(p.create).toEqual([]);
    expect(p.reject).toHaveLength(4);
    expect(p.reject.every((r) => r.reason === 'INVALID_ITEM')).toBe(true);
  });

  it('throws on a response that is not a feed, so a broken answer can never deactivate anything', () => {
    expect(() => plan({ items: 'nope' }, [existingOf('a')])).toThrow();
    expect(() => plan(null, [existingOf('a')])).toThrow();
    expect(() => plan({}, [existingOf('a')])).toThrow();
  });

  it('updates name, price and unit name when they changed, and only then', () => {
    const ex = [existingOf('a')];
    expect(plan(feed(item('a')), ex).update).toEqual([]);
    const p = plan(feed(item('a', { name: 'Rau mới', price: 13000, unit: 'g' })), ex);
    expect(p.update).toEqual([
      { productId: 'p_a', variationId: 'v_a', sku: 'CDL-a', changes: { name: 'Rau mới', price: 13000, variationName: '1 g' }, priceLog: { from: 12000, to: 13000, source: 'PRICE' } },
    ]);
    expect(p.create).toEqual([]);
  });

  it('deactivates what left the feed and never deletes', () => {
    const p = plan(feed(item('keep')), [existingOf('keep'), existingOf('gone')]);
    expect(p.deactivate).toEqual([{ productId: 'p_gone', sku: 'CDL-gone', reason: 'MISSING_FROM_FEED', hold: 'MISSING_FROM_FEED' }]);
    expect(Object.keys(p).sort()).toEqual(['create', 'deactivate', 'excluded', 'haltedReason', 'heldInactive', 'heldOff', 'missingImage', 'nameChangePending', 'reject', 'update']);
    expect(JSON.stringify(p)).not.toMatch(/delete|remove/i);
  });

  it('a rejected item that already exists is neither updated nor deactivated', () => {
    const p = plan(feed(item('a', { price: 12499.5 })), [existingOf('a')]);
    expect(p.reject).toHaveLength(1);
    expect(p.update).toEqual([]);
    expect(p.deactivate).toEqual([]);
  });

  it('never plans products of another storefront or without a CDL- sku', () => {
    const other = existingOf('b', { storefrontId: 'sf_other' });
    const nonCdl = existingOf('c', { variations: [{ id: 'v_c', sku: 'ABC-c', name: '1 kg', retailPrice: 1000, salePrice: null, isActive: true }] });
    const noStore = existingOf('d', { storefrontId: null });
    const p = plan(feed(item('x')), [other, nonCdl, noStore, existingOf('mine')]);
    expect(p.deactivate.map((d) => d.productId)).toEqual(['p_mine']);
  });

  it('rejects a feed id whose sku already belongs to a product of another storefront (sku is unique)', () => {
    const other = existingOf('b', { storefrontId: 'sf_other' });
    const p = plan(feed(item('b')), [other]);
    expect(p.create).toEqual([]);
    expect(p.update).toEqual([]);
    expect(p.reject).toEqual([{ externalId: 'b', reason: 'SKU_OWNED_BY_OTHER', detail: 'CDL-b' }]);
  });

  it('rejects every copy of a duplicated id and keeps the existing product untouched', () => {
    const p = plan(feed(item('a', { price: 1000 }), item('a', { price: 2000 })), [existingOf('a')]);
    expect(p.reject.map((r) => r.reason)).toEqual(['DUPLICATE_ID', 'DUPLICATE_ID']);
    expect(p.update).toEqual([]);
    expect(p.deactivate).toEqual([]);
    expect(p.create).toEqual([]);
  });

  it('leaves an inactive existing product alone and reports it (who turned it off is unknown)', () => {
    const p = plan(feed(item('a', { price: 15000 })), [existingOf('a', { isActive: false })]);
    expect(p.update).toEqual([]);
    expect(p.deactivate).toEqual([]);
    expect(p.heldInactive).toEqual([{ productId: 'p_a', sku: 'CDL-a' }]);
  });

  it('an empty feed deactivates nothing and says why', () => {
    const p = plan(feed(), [existingOf('a'), existingOf('b')]);
    expect(p.deactivate).toEqual([]);
    expect(p.haltedReason).toBe('EMPTY_FEED');
  });

  it('an empty feed with nothing existing is just empty', () => {
    const p = plan(feed(), []);
    expect(p).toEqual({ create: [], update: [], deactivate: [], reject: [], nameChangePending: [], missingImage: [], excluded: [], heldInactive: [], heldOff: [], haltedReason: null });
  });

  it('applying a plan then planning again gives an empty plan', () => {
    const f = feed(item('a'), item('b', { name: 'Rau b mới' }), item('bad', { price: 12499.5 }), item('c'));
    const before = [existingOf('b', { name: 'Rau cũ', basePrice: 10000, variations: [{ id: 'v_b', sku: 'CDL-b', name: '1 kg', retailPrice: 10000, salePrice: null, isActive: true }] }), existingOf('gone')];
    const first = plan(f, before);
    expect(first.create.map((c) => c.externalId)).toEqual(['a', 'c']);
    expect(first.update.map((u) => u.sku)).toEqual(['CDL-b']);
    expect(first.deactivate.map((d) => d.sku)).toEqual(['CDL-gone']);
    const after = apply(first, before);
    const second = plan(f, after);
    expect({ create: second.create, update: second.update, deactivate: second.deactivate }).toEqual({ create: [], update: [], deactivate: [] });
    expect(second.reject.map((r) => r.externalId)).toEqual(['bad']);
  });

  it('does not touch the input', () => {
    const ex = [existingOf('a')];
    const snapshot = JSON.stringify(ex);
    const f = feed(item('a', { price: 99000 }));
    const fs = JSON.stringify(f);
    plan(f, ex);
    expect(JSON.stringify(ex)).toBe(snapshot);
    expect(JSON.stringify(f)).toBe(fs);
  });

  describe('review hardening', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => existingOf(`e${i}`));

    it('a feed with no identifiable row deactivates nothing (renamed id, null rows, odd id format)', () => {
      const ex = many(5);
      for (const bad of [feed(null), feed({ productId: 'e0', name: 'x', unit: 'kg', price: 12000 }), feed(item('e0.v2'))]) {
        const p = plan(bad, ex);
        expect(p.deactivate).toEqual([]);
        expect(p.haltedReason).toBe('UNIDENTIFIED_ROWS');
      }
    });

    it('a truncated feed withholds every deactivation instead of switching most of the catalog off', () => {
      const p = plan(feed(item('e0')), many(5));
      expect(p.deactivate).toEqual([]);
      expect(p.haltedReason).toBe('TOO_MANY_DEACTIVATIONS');
      expect(plan(feed(item('e0'), item('e1'), item('e2')), many(5)).deactivate.map((d) => d.sku)).toEqual(['CDL-e3', 'CDL-e4']);
    });

    it('what the sync switched off comes back when the item returns; what someone else switched off stays off', () => {
      const ex = [existingOf('a', { isActive: false, chodeliHold: 'MISSING_FROM_FEED' }), existingOf('b', { isActive: false })];
      const p = plan(feed(item('a'), item('b')), ex);
      expect(p.update).toEqual([{ productId: 'p_a', variationId: 'v_a', sku: 'CDL-a', changes: { reactivate: true } }]);
      expect(p.heldInactive).toEqual([{ productId: 'p_b', sku: 'CDL-b' }]);
    });

    it('a leftover salePrice is cleared, so the customer pays the Chodeli price', () => {
      const ex = [existingOf('a', { salePrice: 11000, variations: [{ id: 'v_a', sku: 'CDL-a', name: '1 kg', retailPrice: 12000, salePrice: 11000, isActive: true }] })];
      const p = plan(feed(item('a', { price: 10000 })), ex);
      expect(p.update[0]?.changes).toEqual({ price: 10000, clearSalePrice: true });
      expect(plan(feed(item('a', { price: 10000 })), apply(p, ex)).update).toEqual([]);
    });

    it('a bad image or oversized summary never blocks the price; a bad name says which field', () => {
      const ex = [existingOf('a')];
      const p = plan(feed(item('a', { price: 15000, imageUrl: '/api/products/image/k', publicSummary: 'x'.repeat(6000) })), ex);
      expect(p.update[0]?.changes).toEqual({ price: 15000 });
      expect(plan(feed(item('a', { name: 'n'.repeat(201) })), ex).reject).toEqual([{ externalId: 'a', reason: 'INVALID_ITEM', detail: 'name' }]);
      const c = plan(feed(item('z', { imageUrl: 'not a url', publicSummary: 'y'.repeat(6000) })));
      expect(c.create[0]?.images).toEqual([]);
      expect(c.create[0]?.description).toHaveLength(5000);
    });

    it('never touches a product that mixes a CDL- variation with another; a feed id on it is rejected', () => {
      const mixed = existingOf('a', {
        variations: [
          { id: 'v_m', sku: 'MCH-1', name: 'Hộp', retailPrice: 50000, salePrice: null, isActive: true },
          { id: 'v_a', sku: 'CDL-a', name: '1 kg', retailPrice: 12000, salePrice: null, isActive: true },
        ],
      });
      expect(plan(feed(item('x')), [mixed]).deactivate).toEqual([]);
      expect(plan(feed(item('a', { price: 15000 })), [mixed]).reject).toEqual([{ externalId: 'a', reason: 'NOT_PLAIN_PRODUCT', detail: 'CDL-a' }]);
      const two = existingOf('b', {
        variations: [
          { id: 'v_b1', sku: 'CDL-b', name: '1 kg', retailPrice: 12000, salePrice: null, isActive: true },
          { id: 'v_b2', sku: 'CDL-c', name: '1 kg', retailPrice: 12000, salePrice: null, isActive: true },
        ],
      });
      expect(plan(feed(item('b'), item('c')), [two]).reject.map((r) => r.reason)).toEqual(['NOT_PLAIN_PRODUCT', 'NOT_PLAIN_PRODUCT']);
    });

    it('never updates or deactivates a Tubu-fulfilled product that carries a CDL- sku', () => {
      const ex = [existingOf('a', { fulfilment: 'TUBU' })];
      expect(plan(feed(item('x', { price: 15000 })), ex).deactivate).toEqual([]);
      expect(plan(feed(item('a', { price: 15000 })), ex).reject[0]?.reason).toBe('NOT_MERCHANT_PRODUCT');
    });

    it('rejects a price that jumps more than 5x either way (unit flip) and keeps the old one', () => {
      const ex = [existingOf('a')];
      expect(plan(feed(item('a', { price: 2000 })), ex).reject[0]?.reason).toBe('PRICE_JUMP');
      expect(plan(feed(item('a', { price: 90000 })), ex).reject[0]?.reason).toBe('PRICE_JUMP');
      expect(plan(feed(item('a', { price: 60000 })), ex).reject[0]?.reason).toBe('PRICE_JUMP_HELD');
      expect(plan(feed(item('a', { price: 15000 })), ex).update).toHaveLength(1);
    });

    it('a sku taken in another storefront is rejected even when `existing` holds only this storefront', () => {
      const p = plan(feed(item('a')), [], { takenSkus: new Set(['CDL-a']) });
      expect(p.create).toEqual([]);
      expect(p.reject).toEqual([{ externalId: 'a', reason: 'SKU_OWNED_BY_OTHER', detail: 'CDL-a' }]);
    });

    it('throws on a feed for another branch or another source', () => {
      expect(() => plan({ ...feed(item('a')), branch: { code: 'HN' } })).toThrow(/HN/);
      expect(() => plan({ ...feed(item('a')), source: 'PITCHING' })).toThrow();
      expect(() => plan({ items: [] })).toThrow();
    });

    it('zero-width characters and composed/decomposed accents do not make a name differ forever', () => {
      const ex = [existingOf('a', { name: 'Rau muống' })];
      expect(plan(feed(item('a', { name: 'Rau mu\u200Bống' })), ex).update).toEqual([]);
      expect(plan(feed(item('a', { name: 'Rau muống'.normalize('NFD') })), [existingOf('a', { name: 'Rau muống' })]).update).toEqual([]);
    });
  });
describe('W352c: approved names, 30% price hold, Mua hộ', () => {
  const approved = (id: string, over: Partial<ChodeliExistingProduct> = {}) => existingOf(id, { approvalStatus: 'APPROVED', ...over });

  it('an approved product keeps its name: no name change is planned, NAME_CHANGE_PENDING lists the sku', () => {
    const p = plan(feed(item('a', { name: 'Tên mới của Chodeli' })), [approved('a')]);
    expect(p.update).toEqual([]);
    expect(p.nameChangePending).toEqual([{ productId: 'p_a', sku: 'CDL-a' }]);
  });

  it('the name still follows the feed while a product is not approved yet; price still follows in the same update', () => {
    for (const status of ['PENDING_REVIEW', 'REJECTED'] as const) {
      const p = plan(feed(item('a', { name: 'Tên mới', price: 13000 })), [existingOf('a', { approvalStatus: status })]);
      expect(p.update[0]?.changes).toMatchObject({ name: 'Tên mới', price: 13000 });
      expect(p.nameChangePending).toEqual([]);
    }
    const ap = plan(feed(item('a', { name: 'Tên mới', price: 13000 })), [approved('a')]);
    expect(ap.update[0]?.changes).toEqual({ price: 13000 });
    expect(ap.nameChangePending).toHaveLength(1);
  });

  it('a price change of exactly 30% goes through; above 30% either way is held (PRICE_JUMP_HELD) and nothing else is written for that sku', () => {
    expect(plan(feed(item('a', { price: 15600 })), [approved('a')]).update).toHaveLength(1);
    expect(plan(feed(item('a', { price: 8400 })), [approved('a')]).update).toHaveLength(1);
    for (const price of [15601, 8399]) {
      const p = plan(feed(item('a', { price, name: 'Tên khác' })), [approved('a')]);
      expect(p.update).toEqual([]);
      expect(p.nameChangePending).toEqual([]);
      // Giá TĂNG: món tắt (giá cũ không được bán tiếp, lỗ mỗi đơn). Giá GIẢM: chỉ giữ, món vẫn bán giá cũ (khách không thiệt).
      expect(p.deactivate).toEqual(price > 12000 ? [{ productId: 'p_a', sku: 'CDL-a', reason: 'PRICE_JUMP_HELD', hold: 'MISSING_FROM_FEED' }] : []);
      expect(p.reject).toEqual([{ externalId: 'a', reason: 'PRICE_JUMP_HELD', detail: `CDL-a 12000->${price}` }]);
    }
  });

  it('Q-T33: giá tăng vượt 5× (PRICE_JUMP, nghi lỗi feed) chỉ từ chối, giữ giá cũ và món vẫn bán; món giữ 30%..5× thì tắt; món đã tắt thì không tắt lại', () => {
    const up = plan(feed(item('a', { price: 12000 * 6 })), [approved('a')]);
    expect(up.reject[0]?.reason).toBe('PRICE_JUMP');
    expect(up.deactivate).toEqual([]);
    expect(up.heldOff).toEqual([]);
    const off = plan(feed(item('a', { price: 40000 })), [approved('a', { isActive: false, chodeliHold: 'MISSING_FROM_FEED' })]);
    expect(off.reject[0]?.reason).toBe('PRICE_JUMP_HELD');
    expect(off.deactivate).toEqual([]);
  });

  it('Q-T28: một món giá tăng bị giữ (trong trần) thì tắt và ghi heldOff; giá về trong ngưỡng thì món tự bật lại', () => {
    const ex = [approved('a')];
    const held = plan(feed(item('a', { price: 40000 })), ex);
    expect(held.haltedReason).toBeNull();
    expect(held.deactivate).toHaveLength(1);
    expect(held.heldOff).toEqual([{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }]);
    const back = plan(feed(item('a', { price: 12500 })), [approved('a', { isActive: false, chodeliHold: 'MISSING_FROM_FEED' })]);
    expect(back.update[0]?.changes).toMatchObject({ price: 12500, reactivate: true });
  });

  it('a held price on a switched-off product keeps it off (no reactivate)', () => {
    const off = approved('a', { isActive: false, chodeliHold: 'MISSING_FROM_FEED', variations: [{ id: 'v_a', sku: 'CDL-a', name: '1 kg', retailPrice: 12000, salePrice: null, isActive: false }] });
    const p = plan(feed(item('a', { price: 20000 })), [off]);
    expect(p.update).toEqual([]);
    expect(p.reject[0]?.reason).toBe('PRICE_JUMP_HELD');
  });

  it('the hold percentage is an option', () => {
    expect(plan(feed(item('a', { price: 15000 })), [approved('a')], { priceHoldPct: 0.1 }).reject[0]?.reason).toBe('PRICE_JUMP_HELD');
  });

  it('Mua hộ (id starting MH, any case) is never created, updated, rejected or counted: it is listed as excluded', () => {
    const p = plan(feed(item('MH001'), item('mh-002', { price: 999 }), item('a')), []);
    expect(p.create.map((c) => c.externalId)).toEqual(['a']);
    expect(p.excluded).toEqual([
      { externalId: 'MH001', sku: 'CDL-MH001', reason: 'MUA_HO' },
      { externalId: 'mh-002', sku: 'CDL-mh-002', reason: 'MUA_HO' },
    ]);
    expect(p.reject).toEqual([]);
  });

  it('a Mua hộ id is excluded even with a bad price or a duplicate row; produce ids that merely contain MH are not', () => {
    const p = plan(feed(item('MH9', { price: 12499.5 }), item('MH9'), item('rauMH'), item('XMH1')), []);
    expect(p.excluded.map((e) => e.externalId)).toEqual(['MH9', 'MH9']);
    expect(p.create.map((c) => c.externalId)).toEqual(['rauMH', 'XMH1']);
    expect(p.reject).toEqual([]);
  });

  it('an existing CDL-MH product is left alone: not updated, and not switched off when it is missing from the feed', () => {
    const mh = approved('MH5', { name: 'Hàng mua hộ' });
    const p = plan(feed(item('a')), [mh, approved('a')]);
    expect(p.deactivate).toEqual([]);
    expect(p.update).toEqual([]);
    const q = plan(feed(item('MH5', { price: 99999, name: 'Khác' }), item('a')), [mh, approved('a')]);
    expect(q.update).toEqual([]);
    expect(q.excluded).toHaveLength(1);
  });

  it('Mua hộ rows do not count toward the deactivation ratio', () => {
    const ex = [approved('MH1'), approved('MH2'), approved('MH3'), approved('MH4'), approved('a'), approved('b')];
    const p = plan(feed(item('a'), item('b')), ex);
    expect(p.haltedReason).toBeNull();
    expect(p.deactivate).toEqual([]);
  });
});
describe('W352c round 3: sale price, old price 0, unit change, catalogType, exit-3 inputs', () => {
  const approved = (id: string, over: Partial<ChodeliExistingProduct> = {}) => existingOf(id, { approvalStatus: 'APPROVED', ...over });
  const onSale = (id: string) => approved(id, { salePrice: 6000, variations: [{ id: `v_${id}`, sku: `CDL-${id}`, name: '1 kg', retailPrice: 12000, salePrice: 6000, isActive: true }] });

  it('the 30% hold compares with what the buyer pays today (sale price), not retail', () => {
    const p = plan(feed(item('a', { price: 15000 })), [onSale('a')]);
    expect(p.update).toEqual([]);
    expect(p.reject).toEqual([{ externalId: 'a', reason: 'PRICE_JUMP_HELD', detail: 'CDL-a 6000->15000' }]);
    expect(plan(feed(item('a', { price: 12000 })), [onSale('a')]).reject[0]?.reason).toBe('PRICE_JUMP_HELD');
    expect(plan(feed(item('a', { price: 7000 })), [onSale('a')]).update).toHaveLength(1);
  });

  it('an old price of 0 is held, never written unchecked', () => {
    const zero = approved('a', { basePrice: 0, variations: [{ id: 'v_a', sku: 'CDL-a', name: '1 kg', retailPrice: 0, salePrice: null, isActive: true }] });
    const p = plan(feed(item('a', { price: 12000 })), [zero]);
    expect(p.update).toEqual([]);
    expect(p.reject[0]?.reason).toBe('PRICE_JUMP_HELD');
  });

  it('an approved product whose unit changes is held whole (UNIT_CHANGE_HELD): no new price under the old name; unapproved ones still follow', () => {
    const p = plan(feed(item('a', { unit: 'bó', name: 'Tên khác', price: 13000 })), [approved('a')]);
    expect(p.update).toEqual([]);
    expect(p.nameChangePending).toEqual([]);
    expect(p.reject).toEqual([{ externalId: 'a', reason: 'UNIT_CHANGE_HELD', detail: 'CDL-a' }]);
    expect(plan(feed(item('a', { unit: 'bó', price: 13000 })), [existingOf('a')]).update[0]?.changes).toMatchObject({ variationName: '1 bó', price: 13000 });
  });

  it('a feed item whose catalogType is not STANDARD is excluded (Chodeli marks Mua hộ that way, ids are cuids); STANDARD and absent pass', () => {
    const p = plan(feed(item('cmhabc123', { catalogType: 'MUA_HO' }), item('cstd1', { catalogType: 'STANDARD' }), item('cnone1')), []);
    expect(p.excluded).toEqual([{ externalId: 'cmhabc123', sku: 'CDL-cmhabc123', reason: 'CATALOG_TYPE' }]);
    expect(p.create.map((c) => c.externalId)).toEqual(['cstd1', 'cnone1']);
  });
});
});

describe('Q-T10: giá khách lẻ (priceB2c) và ảnh', () => {
  const approved = (id: string, over: Partial<ChodeliExistingProduct> = {}) => existingOf(id, { approvalStatus: 'APPROVED', ...over });
  it('có priceB2c thì dùng nó, không thì dùng price', () => {
    expect(plan(feed(item('a', { price: 10000, priceB2c: 11000 }))).create.map((c) => [c.sku, c.price, c.priceSource])).toEqual([['CDL-a', 11000, 'B2C']]);
    expect(plan(feed(item('b', { price: 10000 }))).create.map((c) => [c.sku, c.price, c.priceSource])).toEqual([['CDL-b', 10000, 'PRICE']]);
  });

  it('Q-T28: feed có giá lẻ mà dòng thiếu (undefined hoặc null): từ chối PRICE_B2C_MISSING, không tạo theo giá sỉ', () => {
    const p = plan(feed(item('a', { price: 10000, priceB2c: 11000 }), item('b', { price: 10000 }), item('c', { price: 10000, priceB2c: null })));
    expect(p.create.map((c) => c.sku)).toEqual(['CDL-a']);
    expect(p.reject.map((r) => [r.externalId, r.reason])).toEqual([['b', 'PRICE_B2C_MISSING'], ['c', 'PRICE_B2C_MISSING']]);
  });

  it('Q-T28: món đang bán mà ERP xoá giá lẻ: ẩn khỏi khu lẻ (dấu giữ), giá không đổi; giá lẻ về thì bật lại', () => {
    const ex = ['a', 'b', 'c', 'd'].map((i) => approved(i));
    const p = plan(feed(item('a', { price: 10000 }), item('b', { price: 12000, priceB2c: 12000 }), item('c', { price: 12000, priceB2c: 12000 }), item('d', { price: 12000, priceB2c: 12000 })), ex);
    expect(p.deactivate).toEqual([{ productId: 'p_a', sku: 'CDL-a', reason: 'PRICE_B2C_MISSING', hold: 'MISSING_FROM_FEED' }]);
    expect(p.update.some((u) => u.sku === 'CDL-a')).toBe(false);
    const back = plan(feed(item('a', { price: 10000, priceB2c: 12000 })), [approved('a', { isActive: false, chodeliHold: 'MISSING_FROM_FEED' })]);
    expect(back.update[0]?.changes).toMatchObject({ reactivate: true });
  });

  it('Q-T28: feed hỏng cả loạt (mọi dòng thiếu giá lẻ) không ẩn cả thực đơn: bị chặn bởi trần tắt hàng loạt', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    const p = plan(feed(item('z', { price: 12000, priceB2c: 12000 }), ...ids.map((i) => item(i, { price: 10000, priceB2c: null }))), ids.map((i) => approved(i)));
    expect(p.haltedReason).toBe('TOO_MANY_DEACTIVATIONS');
    expect(p.deactivate).toEqual([]);
    expect(p.heldOff.map((h) => h.reason)).toEqual(ids.map(() => 'PRICE_B2C_MISSING'));
  });

  it('Q-T33: ERP bật giá lẻ cao hơn 40% cho cả 20 món: dừng lượt, không tắt món nào, mọi món vẫn bán giá cũ và nằm trong heldOff', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `m${i}`);
    const ex = ids.map((i) => approved(i, {}));
    const p = plan(feed(...ids.map((i) => item(i, { price: 12000, priceB2c: 16800 }))), ex);
    expect(p.haltedReason).toBe('TOO_MANY_DEACTIVATIONS');
    expect(p.deactivate).toEqual([]);
    expect(p.update).toEqual([]);
    expect(p.heldOff).toHaveLength(20);
    expect(p.heldOff.every((h) => h.reason === 'PRICE_JUMP_HELD')).toBe(true);
  });

  it('Q-T33: trần chung: món mất khỏi feed + món giá tăng bị giữ + món thiếu giá lẻ cộng lại vượt trần thì không tắt món nào', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `m${i}`);
    const ex = ids.map((i) => approved(i));
    // limit = max(3, 30% × 10) = 3: 2 món mất khỏi feed + 2 món giá tăng bị giữ = 4 > 3, dù mỗi nhóm riêng lẻ ≤ 3
    const f = feed(
      item('m2', { price: 20000 }),
      item('m3', { price: 20000 }),
      ...ids.slice(4).map((i) => item(i, { price: 12000 })),
    );
    const p = plan(f, ex);
    expect(p.haltedReason).toBe('TOO_MANY_DEACTIVATIONS');
    expect(p.deactivate).toEqual([]);
    expect(p.heldOff.map((h) => h.sku)).toEqual(['CDL-m2', 'CDL-m3']);
  });

  it('Q-T33: dưới trần thì vẫn tắt đúng như cũ (2 món giá tăng bị giữ trong 10 món)', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `m${i}`);
    const p = plan(feed(item('m0', { price: 20000 }), item('m1', { price: 20000 }), ...ids.slice(2).map((i) => item(i))), ids.map((i) => approved(i)));
    expect(p.haltedReason).toBeNull();
    expect(p.deactivate.map((d) => d.sku)).toEqual(['CDL-m0', 'CDL-m1']);
    expect(p.heldOff).toHaveLength(2);
  });

  it('Q-T33: priceB2c null ở MỌI dòng khi chưa có món nào đang bán: vẫn từ chối từng dòng, heldOff rỗng (runner báo qua số dòng PRICE_B2C_MISSING)', () => {
    const p = plan(feed(item('a', { priceB2c: null }), item('b', { priceB2c: null })));
    expect(p.create).toEqual([]);
    expect(p.reject.map((r) => r.reason)).toEqual(['PRICE_B2C_MISSING', 'PRICE_B2C_MISSING']);
  });

  it('Q-T28: feed cũ không nhắc priceB2c ở dòng nào: vẫn dùng price như trước', () => {
    const p = plan(feed(item('a', { price: 10000 }), item('b', { price: 11000 })));
    expect(p.create.map((c) => c.priceSource)).toEqual(['PRICE', 'PRICE']);
  });

  it('priceB2c hỏng: từ chối dòng, không rơi về giá sỉ', () => {
    const p = plan(feed(item('a', { price: 10000, priceB2c: 12499.5 })));
    expect(p.create).toEqual([]);
    expect(p.reject).toEqual([{ externalId: 'a', reason: 'PRICE_NOT_INTEGER' }]);
  });

  it('priceB2c null (ERP tắt b2c) coi như không có', () => {
    // Feed chỉ có dòng này và nó nói priceB2c: null: feed biết giá lẻ mà dòng không có, nên không tạo theo giá sỉ.
    const p = plan(feed(item('a', { price: 10000, priceB2c: null })));
    expect(p.create).toEqual([]);
    expect(p.reject[0]?.reason).toBe('PRICE_B2C_MISSING');
  });

  it('món đã có: giá đổi sang priceB2c, kèm nhật ký giá cũ → mới và nguồn', () => {
    const p = plan(feed(item('a', { price: 12000, priceB2c: 13000 })), [existingOf('a', { approvalStatus: 'APPROVED' })]);
    expect(p.update).toEqual([{ productId: 'p_a', variationId: 'v_a', sku: 'CDL-a', changes: { price: 13000 }, priceLog: { from: 12000, to: 13000, source: 'B2C' } }]);
  });

  it('món đã duyệt cập nhật ảnh tự động khi feed đổi ảnh; không đổi thì không có thay đổi', () => {
    const ex = [existingOf('a', { approvalStatus: 'APPROVED', images: ['https://old/a.jpg'], feedImage: 'https://old/a.jpg' })];
    expect(plan(feed(item('a', { imageUrl: 'https://new/a.jpg' })), ex).update[0]?.changes).toEqual({ images: ['https://new/a.jpg'], feedImage: 'https://new/a.jpg' });
    expect(plan(feed(item('a', { imageUrl: 'https://old/a.jpg' })), ex).update).toEqual([]);
  });

  it('Q-T28: món đã duyệt có thêm/đổi ảnh trên Tubu mà feed vẫn ảnh cũ: KHÔNG bị ghi đè mỗi tối', () => {
    const X = 'https://feed/x.jpg';
    const added = existingOf('a', { approvalStatus: 'APPROVED', images: [X, 'https://t/2.jpg', 'https://t/3.jpg'], feedImage: X });
    expect(plan(feed(item('a', { imageUrl: X })), [added]).update).toEqual([]);
    const swapped = existingOf('a', { approvalStatus: 'APPROVED', images: ['https://t/better.jpg'], feedImage: X });
    expect(plan(feed(item('a', { imageUrl: X })), [swapped]).update).toEqual([]);
  });

  it('Q-T53: feed đổi ảnh: chỉ thay đúng ảnh feed cũ tại chỗ, giữ ảnh người thêm trên Tubu', () => {
    const X = 'https://feed/x.jpg';
    const Y = 'https://feed/y.jpg';
    const added = existingOf('a', { approvalStatus: 'APPROVED', images: [X, 'https://t/2.jpg', 'https://t/3.jpg'], feedImage: X });
    expect(plan(feed(item('a', { imageUrl: Y })), [added]).update[0]?.changes).toEqual({ images: [Y, 'https://t/2.jpg', 'https://t/3.jpg'], feedImage: Y });
    const middle = existingOf('a', { approvalStatus: 'APPROVED', images: ['https://t/1.jpg', X, 'https://t/3.jpg'], feedImage: X });
    expect(plan(feed(item('a', { imageUrl: Y })), [middle]).update[0]?.changes.images).toEqual(['https://t/1.jpg', Y, 'https://t/3.jpg']);
  });

  it('Q-T53: ảnh feed cũ đã bị người thay/gỡ khỏi danh sách: ảnh feed mới thêm vào cuối, không đụng ảnh người đã sắp', () => {
    const X = 'https://feed/x.jpg';
    const Y = 'https://feed/y.jpg';
    const swapped = existingOf('a', { approvalStatus: 'APPROVED', images: ['https://t/better.jpg'], feedImage: X });
    expect(plan(feed(item('a', { imageUrl: Y })), [swapped]).update[0]?.changes.images).toEqual(['https://t/better.jpg', Y]);
  });

  describe('swapFeedImage', () => {
    it('không trùng URL; feed cũ null thì thêm cuối', () => {
      expect(swapFeedImage(['a', 'b'], 'a', 'b')).toEqual(['b']);
      expect(swapFeedImage(['a'], null, 'n')).toEqual(['a', 'n']);
      expect(swapFeedImage([], 'x', 'n')).toEqual(['n']);
    });
  });

  it('Q-T28: món đã duyệt cũ chưa ghi nhận ảnh feed: chỉ ghi nhận mốc, không đụng ảnh hiện có', () => {
    const legacy = existingOf('a', { approvalStatus: 'APPROVED', images: ['https://t/1.jpg', 'https://t/2.jpg'] });
    expect(plan(feed(item('a', { imageUrl: 'https://feed/x.jpg' })), [legacy]).update[0]?.changes).toEqual({ feedImage: 'https://feed/x.jpg' });
  });

  it('feed thiếu ảnh (null hoặc không https): giữ ảnh cũ, báo missingImage; món mới vẫn tạo, không ảnh', () => {
    const ex = [existingOf('a', { images: ['https://old/a.jpg'] })];
    const p = plan(feed(item('a', { imageUrl: null }), item('b', { imageUrl: 'http://x/b.jpg' })), ex);
    expect(p.update).toEqual([]);
    expect(p.missingImage.map((m) => m.sku)).toEqual(['CDL-a', 'CDL-b']);
    expect(p.create[0]).toMatchObject({ sku: 'CDL-b', images: [] });
  });

  it('món bị xoá khỏi feed: ẩn (deactivate), không xoá', () => {
    const p = plan(feed(item('a'), item('b'), item('c'), item('d')), [existingOf('a'), existingOf('b'), existingOf('c'), existingOf('d'), existingOf('gone')]);
    expect(p.deactivate.map((d) => d.sku)).toEqual(['CDL-gone']);
  });
});
