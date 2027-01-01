import 'reflect-metadata';
import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PrismaExceptionFilter } from '../../common/filters/prisma-exception.filter';
import { RolesGuard } from '../../common/guards/roles.guard';
import { createValidationPipe } from '../../common/validation-pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { RefillPairsService } from '../catalog/refill/refill-pairs.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { BrandAdminController } from './brand-admin.controller';
import { BrandController } from './brand.controller';
import { BrandService } from './brand.service';

/**
 * Lỗ hổng test module Brand. Dựng app Nest THẬT (BrandController + BrandAdminController + BrandService + RolesGuard + ValidationPipe +
 * PrismaExceptionFilter của dự án) chạy HTTP thật trên DB giả trong bộ nhớ có nghĩa thật: lọc `where` (in, notIn, not, lte/gte/gt, OR, quan hệ
 * `some`), sắp `orderBy`, khoá duy nhất (tên/slug nhãn, [userId, brandId]), khoá ngoại (khuyến mãi, thưởng đại lý, theo dõi), truy vấn lười như
 * PrismaPromise và `$transaction` tuần tự có huỷ cả giao dịch khi một lệnh lỗi. Chỉ bước đăng nhập là giả: đọc người dùng từ header `x-user`,
 * nhưng vẫn tôn trọng `@Public()` thật của dự án.
 *
 * Ba nhánh: (1) quyền, chủ nhãn chỉ thấy/sửa nhãn của mình; (2) dữ liệu khách (người đánh giá, người theo dõi, đơn) không lộ; (3) khuyến mãi,
 * mã giảm giá và doanh số của nhãn tính đúng. Hành vi đang SAI không được ghim xanh: ghi bằng `it.todo`.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

interface Db {
  brands: Row[];
  promotions: Row[];
  follows: Row[];
  coupons: Row[];
  products: Row[];
  variations: Row[];
  rewards: Row[];
  users: Row[];
  orders: Row[];
  orderItems: Row[];
  reviews: Row[];
  auditLogs: Row[];
}

const NOW0 = Date.now();
const DAY = 864e5;
const at = (days: number) => new Date(NOW0 + days * DAY);
const iso = (days: number) => at(days).toISOString();

function fixtures(): Db {
  const brand = (id: string, slug: string, name: string, owner: string | null, over: Row = {}): Row => ({
    id, slug, name, logoUrl: 'https://cdn.test/logo.png', coverUrl: null, tagline: 'Khẩu hiệu', story: 'Câu chuyện', storyImages: [], origin: 'Việt Nam',
    certifications: [], isVerified: false, isPublished: true, ownerUserId: owner, followerCount: 0, createdAt: at(-100), updatedAt: at(-100), ...over,
  });
  const promo = (id: string, brandId: string, over: Row = {}): Row => ({
    id, brandId, title: `Khuyến mãi ${id}`, subtitle: null, themeColor: null, couponCode: null, startAt: at(-1), endAt: at(10), isActive: true, sortOrder: 0, createdAt: at(-5), updatedAt: at(-5), ...over,
  });
  const coupon = (code: string, over: Row = {}): Row => ({
    id: `coupon-${code}`, code, type: 'PERCENT', value: 10, scope: 'PUBLIC', startAt: at(-1), endAt: at(5), usageLimit: null, usedCount: 0, isActive: true, applyTo: null, ...over,
  });
  const product = (id: string, brandId: string | null, brandName: string, over: Row = {}): Row => ({
    id, name: `Sản phẩm ${id}`, slug: `sp-${id}`, brandId, brand: brandName, isActive: true, approvalStatus: 'APPROVED', thumbnail: null, basePrice: 5000, salePrice: null,
    ratingAvg: 4.5, reviewCount: 3, soldExternal: 1, soldApp: 2, createdAt: at(-30), isFeatured: false, ingredients: null, affiliateBlocked: false, storefrontId: null, ...over,
  });
  const variation = (id: string, productId: string, sku: string, retail: number, stock: number, over: Row = {}): Row => ({
    id, productId, sku, name: sku, retailPrice: retail, salePrice: null, stock, isActive: true, affiliateRate: null, ...over,
  });
  const order = (id: string, status: string, paymentStatus: string, days: number): Row => ({
    id, status, paymentStatus, createdAt: at(days), code: `MA-BI-MAT-${id}`, userId: 'khach-bi-mat-id', phone: '0987654321', recipientName: 'Trần Thị Khách Bí Mật',
    shippingAddress: '12 Đường Bí Mật, Quận 1',
  });
  const line = (id: string, orderId: string, variationId: string, quantity: number, total: number): Row => ({ id, orderId, variationId, quantity, total });
  const review = (id: string, productId: string, userId: string | null, rating: number, comment: string | null, days: number, over: Row = {}): Row => ({
    id, productId, userId, rating, comment, isVisible: true, imageVersions: [], source: 'APP', externalAuthorName: null, createdAt: at(days), ...over,
  });
  return {
    brands: [
      brand('brand-a', 'fuwa3e', 'Fuwa3e', 'user-owner-a', {
        isVerified: true,
        followerCount: 5,
        certifications: [
          { code: 'ISO', label: 'ISO 9001', verified: true, proofUrl: 'https://cdn.test/iso.pdf' },
          { code: 'NOIBO', label: 'Chứng nhận chưa duyệt', verified: false },
        ],
      }),
      brand('brand-b', 'sachi', 'Sachi', 'user-owner-b', { createdAt: at(-90) }),
      brand('brand-c', 'chua-dang', 'Chưa đăng', 'user-owner-c', { isPublished: false }),
      brand('brand-m2', 'nhan-moi-cua-m', 'Nhãn mới của M', 'user-owner-m', { createdAt: at(-10) }),
      brand('brand-m1', 'nhan-cu-cua-m', 'Nhãn cũ của M', 'user-owner-m', { createdAt: at(-50) }),
    ],
    promotions: [
      promo('promo-a1', 'brand-a', { sortOrder: 1, couponCode: 'TUBU20' }),
      promo('promo-a2', 'brand-a', { sortOrder: 0 }),
      promo('promo-a-off', 'brand-a', { isActive: false }),
      promo('promo-a-old', 'brand-a', { startAt: at(-10), endAt: at(-2) }),
      promo('promo-a-future', 'brand-a', { startAt: at(2), endAt: at(9) }),
      promo('promo-b1', 'brand-b', { couponCode: 'TUBU20' }),
    ],
    follows: [],
    coupons: [
      coupon('TUBU20'),
      coupon('HETHAN', { startAt: at(-9), endAt: at(-1) }),
      coupon('HETLUOT', { usageLimit: 5, usedCount: 5 }),
      coupon('CONLUOT', { usageLimit: 5, usedCount: 4 }),
      coupon('SAPTOI', { startAt: at(1), endAt: at(8) }),
      coupon('RIENG-TIER', { scope: 'TIER' }),
      coupon('RIENG-NHOM', { scope: 'USER_GROUP' }),
      coupon('RIENG-SINHNHAT', { scope: 'BIRTHDAY' }),
      coupon('RIENG-MOI', { scope: 'INVITE' }),
      coupon('THE-IN-TRONG-HOP', { scope: 'CLAIM' }),
      coupon('DA-TAT', { isActive: false }),
      coupon('CHI-SP-NHAN-B', { applyTo: { productIds: ['pb1'] } }),
      coupon('CHI-SP-CA-HAI', { applyTo: { productIds: ['pb1', 'pa1'] } }),
    ],
    products: [
      product('pa1', 'brand-a', 'Fuwa3e', { ratingAvg: 4.8, reviewCount: 9, ingredients: [{ name: 'Aqua' }], basePrice: 1 }),
      product('pa2', 'brand-a', 'Fuwa3e'),
      product('pa-pending', 'brand-a', 'Fuwa3e', { approvalStatus: 'PENDING_REVIEW' }),
      product('pa-rejected', 'brand-a', 'Fuwa3e', { approvalStatus: 'REJECTED' }),
      product('pa-off', 'brand-a', 'Fuwa3e', { isActive: false }),
      product('pa-blocked', 'brand-a', 'Fuwa3e', { affiliateBlocked: true }),
      product('pb1', 'brand-b', 'Sachi'),
      product('p-free', null, 'Fuwa3e'),
      product('p-steal', 'brand-b', 'Fuwa3e'),
    ],
    variations: [
      variation('v-pa1-a', 'pa1', 'PA1-A', 120_000, 5, { salePrice: 99_000, affiliateRate: 8 }),
      variation('v-pa1-b', 'pa1', 'PA1-B', 150_000, 3, { affiliateRate: 12 }),
      variation('v-pa2-a', 'pa2', 'PA2-A', 80_000, 0),
      variation('v-pa2-bad', 'pa2', 'PA2-BAD', 880, 7),
      variation('v-pa-blocked', 'pa-blocked', 'PAB-1', 90_000, 2, { affiliateRate: 40 }),
      variation('v-pa-off', 'pa-off', 'PAO-1', 90_000, 2, { affiliateRate: 30 }),
      variation('v-p-free', 'p-free', 'PFREE-1', 70_000, 1),
      variation('v-pb1', 'pb1', 'PB1-A', 60_000, 4, { affiliateRate: 15 }),
    ],
    rewards: [
      { id: 'reward-1', brandId: 'brand-a', type: 'TOUR', title: 'Tour của Fuwa3e', description: null, threshold: 5_000_000n, period: 'QUARTER', isActive: true, sortOrder: 1, createdAt: at(-5) },
      { id: 'reward-2', brandId: null, type: 'GIFT', title: 'Quà toàn shop', description: null, threshold: 1_000_000n, period: 'YEAR', isActive: true, sortOrder: 2, createdAt: at(-5) },
      { id: 'reward-off', brandId: 'brand-a', type: 'GIFT', title: 'Đã tắt', description: null, threshold: 1_000_000n, period: 'QUARTER', isActive: false, sortOrder: 3, createdAt: at(-5) },
      { id: 'reward-b', brandId: 'brand-b', type: 'GIFT', title: 'Thưởng riêng của Sachi', description: null, threshold: 2_000_000n, period: 'QUARTER', isActive: true, sortOrder: 4, createdAt: at(-5) },
    ],
    users: [
      { id: 'user-owner-a', role: 'CUSTOMER', referralCode: 'REF-OWNER-A', fullName: 'Chủ nhãn A' },
      { id: 'user-owner-b', role: 'CUSTOMER', referralCode: 'REF-OWNER-B', fullName: 'Chủ nhãn B' },
      { id: 'user-owner-c', role: 'CUSTOMER', referralCode: 'REF-OWNER-C', fullName: 'Chủ nhãn C' },
      { id: 'user-owner-m', role: 'CUSTOMER', referralCode: 'REF-OWNER-M', fullName: 'Chủ hai nhãn' },
      { id: 'user-new', role: 'CUSTOMER', referralCode: 'REF-NEW', fullName: 'Người mới' },
      { id: 'aff-1', role: 'AFFILIATE', referralCode: 'REF-AFF1', fullName: 'CTV một' },
      { id: 'aff-2', role: 'AFFILIATE', referralCode: 'REF-AFF2', fullName: 'CTV hai' },
      { id: 'cust-1', role: 'CUSTOMER', referralCode: 'REF-CUST1', fullName: 'Khách một' },
      { id: 'cust-2', role: 'CUSTOMER', referralCode: 'REF-CUST2', fullName: 'Khách hai' },
      { id: 'rv-1', role: 'CUSTOMER', referralCode: 'RV1', fullName: 'Nguyễn Văn An', phone: '0912345678', email: 'an.nguyen@gmail.com' },
      { id: 'rv-2', role: 'CUSTOMER', referralCode: 'RV2', fullName: 'binh.tran@gmail.com', phone: '0933333333', email: 'binh.tran@gmail.com' },
    ],
    orders: [
      order('O1', 'CONFIRMED', 'PAID', -1),
      order('O2', 'DELIVERED', 'PAID', -2),
      order('O3', 'CANCELLED', 'PAID', -1),
      order('O4', 'PENDING_PAYMENT', 'UNPAID', -1),
      order('O5', 'RETURNED', 'PAID', -1),
      order('O6', 'CONFIRMED', 'REFUNDED', -1),
      order('O7', 'CONFIRMED', 'FAILED', -1),
      order('O8', 'CONFIRMED', 'PAID', -45),
      order('O9', 'CONFIRMED', 'PAID', -10),
      order('O10', 'CONFIRMED', 'UNPAID', -1),
      order('O11', 'SHIPPING', 'PAID', -3),
      order('O12', 'CONFIRMED', 'PAID', -100),
      order('O13', 'CONFIRMED', 'PAID', -1),
    ],
    orderItems: [
      line('i1', 'O1', 'v-pa1-a', 2, 100_000),
      line('i2', 'O1', 'v-pb1', 1, 50_000),
      line('i3', 'O1', 'v-pa1-b', 1, 30_000),
      line('i4', 'O2', 'v-pa2-a', 4, 200_000),
      line('i5', 'O3', 'v-pa1-a', 9, 900_000),
      line('i6', 'O4', 'v-pa1-a', 8, 800_000),
      line('i7', 'O5', 'v-pa1-a', 7, 700_000),
      line('i8', 'O6', 'v-pa1-a', 6, 600_000),
      line('i9', 'O7', 'v-pa1-a', 5, 500_000),
      line('i10', 'O8', 'v-pa1-a', 1, 10_000),
      line('i11', 'O9', 'v-pa1-b', 2, 60_000),
      line('i12', 'O10', 'v-pa2-a', 1, 25_000),
      line('i13', 'O11', 'v-pa1-a', 1, 50_000),
      line('i14', 'O12', 'v-pa1-a', 1, 77_000),
      line('i15', 'O13', 'v-pb1', 3, 150_000),
    ],
    reviews: [
      review('r1', 'pa1', 'rv-1', 5, 'Dùng rất ổn', -1),
      review('r2', 'pa2', 'rv-2', 4, 'Cũng được', -2),
      review('r3', 'pa1', 'rv-1', 1, 'Tệ, gọi 0900000000 cho tôi', -3, { isVisible: false }),
      review('r4', 'pa-pending', 'rv-1', 1, 'Sản phẩm chưa duyệt', -1),
      review('r5', 'pb1', 'rv-1', 5, 'Của nhãn Sachi', -1),
      review('r6', 'pa1', 'rv-2', 3, null, -4),
      review('r7', 'pa2', null, 5, 'Hàng tốt', -5, { source: 'SHOPEE', externalAuthorName: 'h***a' }),
      review('r8', 'pa-off', 'rv-1', 2, 'Sản phẩm đã tắt', -1),
    ],
    auditLogs: [],
  };
}

const TABLE: Record<string, keyof Db> = {
  brand: 'brands', brandPromotion: 'promotions', brandFollow: 'follows', coupon: 'coupons', product: 'products', variation: 'variations',
  dealerReward: 'rewards', user: 'users', order: 'orders', orderItem: 'orderItems', review: 'reviews',
  adminAuditLog: 'auditLogs',
};

function failWith(code: string, meta?: Record<string, unknown>): never {
  throw new Prisma.PrismaClientKnownRequestError(`fake ${code}`, { code, clientVersion: 'test', meta });
}

const norm = (v: unknown): unknown => (v instanceof Date ? v.getTime() : typeof v === 'bigint' ? Number(v) : v === undefined ? null : v);

function fieldMatches(v: unknown, cond: unknown): boolean {
  if (cond === null || typeof cond !== 'object' || cond instanceof Date) return norm(v) === norm(cond);
  const insensitive = (cond as Row).mode === 'insensitive';
  const fold = (x: unknown) => (insensitive && typeof x === 'string' ? x.toLowerCase() : x);
  return Object.entries(cond as Row).every(([op, arg]) => {
    const a = norm(v) as number | string | null;
    const b = norm(arg) as number | string | null;
    switch (op) {
      case 'mode': return true;
      case 'in': return (arg as unknown[]).map(fold).includes(fold(v));
      case 'notIn': return !(arg as unknown[]).includes(v);
      case 'not': return !fieldMatches(v, arg);
      case 'gt': return a !== null && b !== null && a > b;
      case 'gte': return a !== null && b !== null && a >= b;
      case 'lt': return a !== null && b !== null && a < b;
      case 'lte': return a !== null && b !== null && a <= b;
      default: throw new Error(`fake prisma: chưa hỗ trợ toán tử ${op}`);
    }
  });
}

function compare(a: unknown, b: unknown): number {
  const x = norm(a);
  const y = norm(b);
  if (typeof x === 'boolean' || typeof y === 'boolean') return Number(x) - Number(y);
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  return String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
}

function sortRows(rows: Row[], orderBy?: Row | Row[]): Row[] {
  const clauses = orderBy ? (Array.isArray(orderBy) ? orderBy : [orderBy]) : [];
  return [...rows].sort((p, q) => {
    for (const clause of clauses) {
      const [field, dir] = Object.entries(clause)[0]!;
      const d = compare(p[field], q[field]);
      if (d !== 0) return dir === 'asc' ? d : -d;
    }
    return 0;
  });
}

/** Chặn truy vấn lười như PrismaPromise: chỉ chạy khi có người `await`/`.then` hoặc khi `$transaction` chạy nó. */
function lazy<T>(fn: () => T | Promise<T>) {
  let p: Promise<T> | undefined;
  const run = () => (p ??= Promise.resolve().then(fn));
  return {
    then: (a?: (v: T) => unknown, b?: (e: unknown) => unknown) => run().then(a, b),
    __run: run,
  };
}

function makeFakePrisma(state: { db: Db; partialReturnRows: Row[]; rawCalls: unknown[][] }) {
  let seq = 0;
  let tick = 0;
  const nextId = (prefix: string) => `${prefix}-new${++seq}`;
  const stamp = () => new Date(NOW0 + ++tick);
  const db = () => state.db;

  type Rel = { model: string; many: boolean; get: (row: Row) => Row[] | Row | null };
  const rels: Record<string, Record<string, Rel>> = {
    brand: { promotions: { model: 'brandPromotion', many: true, get: (b) => db().promotions.filter((p) => p.brandId === b.id) } },
    product: {
      variations: { model: 'variation', many: true, get: (p) => db().variations.filter((v) => v.productId === p.id) },
      brandRef: { model: 'brand', many: false, get: (p) => db().brands.find((b) => b.id === p.brandId) ?? null },
    },
    variation: { product: { model: 'product', many: false, get: (v) => db().products.find((p) => p.id === v.productId) ?? null } },
    review: {
      user: { model: 'user', many: false, get: (r) => db().users.find((u) => u.id === r.userId) ?? null },
      product: { model: 'product', many: false, get: (r) => db().products.find((p) => p.id === r.productId) ?? null },
    },
    order: { items: { model: 'orderItem', many: true, get: (o) => db().orderItems.filter((i) => i.orderId === o.id) } },
    orderItem: { order: { model: 'order', many: false, get: (i) => db().orders.find((o) => o.id === i.orderId) ?? null } },
  };

  function matches(model: string, row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([k, v]) => {
      if (k === 'AND') return (v as Row[]).every((w) => matches(model, row, w));
      if (k === 'OR') return (v as Row[]).some((w) => matches(model, row, w));
      const rel = rels[model]?.[k];
      if (rel) {
        const target = rel.get(row);
        if (rel.many) return (target as Row[]).some((r) => matches(rel.model, r, (v as Row).some));
        return target ? matches(rel.model, target as Row, v as Row) : false;
      }
      return fieldMatches(row[k], v);
    });
  }

  function relation(model: string, row: Row, key: string, sub: Row): unknown {
    const rel = rels[model]![key]!;
    const got = rel.get(row);
    if (!rel.many) return got ? shape(rel.model, got as Row, sub) : null;
    const list = (got as Row[]).filter((r) => matches(rel.model, r, sub.where));
    return sortRows(list, sub.orderBy).map((r) => shape(rel.model, r, sub));
  }

  function shape(model: string, row: Row, args: Args = {}): Row {
    const { select, include } = args;
    if (select) {
      const out: Row = {};
      for (const [k, v] of Object.entries(select)) {
        if (v === true) out[k] = row[k];
        else if (v && typeof v === 'object') out[k] = relation(model, row, k, v as Row);
      }
      return out;
    }
    const out: Row = { ...row };
    if (include) for (const [k, v] of Object.entries(include)) if (v) out[k] = relation(model, row, k, v === true ? {} : (v as Row));
    return out;
  }

  const uniqueMatch = (row: Row, where: Row) =>
    Object.entries(where).every(([k, v]) =>
      k.includes('_') && v && typeof v === 'object' ? Object.entries(v as Row).every(([kk, vv]) => row[kk] === vv) : row[k] === v,
    );

  const rowsOf = (model: string) => db()[TABLE[model]!];

  function applyData(row: Row, data: Row) {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && ('increment' in v || 'decrement' in v)) {
        const o = v as { increment?: number; decrement?: number };
        row[k] = (row[k] as number) + (o.increment ?? 0) - (o.decrement ?? 0);
      } else if (k === 'threshold' && typeof v === 'number') {
        row[k] = BigInt(v);
      } else {
        row[k] = v;
      }
    }
    if ('updatedAt' in row) row.updatedAt = stamp();
  }

  function assertBrandUnique(data: Row, selfId?: string) {
    for (const col of ['name', 'slug'] as const) {
      if (typeof data[col] === 'string' && db().brands.some((b) => b.id !== selfId && b[col] === data[col])) failWith('P2002', { target: [col] });
    }
  }

  function base(model: string) {
    return {
      findMany: (args: Args = {}) =>
        lazy(() => {
          let r = sortRows(rowsOf(model).filter((x) => matches(model, x, args.where)), args.orderBy);
          if (args.skip) r = r.slice(args.skip);
          if (args.take != null) r = r.slice(0, args.take);
          return r.map((x) => shape(model, x, args));
        }),
      findFirst: (args: Args = {}) =>
        lazy(() => {
          const r = sortRows(rowsOf(model).filter((x) => matches(model, x, args.where)), args.orderBy)[0];
          return r ? shape(model, r, args) : null;
        }),
      findUnique: (args: Args) =>
        lazy(() => {
          const r = rowsOf(model).find((x) => uniqueMatch(x, args.where));
          return r ? shape(model, r, args) : null;
        }),
      findUniqueOrThrow: (args: Args) =>
        lazy(() => {
          const r = rowsOf(model).find((x) => uniqueMatch(x, args.where)) ?? failWith('P2025');
          return shape(model, r, args);
        }),
      count: (args: Args = {}) => lazy(() => rowsOf(model).filter((x) => matches(model, x, args.where)).length),
      update: (args: Args) =>
        lazy(() => {
          const row = rowsOf(model).find((x) => uniqueMatch(x, args.where)) ?? failWith('P2025');
          if (model === 'brand') assertBrandUnique(args.data, row.id);
          applyData(row, args.data);
          return { ...row };
        }),
      updateMany: (args: Args) =>
        lazy(() => {
          const hit = rowsOf(model).filter((x) => matches(model, x, args.where));
          hit.forEach((row) => applyData(row, args.data));
          return { count: hit.length };
        }),
      delete: (args: Args) =>
        lazy(() => {
          const row = rowsOf(model).find((x) => uniqueMatch(x, args.where)) ?? failWith('P2025');
          const table = TABLE[model]!;
          db()[table] = db()[table].filter((x) => x !== row);
          return { ...row };
        }),
      deleteMany: (args: Args = {}) =>
        lazy(() => {
          const table = TABLE[model]!;
          const before = db()[table].length;
          db()[table] = db()[table].filter((x) => !matches(model, x, args.where));
          return { count: before - db()[table].length };
        }),
    };
  }

  const brandExists = (id: unknown) => db().brands.some((b) => b.id === id);
  const prisma = {
    brand: {
      ...base('brand'),
      create: ({ data }: Args) =>
        lazy(() => {
          assertBrandUnique(data);
          const row: Row = { id: nextId('brand'), logoUrl: null, coverUrl: null, tagline: null, story: null, storyImages: [], origin: null, certifications: null, isVerified: false, isPublished: false, ownerUserId: null, followerCount: 0, ...data, createdAt: stamp(), updatedAt: stamp() };
          db().brands.push(row);
          return { ...row };
        }),
    },
    brandPromotion: {
      ...base('brandPromotion'),
      create: ({ data }: Args) =>
        lazy(() => {
          if (!brandExists(data.brandId)) failWith('P2003');
          const row: Row = { id: nextId('promo'), isActive: true, ...data, createdAt: stamp(), updatedAt: stamp() };
          db().promotions.push(row);
          return { ...row };
        }),
    },
    brandFollow: {
      ...base('brandFollow'),
      create: ({ data }: Args) =>
        lazy(() => {
          if (!brandExists(data.brandId)) failWith('P2003');
          if (db().follows.some((f) => f.userId === data.userId && f.brandId === data.brandId)) failWith('P2002', { target: ['userId', 'brandId'] });
          const row: Row = { id: nextId('follow'), ...data, createdAt: stamp() };
          db().follows.push(row);
          return { ...row };
        }),
    },
    dealerReward: {
      ...base('dealerReward'),
      create: ({ data }: Args) =>
        lazy(() => {
          if (data.brandId != null && !brandExists(data.brandId)) failWith('P2003');
          const row: Row = { id: nextId('reward'), isActive: true, ...data, threshold: BigInt(data.threshold), createdAt: stamp() };
          db().rewards.push(row);
          return { ...row };
        }),
    },
    coupon: base('coupon'),
    product: base('product'),
    variation: base('variation'),
    user: base('user'),
    order: base('order'),
    orderItem: {
      ...base('orderItem'),
      groupBy: ({ where, _sum }: Args) =>
        lazy(() => {
          const hit = db().orderItems.filter((x) => matches('orderItem', x, where));
          const groups = new Map<string, Row[]>();
          for (const r of hit) groups.set(r.variationId, [...(groups.get(r.variationId) ?? []), r]);
          return [...groups].map(([variationId, rows]) => ({
            variationId,
            _sum: Object.fromEntries(Object.keys(_sum).map((f) => [f, rows.reduce((s, r) => s + (r[f] as number), 0)])),
          }));
        }),
      aggregate: ({ where, _sum }: Args) =>
        lazy(() => {
          const hit = db().orderItems.filter((x) => matches('orderItem', x, where));
          return { _sum: Object.fromEntries(Object.keys(_sum).map((f) => [f, hit.length ? hit.reduce((s, r) => s + (r[f] as number), 0) : null])) };
        }),
    },
    review: {
      ...base('review'),
      groupBy: ({ where }: Args) =>
        lazy(() => {
          const counts = new Map<number, number>();
          for (const r of db().reviews.filter((x) => matches('review', x, where))) counts.set(r.rating, (counts.get(r.rating) ?? 0) + 1);
          return [...counts].map(([rating, n]) => ({ rating, _count: { _all: n } }));
        }),
    },
    adminAuditLog: {
      ...base('adminAuditLog'),
      create: ({ data }: Args) =>
        lazy(() => {
          const row: Row = { id: nextId('audit'), ...data, createdAt: stamp() };
          db().auditLogs.push(row);
          return { ...row };
        }),
    },
    // Nhóm trả một phần chọn theo nhãn như câu SQL thật (`p."brandId" = ${brandId}`): chỉ dòng của nhãn nằm trong tham số.
    $queryRaw: async (sql: { values: unknown[] }) => {
      state.rawCalls.push(sql.values);
      return state.partialReturnRows.filter((r) => sql.values.includes(r.brandId)).map(({ brandId: _brandId, ...rest }) => rest);
    },
    // Hai dạng như Prisma thật: mảng lệnh, hoặc hàm nhận `tx`. Lỗi ở giữa thì trả DB về trước giao dịch.
    $transaction: async (ops: { __run: () => Promise<unknown> }[] | ((tx: unknown) => Promise<unknown>)): Promise<unknown> => {
      const turn = txTail.then(async () => {
        const snapshot = structuredClone(state.db);
        try {
          if (typeof ops === 'function') return await ops(prisma);
          const out: unknown[] = [];
          for (const op of ops) out.push(await op.__run());
          return out;
        } catch (err) {
          state.db = snapshot;
          throw err;
        }
      });
      txTail = turn.then(() => undefined, () => undefined);
      return turn;
    },
  };
  let txTail: Promise<void> = Promise.resolve();
  return prisma;
}

@Injectable()
class FakeAuth implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: unknown }>();
    const raw = req.headers['x-user'];
    if (raw) req.user = JSON.parse(raw);
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    if (!raw) throw new UnauthorizedException();
    return true;
  }
}

interface Who {
  sub: string;
  role: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN';
  staffPermissions?: string[];
}
const user = (sub: string, role: Who['role'] = 'CUSTOMER'): Who => ({ sub, role });
const ADMIN: Who = user('admin-1', 'ADMIN');
const OWNER_A = user('user-owner-a');
const OWNER_B = user('user-owner-b');

describe('Brand qua HTTP (RolesGuard, ValidationPipe, filter thật; DB giả trong bộ nhớ)', () => {
  const state = { db: fixtures(), partialReturnRows: [] as Row[], rawCalls: [] as unknown[][] };
  const snap = () => JSON.stringify(state.db, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  let app: INestApplication;
  let base: string;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mod = await Test.createTestingModule({
      controllers: [BrandController, BrandAdminController],
      providers: [
        BrandService,
        { provide: PrismaService, useValue: makeFakePrisma(state) },
        { provide: SystemConfigService, useValue: { get: async <T>(_key: string, fallback?: T): Promise<T> => fallback as T } },
        { provide: RefillPairsService, useValue: { pairs: async () => new Map<string, string>() } },
        { provide: APP_GUARD, useClass: FakeAuth },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_PIPE, useValue: createValidationPipe() },
        { provide: APP_FILTER, useClass: PrismaExceptionFilter },
      ],
    }).compile();
    app = mod.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });

  afterAll(async () => {
    warn.mockRestore();
    await app?.close();
  });

  beforeEach(() => {
    state.db = fixtures();
    state.partialReturnRows = [];
    state.rawCalls = [];
  });

  async function call(who: Who | null, method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-user': JSON.stringify(who) } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, text, body: (text ? JSON.parse(text) : null) as any };
  }
  const ok = (status: number) => status >= 200 && status < 300;
  const promoOf = (id: string) => state.db.promotions.find((p) => p.id === id);
  const brandOf = (id: string) => state.db.brands.find((b) => b.id === id)!;
  const productOf = (id: string) => state.db.products.find((p) => p.id === id)!;
  const followsOf = (brandId: string) => state.db.follows.filter((f) => f.brandId === brandId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const idsOf = (rows: any[]) => rows.map((r) => r.id);

  // ---------------------------------------------------------------------------------------------------------------------
  // Nhánh 1: quyền
  // ---------------------------------------------------------------------------------------------------------------------
  describe('quyền: tuyến quản trị nhãn chỉ ADMIN (RolesGuard thật trên controller thật)', () => {
    const adminRoutes: [string, string, string, unknown?][] = [
      ['danh sách nhãn', 'GET', '/admin/brands'],
      ['tạo nhãn', 'POST', '/admin/brands', { name: 'Nhãn mới' }],
      ['sửa nhãn', 'PATCH', '/admin/brands/brand-a', { tagline: 'Khẩu hiệu mới' }],
      ['xác minh nhãn', 'PATCH', '/admin/brands/brand-a/verify', { isVerified: false }],
      ['xem sản phẩm của nhãn', 'GET', '/admin/brands/brand-a/products'],
      ['gán sản phẩm', 'POST', '/admin/brands/brand-a/products', { productIds: ['p-free'] }],
      ['gỡ sản phẩm', 'DELETE', '/admin/brands/brand-a/products', { productIds: ['pa2'] }],
      ['gán theo tên', 'POST', '/admin/brands/brand-a/link-by-name'],
      ['xem khuyến mãi của nhãn', 'GET', '/admin/brands/brand-a/promotions'],
      ['thêm khuyến mãi', 'POST', '/admin/brands/brand-a/promotions', { title: 'KM mới', startAt: iso(0), endAt: iso(3) }],
      ['sửa khuyến mãi', 'PATCH', '/admin/promotions/promo-a1', { title: 'Tên mới' }],
      ['xoá khuyến mãi', 'DELETE', '/admin/promotions/promo-a2'],
      ['xem thưởng đại lý', 'GET', '/admin/dealer-rewards'],
      ['thêm thưởng đại lý', 'POST', '/admin/dealer-rewards', { type: 'GIFT', title: 'Quà', threshold: 1_000_000 }],
      ['sửa thưởng đại lý', 'PATCH', '/admin/dealer-rewards/reward-1', { title: 'Tên mới' }],
      ['xoá thưởng đại lý', 'DELETE', '/admin/dealer-rewards/reward-2'],
    ];
    const denied: [string, Who][] = [
      ['khách thường', user('x', 'CUSTOMER')],
      ['CTV (AFFILIATE)', user('x', 'AFFILIATE')],
      ['đại lý (DEALER)', user('x', 'DEALER')],
      ['STAFF chưa có nhóm việc', user('x', 'STAFF')],
      ['STAFF đủ cả 4 nhóm việc', { sub: 'x', role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] }],
      ['chủ nhãn (đang sở hữu nhãn)', OWNER_A],
    ];

    it.each(adminRoutes.map(([name, method, path, body]) => [name, method, path, body] as const))('ADMIN được vào "%s"', async (_name, method, path, body) => {
      const res = await call(ADMIN, method, path, body);
      expect(ok(res.status)).toBe(true);
    });

    it.each(denied.flatMap(([role, who]) => adminRoutes.map(([name, method, path, body]) => [`${role}: ${name}`, who, method, path, body] as const)))(
      '%s bị chặn 403 và không ghi gì',
      async (_label, who, method, path, body) => {
        const before = snap();
        const res = await call(who, method, path, body);
        expect(res.status).toBe(403);
        expect(snap()).toBe(before);
      },
    );
  });

  describe('quyền: tuyến nào cần đăng nhập, tuyến nào công khai (đúng theo @Public thật)', () => {
    const needLogin: [string, string, string, unknown?][] = [
      ['chia sẻ nhận hoa hồng', 'GET', '/brand/fuwa3e/share-to-earn'],
      ['trạng thái theo dõi', 'GET', '/brand/fuwa3e/follow-state'],
      ['theo dõi nhãn', 'POST', '/brand/fuwa3e/follow'],
      ['bỏ theo dõi nhãn', 'DELETE', '/brand/fuwa3e/follow'],
      ['xem nhãn của tôi', 'GET', '/brand/owner/me'],
      ['sửa nhãn của tôi', 'PATCH', '/brand/owner/me', { tagline: 'x' }],
      ['doanh thu nhãn', 'GET', '/brand/owner/me/sales'],
      ['sức khoẻ catalog', 'GET', '/brand/owner/me/catalog-health'],
      ['thêm khuyến mãi của tôi', 'POST', '/brand/owner/me/promotions', { title: 'x', startAt: iso(0), endAt: iso(1) }],
      ['sửa khuyến mãi của tôi', 'PATCH', '/brand/owner/me/promotions/promo-a1', { title: 'x' }],
      ['xoá khuyến mãi của tôi', 'DELETE', '/brand/owner/me/promotions/promo-a1'],
      ['quản trị: danh sách nhãn', 'GET', '/admin/brands'],
      ['quản trị: xoá khuyến mãi', 'DELETE', '/admin/promotions/promo-a1'],
    ];

    it.each(needLogin.map(([name, method, path, body]) => [name, method, path, body] as const))('không đăng nhập thì 401 ở "%s" và không ghi gì', async (_name, method, path, body) => {
      const before = snap();
      const res = await call(null, method, path, body);
      expect(res.status).toBe(401);
      expect(snap()).toBe(before);
    });

    it('trang nhãn và đánh giá của nhãn công khai: không cần đăng nhập', async () => {
      expect((await call(null, 'GET', '/brand/public/fuwa3e')).status).toBe(200);
      expect((await call(null, 'GET', '/brand/public/fuwa3e/reviews')).status).toBe(200);
    });
  });

  describe('quyền chủ nhãn: nhãn lấy từ chủ sở hữu của người gọi, không từ client', () => {
    const noBrand = user('user-new');

    it('tài khoản không sở hữu nhãn nào: xem thì rỗng (200), mọi việc sửa/đọc số liệu bị 404 và không ghi gì', async () => {
      expect(await call(noBrand, 'GET', '/brand/owner/me')).toMatchObject({ status: 200, body: null });
      const before = snap();
      for (const [method, path, body] of [
        ['PATCH', '/brand/owner/me', { tagline: 'chiếm nhãn' }],
        ['GET', '/brand/owner/me/sales'],
        ['GET', '/brand/owner/me/catalog-health'],
        ['POST', '/brand/owner/me/promotions', { title: 'x', startAt: iso(0), endAt: iso(1) }],
        ['PATCH', '/brand/owner/me/promotions/promo-a1', { title: 'chiếm khuyến mãi' }],
        ['DELETE', '/brand/owner/me/promotions/promo-a1'],
      ] as const) {
        expect((await call(noBrand, method, path, body)).status).toBe(404);
      }
      expect(snap()).toBe(before);
    });

    it('chủ nhãn A chỉ thấy nhãn A và khuyến mãi của A; chủ nhãn B chỉ thấy nhãn B', async () => {
      const a = await call(OWNER_A, 'GET', '/brand/owner/me');
      expect(a.body.id).toBe('brand-a');
      expect(idsOf(a.body.promotions).sort()).toEqual(['promo-a-future', 'promo-a-off', 'promo-a-old', 'promo-a1', 'promo-a2']);
      const b = await call(OWNER_B, 'GET', '/brand/owner/me');
      expect(b.body.id).toBe('brand-b');
      expect(idsOf(b.body.promotions)).toEqual(['promo-b1']);
    });

    it('một người sở hữu hai nhãn: luôn vào nhãn CŨ NHẤT dù nhãn mới nằm trước trong bảng', async () => {
      const m = user('user-owner-m');
      expect((await call(m, 'GET', '/brand/owner/me')).body.id).toBe('brand-m1');
      await call(m, 'PATCH', '/brand/owner/me', { tagline: 'Chỉ nhãn cũ đổi' });
      expect(brandOf('brand-m1').tagline).toBe('Chỉ nhãn cũ đổi');
      expect(brandOf('brand-m2').tagline).toBe('Khẩu hiệu');
    });

    it('sửa nhãn của tôi: chỉ nhãn của tôi đổi, nhãn khác nguyên vẹn', async () => {
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me', { tagline: 'Khẩu hiệu mới', story: 'Chuyện mới', origin: 'Đà Nẵng' });
      expect(res.status).toBe(200);
      expect(brandOf('brand-a')).toMatchObject({ tagline: 'Khẩu hiệu mới', story: 'Chuyện mới', origin: 'Đà Nẵng' });
      expect(brandOf('brand-b')).toMatchObject({ tagline: 'Khẩu hiệu', story: 'Câu chuyện', origin: 'Việt Nam' });
    });

    it.each([
      ['tên', { name: 'Tên bị chiếm' }],
      ['đường dẫn', { slug: 'bi-chiem' }],
      ['dấu đã xác minh', { isVerified: true }],
      ['trạng thái đăng', { isPublished: false }],
      ['chủ nhãn', { ownerUserId: 'user-owner-b' }],
      ['chứng nhận', { certifications: [{ code: 'GIA', label: 'Tự đặt', verified: true }] }],
      ['số người theo dõi', { followerCount: 999_999 }],
      ['mã nhãn trong body', { brandId: 'brand-b' }],
      ['id trong body', { id: 'brand-b' }],
    ])('chủ nhãn không tự sửa %s: 400 và không ghi gì', async (_name, body) => {
      const before = snap();
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me', body);
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('logo kiểu javascript: hoặc http: bị chặn, https và ảnh tải lên được nhận', async () => {
      const before = snap();
      expect((await call(OWNER_A, 'PATCH', '/brand/owner/me', { logoUrl: 'javascript:alert(1)' })).status).toBe(400);
      expect((await call(OWNER_A, 'PATCH', '/brand/owner/me', { coverUrl: 'http://khong-bao-mat.test/a.png' })).status).toBe(400);
      expect(snap()).toBe(before);
      expect((await call(OWNER_A, 'PATCH', '/brand/owner/me', { logoUrl: 'https://cdn.test/moi.png' })).status).toBe(200);
      expect(brandOf('brand-a').logoUrl).toBe('https://cdn.test/moi.png');
    });

    it('doanh thu: gửi brandId của nhãn khác trong query bị 400, không đọc được số của nhãn đó', async () => {
      const res = await call(OWNER_A, 'GET', '/brand/owner/me/sales?brandId=brand-b');
      expect(res.status).toBe(400);
      expect(res.text).not.toContain('"revenue"');
    });

    it('sức khoẻ catalog: tham số brandId lạ không đổi nhãn đang xem, mỗi chủ chỉ thấy SKU của mình', async () => {
      const a = await call(OWNER_A, 'GET', '/brand/owner/me/catalog-health?brandId=brand-b');
      expect(a.status).toBe(200);
      expect(a.text).toContain('PA2-A');
      expect(a.text).not.toContain('PB1-A');
      const b = await call(OWNER_B, 'GET', '/brand/owner/me/catalog-health?brandId=brand-a');
      expect(b.body.totalSkus).toBe(1);
      expect(b.text).not.toContain('PA');
    });

    it('sức khoẻ catalog chỉ tính sản phẩm đang bật của nhãn mình (kể cả chưa duyệt), bỏ sản phẩm đã tắt', async () => {
      const a = await call(OWNER_A, 'GET', '/brand/owner/me/catalog-health');
      expect(a.body.totalProducts).toBe(5);
      expect(a.text).not.toContain('PAO-1');
      expect(a.body.missingInci.map((p: { productId: string }) => p.productId)).not.toContain('pa1');
      expect(a.body.outOfStock.map((s: { sku: string }) => s.sku)).toContain('PA2-A');
    });

    it('admin chuyển nhãn sang người khác: chủ cũ mất quyền ngay, chủ mới có quyền; id người dùng lạ bị từ chối', async () => {
      const bad = await call(ADMIN, 'PATCH', '/admin/brands/brand-a', { ownerUserId: 'khong-co-nguoi-nay' });
      expect(bad.status).toBe(400);
      expect(brandOf('brand-a').ownerUserId).toBe('user-owner-a');
      expect((await call(ADMIN, 'PATCH', '/admin/brands/brand-a', { ownerUserId: 'user-new' })).status).toBe(200);
      expect(await call(OWNER_A, 'GET', '/brand/owner/me')).toMatchObject({ status: 200, body: null });
      expect((await call(OWNER_A, 'GET', '/brand/owner/me/sales')).status).toBe(404);
      expect((await call(user('user-new'), 'GET', '/brand/owner/me')).body.id).toBe('brand-a');
    });
  });

  describe('quyền chủ nhãn: khuyến mãi của nhãn khác (IDOR)', () => {
    it('sửa khuyến mãi của nhãn khác bị 403, khuyến mãi đó nguyên vẹn', async () => {
      const before = JSON.stringify(promoOf('promo-b1'));
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-b1', { title: 'Bị sửa lén', isActive: false });
      expect(res.status).toBe(403);
      expect(JSON.stringify(promoOf('promo-b1'))).toBe(before);
    });

    it('xoá khuyến mãi của nhãn khác bị 403, vẫn còn trong DB', async () => {
      const res = await call(OWNER_A, 'DELETE', '/brand/owner/me/promotions/promo-b1');
      expect(res.status).toBe(403);
      expect(promoOf('promo-b1')).toBeDefined();
    });

    it('id không tồn tại và id của nhãn khác nhận CÙNG một câu trả lời (không dò được id nào có thật)', async () => {
      const other = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-b1', { title: 'x' });
      const ghost = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/khong-co-id-nay', { title: 'x' });
      expect(ghost.status).toBe(other.status);
      expect(ghost.body).toEqual(other.body);
      const otherDel = await call(OWNER_A, 'DELETE', '/brand/owner/me/promotions/promo-b1');
      const ghostDel = await call(OWNER_A, 'DELETE', '/brand/owner/me/promotions/khong-co-id-nay');
      expect(ghostDel.status).toBe(otherDel.status);
      expect(ghostDel.body).toEqual(otherDel.body);
    });

    it('sửa khuyến mãi của chính mình được; chỉ khuyến mãi đó đổi', async () => {
      const before = snap();
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a2', { title: 'Tiêu đề mới', isActive: false });
      expect(res.status).toBe(200);
      expect(promoOf('promo-a2')).toMatchObject({ title: 'Tiêu đề mới', isActive: false, brandId: 'brand-a' });
      const changed = JSON.parse(before).promotions.filter((p: Row, i: number) => JSON.stringify(p) !== JSON.stringify(JSON.parse(snap()).promotions[i]));
      expect(changed.map((p: Row) => p.id)).toEqual(['promo-a2']);
    });

    it('không đổi được nhãn chủ của khuyến mãi bằng brandId trong body (chuyển khuyến mãi sang nhãn khác)', async () => {
      const before = snap();
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a1', { brandId: 'brand-b' });
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('tạo khuyến mãi luôn thuộc nhãn của người gọi; gửi brandId của nhãn khác bị 400 và không tạo gì', async () => {
      const bad = await call(OWNER_A, 'POST', '/brand/owner/me/promotions', { title: 'Lén nhãn B', startAt: iso(0), endAt: iso(2), brandId: 'brand-b' });
      expect(bad.status).toBe(400);
      expect(state.db.promotions.filter((p) => p.title === 'Lén nhãn B')).toHaveLength(0);
      const good = await call(OWNER_B, 'POST', '/brand/owner/me/promotions', { title: 'Của B', startAt: iso(0), endAt: iso(2) });
      expect(good.status).toBe(201);
      expect(good.body.brandId).toBe('brand-b');
    });

    it('xoá hai lần: lần đầu xong, lần hai 403 (không còn là khuyến mãi của mình), các khuyến mãi khác còn nguyên', async () => {
      expect((await call(OWNER_A, 'DELETE', '/brand/owner/me/promotions/promo-a2')).status).toBe(200);
      expect(promoOf('promo-a2')).toBeUndefined();
      expect((await call(OWNER_A, 'DELETE', '/brand/owner/me/promotions/promo-a2')).status).toBe(403);
      expect(state.db.promotions).toHaveLength(5);
      expect(promoOf('promo-b1')).toBeDefined();
    });
  });

  describe('quản trị: id lạ trả 404 hoặc 400, không 500, không ghi gì', () => {
    it.each([
      ['sửa nhãn không có', 'PATCH', '/admin/brands/khong-co', { tagline: 'x' }, 404],
      ['xác minh nhãn không có', 'PATCH', '/admin/brands/khong-co/verify', { isVerified: true }, 404],
      ['gán sản phẩm vào nhãn không có', 'POST', '/admin/brands/khong-co/products', { productIds: ['p-free'] }, 404],
      ['gán theo tên vào nhãn không có', 'POST', '/admin/brands/khong-co/link-by-name', undefined, 404],
      ['thêm khuyến mãi cho nhãn không có', 'POST', '/admin/brands/khong-co/promotions', { title: 'x', startAt: iso(0), endAt: iso(1) }, 400],
      ['sửa khuyến mãi không có (chỉ đổi chữ)', 'PATCH', '/admin/promotions/khong-co', { title: 'x' }, 404],
      ['sửa khuyến mãi không có (đổi ngày)', 'PATCH', '/admin/promotions/khong-co', { endAt: iso(9) }, 404],
      ['xoá khuyến mãi không có', 'DELETE', '/admin/promotions/khong-co', undefined, 404],
      ['sửa thưởng đại lý không có', 'PATCH', '/admin/dealer-rewards/khong-co', { title: 'x' }, 404],
      ['xoá thưởng đại lý không có', 'DELETE', '/admin/dealer-rewards/khong-co', undefined, 404],
      ['thêm thưởng đại lý cho nhãn không có', 'POST', '/admin/dealer-rewards', { brandId: 'khong-co', type: 'GIFT', title: 'x', threshold: 1 }, 400],
    ])('%s', async (_name, method, path, body, status) => {
      const before = snap();
      const res = await call(ADMIN, method, path, body);
      expect(res.status).toBe(status);
      expect(snap()).toBe(before);
    });

    it('xoá khuyến mãi và xoá thưởng đại lý hai lần: lần đầu xong, lần hai 404', async () => {
      expect((await call(ADMIN, 'DELETE', '/admin/promotions/promo-a2')).status).toBe(200);
      expect((await call(ADMIN, 'DELETE', '/admin/promotions/promo-a2')).status).toBe(404);
      expect((await call(ADMIN, 'DELETE', '/admin/dealer-rewards/reward-2')).status).toBe(200);
      expect((await call(ADMIN, 'DELETE', '/admin/dealer-rewards/reward-2')).status).toBe(404);
    });
  });

  describe('quản trị: gán và gỡ sản phẩm của nhãn', () => {
    it('gán: chỉ sản phẩm được chọn đổi nhãn; chạy hai lần cho cùng kết quả', async () => {
      const first = await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: ['p-free'] });
      expect(first.body).toEqual({ attached: 1 });
      const second = await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: ['p-free'] });
      expect(second.body).toEqual({ attached: 1 });
      expect(productOf('p-free').brandId).toBe('brand-a');
      expect(productOf('pb1').brandId).toBe('brand-b');
    });

    it('gỡ: chỉ gỡ sản phẩm đang thuộc ĐÚNG nhãn này, sản phẩm nhãn khác giữ nguyên; gỡ hai lần thì lần hai gỡ 0', async () => {
      const first = await call(ADMIN, 'DELETE', '/admin/brands/brand-a/products', { productIds: ['pa1', 'pb1', 'p-free'] });
      expect(first.body).toEqual({ detached: 1 });
      expect(productOf('pa1').brandId).toBeNull();
      expect(productOf('pb1').brandId).toBe('brand-b');
      const second = await call(ADMIN, 'DELETE', '/admin/brands/brand-a/products', { productIds: ['pa1', 'pb1', 'p-free'] });
      expect(second.body).toEqual({ detached: 0 });
      expect(state.db.auditLogs).toHaveLength(1);
      expect(state.db.auditLogs[0]).toMatchObject({ actorId: 'admin-1', action: 'BRAND_PRODUCT_DETACH', targetType: 'PRODUCT', targetIds: ['pa1'], payload: { brandId: 'brand-a' } });
    });

    it('danh sách rỗng, quá 500 mã hay mã quá dài bị 400 và không ghi gì', async () => {
      const before = snap();
      expect((await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: [] })).status).toBe(400);
      expect((await call(ADMIN, 'DELETE', '/admin/brands/brand-a/products', { productIds: [] })).status).toBe(400);
      expect((await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: Array.from({ length: 501 }, (_, i) => `p${i}`) })).status).toBe(400);
      expect((await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: ['x'.repeat(65)] })).status).toBe(400);
      expect((await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: 'p-free' })).status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('gán theo tên: chỉ sản phẩm có tên nhãn trùng được gán, sản phẩm tên nhãn khác giữ nguyên; chạy hai lần cho cùng kết quả', async () => {
      await call(ADMIN, 'POST', '/admin/brands/brand-a/link-by-name');
      const once = snap();
      expect(productOf('p-free').brandId).toBe('brand-a');
      expect(productOf('pb1').brandId).toBe('brand-b');
      await call(ADMIN, 'POST', '/admin/brands/brand-a/link-by-name');
      expect(snap()).toBe(once);
    });

    it('xem sản phẩm của nhãn: chỉ sản phẩm của nhãn đó, gồm cả sản phẩm tắt và chưa duyệt (màn quản lý)', async () => {
      const res = await call(ADMIN, 'GET', '/admin/brands/brand-b/products');
      expect(idsOf(res.body).sort()).toEqual(['p-steal', 'pb1']);
      const a = await call(ADMIN, 'GET', '/admin/brands/brand-a/products');
      expect(idsOf(a.body)).toEqual(expect.arrayContaining(['pa-off', 'pa-pending', 'pa-rejected']));
      expect(idsOf(a.body)).not.toContain('pb1');
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // Nhánh 2: dữ liệu khách không lộ
  // ---------------------------------------------------------------------------------------------------------------------
  describe('trang thương hiệu công khai: chỉ trường công khai, chỉ dữ liệu công khai', () => {
    it('đúng bộ khoá công khai: không có chủ nhãn, trạng thái đăng, ngày tạo, chứng nhận chưa duyệt', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(
        ['certifications', 'coverUrl', 'dealerRewards', 'followerCount', 'hasRefillProducts', 'id', 'isVerified', 'logoUrl', 'name', 'origin', 'productCount', 'products', 'promotions', 'refillProductSlugs', 'slug', 'story', 'storyImages', 'tagline'].sort(),
      );
      expect(res.text).not.toContain('user-owner-a');
      expect(res.text).not.toContain('Chứng nhận chưa duyệt');
      expect(res.body.certifications).toEqual([{ code: 'ISO', label: 'ISO 9001', proofUrl: 'https://cdn.test/iso.pdf' }]);
    });

    it('thẻ sản phẩm: đúng bộ khoá, không có phân loại thô, số bán tách, hoa hồng, kho gian hàng', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      for (const p of res.body.products) {
        expect(Object.keys(p).sort()).toEqual(
          ['basePrice', 'createdAt', 'id', 'inStock', 'name', 'ratingAvg', 'repVariationId', 'reviewCount', 'salePrice', 'slug', 'sold', 'thumbnail'].sort(),
        );
      }
      for (const banned of ['affiliateRate', 'affiliateBlocked', 'storefrontId', 'soldApp', 'soldExternal', 'ingredients', 'PA1-A', 'user-owner-a']) {
        expect(res.text).not.toContain(banned);
      }
    });

    it('chỉ sản phẩm công khai (đang bật + đã duyệt) của ĐÚNG nhãn; số đếm khớp danh sách', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      // `p-free` chưa gắn nhưng ghi "Fuwa3e": phải được đếm như danh sách lọc; `p-steal` đang gắn nhãn khác thì không kéo sang.
      expect(idsOf(res.body.products).sort()).toEqual(['p-free', 'pa-blocked', 'pa1', 'pa2']);
      expect(res.body.productCount).toBe(4);
      const b = await call(null, 'GET', '/brand/public/sachi');
      expect(idsOf(b.body.products).sort()).toEqual(['p-steal', 'pb1']);
    });

    it('giá thẻ lấy từ phân loại đang bán (không từ cột giá cũ); phân loại giá lỗi 880đ không làm sản phẩm thành còn hàng', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const byId = Object.fromEntries(res.body.products.map((p: any) => [p.id, p]));
      expect(byId.pa1).toMatchObject({ basePrice: 120_000, salePrice: 99_000, inStock: true });
      expect(byId.pa2).toMatchObject({ basePrice: 80_000, inStock: false });
    });

    it('khuyến mãi hiện: chỉ của nhãn này, đang bật, trong hạn, theo sortOrder; số liệu thưởng đại lý chỉ của nhãn này + toàn shop, đang bật', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      expect(idsOf(res.body.promotions)).toEqual(['promo-a2', 'promo-a1']);
      expect(idsOf(res.body.dealerRewards).sort()).toEqual(['reward-1', 'reward-2']);
      expect(res.body.dealerRewards.every((r: { threshold: unknown }) => typeof r.threshold === 'number')).toBe(true);
      expect(res.text).not.toContain('Thưởng riêng của Sachi');
    });

    it('nhãn chưa đăng hoặc không có: 404 và không lộ tên nhãn; admin gỡ đăng thì khách hết thấy ngay, đăng lại thì thấy lại', async () => {
      const hidden = await call(null, 'GET', '/brand/public/chua-dang');
      expect(hidden.status).toBe(404);
      expect(hidden.text).not.toContain('Chưa đăng');
      expect((await call(null, 'GET', '/brand/public/khong-co')).status).toBe(404);
      expect((await call(ADMIN, 'PATCH', '/admin/brands/brand-a', { isPublished: false })).status).toBe(200);
      expect((await call(null, 'GET', '/brand/public/fuwa3e')).status).toBe(404);
      expect((await call(null, 'GET', '/brand/public/fuwa3e/reviews')).status).toBe(404);
      expect((await call(user('cust-1'), 'POST', '/brand/fuwa3e/follow')).status).toBe(404);
      expect((await call(ADMIN, 'PATCH', '/admin/brands/brand-a', { isPublished: true })).status).toBe(200);
      expect((await call(null, 'GET', '/brand/public/fuwa3e')).status).toBe(200);
    });
  });

  describe('đánh giá của nhãn: không lộ người viết, chỉ đánh giá hiện của sản phẩm công khai của đúng nhãn', () => {
    it('không lộ SĐT, email, id hay họ tên đầy đủ của người đánh giá; tên rút gọn, tên giống email/SĐT thì dùng tên chung', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(res.status).toBe(200);
      for (const secret of ['0912345678', '0933333333', 'an.nguyen@gmail.com', 'binh.tran@gmail.com', 'rv-1', 'rv-2', 'Nguyễn Văn An', 'Văn']) {
        expect(res.text).not.toContain(secret);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const byId = Object.fromEntries(res.body.items.map((i: any) => [i.id, i.author]));
      expect(byId.r1).toBe('An N.');
      expect(byId.r2).toBe('Khách Tubu');
      expect(byId.r7).toBe('h***a');
    });

    it('mỗi đánh giá chỉ có đúng các trường công khai', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(Object.keys(res.body).sort()).toEqual(['average', 'count', 'distribution', 'items']);
      for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(['author', 'comment', 'createdAt', 'id', 'images', 'product', 'rating', 'source', 'sourceShopName']);
    });

    it('đánh giá đã ẩn, của sản phẩm chưa duyệt, đã tắt hay của nhãn khác không vào danh sách, điểm trung bình hay phân bổ sao', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(idsOf(res.body.items)).toEqual(['r1', 'r2', 'r7']);
      expect(res.text).not.toContain('0900000000');
      expect(res.text).not.toContain('chưa duyệt');
      expect(res.text).not.toContain('Của nhãn Sachi');
      // Còn lại 4 đánh giá hiện của sản phẩm công khai của nhãn: 5, 4, 3, 5 sao => 17 / 4 = 4,25 làm tròn 1 chữ số.
      expect(res.body.count).toBe(4);
      expect(res.body.average).toBe(4.3);
      expect(res.body.distribution).toEqual({ 5: 2, 4: 1, 3: 1, 2: 0, 1: 0 });
    });

    it('đánh giá có điểm mà không có lời nhận xét tính vào số liệu nhưng không hiện thành dòng', async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(idsOf(res.body.items)).not.toContain('r6');
      expect(res.body.distribution[3]).toBe(1);
    });

    it('20 đánh giá mới nhất chỉ có sao, không lời: vẫn hiện các nhận xét cũ hơn (không để đánh giá trống chiếm hết chỗ)', async () => {
      for (let i = 0; i < 20; i++) {
        state.db.reviews.push({ id: `star-${i}`, productId: 'pa1', userId: 'rv-1', rating: 5, comment: null, isVisible: true, imageVersions: [], source: 'APP', externalAuthorName: null, createdAt: at(-0.5 + i / 1000) });
      }
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(idsOf(res.body.items)).toEqual(['r1', 'r2', 'r7']);
      // 24 đánh giá hiện: 22 lần 5 sao + 4 sao + 3 sao.
      expect(res.body.count).toBe(24);
      expect(res.body.distribution).toEqual({ 5: 22, 4: 1, 3: 1, 2: 0, 1: 0 });
    });

    it('mỗi nhãn chỉ thấy đánh giá của chính nhãn mình', async () => {
      const b = await call(null, 'GET', '/brand/public/sachi/reviews');
      expect(idsOf(b.body.items)).toEqual(['r5']);
      expect(b.body).toMatchObject({ count: 1, average: 5 });
      expect(b.text).not.toContain('Dùng rất ổn');
    });

    it('đánh giá sau khi ẩn thì biến khỏi trang nhãn ngay', async () => {
      state.db.reviews.find((r) => r.id === 'r1')!.isVisible = false;
      const res = await call(null, 'GET', '/brand/public/fuwa3e/reviews');
      expect(idsOf(res.body.items)).toEqual(['r2', 'r7']);
      expect(res.body.count).toBe(3);
    });
  });

  describe('theo dõi nhãn: đếm đúng, chạy hai lần không đếm đôi, không lộ ai đang theo dõi', () => {
    const cust1 = user('cust-1');
    const cust2 = user('cust-2');

    it('theo dõi: tăng đúng 1, một dòng theo dõi; theo dõi lại không tăng thêm', async () => {
      expect((await call(cust1, 'POST', '/brand/fuwa3e/follow')).body).toEqual({ following: true, followerCount: 6 });
      expect((await call(cust1, 'POST', '/brand/fuwa3e/follow')).body).toEqual({ following: true, followerCount: 6 });
      expect(followsOf('brand-a')).toHaveLength(1);
      expect(brandOf('brand-a').followerCount).toBe(6);
    });

    it('hai lệnh theo dõi cùng lúc của một người: vẫn chỉ đếm 1', async () => {
      const [a, b] = await Promise.all([call(cust1, 'POST', '/brand/fuwa3e/follow'), call(cust1, 'POST', '/brand/fuwa3e/follow')]);
      expect(a.status).toBeLessThan(300);
      expect(b.status).toBeLessThan(300);
      expect(followsOf('brand-a')).toHaveLength(1);
      expect(brandOf('brand-a').followerCount).toBe(6);
    });

    it('hai người khác nhau theo dõi: đếm 2; theo dõi nhãn này không đụng nhãn kia', async () => {
      await call(cust1, 'POST', '/brand/fuwa3e/follow');
      await call(cust2, 'POST', '/brand/fuwa3e/follow');
      expect(brandOf('brand-a').followerCount).toBe(7);
      expect(brandOf('brand-b').followerCount).toBe(0);
    });

    it('bỏ theo dõi: giảm đúng 1; bỏ hai lần hay bỏ khi chưa theo dõi không làm đếm tụt; không xoá theo dõi của người khác', async () => {
      await call(cust1, 'POST', '/brand/fuwa3e/follow');
      await call(cust2, 'POST', '/brand/fuwa3e/follow');
      expect((await call(cust1, 'DELETE', '/brand/fuwa3e/follow')).body).toEqual({ following: false, followerCount: 6 });
      expect((await call(cust1, 'DELETE', '/brand/fuwa3e/follow')).body).toEqual({ following: false, followerCount: 6 });
      expect((await call(user('aff-1'), 'DELETE', '/brand/fuwa3e/follow')).body).toEqual({ following: false, followerCount: 6 });
      expect(followsOf('brand-a').map((f) => f.userId)).toEqual(['cust-2']);
    });

    it('trạng thái theo dõi: chỉ nói về người gọi và chỉ có hai trường, không có danh sách người theo dõi', async () => {
      await call(cust2, 'POST', '/brand/fuwa3e/follow');
      const mine = await call(cust1, 'GET', '/brand/fuwa3e/follow-state');
      expect(mine.body).toEqual({ following: false, followerCount: 6 });
      const theirs = await call(cust2, 'GET', '/brand/fuwa3e/follow-state');
      expect(theirs.body).toEqual({ following: true, followerCount: 6 });
      expect(mine.text).not.toContain('cust-2');
    });

    it('nhãn chưa đăng hoặc không có: theo dõi và xem trạng thái đều 404, không sinh dòng theo dõi', async () => {
      const before = snap();
      for (const [method, path] of [
        ['POST', '/brand/chua-dang/follow'],
        ['POST', '/brand/khong-co/follow'],
        ['GET', '/brand/chua-dang/follow-state'],
        ['GET', '/brand/khong-co/follow-state'],
        ['DELETE', '/brand/khong-co/follow'],
      ] as const) {
        expect((await call(cust1, method, path)).status).toBe(404);
      }
      expect(snap()).toBe(before);
    });
  });

  describe('chia sẻ nhận hoa hồng: chỉ vai trò được hưởng thấy %, mã giới thiệu luôn của người gọi', () => {
    it('CTV nhận mã giới thiệu CỦA MÌNH và mức cao nhất của sản phẩm đang bán (bỏ sản phẩm chặn hoa hồng và sản phẩm đã tắt)', async () => {
      const a = await call(user('aff-1', 'AFFILIATE'), 'GET', '/brand/fuwa3e/share-to-earn');
      expect(a.body).toEqual({ eligible: true, maxAffiliateRate: 12, referralCode: 'REF-AFF1', brandSlug: 'fuwa3e' });
      const b = await call(user('aff-2', 'AFFILIATE'), 'GET', '/brand/fuwa3e/share-to-earn');
      expect(b.body.referralCode).toBe('REF-AFF2');
      expect(b.text).not.toContain('REF-AFF1');
    });

    it('khách thường chỉ nhận eligible=false: không có %, không có mã giới thiệu', async () => {
      const res = await call(user('cust-1', 'CUSTOMER'), 'GET', '/brand/fuwa3e/share-to-earn');
      expect(res.body).toEqual({ eligible: false });
      expect(res.text).not.toContain('REF-CUST1');
    });

    it('vai trò lấy từ DB chứ không từ lời khai trong token: token nói AFFILIATE nhưng DB là khách thì vẫn eligible=false', async () => {
      const res = await call(user('cust-1', 'AFFILIATE'), 'GET', '/brand/fuwa3e/share-to-earn');
      expect(res.body).toEqual({ eligible: false });
    });

    it('nhãn chưa đăng: 404', async () => {
      expect((await call(user('aff-1', 'AFFILIATE'), 'GET', '/brand/chua-dang/share-to-earn')).status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // Nhánh 3: khuyến mãi, mã giảm giá, tiền
  // ---------------------------------------------------------------------------------------------------------------------
  describe('mã giảm giá gắn vào khuyến mãi: chỉ mã công khai, còn hạn, còn lượt (đường chủ nhãn và đường admin)', () => {
    const attach = (via: 'owner' | 'admin', code: string) =>
      via === 'owner'
        ? call(OWNER_A, 'POST', '/brand/owner/me/promotions', { title: 'Gắn mã', startAt: iso(0), endAt: iso(3), couponCode: code })
        : call(ADMIN, 'POST', '/admin/brands/brand-a/promotions', { title: 'Gắn mã', startAt: iso(0), endAt: iso(3), couponCode: code });

    const rejected: [string, string][] = [
      ['mã không có trong hệ thống', 'MA-SAI'],
      ['mã đã hết hạn', 'HETHAN'],
      ['mã đã hết lượt', 'HETLUOT'],
      ['mã riêng theo hạng thành viên', 'RIENG-TIER'],
      ['mã riêng cho nhóm khách', 'RIENG-NHOM'],
      ['mã sinh nhật', 'RIENG-SINHNHAT'],
      ['mã dành cho người được mời', 'RIENG-MOI'],
      ['mã thẻ in bỏ trong hộp hàng (chỉ khách nhận qua thẻ mới có)', 'THE-IN-TRONG-HOP'],
      ['mã đã bị admin TẮT (Coupon.isActive = false)', 'DA-TAT'],
      ['mã chỉ áp cho sản phẩm của nhãn khác', 'CHI-SP-NHAN-B'],
    ];
    for (const via of ['owner', 'admin'] as const) {
      it.each(rejected)(`${via === 'owner' ? 'chủ nhãn' : 'admin'}: %s bị từ chối 400, không tạo khuyến mãi`, async (_name, code) => {
        const before = snap();
        const res = await attach(via, code);
        expect(res.status).toBe(400);
        expect(snap()).toBe(before);
      });
    }

    it.each(['owner', 'admin'] as const)('%s: mã công khai hợp lệ được gắn, lưu đúng chuỗi mã của bảng Coupon dù gõ chữ thường và thừa khoảng trắng', async (via) => {
      const res = await attach(via, '  tubu20 ');
      expect(res.status).toBe(201);
      expect(res.body.couponCode).toBe('TUBU20');
      expect(res.body.brandId).toBe('brand-a');
    });

    it('mã còn đúng 1 lượt (usedCount = giới hạn - 1) và mã bắt đầu từ ngày mai vẫn gắn được (lên lịch trước)', async () => {
      expect((await attach('owner', 'CONLUOT')).status).toBe(201);
      expect((await attach('owner', 'SAPTOI')).status).toBe(201);
    });

    it('sửa khuyến mãi sang mã không hợp lệ bị 400 và mã cũ giữ nguyên; xoá mã bằng chuỗi rỗng được', async () => {
      const bad = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a2', { couponCode: 'THE-IN-TRONG-HOP' });
      expect(bad.status).toBe(400);
      expect(promoOf('promo-a2')!.couponCode).toBeNull();
      const cleared = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a1', { couponCode: '' });
      expect(cleared.status).toBe(200);
      expect(promoOf('promo-a1')!.couponCode).toBeNull();
    });

    it('mã đã gắn bị hết hạn sau đó: vẫn sửa được tiêu đề khuyến mãi (giữ nguyên mã, không kiểm lại)', async () => {
      state.db.coupons.find((c) => c.code === 'TUBU20')!.endAt = at(-1);
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a1', { title: 'Đổi tiêu đề', couponCode: 'tubu20' });
      expect(res.status).toBe(200);
      expect(promoOf('promo-a1')).toMatchObject({ title: 'Đổi tiêu đề', couponCode: 'TUBU20' });
    });

    it('trang nhãn công khai ẩn mã đã bị admin TẮT như mã hết hạn (khuyến mãi vẫn hiện, chỉ mất mã)', async () => {
      state.db.promotions.find((x) => x.id === 'promo-a1')!.couponCode = 'DA-TAT';
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      const promo = res.body.promotions.find((x: { id: string }) => x.id === 'promo-a1');
      expect(promo).toBeDefined();
      expect(promo.couponCode).toBeNull();
    });

    it.each(['owner', 'admin'] as const)('%s: mã áp cho nhiều sản phẩm mà CÓ sản phẩm của nhãn này thì gắn được', async (via) => {
      expect((await attach(via, 'CHI-SP-CA-HAI')).status).toBe(201);
    });

    it('sửa khuyến mãi sang mã đã TẮT hoặc mã của nhãn khác bị 400, mã cũ giữ nguyên', async () => {
      for (const code of ['DA-TAT', 'CHI-SP-NHAN-B']) {
        const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a2', { couponCode: code });
        expect({ code, status: res.status }).toEqual({ code, status: 400 });
        expect(promoOf('promo-a2')!.couponCode).toBeNull();
      }
    });

    it.todo('đường chủ nhãn phải trả CÙNG một câu cho mã không tồn tại và mã riêng/thẻ in (hiện câu khác nhau cho phép mọi chủ nhãn dò xem một chuỗi có phải mã thật không; câu chi tiết chỉ giữ cho admin)');
  });

  describe('trang nhãn công khai chỉ đưa mã khách dùng được', () => {
    const codesOnPage = async () => {
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return Object.fromEntries(res.body.promotions.map((p: any) => [p.id, p.couponCode]));
    };

    it('mã còn dùng được giữ nguyên; mã chữ thường lưu từ trước hiện đúng chuỗi chuẩn', async () => {
      state.db.promotions.push({ ...promoOf('promo-a2')!, id: 'promo-lower', couponCode: 'tubu20' });
      const codes = await codesOnPage();
      expect(codes['promo-a1']).toBe('TUBU20');
      expect(codes['promo-lower']).toBe('TUBU20');
    });

    it.each([
      ['không có trong hệ thống', 'MA-SAI'],
      ['hết hạn', 'HETHAN'],
      ['hết lượt', 'HETLUOT'],
      ['chưa tới ngày bắt đầu', 'SAPTOI'],
      ['riêng theo hạng', 'RIENG-TIER'],
      ['riêng cho nhóm khách', 'RIENG-NHOM'],
      ['sinh nhật', 'RIENG-SINHNHAT'],
      ['dành cho người được mời', 'RIENG-MOI'],
      ['thẻ in trong hộp hàng', 'THE-IN-TRONG-HOP'],
    ])('mã %s bị bỏ khỏi trang nhưng khuyến mãi vẫn hiện', async (_name, code) => {
      state.db.promotions.find((p) => p.id === 'promo-a1')!.couponCode = code;
      const res = await call(null, 'GET', '/brand/public/fuwa3e');
      const shown = res.body.promotions.find((p: { id: string }) => p.id === 'promo-a1');
      expect(shown).toBeDefined();
      expect(shown.couponCode).toBeNull();
      expect(res.text).not.toContain(code);
    });

    it('mã còn đúng 1 lượt vẫn hiện, hết lượt thì mất', async () => {
      state.db.promotions.find((p) => p.id === 'promo-a1')!.couponCode = 'CONLUOT';
      expect((await codesOnPage())['promo-a1']).toBe('CONLUOT');
      state.db.coupons.find((c) => c.code === 'CONLUOT')!.usedCount = 5;
      expect((await codesOnPage())['promo-a1']).toBeNull();
    });
  });

  describe('khuyến mãi: dữ liệu gửi lên được kiểm (đường chủ nhãn)', () => {
    const valid = { title: 'Giảm 10%', startAt: iso(0), endAt: iso(5) };
    const create = (body: Row) => call(OWNER_A, 'POST', '/brand/owner/me/promotions', body);

    it('hợp lệ: tạo được, mặc định đang bật, thứ tự 0; màu hex 3 hay 6 ký tự đều nhận', async () => {
      const res = await create({ ...valid, themeColor: '#fa0' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ brandId: 'brand-a', isActive: true, sortOrder: 0, themeColor: '#fa0', couponCode: null });
      expect((await create({ ...valid, themeColor: '#FF8800' })).status).toBe(201);
    });

    it.each([
      ['màu chèn thêm CSS', { themeColor: 'red; position:fixed; top:0' }],
      ['màu nền là url', { themeColor: 'url(javascript:alert(1))' }],
      ['màu tên chữ', { themeColor: 'red' }],
      ['màu hex sai ký tự', { themeColor: '#ggg' }],
      ['màu hex 5 ký tự', { themeColor: '#ff880' }],
      ['ngày bắt đầu không phải ngày', { startAt: 'hôm nay' }],
      ['ngày kết thúc không phải ngày', { endAt: '2026-13-45' }],
      ['thiếu ngày bắt đầu', { startAt: undefined }],
      ['thiếu ngày kết thúc', { endAt: undefined }],
      ['ngày kết thúc bằng ngày bắt đầu', { startAt: iso(1), endAt: iso(1) }],
      ['ngày kết thúc trước ngày bắt đầu', { startAt: iso(2), endAt: iso(1) }],
      ['tiêu đề toàn khoảng trắng', { title: '   ' }],
      ['tiêu đề quá 160 ký tự', { title: 'a'.repeat(161) }],
      ['phụ đề quá 240 ký tự', { subtitle: 'a'.repeat(241) }],
      ['mã giảm giá quá 64 ký tự', { couponCode: 'M'.repeat(65) }],
      ['thứ tự âm', { sortOrder: -1 }],
      ['thứ tự lẻ', { sortOrder: 1.5 }],
      ['thứ tự là chuỗi', { sortOrder: '2' }],
      ['trường lạ isActive khi tạo', { isActive: false }],
      ['trường lạ createdAt', { createdAt: '2020-01-01' }],
    ])('%s bị 400 và không tạo khuyến mãi', async (_name, patch) => {
      const before = snap();
      const res = await create({ ...valid, ...patch });
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('ngày sai thì lời báo chỉ đúng ô sai (không đổ cho "ngày kết thúc phải sau ngày bắt đầu")', async () => {
      const start = await create({ ...valid, startAt: 'hôm nay' });
      expect(start.status).toBe(400);
      expect(String(start.body.message)).toContain('Thời gian bắt đầu');
      const end = await create({ ...valid, endAt: 'mai' });
      expect(end.status).toBe(400);
      expect(String(end.body.message)).toContain('Thời gian kết thúc');
    });

    it('sửa chỉ ngày kết thúc: so với ngày bắt đầu đang lưu, trước ngày bắt đầu thì 400 và không đổi', async () => {
      const before = snap();
      const res = await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a1', { endAt: iso(-3) });
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('sửa với null hay tiêu đề trống bị 400 (null không phải "bỏ trường")', async () => {
      const before = snap();
      for (const body of [{ title: null }, { title: '  ' }, { isActive: null }, { themeColor: null }, { sortOrder: null }]) {
        expect((await call(OWNER_A, 'PATCH', '/brand/owner/me/promotions/promo-a1', body)).status).toBe(400);
      }
      expect(snap()).toBe(before);
    });
  });

  describe('thưởng đại lý: ngưỡng doanh số (BigInt) vào ra đúng', () => {
    const add = (body: Row) => call(ADMIN, 'POST', '/admin/dealer-rewards', body);

    it.each([0, 1, 5_000_000, 1_000_000_000_000])('ngưỡng %d được nhận và trả về dạng số', async (threshold) => {
      const res = await add({ type: 'TOUR', title: 'Chuyến đi', threshold });
      expect(res.status).toBe(201);
      expect(res.body.threshold).toBe(threshold);
      const list = await call(ADMIN, 'GET', '/admin/dealer-rewards');
      expect(list.status).toBe(200);
      expect(list.body.every((r: { threshold: unknown }) => typeof r.threshold === 'number')).toBe(true);
    });

    it.each([
      ['ngưỡng âm', { threshold: -1 }],
      ['ngưỡng vượt 1 nghìn tỷ', { threshold: 1_000_000_000_001 }],
      ['ngưỡng lẻ', { threshold: 1.5 }],
      ['ngưỡng là chuỗi', { threshold: '100' }],
      ['thiếu ngưỡng', { threshold: undefined }],
      ['loại lạ', { type: 'CASH' }],
      ['kỳ lạ', { period: 'MONTH' }],
      ['tiêu đề trống', { title: '   ' }],
      ['trường lạ isActive', { isActive: false }],
    ])('%s bị 400 và không ghi gì', async (_name, patch) => {
      const before = snap();
      const res = await add({ type: 'GIFT', title: 'Quà', threshold: 1_000, ...patch });
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });

    it('sửa thưởng: đổi ngưỡng đúng chỗ, thưởng khác nguyên vẹn; ngưỡng null bị 400', async () => {
      const ok2 = await call(ADMIN, 'PATCH', '/admin/dealer-rewards/reward-1', { threshold: 7_000_000, isActive: false });
      expect(ok2.body).toMatchObject({ id: 'reward-1', threshold: 7_000_000, isActive: false });
      expect(state.db.rewards.find((r) => r.id === 'reward-2')!.threshold).toBe(1_000_000n);
      expect((await call(ADMIN, 'PATCH', '/admin/dealer-rewards/reward-1', { threshold: null })).status).toBe(400);
    });
  });

  describe('doanh thu của nhãn: số tiền tính đúng, chỉ của nhãn mình, không lộ khách', () => {
    const sales = (who: Who, period?: string) => call(who, 'GET', `/brand/owner/me/sales${period ? `?period=${period}` : ''}`);

    it('30 ngày (mặc định): chỉ dòng hàng của nhãn mình, loại đơn huỷ/chờ thanh toán/trả/hoàn tiền/lỗi thanh toán và đơn ngoài kỳ', async () => {
      const res = await sales(OWNER_A);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        period: '30d',
        orderCount: 5,
        unitsSold: 11,
        revenue: 465_000,
        delivered: { orderCount: 1, revenue: 200_000 },
      });
    });

    it('đơn nhiều nhãn chỉ tính phần dòng của nhãn này; đơn có hai dòng của nhãn vẫn là một đơn', async () => {
      const a = await sales(OWNER_A);
      const b = await sales(OWNER_B);
      expect(b.body).toMatchObject({ orderCount: 2, unitsSold: 4, revenue: 200_000, delivered: { orderCount: 0, revenue: 0 } });
      expect(a.body.revenue + b.body.revenue).toBe(465_000 + 200_000);
      // O1 có hai dòng của A và một dòng của B.
      expect(a.body.orderCount).toBe(5);
    });

    it('7 ngày, 30 ngày và 90 ngày: đơn nằm ngoài kỳ không tính', async () => {
      expect((await sales(OWNER_A, '7d')).body).toMatchObject({ period: '7d', orderCount: 4, unitsSold: 9, revenue: 405_000 });
      expect((await sales(OWNER_A, '30d')).body).toMatchObject({ orderCount: 5, unitsSold: 11, revenue: 465_000 });
      expect((await sales(OWNER_A, '90d')).body).toMatchObject({ period: '90d', orderCount: 6, unitsSold: 12, revenue: 475_000 });
    });

    it('sản phẩm bán chạy gộp theo sản phẩm, doanh thu giảm dần, đúng bộ khoá', async () => {
      const res = await sales(OWNER_A);
      expect(res.body.topProducts).toEqual([
        { productId: 'pa1', name: 'Sản phẩm pa1', slug: 'sp-pa1', quantity: 6, revenue: 240_000 },
        { productId: 'pa2', name: 'Sản phẩm pa2', slug: 'sp-pa2', quantity: 5, revenue: 225_000 },
      ]);
    });

    it('trả một phần: trừ theo tỉ lệ làm tròn gần nhất, trừ cả phần đã giao nếu đơn đã giao; số đơn không đổi', async () => {
      state.partialReturnRows = [
        { brandId: 'brand-a', variationId: 'v-pa1-a', quantity: 3, total: 100_000, status: 'CONFIRMED', returned: 1n },
        { brandId: 'brand-a', variationId: 'v-pa2-a', quantity: 4, total: 200_000, status: 'DELIVERED', returned: 1 },
      ];
      const res = await sales(OWNER_A);
      // 100.000 x 1/3 = 33.333 (làm tròn gần nhất); 200.000 x 1/4 = 50.000.
      expect(res.body).toMatchObject({ orderCount: 5, unitsSold: 9, revenue: 465_000 - 33_333 - 50_000, delivered: { orderCount: 1, revenue: 150_000 } });
    });

    it('trả hết dòng hoặc số trả vượt số lượng: kẹp ở số lượng dòng, trừ đúng tổng dòng, không âm thêm', async () => {
      state.partialReturnRows = [{ brandId: 'brand-a', variationId: 'v-pa2-a', quantity: 4, total: 200_000, status: 'DELIVERED', returned: 9n }];
      const res = await sales(OWNER_A);
      expect(res.body).toMatchObject({ unitsSold: 7, revenue: 265_000, delivered: { revenue: 0 } });
    });

    it('câu truy vấn trả một phần chỉ mang mã nhãn của người gọi: dòng trả của nhãn khác không bị trừ', async () => {
      state.partialReturnRows = [{ brandId: 'brand-b', variationId: 'v-pb1', quantity: 1, total: 50_000, status: 'CONFIRMED', returned: 1n }];
      const a = await sales(OWNER_A);
      expect(a.body.revenue).toBe(465_000);
      expect(state.rawCalls[0]).toContain('brand-a');
      expect(state.rawCalls[0]).not.toContain('brand-b');
      const b = await sales(OWNER_B);
      expect(b.body.revenue).toBe(150_000);
    });

    it('nhãn chưa có sản phẩm nào: toàn số 0, không bịa số', async () => {
      const res = await sales(user('user-owner-c'));
      expect(res.body).toMatchObject({ orderCount: 0, unitsSold: 0, revenue: 0, delivered: { orderCount: 0, revenue: 0 }, topProducts: [] });
    });

    it('kỳ lạ bị 400', async () => {
      for (const period of ['1y', 'all', '0d', '30D']) expect((await sales(OWNER_A, period)).status).toBe(400);
    });

    it('chỉ các số tổng hợp: không có tên, SĐT, địa chỉ, mã đơn hay id khách', async () => {
      const res = await sales(OWNER_A, '90d');
      expect(Object.keys(res.body).sort()).toEqual(['delivered', 'from', 'orderCount', 'period', 'revenue', 'to', 'topProducts', 'unitsSold']);
      for (const secret of ['0987654321', 'Trần Thị Khách Bí Mật', 'Đường Bí Mật', 'MA-BI-MAT', 'khach-bi-mat-id']) {
        expect(res.text).not.toContain(secret);
      }
    });
  });

  describe('đã biết là SAI hoặc thiếu, chưa ghim xanh', () => {
    it('gán sản phẩm đang thuộc nhãn KHÁC bị 409 và KHÔNG ghi gì (kể cả sản phẩm tự do đi cùng)', async () => {
      const before = snap();
      const res = await call(ADMIN, 'POST', '/admin/brands/brand-a/products', { productIds: ['p-free', 'pb1'] });
      expect(res.status).toBe(409);
      expect(snap()).toBe(before);
      expect(productOf('pb1').brandId).toBe('brand-b');
      expect(productOf('p-free').brandId).toBeNull();
    });

    it('gán theo tên không lấy sản phẩm đang thuộc nhãn khác dù cột brand trùng chữ', async () => {
      const res = await call(ADMIN, 'POST', '/admin/brands/brand-a/link-by-name');
      expect(res.status).toBe(201);
      expect(productOf('p-steal').brandId).toBe('brand-b');
      expect(productOf('p-free').brandId).toBe('brand-a');
    });

    it('xem sản phẩm của nhãn thấy hết khi nhãn có hơn 20 sản phẩm; có page/limit thì phân trang đúng', async () => {
      for (let i = 0; i < 25; i++) state.db.products.push({ ...productOf('pb1'), id: `pb-extra-${i}`, slug: `sp-pb-extra-${i}`, name: `Sản phẩm thêm ${i}` });
      const all = await call(ADMIN, 'GET', '/admin/brands/brand-b/products');
      expect(idsOf(all.body)).toHaveLength(27);
      const p2 = await call(ADMIN, 'GET', '/admin/brands/brand-b/products?page=2&limit=10');
      expect(idsOf(p2.body)).toHaveLength(10);
      const p1 = await call(ADMIN, 'GET', '/admin/brands/brand-b/products?page=1&limit=10');
      expect(idsOf(p1.body).filter((id) => idsOf(p2.body).includes(id))).toEqual([]);
    });
    it.todo('bỏ theo dõi phải nguyên tử: nếu giảm followerCount lỗi sau khi đã xoá dòng theo dõi thì dòng theo dõi phải còn (hiện hai câu lệnh riêng nên số đếm lệch cao)');
  });
});
