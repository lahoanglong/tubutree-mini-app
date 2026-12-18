import type { PrismaClient } from '@prisma/client';
import { FLOWER_EXPRESS_CLOSE, FLOWER_EXPRESS_OPEN, FOOD_CUTOFF_DEFAULT, flowerExpressPolicy, HCM_ALWAYS_EXCLUDED_WARD_NAMES, PRICE_ANOMALY_MAX_VND, isHcmWardCode } from '@tubutree/shared-types';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { ZONE_INTERNAL_PREVIEW_KEY, ZONE_INTERNAL_PREVIEW_USERS_KEY } from '../zone-internal-preview';
import {
  ZONES_ENABLED_KEY,
  ZONE_FLOWER_ENABLED_KEY,
  ZONE_FOOD_ENABLED_KEY,
  ZONE_HCM_EXCLUDED_WARDS_KEY,
  ZONE_HCM_ONLY_ENABLED_KEY,
  ZONE_STOREFRONTS_KEY,
  normalizeWardCode,
  zoneIdsOfZone,
} from '../zone-storefronts';
import { applyPilotPlan } from './storefront-pilot-apply';
import { PILOT_ZONES, buildPilotPlan, pilotApplyBlockers, validatePilotItems, type PilotItemInput, type PilotPlan, type PilotZone } from './storefront-pilot-plan';

/**
 * Bộ món thử nghiệm nội bộ Phase 2: 10 Thực phẩm Chợ Deli + 10 Hoa La Vie Est Belle. Món tạo ở trạng thái TẮT trong gian hàng KHÔNG công khai (dùng lại
 * buildPilotPlan + applyPilotPlan: upsert theo slug/SKU nên chạy lại không nhân đôi). Không bao giờ ghi cấu hình hệ thống; cờ công khai `zones.food_enabled` và
 * `zones.flower_enabled` phải đang TẮT, nếu không thì dừng (khu đã mở công khai thì không còn là thử nghiệm nội bộ).
 */

/** Khu giao của cả hai mảng (chủ chốt 09/12): chỉ TP.HCM cũ, gồm TP. Thủ Đức. */
export const PHASE2_SERVICE_AREA = {
  allowed: ['TP.HCM cũ', 'TP. Thủ Đức'],
  excluded: ['Bình Dương cũ', 'Bà Rịa - Vũng Tàu cũ', 'Côn Đảo'],
} as const;

const AREA_SENTENCE = `Chỉ giao ${PHASE2_SERVICE_AREA.allowed.join(' và ')}; chưa giao ${PHASE2_SERVICE_AREA.excluded.join(', ')}.`;
export const PHASE2_DELIVERY_NOTE: Record<PilotZone, string> = {
  food: `Giao D+1: đặt trước ${FOOD_CUTOFF_DEFAULT}, giao ngày hôm sau. ${AREA_SENTENCE}`,
  flower: `${flowerExpressPolicy('short')}, nhận đơn ${FLOWER_EXPRESS_OPEN}–${FLOWER_EXPRESS_CLOSE}. ${AREA_SENTENCE}`,
};

/** Nhãn riêng của bộ món này: lọc, rà và gỡ đúng 20 món mà không đụng món thử nghiệm khác của cùng gian hàng. */
export const PHASE2_PREVIEW_TAG = 'pilot-phase2-preview';

type Seed = Omit<PilotItemInput, 'images'>;

const FOOD: Seed[] = [
  { sku: 'CDL-P2-THIT-HEO-NAC-DAM-500', name: 'Thịt heo sạch nạc dăm 500g', description: 'Nạc dăm heo sạch có truy xuất nguồn gốc, khay 500g giữ lạnh. Kho, nướng hoặc rim đều mềm.', retailPrice: 89_000, stock: 40 },
  { sku: 'CDL-P2-UC-GA-PHI-LE-500', name: 'Ức gà phi lê 500g', description: 'Ức gà phi lê bỏ da, khay 500g giữ lạnh. Áp chảo, luộc xé hoặc làm salad.', retailPrice: 69_000, stock: 40 },
  { sku: 'CDL-P2-CA-HOI-NA-UY-300', name: 'Cá hồi Na Uy phi lê 300g', description: 'Phi lê cá hồi Na Uy cắt sẵn, khay 300g giữ lạnh. Áp chảo, nướng hoặc ăn kèm cơm.', retailPrice: 239_000, stock: 20 },
  { sku: 'CDL-P2-TRUNG-GA-TA-10', name: 'Trứng gà ta 10 quả', description: 'Trứng gà ta lòng đỏ đậm, hộp 10 quả. Luộc, chiên hoặc làm bánh.', retailPrice: 45_000, stock: 50 },
  { sku: 'CDL-P2-CAI-NGOT-HUU-CO-500', name: 'Rau cải ngọt hữu cơ 500g', description: 'Cải ngọt trồng hữu cơ, bó 500g, rửa sơ trước khi giao. Luộc, xào tỏi hoặc nấu canh.', retailPrice: 35_000, stock: 40 },
  { sku: 'CDL-P2-CA-CHUA-BI-500', name: 'Cà chua bi 500g', description: 'Cà chua bi đỏ giòn ngọt, hộp 500g. Ăn sống, trộn salad hoặc nấu sốt.', retailPrice: 39_000, stock: 40 },
  { sku: 'CDL-P2-BO-SAP-DAK-LAK-1KG', name: 'Bơ sáp Đắk Lắk 1kg', description: 'Bơ sáp Đắk Lắk cơm vàng dẻo, khoảng 3–4 trái mỗi ký. Xay sinh tố hoặc ăn kèm sữa đặc.', retailPrice: 65_000, stock: 30 },
  { sku: 'CDL-P2-GAO-ST25-5KG', name: 'Gạo ST25 túi 5kg', description: 'Gạo ST25 hạt dài, cơm dẻo thơm, túi 5kg hút chân không.', retailPrice: 185_000, stock: 30 },
  { sku: 'CDL-P2-NAM-KIM-CHAM-200', name: 'Nấm kim châm 200g', description: 'Nấm kim châm tươi, gói 200g giữ lạnh. Nhúng lẩu, xào bơ hoặc cuộn thịt.', retailPrice: 15_000, stock: 50 },
  { sku: 'CDL-P2-DAU-HU-NON-300', name: 'Đậu hũ non 300g', description: 'Đậu hũ non mềm mịn, hộp 300g giữ lạnh. Hấp, nấu canh hoặc sốt cà chua.', retailPrice: 12_000, stock: 50 },
];

const FLOWER: Seed[] = [
  { sku: 'LVEB-P2-HONG-PASTEL-20', name: 'Bó hoa hồng pastel 20 bông', description: 'Hồng pastel tông kem hồng, gói giấy lụa và nơ satin. Hợp tặng sinh nhật, kỷ niệm.', retailPrice: 650_000, stock: 8 },
  { sku: 'LVEB-P2-HUONG-DUONG-5', name: 'Bó hướng dương rạng rỡ 5 bông', description: 'Năm bông hướng dương lớn điểm lá bạc, tươi sáng. Hợp chúc mừng, cổ vũ.', retailPrice: 450_000, stock: 8 },
  { sku: 'LVEB-P2-TULIP-10', name: 'Bó tulip thanh lịch 10 cành', description: 'Mười cành tulip nhập, gói tối giản tông trắng. Món quà nhẹ nhàng, sang trọng.', retailPrice: 890_000, stock: 5 },
  { sku: 'LVEB-P2-CAM-TU-CAU-DA-LAT', name: 'Bó cẩm tú cầu Đà Lạt', description: 'Cẩm tú cầu Đà Lạt xanh tím, phối lá phụ, gói giấy kraft.', retailPrice: 550_000, stock: 6 },
  { sku: 'LVEB-P2-HOP-HOA-SINH-NHAT', name: 'Hộp hoa sinh nhật', description: 'Hộp hoa tròn phối hồng và cúc mẫu đơn, kèm thiệp viết tay lời chúc.', retailPrice: 750_000, stock: 6 },
  { sku: 'LVEB-P2-BINH-HOA-BAN-LAM-VIEC', name: 'Bình hoa bàn làm việc', description: 'Bình thuỷ tinh nhỏ cắm hoa theo mùa, gọn cho góc bàn làm việc.', retailPrice: 390_000, stock: 8 },
  { sku: 'LVEB-P2-BABY-TRANG', name: 'Bó hoa baby trắng', description: 'Bó baby trắng dày bông, gói giấy trong. Hợp tặng tốt nghiệp, cảm ơn.', retailPrice: 420_000, stock: 8 },
  { sku: 'LVEB-P2-LAN-HO-DIEP-MINI', name: 'Bó lan hồ điệp mini', description: 'Lan hồ điệp mini cắt cành phối lá, gói giấy lụa. Bền hoa, sang trọng.', retailPrice: 950_000, stock: 5 },
  { sku: 'LVEB-P2-KHAI-TRUONG-NHO', name: 'Bó hoa khai trương nhỏ', description: 'Bó hoa tông đỏ vàng kèm băng chúc mừng, vừa quầy lễ tân, cửa hàng nhỏ.', retailPrice: 690_000, stock: 5 },
  { sku: 'LVEB-P2-HOA-CAM-ON', name: 'Bó hoa cảm ơn', description: 'Bó hoa nhỏ tông pastel kèm thiệp "Cảm ơn", gửi đồng nghiệp, thầy cô, khách hàng.', retailPrice: 350_000, stock: 8 },
];

const placeholderImage = (sku: string) => `https://example.com/pilot-anh-thay-the/${sku.toLowerCase()}.jpg`;

/**
 * Món của một mảng, mô tả kèm câu lịch giao của mảng. Ảnh là giữ chỗ example.com trừ khi `images` (SKU → https) cho ảnh thật: còn ảnh giữ chỗ thì `--apply` bị chặn
 * (pilotApplyBlockers), dry-run vẫn chạy.
 */
export function phase2PreviewItems(zone: PilotZone, images: Readonly<Record<string, string>> = {}): PilotItemInput[] {
  return (zone === 'food' ? FOOD : FLOWER).map((it) => ({
    ...it,
    description: `${it.description}\n\n${PHASE2_DELIVERY_NOTE[zone]}`,
    images: [images[it.sku] ?? placeholderImage(it.sku)],
  }));
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FOREIGN_AREAS = /hà nội|đà nẵng|toàn quốc|cả nước|bình dương|vũng tàu|côn đảo/iu;

/** Kiểm bộ món trước khi dựng kế hoạch: đúng 10 món mỗi mảng, slug sạch, giá bán lẻ nguyên đồng dương, câu lịch giao đúng khu, không hứa giao ngoài TP.HCM cũ. */
export function validatePhase2Payload(payload: Record<PilotZone, readonly PilotItemInput[]>): string[] {
  const errs: string[] = [];
  const allSkus = new Set<string>();
  for (const zone of ['food', 'flower'] as const) {
    const items = payload[zone];
    if (items.length !== 10) errs.push(`${zone}: cần đúng 10 món (đang ${items.length}).`);
    errs.push(...validatePilotItems(zone, items).map((msg) => `${zone}: ${msg}`));
    let plan: PilotPlan | null = null;
    try {
      plan = buildPilotPlan(zone, items);
    } catch (err) {
      errs.push(`${zone}: ${safeErrorText(err)}`);
    }
    for (const p of plan?.products ?? []) if (!SLUG.test(p.slug) || !p.slug.startsWith(PILOT_ZONES[zone].productSlugPrefix)) errs.push(`${zone}: slug "${p.slug}" không hợp lệ.`);
    for (const it of items) {
      if (allSkus.has(it.sku)) errs.push(`${it.sku}: SKU trùng giữa hai mảng.`);
      allSkus.add(it.sku);
      if (!(Number.isInteger(it.retailPrice) && it.retailPrice > PRICE_ANOMALY_MAX_VND)) errs.push(`${it.sku}: giá bán lẻ phải là số nguyên đồng dương lớn hơn ${PRICE_ANOMALY_MAX_VND}đ.`);
      const note = PHASE2_DELIVERY_NOTE[zone];
      if (!it.description.endsWith(note)) {
        errs.push(`${it.sku}: mô tả thiếu câu lịch giao của mảng ${zone}.`);
        continue;
      }
      // Câu lịch giao là nơi DUY NHẤT được nhắc khu ngoài TP.HCM cũ (để nói "chưa giao"); tên và phần mô tả còn lại không được hứa giao nơi khác.
      if (FOREIGN_AREAS.test(`${it.name} ${it.description.slice(0, -note.length)}`)) errs.push(`${it.sku}: tên/mô tả nhắc khu giao ngoài TP.HCM cũ + TP. Thủ Đức.`);
    }
  }
  return errs;
}

/** Trạng thái đọc từ DB (chỉ đọc) để quyết định có được ghi và kích hoạt hay không. */
export interface Phase2State {
  config: Record<string, unknown>;
  storefrontIds: Record<PilotZone, string | null>;
}

export const PHASE2_CONFIG_KEYS = [
  ZONE_FOOD_ENABLED_KEY,
  ZONE_FLOWER_ENABLED_KEY,
  ZONES_ENABLED_KEY,
  ZONE_STOREFRONTS_KEY,
  ZONE_INTERNAL_PREVIEW_KEY,
  ZONE_INTERNAL_PREVIEW_USERS_KEY,
  ZONE_HCM_EXCLUDED_WARDS_KEY,
  ZONE_HCM_ONLY_ENABLED_KEY,
] as const;

export interface Phase2Preflight {
  /** Chặn mọi ghi. */
  blockers: string[];
  /** Chặn riêng việc kích hoạt món (món vẫn được tạo ở trạng thái TẮT). */
  activationBlockers: string[];
  /** Báo cáo khu giao (để in ra). */
  wards: { validCodes: number; invalidEntries: string[]; hcmOnly: boolean; alwaysExcludedByCode: readonly string[] };
  notes: string[];
}

/**
 * Điều kiện an toàn. Ghi chỉ khi cả hai cờ công khai chưa là true. Kích hoạt món (để người thử nghiệm thấy) thêm điều kiện: danh sách chung đang ẩn gian hàng khu
 * (`zones.enabled` true và `catalog.zone_storefronts` có đúng mã gian hàng; thiếu thì món bật sẽ hiện cho khách ở danh sách/tìm kiếm) và hàng rào TP.HCM đủ.
 */
export function phase2Preflight(state: Phase2State, zones: readonly PilotZone[]): Phase2Preflight {
  const c = state.config;
  const blockers: string[] = [];
  for (const key of [ZONE_FOOD_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY]) {
    if (c[key] === true) blockers.push(`"${key}" đang BẬT công khai: script thử nghiệm nội bộ dừng, không ghi gì.`);
  }
  const wardsRaw = Array.isArray(c[ZONE_HCM_EXCLUDED_WARDS_KEY]) ? (c[ZONE_HCM_EXCLUDED_WARDS_KEY] as unknown[]) : [];
  const isHcmCode = (w: unknown) => isHcmWardCode(normalizeWardCode(w)) === true;
  const validCodes = wardsRaw.filter(isHcmCode).length;
  const invalidEntries = wardsRaw.filter((w) => typeof w === 'string' && /^84_?VN/i.test(w.trim()) && !isHcmCode(w)).map(String);
  const hcmOnly = c[ZONE_HCM_ONLY_ENABLED_KEY] !== false;
  const activationBlockers: string[] = [];
  if (validCodes === 0) activationBlockers.push(`"${ZONE_HCM_EXCLUDED_WARDS_KEY}" chưa có mã phường 84_VN79…/84_VN129… hợp lệ (Bình Dương cũ, Bà Rịa - Vũng Tàu cũ). Nạp bằng scripts/hcm-excluded-wards.ts.`);
  if (!hcmOnly) activationBlockers.push(`"${ZONE_HCM_ONLY_ENABLED_KEY}" đang tắt: hàng rào Chỉ giao TP.HCM không chạy.`);
  if (c[ZONES_ENABLED_KEY] !== true) activationBlockers.push(`"${ZONES_ENABLED_KEY}" chưa bật: danh sách chung chưa ẩn gian hàng khu, món bật sẽ lộ ra danh sách/tìm kiếm.`);
  for (const z of zones) {
    const id = state.storefrontIds[z];
    if (!id) activationBlockers.push(`Gian hàng ${PILOT_ZONES[z].storefrontSlug} chưa có: chạy --apply (món TẮT) trước, khai mã vào "${ZONE_STOREFRONTS_KEY}".${z}, rồi mới kích hoạt.`);
    else if (!zoneIdsOfZone(c[ZONE_STOREFRONTS_KEY], z).includes(id)) activationBlockers.push(`"${ZONE_STOREFRONTS_KEY}".${z} chưa có mã gian hàng ${id}: danh sách chung không ẩn món và người thử nghiệm không có khu để xem.`);
  }
  const notes: string[] = [];
  if (c[ZONE_INTERNAL_PREVIEW_KEY] !== true) notes.push(`"${ZONE_INTERNAL_PREVIEW_KEY}" đang tắt: chưa ai xem được khu (kể cả ADMIN). Bật tay ở màn cấu hình khi chủ cho lệnh.`);
  return { blockers, activationBlockers, wards: { validCodes, invalidEntries, hcmOnly, alwaysExcludedByCode: HCM_ALWAYS_EXCLUDED_WARD_NAMES }, notes };
}

type SeedDb = Pick<PrismaClient, '$transaction' | 'storefront' | 'systemConfig'>;

export async function readPhase2State(db: SeedDb): Promise<Phase2State> {
  const rows = await db.systemConfig.findMany({ where: { key: { in: [...PHASE2_CONFIG_KEYS] } }, select: { key: true, value: true } });
  const config = Object.fromEntries(rows.map((r) => [r.key, r.value as unknown]));
  const sf = async (z: PilotZone) => (await db.storefront.findUnique({ where: { slug: PILOT_ZONES[z].storefrontSlug }, select: { id: true } }))?.id ?? null;
  return { config, storefrontIds: { food: await sf('food'), flower: await sf('flower') } };
}

export interface Phase2RunResult {
  plans: PilotPlan[];
  preflight: Phase2Preflight | null;
  written: { zone: PilotZone; products: number; activated: boolean }[];
}

/**
 * Dựng kế hoạch (luôn) và ghi khi `apply`. Chỉ ghi gian hàng, sản phẩm, biến thể qua applyPilotPlan; KHÔNG ghi `systemConfig`. Sau khi ghi đọc lại hai cờ công khai
 * và báo lỗi nếu chúng đã bật (phòng ai đó bật giữa chừng).
 */
export async function runPhase2PreviewSeed(
  db: SeedDb | null,
  opts: { zones: readonly PilotZone[]; apply: boolean; activate: boolean; images?: Readonly<Record<string, string>> },
): Promise<Phase2RunResult> {
  const payload = { food: phase2PreviewItems('food', opts.images), flower: phase2PreviewItems('flower', opts.images) };
  const errs = validatePhase2Payload(payload);
  if (errs.length > 0) throw new Error(`Bộ món Phase 2 không hợp lệ:\n- ${errs.join('\n- ')}`);
  const plans = opts.zones.map((z) => {
    const plan = buildPilotPlan(z, payload[z]);
    return { ...plan, products: plan.products.map((p) => ({ ...p, tags: [...p.tags, PHASE2_PREVIEW_TAG] })) };
  });
  if (!opts.apply) return { plans, preflight: db ? phase2Preflight(await readPhase2State(db), opts.zones) : null, written: [] };
  if (!db) throw new Error('--apply cần DB.');
  const imageBlockers = pilotApplyBlockers(opts.zones.flatMap((z) => payload[z]));
  if (imageBlockers.length > 0) throw new Error(`Chưa ghi được (còn ảnh giữ chỗ hoặc chữ B2B), truyền --images=<tệp SKU→https>:\n- ${imageBlockers.join('\n- ')}`);
  const preflight = phase2Preflight(await readPhase2State(db), opts.zones);
  if (preflight.blockers.length > 0) throw new Error(`Dừng, không ghi gì:\n- ${preflight.blockers.join('\n- ')}`);
  if (opts.activate && preflight.activationBlockers.length > 0) throw new Error(`Dừng, chưa kích hoạt được (bỏ --activate để chỉ tạo món TẮT):\n- ${preflight.activationBlockers.join('\n- ')}`);
  const written: Phase2RunResult['written'] = [];
  for (const plan of plans) {
    // applyPilotPlan chỉ bật món ở nhánh cập nhật (món mới luôn tạo TẮT): kích hoạt ngay lần chạy đầu cần một lượt tạo rồi một lượt cập nhật.
    if (opts.activate) await applyPilotPlan(db as PrismaClient, plan, { activate: false });
    const r = await applyPilotPlan(db as PrismaClient, plan, { activate: opts.activate });
    written.push({ zone: plan.zone, products: r.products, activated: opts.activate });
  }
  const after = await readPhase2State(db);
  for (const key of [ZONE_FOOD_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY]) {
    if (after.config[key] === true) throw new Error(`"${key}" đã BẬT trong lúc chạy (script không ghi cờ). Kiểm tra ngay và tắt nếu chưa có lệnh của chủ.`);
  }
  return { plans, preflight, written };
}
