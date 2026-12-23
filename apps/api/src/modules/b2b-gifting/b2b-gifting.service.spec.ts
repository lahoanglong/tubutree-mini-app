import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { B2bGiftingService } from './b2b-gifting.service';
import type { CreateB2bInquiryDto } from './b2b-gifting.dto';

const TIERS = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 100, discountPct: 12 },
];

function setup(cfg: Record<string, unknown> = { 'b2b.gifting_enabled': true, 'b2b.gifting_tiers': TIERS }) {
  const prisma = {
    b2bInquiry: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'inq1', discountPct: data.discountPct })),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg as Promise<unknown>[])));
  const config = { get: jest.fn((k: string, fb: unknown) => Promise.resolve(k in cfg ? cfg[k] : fb)) };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const svc = new B2bGiftingService(prisma as never, config as never, notifications as never);
  return { svc, prisma, notifications };
}

const dto = (over: Partial<CreateB2bInquiryDto> = {}): CreateB2bInquiryDto => ({
  companyName: 'Công ty Lá Xanh',
  phone: '0901234567',
  quantity: 120,
  source: 'web',
  clientKey: 'k-0123456789abcdef',
  fillMs: 8_000,
  ...over,
});

const flush = () => new Promise((r) => setImmediate(r));

describe('B2bGiftingService.submit', () => {
  it('ghi yêu cầu với mức giảm theo bậc, báo ADMIN một lần, không trả SĐT', async () => {
    const { svc, prisma, notifications } = setup();
    const res = await svc.submit(dto(), 'u1');
    expect(res).toEqual({ id: 'inq1', discountPct: 12 });
    expect(prisma.b2bInquiry.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ discountPct: 12, userId: 'u1', kind: null, source: 'web' }) }));
    await flush();
    expect(notifications.notify).toHaveBeenCalledWith('admin1', 'OPS_B2B_INQUIRY', { company: 'Công ty Lá Xanh', quantity: '120', pct: '12', phone: '0901234567' }, { dedupeKey: 'b2b-inquiry:inq1' });
  });

  it('cờ tắt (hay giá trị không phải boolean true): 404, không ghi gì', async () => {
    for (const enabled of [false, 'true', 1]) {
      const { svc, prisma } = setup({ 'b2b.gifting_enabled': enabled });
      await expect(svc.submit(dto(), null)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.b2bInquiry.create).not.toHaveBeenCalled();
    }
  });

  it('ô bẫy có chữ hoặc gửi quá nhanh: từ chối, không ghi', async () => {
    const { svc, prisma } = setup();
    await expect(svc.submit(dto({ website: 'x' }), null)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.submit(dto({ fillMs: 200 }), null)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.b2bInquiry.create).not.toHaveBeenCalled();
  });

  it('dưới bậc đầu của bảng: báo số phần tối thiểu', async () => {
    const { svc } = setup();
    await expect(svc.submit(dto({ quantity: 15 }), null)).rejects.toThrow('từ 20 phần quà');
  });

  it('bảng bậc hỏng: dùng bảng mặc định (bậc đầu 20 phần, 300 phần giảm 15%)', async () => {
    const { svc } = setup({ 'b2b.gifting_enabled': true, 'b2b.gifting_tiers': [{ minQty: 5, discountPct: 90 }] });
    expect((await svc.submit(dto({ quantity: 300 }), null)).discountPct).toBe(15);
  });

  it('gửi lại cùng khoá: trả đúng dòng cũ, không tạo mới, không báo lại', async () => {
    const { svc, prisma, notifications } = setup();
    prisma.b2bInquiry.findUnique.mockResolvedValue({ id: 'old', discountPct: 12, phone: '0901234567', quantity: 120, companyName: 'Công ty Lá Xanh', kind: null });
    expect(await svc.submit(dto(), null)).toEqual({ id: 'old', discountPct: 12 });
    expect(prisma.b2bInquiry.create).not.toHaveBeenCalled();
    await flush();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('cùng khoá mà khác số lượng: 409', async () => {
    const { svc, prisma } = setup();
    prisma.b2bInquiry.findUnique.mockResolvedValue({ id: 'old', discountPct: 12, phone: '0901234567', quantity: 50 });
    await expect(svc.submit(dto(), null)).rejects.toBeInstanceOf(ConflictException);
  });

  it('hai lần gửi cùng khoá chạy song song: lần thua (P2002) trả dòng của lần thắng', async () => {
    const { svc, prisma } = setup();
    prisma.b2bInquiry.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    prisma.b2bInquiry.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'win', discountPct: 12, phone: '0901234567', quantity: 120, companyName: 'Công ty Lá Xanh', kind: null });
    expect(await svc.submit(dto(), null)).toEqual({ id: 'win', discountPct: 12 });
  });

  it('SĐT đã gửi đủ trần trong 24 giờ: 429, không tạo thêm, không trả biên nhận của dòng khác', async () => {
    const { svc, prisma, notifications } = setup();
    prisma.b2bInquiry.count.mockResolvedValue(3);
    const err = await svc.submit(dto(), null).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    // Web và Mini chỉ hiện lời máy chủ của 429 khi có `code`; thiếu thì khách thấy "thao tác hơi nhanh, đợi vài giây" và thử lại mãi.
    expect((err as HttpException).getResponse()).toMatchObject({ statusCode: 429, code: 'B2B_PHONE_DAILY_LIMIT', message: expect.stringContaining('đã gửi đủ yêu cầu hôm nay') });
    expect(prisma.b2bInquiry.create).not.toHaveBeenCalled();
    await flush();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('đếm trần và ghi nằm trong một giao dịch có khoá theo SĐT', async () => {
    const { svc, prisma } = setup();
    await svc.submit(dto(), null);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw.mock.calls[0].slice(1)).toEqual(['b2b-inquiry-phone:0901234567']);
  });

  it('quá trần báo admin theo giờ: vẫn ghi, không báo', async () => {
    const { svc, prisma, notifications } = setup();
    prisma.b2bInquiry.count.mockResolvedValueOnce(0).mockResolvedValueOnce(11);
    expect(await svc.submit(dto(), null)).toEqual({ id: 'inq1', discountPct: 12 });
    await flush();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('gửi lại cùng khoá mà đổi tên công ty hay loại quà: 409', async () => {
    const { svc, prisma } = setup();
    const old = { id: 'old', discountPct: 12, phone: '0901234567', quantity: 120, companyName: 'Công ty Lá Xanh', kind: null };
    prisma.b2bInquiry.findUnique.mockResolvedValue({ ...old, companyName: 'Công ty Cũ' });
    await expect(svc.submit(dto(), null)).rejects.toBeInstanceOf(ConflictException);
    prisma.b2bInquiry.findUnique.mockResolvedValue(old);
    await expect(svc.submit(dto({ kind: 'tet' }), null)).rejects.toBeInstanceOf(ConflictException);
  });

  it('báo admin lỗi: khách vẫn nhận kết quả', async () => {
    const { svc, notifications } = setup();
    notifications.notify.mockRejectedValue(new Error('down'));
    await expect(svc.submit(dto(), null)).resolves.toEqual({ id: 'inq1', discountPct: 12 });
    await flush();
  });
});

describe('B2bGiftingService admin', () => {
  it('danh sách lọc theo trạng thái, phân trang, mới nhất trước', async () => {
    const { svc, prisma } = setup();
    prisma.b2bInquiry.findMany.mockResolvedValue([{ id: 'a' }]);
    prisma.b2bInquiry.count.mockResolvedValue(41);
    const res = await svc.listForAdmin('NEW', 3, 20);
    expect(res).toEqual({ data: [{ id: 'a' }], meta: { page: 3, limit: 20, total: 41 } });
    expect(prisma.b2bInquiry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'NEW' }, skip: 40, take: 20, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }));
  });

  it('đổi trạng thái ghi người xử lý; id lạ thì 404', async () => {
    const { svc, prisma } = setup();
    prisma.b2bInquiry.update.mockResolvedValue({ id: 'a', status: 'CONTACTED' });
    await svc.setStatus('admin1', 'a', 'CONTACTED');
    expect(prisma.b2bInquiry.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'a' }, data: expect.objectContaining({ status: 'CONTACTED', handledById: 'admin1' }) }));
    prisma.b2bInquiry.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('nf', { code: 'P2025', clientVersion: 'x' }));
    await expect(svc.setStatus('admin1', 'zz', 'WON')).rejects.toBeInstanceOf(NotFoundException);
  });
});
