import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGE_TOO_DEEP_MSG } from '../../common/pagination';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminService, GUEST_USER_WHERE, NON_GUEST_USER_WHERE } from './admin.service';
import * as adminServiceModule from './admin.service';
import { isRealUser, REAL_USER_WHERE } from '../../common/real-user';
import { evalUserWhere } from '../../common/user-where.fixtures';
import {
  AdminController,
  ListReviewsQuery,
  ListSubscriptionsQuery,
  PendingMerchantProductsQuery,
  ListUsersQuery,
  ProductSearchQuery,
  SUBSCRIPTION_PAUSE_FILTERS,
  VariationLookupQuery,
} from './admin.controller';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * C-092 (A1-031): admin phải nhập ID thô (Variation ID, Product ID, userId, Tier ID), không duyệt được đánh giá
 * và không thấy gói định kỳ. Các endpoint đọc dưới đây cấp dữ liệu cho ô chọn và hai tab mới; việc ẩn/hiện đánh giá
 * dùng lại POST /reviews/:id/visibility sẵn có.
 */

function mkAdmin(prisma: unknown) {
  return new AdminService(
    prisma as PrismaService,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}
const tx = jest.fn((arr: Promise<unknown>[]) => Promise.all(arr));

describe('AdminService.searchProducts — ô chọn sản phẩm/biến thể', () => {
  const PRODUCT = {
    approvalStatus: 'APPROVED',
    id: 'p1',
    name: 'Nước rửa chén Tubu',
    slug: 'nuoc-rua-chen',
    brand: 'Tubu',
    thumbnail: 'https://img/1.jpg',
    isActive: true,
    variations: [
      { id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', retailPrice: 59000, salePrice: 49000, stock: 12, isActive: true },
      { id: 'v2', name: 'Can 2L', sku: 'NRC-2000', retailPrice: 150000, salePrice: null, stock: 0, isActive: false },
    ],
  };

  it('từ khoá ngắn hơn 2 ký tự → không truy vấn, trả mảng rỗng', async () => {
    const findMany = jest.fn();
    expect(await mkAdmin({ product: { findMany } }).searchProducts(' a ')).toEqual([]);
    expect(await mkAdmin({ product: { findMany } }).searchProducts('')).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('tìm theo tên đã gấp dấu (không dấu, không phân biệt hoa thường), slug hoặc SKU; tối đa 20; trả giá = salePrice ?? retailPrice', async () => {
    const findMany = jest.fn().mockResolvedValue([PRODUCT]);
    const out = await mkAdmin({ product: { findMany } }).searchProducts('  Nước Rửa ');
    const args = findMany.mock.calls[0]![0];
    expect(args.take).toBe(20);
    expect(args.where.OR).toEqual(
      expect.arrayContaining([
        { nameSearch: { contains: 'nuoc rua' } },
        { slug: { contains: 'nuoc-rua' } },
        { variations: { some: { sku: { contains: 'Nước Rửa', mode: 'insensitive' } } } },
      ]),
    );
    expect(out).toEqual([
      {
        id: 'p1',
        name: 'Nước rửa chén Tubu',
        slug: 'nuoc-rua-chen',
        brand: 'Tubu',
        thumbnail: 'https://img/1.jpg',
        isActive: true,
        approvalStatus: 'APPROVED',
        variations: [
          { id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', price: 49000, stock: 12, isActive: true, flashBlock: null },
          { id: 'v2', name: 'Can 2L', sku: 'NRC-2000', price: 150000, stock: 0, isActive: false, flashBlock: 'Phân loại không còn bán (đã tắt).' },
        ],
      },
    ]);
  });

  it('biến thể có giá bất thường (<= 1.000đ, KM >= niêm yết) mang flashBlock = đúng chữ lý do của addItem; giá ổn thì null', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        ...PRODUCT,
        variations: [
          { id: 'a', name: 'A', sku: 'A', retailPrice: 900, salePrice: null, stock: 5, isActive: true },
          { id: 'b', name: 'B', sku: 'B', retailPrice: 100000, salePrice: 500, stock: 5, isActive: true },
          { id: 'c', name: 'C', sku: 'C', retailPrice: 100000, salePrice: 120000, stock: 5, isActive: true },
          { id: 'd', name: 'D', sku: 'D', retailPrice: 100000, salePrice: 80000, stock: 5, isActive: true },
        ],
      },
    ]);
    const out = await mkAdmin({ product: { findMany } }).searchProducts('nuoc');
    expect(out[0]!.variations.map((v: { flashBlock: string | null }) => v.flashBlock)).toEqual([
      'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.',
      'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.',
      'Giá khuyến mãi đang cao hơn hoặc bằng giá niêm yết, kiểm giá ở Pancake rồi đồng bộ lại.',
      null,
    ]);
  });
  it('W418: flashBlock theo đúng thứ tự addItem: giá thấp, đã tắt, bị từ chối, KM >= niêm yết; chưa duyệt và ẩn thì KHÔNG chặn', async () => {
    const v = (id: string, o: object) => ({ id, name: id, sku: id, retailPrice: 100000, salePrice: null, stock: 5, isActive: true, ...o });
    const findMany = jest.fn().mockResolvedValue([
      { ...PRODUCT, approvalStatus: 'REJECTED', variations: [v('a', { retailPrice: 900 }), v('b', { isActive: false, salePrice: 120000 }), v('c', { salePrice: 120000 }), v('d', {})] },
      { ...PRODUCT, id: 'p2', approvalStatus: 'PENDING_REVIEW', isActive: false, variations: [v('e', {}), v('f', { isActive: false, salePrice: 120000 })] },
    ]);
    const out = await mkAdmin({ product: { findMany } }).searchProducts('nuoc');
    const LOW = 'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.';
    expect(out[0]!.variations.map((x: { flashBlock: string | null }) => x.flashBlock)).toEqual([
      LOW, 'Phân loại không còn bán (đã tắt).', 'Sản phẩm bị từ chối duyệt, không đưa vào Giờ vàng.', 'Sản phẩm bị từ chối duyệt, không đưa vào Giờ vàng.',
    ]);
    expect(out[1]!.variations.map((x: { flashBlock: string | null }) => x.flashBlock)).toEqual([null, 'Phân loại không còn bán (đã tắt).']);
    expect(out[0]!.approvalStatus).toBe('REJECTED');
  });
});

describe('AdminService.lookupVariations — nhãn cho Variation ID đã lưu', () => {
  it('chuỗi id phân tách bằng dấu phẩy → bỏ trống/trùng, tra một lượt, trả tên SP + biến thể', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', productId: 'p1', isActive: true, retailPrice: 80000, salePrice: null, product: { name: 'Nước rửa chén', isActive: true, approvalStatus: 'APPROVED' } },
    ]);
    const out = await mkAdmin({ variation: { findMany } }).lookupVariations(' v1, v1 ,, v2 ');
    expect(findMany.mock.calls[0]![0].where).toEqual({ id: { in: ['v1', 'v2'] } });
    expect(out).toEqual([{ id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', productId: 'p1', productName: 'Nước rửa chén', hiddenFromCustomers: null }]);
  });

  it('W418: món khách chưa thấy mang lý do (phân loại tắt, sản phẩm ẩn, chưa duyệt, bị từ chối, giá bất thường); món thấy được thì null', async () => {
    const row = (id: string, v: object, product: object) => ({
      id, name: id, sku: id, productId: 'p', isActive: true, retailPrice: 80000, salePrice: null, ...v,
      product: { name: 'SP', isActive: true, approvalStatus: 'APPROVED', ...product },
    });
    const findMany = jest.fn().mockResolvedValue([
      row('off', { isActive: false }, {}),
      row('hidden', {}, { isActive: false }),
      row('pending', {}, { approvalStatus: 'PENDING_REVIEW' }),
      row('rejected', {}, { approvalStatus: 'REJECTED' }),
      row('price', { retailPrice: 900 }, {}),
      row('ok', {}, {}),
    ]);
    const out = await mkAdmin({ variation: { findMany } }).lookupVariations('off,hidden,pending,rejected,price,ok');
    expect(out.map((v: { hiddenFromCustomers: string | null }) => v.hiddenFromCustomers)).toEqual([
      'phân loại đã tắt', 'sản phẩm đang ẩn', 'sản phẩm chưa duyệt', 'sản phẩm bị từ chối duyệt', 'giá bất thường', null,
    ]);
  });

  it('không có id nào → không truy vấn; quá 100 id → chỉ lấy 100 đầu', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const svc = mkAdmin({ variation: { findMany } });
    expect(await svc.lookupVariations(' , ')).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
    await svc.lookupVariations(Array.from({ length: 150 }, (_, i) => `v${i}`).join(','));
    expect(findMany.mock.calls[0]![0].where.id.in).toHaveLength(100);
  });
});

const NOT_EMAIL_ALIAS = { OR: [{ mergedIntoId: null }, { NOT: { zaloId: { startsWith: 'email_' } } }] };

describe('AdminService.listUsers — tìm khách theo SĐT/tên/id', () => {
  it('không search → mặc định chỉ tài khoản thật (bỏ phiên khách vãng lai), kèm số khách vãng lai riêng; guests=1 → chỉ bỏ dòng bí danh Email của tài khoản đã gắn Zalo', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValueOnce(5);
    const queryRaw = jest.fn().mockResolvedValue([{ n: 2 }]);
    const res = await mkAdmin({ user: { findMany, count }, $queryRaw: queryRaw, $transaction: tx }).listUsers(1, 20);
    expect(findMany.mock.calls[0]![0].where).toEqual(NON_GUEST_USER_WHERE);
    expect(count).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenNthCalledWith(1, { where: NON_GUEST_USER_WHERE });
    expect(res).toMatchObject({ guestCount: 2, meta: { total: 5 } });
    const all = jest.fn().mockResolvedValue(0);
    await mkAdmin({ user: { findMany, count: all }, $queryRaw: queryRaw, $transaction: tx }).listUsers(1, 20, undefined, true);
    expect(findMany.mock.calls[1]![0].where).toEqual(NOT_EMAIL_ALIAS);
  });

  it('số khách vãng lai không search đếm bằng SQL literal khớp partial index users_guest_idx; có search thì dùng Prisma cùng where cũ', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(1);
    const queryRaw = jest.fn().mockResolvedValue([{ n: 4 }]);
    const admin = mkAdmin({ user: { findMany, count }, $queryRaw: queryRaw, $transaction: tx });
    const noSearch = await admin.listUsers(1, 20);
    const sql = (queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toContain(`role = 'CUSTOMER' AND phone IS NULL AND "zaloId"::text LIKE 'guest_%'`);
    expect(noSearch.guestCount).toBe(4);
    queryRaw.mockClear();
    await admin.listUsers(1, 20, '0901');
    expect(queryRaw).not.toHaveBeenCalled();
    expect(count).toHaveBeenLastCalledWith({ where: { AND: [GUEST_USER_WHERE, expect.anything()] } });
  });

  it('file xuất người dùng cùng tập với danh sách: mặc định bỏ khách vãng lai, guests=1 mới xuất đủ', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const svc = mkAdmin({ user: { findMany } });
    for await (const _ of svc.userCsv()) void _;
    expect(findMany.mock.calls[0]![0].where).toEqual(NON_GUEST_USER_WHERE);
    for await (const _ of svc.userCsv(undefined, true)) void _;
    expect(findMany.mock.calls[1]![0].where).toEqual(NOT_EMAIL_ALIAS);
  });

  it('có search → lọc OR theo SĐT chứa, tên chứa (không phân biệt hoa thường), tên không dấu, id đúng; count dùng cùng where', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    await mkAdmin({ user: { findMany, count }, $transaction: tx }).listUsers(1, 8, '  0901 ');
    const where = findMany.mock.calls[0]![0].where;
    const searchWhere = {
      OR: [
        { phone: { contains: '0901' } },
        { fullName: { contains: '0901', mode: 'insensitive' } },
        { fullNameSearch: { contains: '0901' } },
        { id: '0901' },
      ],
    };
    expect(where).toEqual({ AND: [NON_GUEST_USER_WHERE, searchWhere] });
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('ADMINOPS-9: SĐT dạng +84 tìm theo dạng nội địa; tên gõ không dấu khớp cột đã gấp dấu', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const admin = mkAdmin({ user: { findMany, count }, $transaction: tx });
    await admin.listUsers(1, 8, '+84 901 234 567');
    expect(findMany.mock.calls[0]![0].where.AND[1].OR).toEqual(expect.arrayContaining([{ phone: { contains: '0901234567' } }]));
    await admin.listUsers(1, 8, 'Khách MỘT');
    expect(findMany.mock.calls[1]![0].where.AND[1].OR).toEqual(expect.arrayContaining([{ fullNameSearch: { contains: 'khach mot' } }]));
  });
});

describe('AdminService.listUsers — cache số đếm 60 giây theo bộ lọc (L3-09)', () => {
  function setup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(3);
    const queryRaw = jest.fn().mockResolvedValue([{ n: 3 }]);
    return { findMany, count, queryRaw, admin: mkAdmin({ user: { findMany, count }, $queryRaw: queryRaw, $transaction: tx }) };
  }
  const counted = (h: { count: jest.Mock; queryRaw: jest.Mock }) => h.count.mock.calls.length + h.queryRaw.mock.calls.length;

  it('hai lượt liên tiếp cùng bộ lọc: danh sách đọc hai lần, số đếm (tổng + khách vãng lai) chỉ đếm một lần', async () => {
    const h = setup();
    await h.admin.listUsers(1, 20);
    await h.admin.listUsers(2, 20);
    expect(h.findMany).toHaveBeenCalledTimes(2);
    expect(counted(h)).toBe(2);
  });

  it('bộ lọc khác (tìm kiếm, bao gồm khách) đếm riêng; chỉ đổi trang/limit thì không đếm lại', async () => {
    const h = setup();
    await h.admin.listUsers(1, 20);
    await h.admin.listUsers(1, 20, '0901');
    expect(counted(h)).toBe(4);
    // bao gồm khách chỉ đổi số tổng; số khách vãng lai không phụ thuộc cờ đó nên dùng lại
    await h.admin.listUsers(1, 20, undefined, true);
    expect(counted(h)).toBe(5);
    await h.admin.listUsers(3, 50, '0901');
    await h.admin.listUsers(1, 20, '  0901  ');
    expect(counted(h)).toBe(5);
  });
});

describe('AdminService.listUsers — số tổng nhớ không thấp hơn số dòng đang trả', () => {
  const row = (id: string) => ({ id });
  const mk = (count: jest.Mock, findMany: jest.Mock) =>
    mkAdmin({ user: { findMany, count }, $queryRaw: jest.fn().mockResolvedValue([{ n: 0 }]), $transaction: tx });

  it('tổng nhớ là 0 nhưng lượt sau đã có 1 dòng → meta.total = 1', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const findMany = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([row('u1')]);
    const admin = mk(count, findMany);
    expect((await admin.listUsers(1, 20)).meta.total).toBe(0);
    expect((await admin.listUsers(1, 20)).meta.total).toBe(1);
  });

  it('trang vượt cuối (items rỗng) giữ nguyên số đếm, không bị thổi phồng theo page × limit', async () => {
    const count = jest.fn().mockResolvedValue(30);
    const findMany = jest.fn().mockResolvedValue([]);
    const admin = mk(count, findMany);
    expect((await admin.listUsers(3, 20)).meta.total).toBe(30);
    expect((await admin.listUsers(1000, 100)).meta.total).toBe(30);
  });

  it('trang 3 limit 20 có 5 dòng mà tổng nhớ nhỏ hơn → total ít nhất 45', async () => {
    const count = jest.fn().mockResolvedValue(10);
    const findMany = jest.fn().mockResolvedValue(Array.from({ length: 5 }, (_, i) => row(`u${i}`)));
    expect((await mk(count, findMany).listUsers(3, 20)).meta.total).toBeGreaterThanOrEqual(45);
  });
});

describe('AdminService.listUsers — hai lô Điểm Xanh (PD-3)', () => {
  it('select cả pointsConvertedBalance để nhân viên thấy điểm không hết hạn khi xử lý khiếu nại quy đổi', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    await mkAdmin({ user: { findMany, count }, $queryRaw: jest.fn().mockResolvedValue([{ n: 0 }]), $transaction: tx }).listUsers(1, 20);
    expect(findMany.mock.calls[0]![0].select).toMatchObject({ pointsBalance: true, pointsConvertedBalance: true });
  });
});

describe('AdminService.listDealerTiers', () => {
  it('trả bậc đại lý theo mốc doanh số tăng dần để chọn thay vì nhập Tier ID', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'dealer_l1', name: 'Đại lý L1', minOrderVolume: 0, creditLimit: 0, paymentTerms: null, discountRules: {} }]);
    const out = await mkAdmin({ dealerTier: { findMany } }).listDealerTiers();
    expect(findMany.mock.calls[0]![0].orderBy).toEqual({ minOrderVolume: 'asc' });
    expect(out).toEqual([{ id: 'dealer_l1', name: 'Đại lý L1', minOrderVolume: 0, creditLimit: 0, paymentTerms: null }]);
  });
});

describe('AdminService.listReviews — duyệt đánh giá', () => {
  const ROW = {
    id: 'r1',
    rating: 1,
    comment: 'Spam link',
    imageVersions: [],
    videoUrl: null,
    isVisible: true,
    isVerified: true,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    user: { id: 'u1', fullName: 'Lan', phone: '0900000001' },
    product: { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', variations: [] },
  };

  it('mặc định mới nhất trước; lọc ẩn/hiện + số sao; count dùng cùng where; trả kèm khách + sản phẩm', async () => {
    const findMany = jest.fn().mockResolvedValue([ROW]);
    const count = jest.fn().mockResolvedValue(1);
    const svc = mkAdmin({ review: { findMany, count }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx });
    const out = await svc.listReviews(1, 20, 'hidden', 1);
    const args = findMany.mock.calls[0]![0];
    // "Đã ẩn" là admin ẩn: đánh giá đang chờ duyệt (cũng chưa hiện) nằm ở chip "Chờ duyệt" riêng.
    expect(args.where).toEqual({ isVisible: false, awaitingApproval: false, rating: 1 });
    // id phá hoà khi nhiều đánh giá cùng mili giây (import, đợt khách gửi cùng lúc): phân trang theo số trang không lặp và không sót dòng giữa hai trang.
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(args.skip).toBe(0);
    expect(args.take).toBe(20);
    // Màn admin cần mốc "đã qua hàng chờ" để hộp "Hiện lại" nói đúng là Duyệt.
    expect(args.select).toMatchObject({ photoQueuedAt: true, approvedAt: true, awaitingApproval: true });
    expect(count).toHaveBeenCalledWith({ where: args.where });
    expect(out.meta).toEqual({ page: 1, limit: 20, total: 1 });
    expect(out.data[0]).toMatchObject({ id: 'r1', comment: 'Spam link', user: { fullName: 'Lan' }, product: { name: 'Nước rửa chén' } });
    await svc.listReviews(2, 10, 'visible');
    expect(findMany.mock.calls[1]![0].where).toEqual({ isVisible: true });
    expect(findMany.mock.calls[1]![0].skip).toBe(10);
    await svc.listReviews(1, 20);
    expect(findMany.mock.calls[2]![0].where).toEqual({});
    await svc.listReviews(1, 20, 'pending');
    expect(findMany.mock.calls[3]![0].where).toEqual({ awaitingApproval: true });
  });
});

describe('AdminService.listReviews — hàng chờ trả lời + cờ hàng loạt (W225)', () => {
  const ROW = { id: 'r1', rating: 5, comment: 'ok', imageVersions: [], videoUrl: null, isVisible: true, isVerified: true, createdAt: new Date('2026-10-01T00:00:00Z'), source: 'APP', user: { id: 'u1', fullName: 'Lan', phone: null }, product: { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', variations: [] } };
  const build = (flags: Record<string, boolean>) => {
    const get = jest.fn(async (k: string, fb?: unknown) => (k in flags ? flags[k] : fb));
    const prisma = { review: { findMany: jest.fn().mockResolvedValue([ROW]), count: jest.fn().mockResolvedValue(1) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx };
    const svc = new AdminService(prisma as unknown as PrismaService, { get } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { svc, get };
  };

  it('lọc "Chưa trả lời": chỉ đánh giá app đang hiện chưa có câu trả lời; báo cờ hàng loạt chỉ khi CẢ HAI cờ bật', async () => {
    const both = build({ 'reviews.shop_reply_enabled': true, 'reviews.shop_reply_bulk_enabled': true });
    const on = (await both.svc.listReviews(1, 20, undefined, undefined, undefined, false, true)) as unknown as { bulkReplyEnabled?: boolean };
    expect(on.bulkReplyEnabled).toBe(true);
    const onlyBulk = build({ 'reviews.shop_reply_bulk_enabled': true });
    expect(((await onlyBulk.svc.listReviews(1, 20, undefined, undefined, undefined, false, true)) as unknown as { bulkReplyEnabled?: boolean }).bulkReplyEnabled).toBe(false);
    const defaults = build({});
    expect(((await defaults.svc.listReviews(1, 20, undefined, undefined, undefined, false, true)) as unknown as { bulkReplyEnabled?: boolean }).bulkReplyEnabled).toBe(false);
  });

  it('không lọc "Chưa trả lời": không có trường cờ và không đọc cấu hình (danh sách thường không tốn thêm truy vấn)', async () => {
    const { svc, get } = build({ 'reviews.shop_reply_enabled': true, 'reviews.shop_reply_bulk_enabled': true });
    const out = await svc.listReviews(1, 20);
    expect('bulkReplyEnabled' in out).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('AdminService.listReviews — gỡ từng ảnh (W111)', () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, rating: 5, comment: 'ok', imageVersions: ['https://img/a.jpg', 'abcdef0123'], videoUrl: null, isVisible: true, isVerified: true,
    createdAt: new Date('2026-10-01T00:00:00Z'), user: null, source: 'SHOPEE', externalAuthorName: 'a***b', sourceShopName: 'Tubu', variantLabel: null,
    product: { id: 'p1', name: 'Nước giặt Bạc hà 100ml', slug: 'giat', variations: [{ name: '100ml' }] }, ...over,
  });

  it('trả imageKeys (dấu từng ảnh), mức nghi ngờ và ảnh đã gỡ chưa khôi phục của từng đánh giá', async () => {
    const findMany = jest.fn().mockResolvedValue([row('r1', { variantLabel: 'Nước lau sàn Sả chanh|Vệ sinh bồn cầu' }), row('r2')]);
    const auditRaw = jest.fn().mockResolvedValue([{ id: 'a1', at: new Date('2026-12-03T10:00:00Z'), reviewId: 'r1', reason: 'sai', preview: 'https://img/x.jpg' }]);
    const out = await mkAdmin({ review: { findMany, count: jest.fn().mockResolvedValue(2) }, $queryRaw: auditRaw, $transaction: tx }).listReviews(1, 20);
    const [r1, r2] = out.data as unknown as { imageKeys: string[]; match: { level: string; foreignOptions: string[] }; removedImages: { auditId: string; preview: string | null; reason: string | null }[]; product: Record<string, unknown> }[];
    expect(r1!.imageKeys).toEqual(['https://img/a.jpg', 'abcdef0123']);
    expect(r1!.match.level).toBe('multi');
    expect(r1!.match.foreignOptions).toContain('Vệ sinh bồn cầu');
    expect(r1!.removedImages).toEqual([{ auditId: 'a1', at: '2026-12-03T10:00:00.000Z', reason: 'sai', preview: 'https://img/x.jpg' }]);
    expect(r2!.match.level).toBe('ok');
    expect(r2!.removedImages).toEqual([]); // SQL đã loại dòng đã khôi phục
    expect(r1!.product).toEqual({ id: 'p1', name: 'Nước giặt Bạc hà 100ml', slug: 'giat' }); // không lộ danh sách phân loại
    expect(auditRaw.mock.calls[0]![1]).toBeDefined(); // chỉ đọc sổ của các id trên trang
  });

  it('đánh giá trong app không bao giờ bị đánh dấu nghi ngờ', async () => {
    const findMany = jest.fn().mockResolvedValue([row('r1', { source: 'APP', variantLabel: 'Nước lau sàn|Bồn cầu' })]);
    const out = await mkAdmin({ review: { findMany, count: jest.fn().mockResolvedValue(1) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx }).listReviews(1, 20);
    expect((out.data[0] as unknown as { match: { level: string } }).match.level).toBe('ok');
  });

  it('lọc match: where có id IN danh sách nghi ngờ; lọc removed: id IN các đánh giá còn ảnh đã gỡ; dùng cả hai thì giao nhau', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const auditRaw = jest.fn().mockResolvedValue([{ reviewId: 'r2' }]);
    const suspectRows = [
      { id: 'r1', source: 'SHOPEE', variantLabel: 'Vệ sinh bồn cầu', product: { name: 'Nước giặt Bạc hà 100ml', variations: [] } },
      { id: 'r2', source: 'SHOPEE', variantLabel: 'Vệ sinh bồn cầu', product: { name: 'Nước giặt Bạc hà 100ml', variations: [] } },
    ];
    const reviewFind = jest.fn().mockImplementation(async (args: { where: { source?: unknown } }) => (args.where.source ? suspectRows : []));
    const db = { review: { findMany: async (a: never) => ((a as { select: { imageVersions?: boolean } }).select?.imageVersions ? findMany(a) : reviewFind(a)), count: jest.fn().mockResolvedValue(0) }, $queryRaw: auditRaw, $transaction: tx };
    const svc = mkAdmin(db);
    await svc.listReviews(1, 20, undefined, undefined, 'suspect');
    expect(findMany.mock.calls[0]![0].where).toEqual({ id: { in: ['r1', 'r2'] } });
    await svc.listReviews(1, 20, undefined, undefined, undefined, true);
    expect(findMany.mock.calls[1]![0].where).toEqual({ id: { in: ['r2'] } });
    await svc.listReviews(1, 20, 'visible', undefined, 'suspect', true);
    expect(findMany.mock.calls[2]![0].where).toEqual({ id: { in: ['r2'] }, isVisible: true });
  });
});

describe('AdminService.listReviews — ảnh không nhúng base64 (L3-03)', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'r1', rating: 5, comment: 'ok', imageVersions: [], videoUrl: null, isVisible: true, isVerified: true,
    createdAt: new Date('2026-10-01T00:00:00Z'), user: { id: 'u1', fullName: 'Lan', phone: '0900000001' },
    product: { id: 'p1', name: 'SP', slug: 'sp', variations: [] }, ...over,
  });

  it('chọn imageVersions, không chọn images', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await mkAdmin({ review: { findMany, count: jest.fn().mockResolvedValue(0) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx }).listReviews(1, 20);
    const select = findMany.mock.calls[0]![0].select;
    expect(select).toMatchObject({ imageVersions: true });
    expect(select).not.toHaveProperty('images');
  });

  it('đánh giá đang hiện: ảnh base64 thành đường dẫn công khai /reviews/:id/images/:i, ảnh https giữ nguyên, không còn data:image', async () => {
    const findMany = jest.fn().mockResolvedValue([row({ imageVersions: ['0123456789', 'https://cdn/x.jpg'] })]);
    const out = await mkAdmin({ review: { findMany, count: jest.fn().mockResolvedValue(1) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx }).listReviews(1, 20);
    expect(out.data[0]!.images).toEqual(['/reviews/r1/images/0?v=0123456789', 'https://cdn/x.jpg']);
    expect(out.data[0]).not.toHaveProperty('imageVersions');
    expect(JSON.stringify(out)).not.toContain('data:image');
  });

  it('đánh giá đã ẩn: ảnh base64 đi qua đường dẫn của admin (đường dẫn công khai không phát ảnh của đánh giá ẩn)', async () => {
    const findMany = jest.fn().mockResolvedValue([row({ isVisible: false, imageVersions: ['0123456789', 'https://cdn/x.jpg'] })]);
    const out = await mkAdmin({ review: { findMany, count: jest.fn().mockResolvedValue(1) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx }).listReviews(1, 20, 'hidden');
    expect(out.data[0]!.images).toEqual(['/admin/reviews/r1/images/0?v=0123456789', 'https://cdn/x.jpg']);
  });
});

describe('AdminService.reviewImage — ảnh đánh giá cho admin (L3-03)', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  it('trả byte ảnh kể cả đánh giá đã ẩn; chỉ đọc đúng một phần tử mảng', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ image: PNG }]);
    const out = await mkAdmin({ $queryRaw: queryRaw }).reviewImage('r1', 1);
    expect(out.mime).toBe('image/png');
    expect(out.data.length).toBeGreaterThan(0);
    expect(JSON.stringify(queryRaw.mock.calls[0])).toContain('images');
  });
  it('không có dòng, chỉ số ngoài khoảng hoặc ảnh không phải raster → 404', async () => {
    await expect(mkAdmin({ $queryRaw: jest.fn().mockResolvedValue([]) }).reviewImage('r1', 0)).rejects.toThrow('Không tìm thấy ảnh.');
    const q = jest.fn();
    await expect(mkAdmin({ $queryRaw: q }).reviewImage('r1', 1000)).rejects.toThrow('Không tìm thấy ảnh.');
    expect(q).not.toHaveBeenCalled();
    await expect(mkAdmin({ $queryRaw: jest.fn().mockResolvedValue([{ image: 'data:image/svg+xml;base64,PHN2Zz4=' }]) }).reviewImage('r1', 0)).rejects.toThrow('Không tìm thấy ảnh.');
  });
});

describe('Hàng chờ duyệt sản phẩm đối tác — controller (L3-02)', () => {
  const check = async (raw: Record<string, unknown>) => {
    const q = plainToInstance(PendingMerchantProductsQuery, raw);
    return { q, errors: await validate(q) };
  };
  it('mặc định 20 dòng; limit lớn (web cũ gửi 100) vẫn hợp lệ, trần 50 do service kẹp', async () => {
    expect((await check({})).q).toMatchObject({ page: 1, limit: 20 });
    expect((await check({ limit: '50' })).errors).toHaveLength(0);
    expect((await check({ limit: '51' })).errors).toHaveLength(0);
    expect((await check({ limit: '100' })).errors).toHaveLength(0);
    expect((await check({ limit: '0' })).errors).toHaveLength(1);
  });

  it('page trần 1000 như PaginationQuery: 1000 qua, 1001 báo 400 kèm lời nhắn thu hẹp bộ lọc', async () => {
    expect((await check({ page: '1000' })).errors).toHaveLength(0);
    const { errors } = await check({ page: '1001' });
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0]!.constraints ?? {})).toContain(PAGE_TOO_DEEP_MSG);
  });

  const route = (m: string) => {
    const fn = (AdminController.prototype as unknown as Record<string, unknown>)[m]!;
    return [Reflect.getMetadata(METHOD_METADATA, fn as object), Reflect.getMetadata(PATH_METADATA, fn as object)];
  };
  it('route ảnh nằm dưới controller chỉ ADMIN, không @Public', () => {
    expect(route('merchantProductImage')).toEqual([RequestMethod.GET, 'merchant-products/:id/images/:source/:slot']);
    expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata('isPublic', AdminController.prototype.merchantProductImage)).toBeUndefined();
  });

  it.each([['other', '0'], ['product', 'abc'], ['draft', '01'], ['product', '-1'], ['product', '123']])('nguồn %s ô %s → 404 trước khi chạm DB', async (source, slot) => {
    const admin = { merchantProductImage: jest.fn() };
    const ctrl = new AdminController(admin as never, {} as never);
    await expect(ctrl.merchantProductImage('p1', source, slot, { set: jest.fn() } as never)).rejects.toThrow('Không tìm thấy ảnh.');
    expect(admin.merchantProductImage).not.toHaveBeenCalled();
  });

  it('nguồn và ô hợp lệ → gọi service, ảnh không cache công khai', async () => {
    const set = jest.fn();
    const admin = { merchantProductImage: jest.fn().mockResolvedValue({ mime: 'image/png', data: Buffer.from('x') }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.merchantProductImage('p1', 'draft', 'thumb', { set } as never);
    await ctrl.merchantProductImage('p1', 'product', '3', { set } as never);
    expect(admin.merchantProductImage).toHaveBeenNthCalledWith(1, 'p1', 'draft', 'thumb');
    expect(admin.merchantProductImage).toHaveBeenNthCalledWith(2, 'p1', 'product', 3);
    expect(set.mock.calls[0]![0]['Cache-Control']).toBe('private, no-store');
  });
});

describe('AdminService.listSubscriptions — gói mua định kỳ (chỉ xem)', () => {
  it('lọc theo trạng thái, kèm khách + sản phẩm/biến thể; trả số lượng, chu kỳ, lần chạy tới', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 's1',
        status: 'ACTIVE',
        quantity: 2,
        intervalWeeks: 4,
        nextRunAt: new Date('2026-11-01T00:00:00Z'),
        lastOrderId: 'o9',
        createdAt: new Date('2026-09-01T00:00:00Z'),
        user: { id: 'u1', fullName: 'Lan', phone: '0900000001' },
        variation: { id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', product: { id: 'p1', name: 'Nước rửa chén' } },
      },
    ]);
    const count = jest.fn().mockResolvedValue(1);
    const out = await mkAdmin({ subscription: { findMany, count }, $transaction: tx }).listSubscriptions(1, 20, 'ACTIVE');
    const args = findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ status: 'ACTIVE' });
    expect(count).toHaveBeenCalledWith({ where: { status: 'ACTIVE' } });
    expect(out.data[0]).toMatchObject({ id: 's1', status: 'ACTIVE', quantity: 2, intervalWeeks: 4, user: { fullName: 'Lan' }, variation: { sku: 'NRC-500', product: { name: 'Nước rửa chén' } } });
    expect(JSON.stringify(out)).not.toContain('addressId');
  });

  it('không lọc → where rỗng', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await mkAdmin({ subscription: { findMany, count: jest.fn().mockResolvedValue(0) }, $transaction: tx }).listSubscriptions(1, 20);
    expect(findMany.mock.calls[0]![0].where).toEqual({});
  });

  it('select có pausedReason để Admin thấy vì sao gói tạm dừng, vẫn không trả addressId', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await mkAdmin({ subscription: { findMany, count: jest.fn().mockResolvedValue(0) }, $transaction: tx }).listSubscriptions(1, 20, 'PAUSED');
    const select = findMany.mock.calls[0]![0].select;
    expect(select.pausedReason).toBe(true);
    expect(select.addressId).toBeUndefined();
  });

  describe('lọc theo lý do tạm dừng (W144)', () => {
    const run = async (status?: 'ACTIVE' | 'PAUSED' | 'CANCELLED', pausedReason?: string) => {
      const findMany = jest.fn().mockResolvedValue([]);
      const count = jest.fn().mockResolvedValue(7);
      const out = await mkAdmin({ subscription: { findMany, count }, $transaction: tx }).listSubscriptions(2, 20, status, pausedReason);
      return { where: findMany.mock.calls[0]![0].where, countWhere: count.mock.calls[0]![0].where, out };
    };

    it.each(['customer', 'inactive_product', 'invalid_address', 'partner_goods', 'insufficient_wallet', 'cod_limit'])(
      'mã %s: đúng gói PAUSED mang mã đó, danh sách và tổng dùng cùng một where',
      async (code) => {
        const { where, countWhere, out } = await run(undefined, code);
        expect(where).toEqual({ AND: [{ status: 'PAUSED' }, { pausedReason: code }] });
        expect(countWhere).toEqual(where);
        expect(out.meta).toMatchObject({ page: 2, limit: 20, total: 7 });
      },
    );

    it('"system": đã có mã và không phải khách tự dừng; gói dừng từ trước khi có cột (null) không tính', async () => {
      const { where, countWhere } = await run('PAUSED', 'system');
      expect(where).toEqual({
        status: 'PAUSED',
        AND: [{ status: 'PAUSED' }, { AND: [{ pausedReason: { not: null } }, { pausedReason: { not: 'customer' } }] }],
      });
      expect(countWhere).toEqual(where);
    });

    it('kèm status khác PAUSED vẫn ép PAUSED trong AND nên ra rỗng, không lẫn gói ACTIVE còn sót mã', async () => {
      const { where } = await run('ACTIVE', 'customer');
      expect(where).toEqual({ status: 'ACTIVE', AND: [{ status: 'PAUSED' }, { pausedReason: 'customer' }] });
    });

    it('danh sách mã của bộ lọc = SUBSCRIPTION_PAUSE_REASONS của app-core + "system" (thêm mã mới ở một bên mà quên bên kia sẽ đỏ)', () => {
      const src = readFileSync(join(__dirname, '../../../../../packages/app-core/src/subscription-pause-copy.ts'), 'utf8');
      const list = /SUBSCRIPTION_PAUSE_REASONS = \[([^\]]+)\]/.exec(src)?.[1];
      expect(list).toBeTruthy();
      const codes = [...list!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
      expect([...SUBSCRIPTION_PAUSE_FILTERS].sort()).toEqual([...codes, 'system'].sort());
    });

    it('không có pausedReason thì where giữ nguyên như trước W144', async () => {
      expect((await run(undefined, undefined)).where).toEqual({});
      expect((await run('PAUSED', undefined)).where).toEqual({ status: 'PAUSED' });
      expect((await run('PAUSED', '')).where).toEqual({ status: 'PAUSED' });
    });
  });
});

describe('AdminController — route + DTO của các endpoint tra cứu', () => {
  const proto = AdminController.prototype as unknown as Record<string, object>;
  const route = (m: string) => [Reflect.getMetadata(METHOD_METADATA, proto[m]!), Reflect.getMetadata(PATH_METADATA, proto[m]!)];

  it('đúng đường dẫn/method, chỉ ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual(['ADMIN']);
    expect(route('searchProducts')).toEqual([RequestMethod.GET, 'products/search']);
    expect(route('lookupVariations')).toEqual([RequestMethod.GET, 'variations/lookup']);
    expect(route('dealerTiers')).toEqual([RequestMethod.GET, 'dealer-tiers']);
    expect(route('reviews')).toEqual([RequestMethod.GET, 'reviews']);
    expect(route('reviewImage')).toEqual([RequestMethod.GET, 'reviews/:id/images/:index']);
    expect(route('subscriptions')).toEqual([RequestMethod.GET, 'subscriptions']);
  });

  it('controller chuyển tham số xuống service', async () => {
    const admin = {
      searchProducts: jest.fn().mockResolvedValue([]),
      lookupVariations: jest.fn().mockResolvedValue([]),
      listDealerTiers: jest.fn().mockResolvedValue([]),
      listReviews: jest.fn().mockResolvedValue({}),
      listSubscriptions: jest.fn().mockResolvedValue({}),
      listUsers: jest.fn().mockResolvedValue({}),
    };
    const ctl = new AdminController(admin as never, {} as never);
    await ctl.searchProducts(Object.assign(new ProductSearchQuery(), { q: 'nuoc' }));
    expect(admin.searchProducts).toHaveBeenCalledWith('nuoc');
    await ctl.lookupVariations(Object.assign(new VariationLookupQuery(), { ids: 'a,b' }));
    expect(admin.lookupVariations).toHaveBeenCalledWith('a,b');
    await ctl.dealerTiers();
    expect(admin.listDealerTiers).toHaveBeenCalled();
    await ctl.reviews(Object.assign(new ListReviewsQuery(), { page: 2, limit: 10, visibility: 'hidden', rating: 1 }));
    expect(admin.listReviews).toHaveBeenCalledWith(2, 10, 'hidden', 1, undefined, false, false, undefined);
    await ctl.subscriptions(Object.assign(new ListSubscriptionsQuery(), { page: 1, limit: 20, status: 'PAUSED' }));
    expect(admin.listSubscriptions).toHaveBeenCalledWith(1, 20, 'PAUSED', undefined);
    await ctl.subscriptions(Object.assign(new ListSubscriptionsQuery(), { page: 3, limit: 10, status: 'PAUSED', pausedReason: 'insufficient_wallet' }));
    expect(admin.listSubscriptions).toHaveBeenLastCalledWith(3, 10, 'PAUSED', 'insufficient_wallet');
    await ctl.users(Object.assign(new ListUsersQuery(), { page: 1, limit: 8, search: '090' }), { sub: 'a1', role: 'ADMIN' } as never);
    expect(admin.listUsers).toHaveBeenCalledWith(1, 8, '090', false);
  });

  it('DTO: visibility/rating/status hợp lệ, giá trị lạ bị chặn; ids/q giới hạn độ dài', async () => {
    expect(await validate(plainToInstance(ListReviewsQuery, { visibility: 'hidden', rating: '3' }))).toHaveLength(0);
    expect((await validate(plainToInstance(ListReviewsQuery, { visibility: 'x' }))).some((e) => e.property === 'visibility')).toBe(true);
    expect((await validate(plainToInstance(ListReviewsQuery, { rating: '9' }))).some((e) => e.property === 'rating')).toBe(true);
    expect(await validate(plainToInstance(ListSubscriptionsQuery, { status: 'CANCELLED' }))).toHaveLength(0);
    expect((await validate(plainToInstance(ListSubscriptionsQuery, { status: 'HACK' }))).some((e) => e.property === 'status')).toBe(true);
    for (const pausedReason of SUBSCRIPTION_PAUSE_FILTERS) expect(await validate(plainToInstance(ListSubscriptionsQuery, { pausedReason }))).toHaveLength(0);
    for (const pausedReason of ['HACK', '', 'Customer', 'constructor', "customer' OR 1=1"]) {
      expect((await validate(plainToInstance(ListSubscriptionsQuery, { pausedReason }))).some((e) => e.property === 'pausedReason')).toBe(true);
    }
    expect((await validate(plainToInstance(ProductSearchQuery, { q: 'x'.repeat(101) }))).some((e) => e.property === 'q')).toBe(true);
    expect((await validate(plainToInstance(VariationLookupQuery, { ids: 'x'.repeat(3001) }))).some((e) => e.property === 'ids')).toBe(true);
    expect((await validate(plainToInstance(ListUsersQuery, { search: 'x'.repeat(101) }))).some((e) => e.property === 'search')).toBe(true);
  });
});

describe('AdminService.getTodaySummary (R-74)', () => {
  it('đếm theo ngày giờ VN: mốc hôm nay 00:00 VN, hôm qua, và 7 ngày gồm hôm nay; mỗi truy vấn nhận đúng mốc', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ orders_today: 3, orders_yesterday: 2, orders_week: 9, rev_today: 300n, rev_yesterday: 200n, rev_week: 900n, gmv_today: 450n, gmv_yesterday: 250n, gmv_week: 1200n }])
      .mockResolvedValueOnce([{ today: 4, yesterday: 1, week: 11 }]);
    const admin = mkAdmin({ $queryRaw: queryRaw });
    // 2026-10-28 02:00 UTC = 09:00 VN
    const res = await admin.getTodaySummary(new Date('2026-10-28T02:00:00Z'));
    expect(res).toEqual({
      orders: { today: 3, yesterday: 2, week: 9 },
      revenue: { today: 300, yesterday: 200, week: 900 },
      gmv: { today: 450, yesterday: 250, week: 1200 },
      newUsers: { today: 4, yesterday: 1, week: 11 },
    });
    const dayStart = new Date('2026-10-27T17:00:00Z');
    expect(queryRaw.mock.calls[0]).toContainEqual(dayStart);
    expect(queryRaw.mock.calls[0]).toContainEqual(new Date('2026-10-21T17:00:00Z'));
    expect(queryRaw.mock.calls[1]).toContainEqual(dayStart);
  });
});

describe('NON_GUEST_USER_WHERE: tập tài khoản của admin, không phải luật user thật nhận quà (W76-01)', () => {
  const VERIFIED = new Date('2026-11-01T00:00:00Z');
  const rows = ['CUSTOMER', 'ADMIN'].flatMap((role) =>
    [null, '123456789', 'guest_dev1', 'email_abc'].flatMap((zaloId) =>
      [null, '0912345678'].flatMap((phone) =>
        [null, VERIFIED].map((phoneVerifiedAt) => ({ role, zaloId, phone, phoneVerifiedAt, mergedIntoId: null as string | null })),
      ),
    ),
  );
  it.each(rows.map((r) => [JSON.stringify(r), r] as const))('%s: dòng chưa gộp đúng phần bù của GUEST_USER_WHERE, không dòng nào ra NULL', (_label, row) => {
    const inList = evalUserWhere(NON_GUEST_USER_WHERE, row);
    expect(inList).not.toBeNull();
    expect(inList).toBe(evalUserWhere(GUEST_USER_WHERE, row) !== true);
  });
  it('dòng đã gộp (khách đã gộp, bí danh Email của tài khoản đã gắn Zalo) không vào danh sách và số người dùng của admin (W75-01)', () => {
    for (const row of rows) expect(evalUserWhere(NON_GUEST_USER_WHERE, { ...row, mergedIntoId: 'u-main' })).toBe(false);
  });
  it('tài khoản Email có SĐT tự gõ chưa xác minh và nhân viên không SĐT: admin vẫn thấy, nhưng không là user thật nhận quà', () => {
    const emailUnverified = { role: 'CUSTOMER', zaloId: 'email_abc', phone: '0912345678', phoneVerifiedAt: null };
    const staffNoPhone = { role: 'ADMIN', zaloId: null, phone: null, phoneVerifiedAt: null };
    for (const row of [emailUnverified, staffNoPhone]) {
      expect(evalUserWhere(NON_GUEST_USER_WHERE, row)).toBe(true);
      expect(evalUserWhere(REAL_USER_WHERE, row) === true).toBe(false);
      expect(isRealUser(row)).toBe(false);
    }
  });
  it('module admin không còn xuất tên REAL_USER_WHERE (chỉ một REAL_USER_WHERE, ở common/real-user.ts)', () => {
    expect(Object.keys(adminServiceModule)).not.toContain('REAL_USER_WHERE');
    expect(NON_GUEST_USER_WHERE).not.toEqual(REAL_USER_WHERE);
  });
});
