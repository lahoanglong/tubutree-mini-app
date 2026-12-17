import { planVerticalsLaunch, type LaunchState } from './verticals-launch-plan';

const sf = (id: string, slug: string, over: Record<string, unknown> = {}) => ({ id, slug, isPublished: false, isPartner: true, type: 'MERCHANT', takenDownAt: null, products: 12, ownerState: 'ok' as const, ...over });
const WARDS = { 'zones.hcm_excluded_wards': ['84_VN7926740'] };
const base = (over: Partial<LaunchState> = {}): LaunchState => ({
  storefronts: { food: sf('sf_food', 'cho-deli'), flower: sf('sf_flower', 'la-vie-est-belle') },
  cutoff: '15:00',
  ...over,
  config: { ...WARDS, ...(over.config ?? {}) },
});
const keys = (p: ReturnType<typeof planVerticalsLaunch>) => p.changes.map((c) => c.key);

describe('planVerticalsLaunch (bật hai mảng Thực phẩm và Hoa)', () => {
  it('đủ điều kiện: không blocker; đổi đúng các khoá theo thứ tự an toàn, kèm giá trị cũ và mới; công khai hai gian hàng', () => {
    const p = planVerticalsLaunch(base(), 'both');
    expect(p.blockers).toEqual([]);
    expect(keys(p)).toEqual(['zones.enabled', 'catalog.zone_storefronts', 'food.chodeli_storefront_id', 'zones.food_enabled', 'zones.cutoff_time', 'zones.flower_enabled', 'storefront:cho-deli.isPublished', 'storefront:la-vie-est-belle.isPublished']);
    expect(p.changes.find((c) => c.key === 'catalog.zone_storefronts')).toMatchObject({ from: {}, to: { food: 'sf_food', flower: 'sf_flower' } });
    expect(p.changes.find((c) => c.key === 'zones.cutoff_time')!.to).toBe('15:00');
    expect(p.changes.find((c) => c.key === 'food.chodeli_storefront_id')!.to).toBe('sf_food');
  });
  it('chỉ một mảng: chỉ đổi khoá của mảng đó, KHÔNG đụng mảng kia; giữ nguyên khoá zone_storefronts của mảng kia đang có', () => {
    const p = planVerticalsLaunch(base({ config: { 'catalog.zone_storefronts': { gifts: 'sf_gift' } } }), 'flower');
    expect(keys(p)).toEqual(['zones.enabled', 'catalog.zone_storefronts', 'zones.flower_enabled', 'storefront:la-vie-est-belle.isPublished']);
    expect(p.changes.find((c) => c.key === 'catalog.zone_storefronts')!.to).toEqual({ gifts: 'sf_gift', flower: 'sf_flower' });
    expect(keys(planVerticalsLaunch(base(), 'food'))).not.toContain('zones.flower_enabled');
  });
  it('khoá đã đúng giá trị thì không có trong thay đổi (idempotent); đã bật hết thì không còn thay đổi nào', () => {
    const done = base({
      storefronts: { food: sf('sf_food', 'cho-deli', { isPublished: true }), flower: sf('sf_flower', 'la-vie-est-belle', { isPublished: true }) },
      config: { 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_food', flower: 'sf_flower' }, 'food.chodeli_storefront_id': 'sf_food', 'zones.food_enabled': true, 'zones.cutoff_time': '15:00', 'zones.flower_enabled': true },
    });
    expect(planVerticalsLaunch(done, 'both').changes).toEqual([]);
  });
  it('blocker: thiếu gian hàng, bị gỡ, không phải đối tác MERCHANT, chưa có món; Thực phẩm thiếu giờ chốt hay giờ sai dạng', () => {
    expect(planVerticalsLaunch(base({ storefronts: { food: null, flower: sf('f', 'la-vie-est-belle') } }), 'food').blockers.join(' ')).toContain('cho-deli');
    expect(planVerticalsLaunch(base({ storefronts: { food: sf('a', 'cho-deli', { takenDownAt: '2026-12-01' }), flower: null } }), 'food').blockers.join(' ')).toContain('gỡ');
    expect(planVerticalsLaunch(base({ storefronts: { food: sf('a', 'cho-deli', { isPartner: false }), flower: null } }), 'food').blockers.join(' ')).toContain('đối tác');
    expect(planVerticalsLaunch(base({ storefronts: { food: sf('a', 'cho-deli', { products: 0 }), flower: null } }), 'food').blockers.join(' ')).toContain('món');
    expect(planVerticalsLaunch(base({ cutoff: null }), 'food').blockers.join(' ')).toContain('giờ chốt');
    expect(planVerticalsLaunch(base({ cutoff: '25:99' }), 'food').blockers.join(' ')).toContain('giờ chốt');
    expect(planVerticalsLaunch(base({ cutoff: null }), 'flower').blockers).toEqual([]);
  });
  it('có blocker thì KHÔNG trả thay đổi nào (không bật nửa vời)', () => {
    const p = planVerticalsLaunch(base({ storefronts: { food: null, flower: sf('f', 'la-vie-est-belle') } }), 'both');
    expect(p.blockers.length).toBeGreaterThan(0);
    expect(p.changes).toEqual([]);
  });
  it('kế hoạch khôi phục là đảo ngược chính xác: từng khoá về giá trị cũ, theo thứ tự ngược, và tắt công khai gian hàng', () => {
    const p = planVerticalsLaunch(base({ config: { 'zones.enabled': false } }), 'both');
    expect(p.rollback.map((c) => c.key)).toEqual([...keys(p)].reverse());
    expect(p.rollback.find((c) => c.key === 'zones.enabled')!.to).toBe(false);
    expect(p.rollback.find((c) => c.key === 'storefront:cho-deli.isPublished')!.to).toBe(false);
  });
  it('khoá cấu hình mới đều qua luật ghi của hệ thống (ZONE_JSON_RULES): giá trị đề xuất hợp lệ', () => {
    const p = planVerticalsLaunch(base(), 'both');
    expect(p.invalid).toEqual([]);
  });
  it('checklist chữ: có luật Chỉ giao TP.HCM, D+1, hoả tốc và lệnh kiểm sau khi bật', () => {
    const t = planVerticalsLaunch(base(), 'both').checklist.join('\n');
    for (const k of ['Chỉ giao TP.HCM', 'D+1', 'hoả tốc', '/thuc-pham', '/hoa-tuoi']) expect(t).toContain(k);
  });

  it('danh sách phường loại (zones.hcm_excluded_wards) rỗng hoặc thiếu: BLOCKER, không có thay đổi nào (phường Bình Dương/Vũng Tàu cũ sẽ lọt hàng rào)', () => {
    for (const config of [{}, { 'zones.hcm_excluded_wards': [] }, { 'zones.hcm_excluded_wards': ['  '] }, { 'zones.hcm_excluded_wards': 'x' }]) {
      const p = planVerticalsLaunch({ ...base(), config }, 'food');
      expect(p.blockers.join(' ')).toContain('zones.hcm_excluded_wards');
      expect(p.changes).toEqual([]);
    }
    expect(planVerticalsLaunch(base(), 'flower').blockers).toEqual([]);
  });

  it('danh sách phường loại chỉ có chữ/tên/mã ngoài tỉnh 79 cũng là BLOCKER; công tắc hcm_only tắt là BLOCKER', () => {
    for (const w of [['Thủ Dầu Một'], ['84_VN79'], ['84_VN0112345'], ['abc']]) {
      expect(planVerticalsLaunch({ ...base(), config: { 'zones.hcm_excluded_wards': w } }, 'food').blockers.join(' ')).toContain('zones.hcm_excluded_wards');
    }
    const off = planVerticalsLaunch(base({ config: { 'zones.hcm_only_enabled': false } }), 'food');
    expect(off.blockers.join(' ')).toContain('zones.hcm_only_enabled');
    expect(off.changes).toEqual([]);
  });
});

describe('planVerticalsLaunch: gian hàng khu phải có chủ còn vào được Cổng người bán', () => {
  it('thiếu chủ → blocker nêu gian hàng, không có thay đổi nào (không bật nửa vời)', () => {
    const p = planVerticalsLaunch(base({ storefronts: { food: sf('sf_food', 'cho-deli', { ownerState: 'no_owner' }), flower: sf('sf_flower', 'la-vie-est-belle') } }), 'both');
    expect(p.blockers.join(' ')).toMatch(/cho-deli.*chưa có chủ/s);
    expect(p.changes).toEqual([]);
  });
  it('chỉ kiểm gian hàng của mảng được bật', () => {
    const state = base({ storefronts: { food: sf('sf_food', 'cho-deli', { ownerState: 'no_owner' }), flower: sf('sf_flower', 'la-vie-est-belle') } });
    expect(planVerticalsLaunch(state, 'flower').blockers).toEqual([]);
    expect(planVerticalsLaunch(state, 'food').blockers.join(' ')).toContain('cho-deli');
  });
  it.each(['owner_blocked', 'owner_role', 'paused'] as const)('%s → blocker', (ownerState) => {
    expect(planVerticalsLaunch(base({ storefronts: { food: sf('a', 'cho-deli'), flower: sf('b', 'la-vie-est-belle', { ownerState }) } }), 'flower').blockers.length).toBe(1);
  });
});
