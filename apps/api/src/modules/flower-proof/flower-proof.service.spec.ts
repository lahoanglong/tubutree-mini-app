import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { FlowerProofService } from './flower-proof.service';
import { FLOWER_PROOF_MAX_PER_ORDER } from './flower-proof-rules';
import { MerchantFlowerProofController, OrderFlowerProofController } from './flower-proof.controller';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { ownerTag } from '../reviews/review-upload';
import { packingCodeSegment } from '../staff/packing/packing-upload';

const ENV = { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', REVIEW_UPLOAD_SECRET: 'z'.repeat(40) };
const urlFor = (owner: string, code: string, file = 'abcd1234EFGH.jpg') =>
  `https://res.cloudinary.com/demo/image/upload/v1/flower-proof/${ownerTag(owner, ENV.REVIEW_UPLOAD_SECRET)}/${packingCodeSegment(code)}/${file}`;

function make(opts: { slug?: string | null; order?: { id: string; code: string; status: string } | null; proofs?: any[]; count?: number; existing?: { orderId: string } | null; freshStatus?: string } = {}) {
  const order = opts.order === undefined ? { id: 'o1', code: 'TT1', status: 'CONFIRMED' } : opts.order;
  const proofs = opts.proofs ?? [];
  const tx = {
    $executeRaw: jest.fn(),
    orderFlowerProof: {
      findUnique: jest.fn().mockResolvedValue(opts.existing ?? null),
      count: jest.fn().mockResolvedValue(opts.count ?? 0),
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(opts.proofs?.[0] ? { id: opts.proofs[0].id } : null),
      update: jest.fn().mockResolvedValue({}),
    },
    order: { findUnique: jest.fn().mockResolvedValue(order ? { status: opts.freshStatus ?? order.status } : null) },
  };
  const prisma: any = {
    storefront: { findFirst: jest.fn().mockResolvedValue(opts.slug === null ? null : { id: 'sf1', slug: opts.slug ?? FLOWER_STOREFRONT_SLUG }) },
    order: { findFirst: jest.fn().mockResolvedValue(order) },
    orderFlowerProof: {
      findMany: jest.fn().mockResolvedValue(proofs),
      findFirst: jest.fn().mockResolvedValue(proofs[0] ? { id: proofs[0].id } : null),
      update: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { svc: new FlowerProofService(prisma), prisma, tx };
}
const proof = (id: string, at: string) => ({ id, url: `https://x/${id}.jpg`, note: null, createdAt: new Date(at), decision: null, feedback: null, decidedAt: null });

describe('FlowerProofService (gian hàng Hoa)', () => {
  const OLD = { ...process.env };
  beforeEach(() => Object.assign(process.env, ENV));
  afterEach(() => { process.env = { ...OLD }; });

  it('gian hàng không phải Hoa hay người không có gian hàng: 403', async () => {
    await expect(make({ slug: 'cho-deli' }).svc.sign('u1', 'o1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make({ slug: null }).svc.listForMerchant('u1', 'o1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('đơn không phải của gian hàng: 404; truy vấn khoá theo gian hàng tự giao', async () => {
    const m = make({ order: null });
    await expect(m.svc.listForMerchant('u1', 'o1')).rejects.toBeInstanceOf(NotFoundException);
    expect(m.prisma.order.findFirst.mock.calls[0][0].where).toEqual({ id: 'o1', fulfiller: 'MERCHANT', fulfillerStorefrontId: 'sf1' });
  });

  it('hoa đã đi (SHIPPING/DELIVERED): không ký, không lưu', async () => {
    for (const status of ['SHIPPING', 'DELIVERED', 'CANCELLED']) {
      const m = make({ order: { id: 'o1', code: 'TT1', status } });
      await expect(m.svc.sign('u1', 'o1')).rejects.toBeInstanceOf(ConflictException);
      await expect(m.svc.add('u1', 'o1', urlFor('u1', 'TT1'))).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it('thiếu khoá Cloudinary: ký trả enabled:false, lưu 503', async () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    const m = make();
    await expect(m.svc.sign('u1', 'o1')).resolves.toEqual({ enabled: false });
    await expect(m.svc.add('u1', 'o1', urlFor('u1', 'TT1'))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('ký đúng đơn', async () => {
    const r = await make().svc.sign('u1', 'o1');
    expect(r).toMatchObject({ enabled: true, publicId: expect.stringContaining(`flower-proof/${ownerTag('u1', ENV.REVIEW_UPLOAD_SECRET)}/TT1/`) });
  });

  it('lưu URL hợp lệ kèm ghi chú đã cắt; URL của người khác bị từ chối', async () => {
    const m = make();
    await m.svc.add('u1', 'o1', urlFor('u1', 'TT1'), `  ${'x'.repeat(500)}  `);
    expect(m.tx.orderFlowerProof.create).toHaveBeenCalledTimes(1);
    expect(m.tx.orderFlowerProof.create.mock.calls[0][0].data).toMatchObject({ orderId: 'o1', uploadedById: 'u1', note: 'x'.repeat(200) });
    const bad = make();
    await expect(bad.svc.add('u1', 'o1', urlFor('u2', 'TT1'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(bad.svc.add('u1', 'o1', 'https://evil.com/a.jpg')).rejects.toBeInstanceOf(BadRequestException);
    expect(bad.tx.orderFlowerProof.create).not.toHaveBeenCalled();
  });

  it('gửi lại đúng URL cũ không tạo thêm dòng; URL thuộc đơn khác bị từ chối', async () => {
    const again = make({ existing: { orderId: 'o1' } });
    await again.svc.add('u1', 'o1', urlFor('u1', 'TT1'));
    expect(again.tx.orderFlowerProof.create).not.toHaveBeenCalled();
    await expect(make({ existing: { orderId: 'o9' } }).svc.add('u1', 'o1', urlFor('u1', 'TT1'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('chạm trần ảnh: 409, và đếm + ghi dưới cùng khoá', async () => {
    const m = make({ count: FLOWER_PROOF_MAX_PER_ORDER });
    await expect(m.svc.add('u1', 'o1', urlFor('u1', 'TT1'))).rejects.toBeInstanceOf(ConflictException);
    expect(m.tx.$executeRaw).toHaveBeenCalled();
  });
});

describe('FlowerProofService (khách)', () => {
  it('đơn của người khác: 404', async () => {
    const m = make({ order: null });
    await expect(m.svc.listForCustomer('u9', 'TT1')).rejects.toBeInstanceOf(NotFoundException);
    expect(m.prisma.order.findFirst.mock.calls[0][0].where).toEqual({ code: 'TT1', userId: 'u9' });
  });

  it('chưa có ảnh: danh sách rỗng, không cho quyết định', async () => {
    expect(await make().svc.listForCustomer('u1', 'TT1')).toEqual({ proofs: [], canDecide: false });
  });

  it('có ảnh và hoa chưa đi: canDecide; hoa đã đi: không', async () => {
    const proofs = [proof('a', '2026-12-18T01:00:00Z')];
    expect((await make({ proofs }).svc.listForCustomer('u1', 'TT1')).canDecide).toBe(true);
    expect((await make({ proofs, order: { id: 'o1', code: 'TT1', status: 'SHIPPING' } }).svc.listForCustomer('u1', 'TT1')).canDecide).toBe(false);
  });

  it('duyệt ghi vào ảnh mới nhất, trong giao dịch có khoá theo đơn', async () => {
    const m = make({ proofs: [proof('new', '2026-12-18T02:00:00Z'), proof('old', '2026-12-18T01:00:00Z')] });
    await m.svc.decide('u1', 'TT1', 'APPROVED', undefined, 'new');
    expect(m.tx.$executeRaw).toHaveBeenCalled();
    expect(m.tx.orderFlowerProof.findFirst.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });
    expect(m.tx.orderFlowerProof.update.mock.calls[0][0]).toMatchObject({ where: { id: 'new' }, data: { decision: 'APPROVED', feedback: null } });
  });

  it('khách xem ảnh cũ nhưng gian hàng đã gửi ảnh mới: 409, không ghi', async () => {
    const m = make({ proofs: [proof('new', '2026-12-18T02:00:00Z'), proof('old', '2026-12-18T01:00:00Z')] });
    await expect(m.svc.decide('u1', 'TT1', 'APPROVED', undefined, 'old')).rejects.toBeInstanceOf(ConflictException);
    expect(m.tx.orderFlowerProof.update).not.toHaveBeenCalled();
  });

  it('góp ý thiếu chữ: 400, không ghi', async () => {
    const m = make({ proofs: [proof('a', '2026-12-18T01:00:00Z')] });
    await expect(m.svc.decide('u1', 'TT1', 'CHANGE_REQUEST', ' ', 'a')).rejects.toBeInstanceOf(BadRequestException);
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hoa đã rời gian hàng: 409 (kể cả vừa đổi trạng thái sau lần đọc đầu); chưa có ảnh: 404', async () => {
    const p = [proof('a', '2026-12-18T01:00:00Z')];
    await expect(make({ proofs: p, order: { id: 'o1', code: 'TT1', status: 'SHIPPING' } }).svc.decide('u1', 'TT1', 'APPROVED', undefined, 'a')).rejects.toBeInstanceOf(ConflictException);
    const raced = make({ proofs: p, freshStatus: 'SHIPPING' });
    await expect(raced.svc.decide('u1', 'TT1', 'CHANGE_REQUEST', 'thêm hồng', 'a')).rejects.toBeInstanceOf(ConflictException);
    expect(raced.tx.orderFlowerProof.update).not.toHaveBeenCalled();
    await expect(make().svc.decide('u1', 'TT1', 'APPROVED', undefined, 'a')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('controllers', () => {
  it('route gian hàng đòi vai trò cổng đối tác; route khách không gắn vai trò riêng', () => {
    expect(Reflect.getMetadata(ROLES_KEY, MerchantFlowerProofController)).toEqual(expect.arrayContaining(['DEALER', 'AFFILIATE', 'ADMIN']));
    expect(Reflect.getMetadata(ROLES_KEY, OrderFlowerProofController)).toBeUndefined();
  });
});
