import { UnrecoverableError } from 'bullmq';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { fakePushStore } from './chodeli-partner-order.fake-store';
import { ChodeliPartnerOrderProcessor } from './chodeli-partner-order.processor';
import { isTransientFailure } from './chodeli-partner-order.queue';
import {
  CHODELI_CANCEL_MANUAL,
  ChodeliPartnerOrderSender,
  PARTNER_SIGNATURE_HEADER,
  signPartnerInboundBody,
} from './chodeli-partner-order.sender';
import { ChodeliPartnerOrderSweeper } from './chodeli-partner-order.sweeper';

/**
 * Route có sẵn của ERP (`POST /api/partner/orders/inbound`): lần gửi timeout là trạng thái CHƯA RÕ, gửi lại cùng mã đơn + cùng nội dung ra 200 `duplicate`.
 * ERP không có lệnh huỷ qua API: đơn đã gửi mà bị huỷ thì ghi bền ý định huỷ + kết quả `manual` rồi báo Admin từ chối nháp trên ERP. Trạng thái "đã gửi" đọc từ DB, không từ job Redis.
 * ERP giả ghi nháp theo `externalOrderId`, kiểm chữ ký thật và có thể "tạo xong nhưng trả timeout".
 */
const SECRET = 'partner-secret-not-for-prod-0123456789';
const ON = {
  NODE_ENV: 'production',
  PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true',
  PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/api/partner/orders/inbound',
  PARTNER_B2C_ORDER_WEBHOOK_SECRET: SECRET,
};
const NOW = new Date('2026-12-17T08:00:00Z');
const OLD = new Date(NOW.getTime() - 40 * 60_000);
const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };
const MANUAL_ALERT = 'từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay';

type Script = 'ok' | 'timeout_after_create' | 'timeout_before_create';

function world(
  opts: { status?: string; rows?: Parameters<typeof fakePushStore>[0]; noDate?: boolean } = {},
) {
  const order = {
    code: 'TB1',
    status: opts.status ?? 'CONFIRMED',
    fulfiller: 'MERCHANT',
    fulfillerStorefrontId: 'sf-chodeli',
    paymentMethod: 'COD',
    paymentStatus: 'PENDING',
    subtotal: 100000,
    discount: 0,
    shippingFee: 0,
    total: 100000,
    note: null,
    createdAt: new Date('2026-12-17T01:00:00Z'),
    shippingAddress: { recipient: 'Lan', phone: '0901234567', ...(opts.noDate ? {} : FOOD) },
    guestPhone: null,
    user: null,
    items: [
      {
        variationId: 'v1',
        productName: 'Rau',
        variationName: '1kg',
        unitPrice: 50000,
        quantity: 2,
        total: 100000,
      },
    ],
  };
  const push = fakePushStore(opts.rows);
  const prisma = {
    order: {
      findUnique: jest.fn(async () => order),
      findMany: jest.fn(async ({ where }: { where: { status: { in: string[] } } }) =>
        where.status.in.includes(order.status)
          ? [
              {
                code: 'TB1',
                createdAt: order.createdAt,
                shippingAddress: order.shippingAddress,
                items: [{ variationId: 'v1' }],
              },
            ]
          : [],
      ),
    },
    variation: {
      findMany: jest.fn(async (_args: unknown) => [{ id: 'v1', sku: 'CDL-cm5rau01' }]),
    },
    systemConfig: { findUnique: jest.fn(async () => ({ value: 'sf-chodeli' })) },
    partnerOrderPush: push,
  };
  // ERP giả: kiểm chữ ký, ngày giao, rồi ghi nháp theo mã đơn (cùng nội dung = 200 duplicate, khác nội dung = 409 PAYLOAD_MISMATCH). Mỗi hành vi được kịch bản hoá cho từng lần gọi.
  const erp = {
    drafts: new Map<string, string>(),
    calls: [] as string[],
    bodies: [] as string[],
    statuses: [] as (number | 'timeout')[],
    script: [] as Script[],
  };
  const abort = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const doFetch = jest.fn(
    async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      const answer = (status: number, json: unknown) => {
        erp.statuses.push(status);
        return { status, text: async () => JSON.stringify(json) };
      };
      if (init.headers[PARTNER_SIGNATURE_HEADER] !== signPartnerInboundBody(SECRET, init.body))
        return answer(401, { error: 'Unauthorized' });
      const body = JSON.parse(init.body) as { externalOrderId: string; deliveryDate: string };
      erp.calls.push(body.externalOrderId);
      erp.bodies.push(init.body);
      const step = erp.script.shift() ?? 'ok';
      if (step === 'timeout_before_create') {
        erp.statuses.push('timeout');
        throw abort();
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.deliveryDate))
        return answer(400, { error: 'Invalid input: deliveryDate', code: 'VALIDATION' });
      const existing = erp.drafts.get(body.externalOrderId);
      if (existing !== undefined && existing !== init.body)
        return answer(409, {
          error: 'Order already exists with different content',
          code: 'PAYLOAD_MISMATCH',
        });
      erp.drafts.set(body.externalOrderId, init.body);
      if (step === 'timeout_after_create') {
        erp.statuses.push('timeout');
        throw abort();
      }
      const duplicate = existing !== undefined;
      return answer(duplicate ? 200 : 201, {
        ok: true,
        draftId: 'd1',
        draftStatus: 'PENDING',
        externalOrderId: body.externalOrderId,
        duplicate,
        subtotal: 100000,
        itemCount: 1,
      });
    },
  );
  const env = () => readChodeliPartnerOrderEnv(ON);
  const sender = new ChodeliPartnerOrderSender(prisma as never, env, doFetch as never);
  const jobs = new Map<
    string,
    {
      name: string;
      state: string;
      failedReason?: string;
      finishedOn?: number;
      data?: Record<string, unknown>;
    }
  >();
  const queue = {
    name: 'chodeli-partner-order',
    add: jest.fn(
      async (name: string, _data: unknown, o: { jobId: string }) =>
        void jobs.set(o.jobId, { name, state: 'waiting' }),
    ),
    getJob: jest.fn(async (id: string) =>
      jobs.has(id)
        ? {
            failedReason: jobs.get(id)!.failedReason,
            finishedOn: jobs.get(id)!.finishedOn,
            data: jobs.get(id)!.data ?? { code: 'TB1' },
            updateData: async (d: Record<string, unknown>) => void (jobs.get(id)!.data = d),
            getState: async () => jobs.get(id)!.state,
            remove: async () => void jobs.delete(id),
            retry: async () => void (jobs.get(id)!.state = 'waiting'),
          }
        : null,
    ),
    getFailed: jest.fn(async () => []),
    getJobs: jest.fn(async () => []),
  };
  const alerts = {
    alert: jest.fn().mockResolvedValue(undefined),
    alerted: jest.fn().mockResolvedValue(false),
  };
  const sweeper = new ChodeliPartnerOrderSweeper(
    prisma as never,
    queue as never,
    alerts as never,
    env,
  );
  const processor = new ChodeliPartnerOrderProcessor(sender, alerts as never);
  const senderWith = (fetchImpl: unknown) =>
    new ChodeliPartnerOrderSender(prisma as never, env, fetchImpl as never);
  return {
    order,
    push,
    prisma,
    erp,
    doFetch,
    sender,
    senderWith,
    sweeper,
    processor,
    queue,
    jobs,
    alerts,
  };
}

const reply = (status: number, json: unknown) =>
  jest.fn(async () => ({ status, text: async () => JSON.stringify(json) }));
const cancelJob = { name: 'cancel', data: { code: 'TB1' }, attemptsMade: 0 } as never;
const pushJob = { name: 'push', data: { code: 'TB1' }, attemptsMade: 0 } as never;
const settle = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

describe('đẩy/huỷ đơn Chợ Deli bền trong DB (route inbound có sẵn của ERP)', () => {
  describe('đẩy đơn', () => {
    it('gửi lần đầu: ERP trả 201, DB CONFIRMED; job xếp lại sau đó không POST nữa', async () => {
      const w = world();
      expect(await w.sender.deliver('TB1')).toBe('sent');
      expect(w.erp.statuses).toEqual([201]);
      expect(w.push.rows.get('TB1')).toMatchObject({
        pushState: 'CONFIRMED',
        pushAttempts: 1,
        pushInFlightUntil: null,
      });
      expect(await w.sender.deliver('TB1', 2)).toBe('sent');
      expect(w.erp.calls).toEqual(['TB1']);
    });

    it('timeout SAU khi ERP đã tạo: DB ghi UNKNOWN (không phải chưa gửi); gửi lại đúng từng byte cũ, ERP trả 200 duplicate, rồi CONFIRMED', async () => {
      const w = world();
      w.erp.script.push('timeout_after_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN', pushAttempts: 1 });
      expect(await w.sender.deliver('TB1', 2)).toBe('sent');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'CONFIRMED', pushAttempts: 2 });
      expect(w.erp.calls).toEqual(['TB1', 'TB1']);
      expect(w.erp.statuses).toEqual(['timeout', 200]);
      expect(w.erp.bodies[1]).toBe(w.erp.bodies[0]);
      expect(w.erp.drafts.size).toBe(1);
      expect(JSON.parse(w.erp.bodies[0]!)).toMatchObject({
        externalOrderId: 'TB1',
        branch: 'HCM',
        deliveryDate: '2026-12-18',
        items: [{ productId: 'cm5rau01', qty: 2 }],
      });
    });

    it('timeout TRƯỚC khi ERP tạo: cũng UNKNOWN (không phân biệt được), gửi lại ra 201', async () => {
      const w = world();
      w.erp.script.push('timeout_before_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      expect(w.push.rows.get('TB1')!.pushState).toBe('UNKNOWN');
      expect(await w.sender.deliver('TB1', 2)).toBe('sent');
      expect(w.erp.statuses).toEqual(['timeout', 201]);
    });

    it('thiếu ngày giao: ERP trả 400 VALIDATION, REJECTED ngay (chắc chắn chưa tạo), không có nháp trên ERP', async () => {
      const w = world({ noDate: true });
      const err = await settle(w.sender.deliver('TB1'));
      expect(err).toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_http_400_validation');
      expect(w.push.rows.get('TB1')).toMatchObject({
        pushState: 'REJECTED',
        pushInFlightUntil: null,
      });
      expect(w.erp.drafts.size).toBe(0);
    });

    it('khoá hai đầu lệch: ERP trả 401, lỗi tạm, giữ UNKNOWN; sửa khoá rồi gửi lại thì thành công', async () => {
      const w = world();
      const wrongKey = new ChodeliPartnerOrderSender(
        w.prisma as never,
        () =>
          readChodeliPartnerOrderEnv({
            ...ON,
            PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'another-secret-not-for-prod-0123456789',
          }),
        w.doFetch as never,
      );
      const err = await settle(wrongKey.deliver('TB1'));
      expect(err).not.toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_http_401');
      expect(w.push.rows.get('TB1')!.pushState).toBe('UNKNOWN');
      expect(w.erp.drafts.size).toBe(0);
      expect(await w.sender.deliver('TB1', 2)).toBe('sent');
      expect(w.erp.statuses).toEqual([401, 201]);
    });

    it('ERP từ chối dứt khoát (409 ITEM_UNAVAILABLE): REJECTED; bộ quét không xếp lại job gửi, huỷ sau đó không cần gọi ERP', async () => {
      const w = world();
      const refuse = reply(409, { error: 'Item unavailable: cm5rau01', code: 'ITEM_UNAVAILABLE' });
      const send = w.senderWith(refuse);
      await expect(send.deliver('TB1')).rejects.toThrow('chodeli_http_409_item_unavailable');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'REJECTED' });
      refuse.mockClear();
      expect(await send.deliverCancel('TB1')).toBe('nothing_to_cancel');
      expect(refuse).not.toHaveBeenCalled();
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).not.toHaveBeenCalled();
      w.order.status = 'CANCELLED';
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).not.toHaveBeenCalled();
    });

    it('409 PAYLOAD_MISMATCH nghĩa là ERP ĐÃ có nháp mang mã đơn này: dừng dứt khoát nhưng giữ UNKNOWN (không REJECTED), nên huỷ sau đó vẫn được xử lý', async () => {
      const w = world();
      w.erp.drafts.set('TB1', '{"nội":"dung khác"}');
      const err = await settle(w.sender.deliver('TB1'));
      expect(err).toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_http_409_payload_mismatch');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
      w.push.rows.get('TB1')!.pushInFlightUntil = null;
      w.order.status = 'CANCELLED';
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')).toBeDefined();
      expect(w.push.rows.get('TB1')!.cancelRequestedAt).not.toBeNull();
    });

    it('lần 1 timeout-đã-tạo, lần 2 bị ERP từ chối dứt khoát (400): vẫn UNKNOWN vì nghi ngờ lần 1 chưa xoá được; khách huỷ thì chuyển sang huỷ tay', async () => {
      const w = world();
      w.erp.script.push('timeout_after_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      const refuse = w.senderWith(reply(400, { error: 'Invalid input', code: 'VALIDATION' }));
      await expect(refuse.deliver('TB1', 2)).rejects.toThrow('chodeli_http_400_validation');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
      w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
      w.push.rows.get('TB1')!.cancelRequestedAt = new Date();
      await expect(w.sender.deliverCancel('TB1')).rejects.toThrow(CHODELI_CANCEL_MANUAL);
      expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'manual' });
    });

    it('Admin thử lại đơn đang REJECTED rồi timeout-đã-tạo: dòng trở lại UNKNOWN', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'REJECTED' }] });
      w.erp.script.push('timeout_after_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
    });

    it('huỷ ghi xen giữa lúc job gửi đã đọc dòng và lúc nhận lượt: lệnh tạo KHÔNG tới ERP (nhận lượt có điều kiện)', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', pushAttempts: 1 }] });
      const row = w.push.rows.get('TB1')!;
      const realFind = w.push.findUnique.getMockImplementation()!;
      w.push.findUnique.mockImplementationOnce(async (a: { where: { orderCode: string } }) => {
        const stale = { ...(await realFind(a))! };
        row.cancelRequestedAt = new Date(); // sweeper ghi ý định huỷ ngay sau khi job gửi đọc dòng
        return stale;
      });
      expect(await w.sender.deliver('TB1', 2)).toBe('cancelled_before_send');
      expect(w.erp.calls).toEqual([]);
    });

    it('lỗi ghi DB: thành lỗi tạm chodeli_db (job thử lại được), lệnh tạo không tới ERP khi không ghi được trạng thái', async () => {
      const w = world();
      w.push.upsert.mockRejectedValueOnce(new Error('P1001 connection refused to 10.0.0.5'));
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_db');
      expect(w.erp.calls).toEqual([]);
      expect(isTransientFailure('chodeli_db')).toBe(true);
    });

    it('lỗi đọc đơn (DB gián đoạn) thành chodeli_db, không để lỗi Prisma lạ', async () => {
      const w = world();
      w.prisma.order.findUnique.mockRejectedValueOnce(new Error('P1001 connection refused'));
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_db');
    });
  });

  describe('huỷ đơn đã gửi: ERP không có lệnh huỷ qua API nên chuyển Admin xử lý tay, không bao giờ gọi mạng', () => {
    it('huỷ SAU timeout-đã-tạo: sweeper ghi ý định huỷ bền, KHÔNG gỡ job gửi, xếp job huỷ; job huỷ chờ hết ân hạn rồi ghi manual và dừng dứt khoát; ERP không nhận thêm gì', async () => {
      const w = world();
      w.erp.script.push('timeout_after_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      w.jobs.set('TB1', { name: 'push', state: 'delayed' });
      w.order.status = 'CANCELLED';
      await w.sweeper.sweep(NOW);
      expect(w.push.rows.get('TB1')!.cancelRequestedAt).not.toBeNull();
      expect(w.jobs.get('TB1')).toBeDefined();
      expect(w.jobs.get('cancel-TB1')).toBeDefined();
      // ERP chậm có thể còn đang ghi đơn: lệnh huỷ chờ hết thời gian ân hạn, chưa kết luận ngay sau timeout.
      expect(w.push.rows.get('TB1')!.pushInFlightUntil!.getTime()).toBeGreaterThan(
        Date.now() + 4 * 60_000,
      );
      const waiting = await settle(w.sender.deliverCancel('TB1'));
      expect((waiting as Error).message).toBe('chodeli_inflight');
      expect(waiting).not.toBeInstanceOf(UnrecoverableError);
      expect(w.push.rows.get('TB1')!.cancelResult).toBeNull();
      w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
      const manual = await settle(w.sender.deliverCancel('TB1'));
      expect(manual).toBeInstanceOf(UnrecoverableError);
      expect((manual as Error).message).toBe(CHODELI_CANCEL_MANUAL);
      expect(w.push.rows.get('TB1')).toMatchObject({
        cancelResult: 'manual',
        cancelConfirmedAt: null,
      });
      expect(w.erp.calls).toEqual(['TB1']);
    });

    it('huỷ TRƯỚC khi gửi lại: lệnh tạo không bao giờ tới ERP; job huỷ sau đó vẫn chuyển Admin vì lần trước chưa rõ', async () => {
      const w = world();
      w.erp.script.push('timeout_after_create');
      await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
      w.order.status = 'CANCELLED';
      const creates = w.erp.calls.length;
      expect(await w.sender.deliver('TB1', 2)).toBe('cancelled_before_send');
      expect(w.erp.calls.length).toBe(creates);
      expect(w.push.rows.get('TB1')!.cancelRequestedAt).not.toBeNull();
      w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
      await expect(w.sender.deliverCancel('TB1')).rejects.toThrow(CHODELI_CANCEL_MANUAL);
      expect(w.push.rows.get('TB1')!.cancelResult).toBe('manual');
      expect(w.erp.calls.length).toBe(creates);
    });

    it('huỷ TRONG LÚC lệnh tạo còn bay: lỗi tạm chodeli_inflight (thử lại được), không ghi kết quả, không gọi ERP', async () => {
      const w = world({
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            pushInFlightUntil: new Date(Date.now() + 10_000),
            cancelRequestedAt: new Date(),
          },
        ],
      });
      const err = await settle(w.sender.deliverCancel('TB1'));
      expect((err as Error).message).toBe('chodeli_inflight');
      expect(err).not.toBeInstanceOf(UnrecoverableError);
      expect(isTransientFailure('chodeli_inflight')).toBe(true);
      expect(w.push.rows.get('TB1')!.cancelResult).toBeNull();
      expect(w.erp.calls).toEqual([]);
    });

    it('chưa từng thử gửi (không có dòng DB): huỷ không gọi ERP, sweeper không xếp job huỷ', async () => {
      const w = world({ status: 'CANCELLED' });
      expect(await w.sender.deliverCancel('TB1')).toBe('nothing_to_cancel');
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).not.toHaveBeenCalled();
      expect(w.erp.calls).toEqual([]);
      expect(w.push.rows.size).toBe(0);
    });

    it.each(['CONFIRMED', 'UNKNOWN'])(
      'đơn %s bị huỷ, chạy trọn chuỗi sweeper → job huỷ → Admin: manual, báo Admin ĐÚNG MỘT LẦN, các phút sau không xếp huỷ hay báo lại, không có lệnh gọi ERP nào',
      async (pushState) => {
        const w = world({
          status: 'CANCELLED',
          rows: [{ orderCode: 'TB1', pushState, updatedAt: new Date(NOW.getTime() - 60_000) }],
        });
        await w.sweeper.sweep(NOW);
        expect(w.queue.add).toHaveBeenCalledTimes(1);
        expect(w.queue.add.mock.calls[0]![0]).toBe('cancel');
        expect(w.push.rows.get('TB1')!.cancelRequestedAt).toEqual(NOW);

        const err = await settle(w.processor.process(cancelJob));
        expect(err).toBeInstanceOf(UnrecoverableError);
        expect((err as Error).message).toBe(CHODELI_CANCEL_MANUAL);
        expect(w.alerts.alert).toHaveBeenCalledTimes(1);
        expect(w.alerts.alert).toHaveBeenCalledWith('TB1', 'cancel_manual', MANUAL_ALERT);
        expect(w.push.rows.get('TB1')).toMatchObject({
          pushState,
          cancelResult: 'manual',
          cancelConfirmedAt: null,
        });

        // BullMQ đánh dấu job hỏng dứt khoát; mỗi phút sau đó bộ quét không được xếp lại hay chạy lại.
        w.jobs.get('cancel-TB1')!.state = 'failed';
        w.jobs.get('cancel-TB1')!.failedReason = CHODELI_CANCEL_MANUAL;
        w.jobs.get('cancel-TB1')!.finishedOn = NOW.getTime();
        w.queue.add.mockClear();
        for (const minutes of [1, 2, 31, 90, 24 * 60])
          await w.sweeper.sweep(new Date(NOW.getTime() + minutes * 60_000));
        expect(w.queue.add).not.toHaveBeenCalled();
        expect(w.jobs.get('cancel-TB1')!.state).toBe('failed');
        expect(w.alerts.alert).toHaveBeenCalledTimes(1);

        // Dù job huỷ đã bị dọn hoặc đã completed, dòng manual vẫn chặn xếp lại.
        w.jobs.get('cancel-TB1')!.state = 'completed';
        await w.sweeper.sweep(new Date(NOW.getTime() + 25 * 3600_000));
        w.jobs.clear();
        await w.sweeper.sweep(new Date(NOW.getTime() + 26 * 3600_000));
        expect(w.queue.add).not.toHaveBeenCalled();
        expect(w.alerts.alert).toHaveBeenCalledTimes(1);
        expect(w.erp.calls).toEqual([]);
        expect(w.erp.statuses).toEqual([]);
      },
    );

    it('Admin bấm "Đã kiểm tay" lệnh huỷ sau ý định huỷ (cancelAckedAt >= cancelRequestedAt): bộ quét không xếp huỷ và không báo, kể cả khi chưa có kết quả manual', async () => {
      const requested = new Date(NOW.getTime() - 60 * 60_000);
      const w = world({
        status: 'CANCELLED',
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            cancelRequestedAt: requested,
            ackedAt: new Date(requested.getTime() + 60_000),
            cancelAckedAt: new Date(requested.getTime() + 60_000),
            updatedAt: OLD,
          },
        ],
      });
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).not.toHaveBeenCalled();
      expect(w.alerts.alert).not.toHaveBeenCalled();
      const equal = world({
        status: 'CANCELLED',
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'CONFIRMED',
            cancelRequestedAt: requested,
            ackedAt: requested,
            cancelAckedAt: requested,
          },
        ],
      });
      await equal.sweeper.sweep(NOW);
      expect(equal.queue.add).not.toHaveBeenCalled();
    });

    it('Admin kiểm tay lệnh tạo TRƯỚC khi khách huỷ (ackedAt < cancelRequestedAt): ERP vẫn phải được báo, job huỷ vẫn xếp', async () => {
      const requested = new Date(NOW.getTime() - 60 * 60_000);
      const w = world({
        status: 'CANCELLED',
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'CONFIRMED',
            cancelRequestedAt: requested,
            ackedAt: new Date(requested.getTime() - 60_000),
          },
        ],
      });
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')).toBeDefined();
    });

    it('dòng đã manual rồi Admin kiểm tay: bộ quét vẫn không xếp huỷ, không báo "chưa rõ"', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            cancelRequestedAt: OLD,
            cancelResult: 'manual',
            ackedAt: NOW,
            updatedAt: OLD,
          },
        ],
      });
      await w.sweeper.sweep(new Date(NOW.getTime() + 60_000));
      expect(w.queue.add).not.toHaveBeenCalled();
      expect(w.alerts.alert).not.toHaveBeenCalled();
    });

    it('huỷ sau giờ chốt: job huỷ có hạn xếp lại 7 ngày (không dừng ở giờ chốt)', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }],
      });
      const late = new Date('2026-12-17T16:00:00Z'); // sau 21:00 giờ VN của hôm trước ngày giao
      await w.sweeper.sweep(late);
      const data = w.queue.add.mock.calls.find((c) => c[0] === 'cancel')![1] as {
        retryUntil: string;
      };
      expect(Date.parse(data.retryUntil)).toBe(late.getTime() + 7 * 24 * 3600_000);
    });

    it('Redis mất job huỷ hoặc job huỷ đã completed mà DB chưa ghi kết quả: sweeper xếp lại, vì DB là chuẩn', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }],
      });
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')).toBeDefined();
      w.jobs.get('cancel-TB1')!.state = 'completed';
      w.queue.add.mockClear();
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).toHaveBeenCalledTimes(1);
    });
  });

  describe('bộ xử lý job', () => {
    it('job tạo đi qua sender.deliver (kèm số lần thử), job huỷ qua deliverCancel chỉ với mã đơn; kết quả bình thường không báo Admin', async () => {
      const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
      const sender = {
        deliver: jest.fn().mockResolvedValue('sent'),
        deliverCancel: jest.fn().mockResolvedValue('nothing_to_cancel'),
      };
      const proc = new ChodeliPartnerOrderProcessor(sender as never, alerts as never);
      await proc.process({ name: 'push', data: { code: 'TB1' }, attemptsMade: 0 } as never);
      expect(sender.deliver).toHaveBeenCalledWith('TB1', 1);
      await proc.process({ name: 'cancel', data: { code: 'TB1' }, attemptsMade: 0 } as never);
      expect(sender.deliverCancel).toHaveBeenCalledWith('TB1');
      expect(alerts.alert).not.toHaveBeenCalled();
    });

    it('huỷ tay báo Admin kiểu cancel_manual (một tin); lệnh tạo bị ERP từ chối dứt khoát báo rejected kèm mã lỗi ngắn; lỗi tạm không báo', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }] });
      await expect(w.processor.process(cancelJob)).rejects.toThrow(CHODELI_CANCEL_MANUAL);
      expect(w.alerts.alert).toHaveBeenCalledTimes(1);
      expect(w.alerts.alert).toHaveBeenCalledWith('TB1', 'cancel_manual', MANUAL_ALERT);

      const bad = world({ noDate: true });
      await expect(bad.processor.process(pushJob)).rejects.toThrow('chodeli_http_400_validation');
      expect(bad.alerts.alert).toHaveBeenCalledTimes(1);
      expect(bad.alerts.alert).toHaveBeenCalledWith('TB1', 'rejected', '400_validation');

      const flaky = world();
      flaky.erp.script.push('timeout_after_create');
      await expect(flaky.processor.process(pushJob)).rejects.toThrow('chodeli_timeout');
      expect(flaky.alerts.alert).not.toHaveBeenCalled();
      const inflight = world({
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            pushInFlightUntil: new Date(Date.now() + 60_000),
          },
        ],
      });
      await expect(inflight.processor.process(cancelJob)).rejects.toThrow('chodeli_inflight');
      expect(inflight.alerts.alert).not.toHaveBeenCalled();
    });

    it('chodeli_cancel_manual là lỗi dứt khoát (bộ quét không xếp lại), chodeli_inflight và chodeli_db là lỗi tạm', () => {
      expect(isTransientFailure(CHODELI_CANCEL_MANUAL)).toBe(false);
      expect(isTransientFailure('chodeli_inflight')).toBe(true);
      expect(isTransientFailure('chodeli_db')).toBe(true);
    });
  });

  describe('bộ quét', () => {
    it('Redis mất job: đơn CONFIRMED hoặc REJECTED trong DB không bị gửi lại; đơn UNKNOWN thì được xếp lại', async () => {
      for (const pushState of ['CONFIRMED', 'REJECTED']) {
        const w = world({ rows: [{ orderCode: 'TB1', pushState }] });
        await w.sweeper.sweep(NOW);
        expect(w.queue.add).not.toHaveBeenCalled();
      }
      const unknown = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN' }] });
      await unknown.sweeper.sweep(NOW);
      expect(unknown.jobs.get('TB1')).toBeDefined();
    });

    it('job còn sống (chờ/trễ/đang chạy) không bị xếp trùng', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN' }] });
      w.jobs.set('TB1', { name: 'push', state: 'active' });
      await w.sweeper.sweep(NOW);
      expect(w.queue.add).not.toHaveBeenCalled();
    });

    it('đơn UNKNOWN quá 30 phút mà job huỷ đã hỏng/mất: bộ quét nhặt lại từ DB, chạy lại job huỷ (bỏ qua hạn), báo Admin', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: OLD, updatedAt: OLD }],
      });
      w.jobs.set('cancel-TB1', {
        name: 'cancel',
        state: 'failed',
        failedReason: 'chodeli_inflight',
        finishedOn: OLD.getTime(),
      });
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')!.state).toBe('waiting');
      expect(w.alerts.alert).toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('chưa rõ'),
      );
      w.jobs.clear(); // Redis mất job
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')).toBeDefined();
    });

    it('đơn UNKNOWN chưa huỷ, quá 30 phút: chỉ báo Admin; đang trong cửa sổ "đang bay" hoặc mới đây thì không báo', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: OLD }] });
      await w.sweeper.sweep(NOW);
      expect(w.alerts.alert).toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('cần kiểm ERP'),
      );
      const fresh = world({
        rows: [
          { orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: new Date(NOW.getTime() - 60_000) },
        ],
      });
      await fresh.sweeper.sweep(NOW);
      expect(fresh.alerts.alert).not.toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('chưa rõ'),
      );
      const flying = world({
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            updatedAt: OLD,
            pushInFlightUntil: new Date(NOW.getTime() + 60_000),
          },
        ],
      });
      await flying.sweeper.sweep(NOW);
      expect(flying.alerts.alert).not.toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('chưa rõ'),
      );
    });

    it('dòng đã xử lý tay (manual hoặc rejected, hoặc huỷ đã xong) thì unknownPass không báo nữa; đơn ngoài 7 ngày không xét; job huỷ còn sống thì không báo trùng', async () => {
      for (const cancelResult of ['manual', 'rejected']) {
        const w = world({
          rows: [
            {
              orderCode: 'TB1',
              pushState: 'UNKNOWN',
              updatedAt: OLD,
              cancelRequestedAt: OLD,
              cancelResult,
            },
          ],
        });
        await w.sweeper.sweep(NOW);
        expect(w.alerts.alert).not.toHaveBeenCalled();
      }
      const done = world({
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            updatedAt: OLD,
            cancelRequestedAt: OLD,
            cancelConfirmedAt: OLD,
            cancelResult: 'cancelled',
          },
        ],
      });
      await done.sweeper.sweep(NOW);
      expect(done.alerts.alert).not.toHaveBeenCalled();
      const ancient = world({
        rows: [
          {
            orderCode: 'TB1',
            pushState: 'UNKNOWN',
            updatedAt: OLD,
            createdAt: new Date(NOW.getTime() - 10 * 24 * 3600_000),
          },
        ],
      });
      await ancient.sweeper.sweep(NOW);
      expect(ancient.alerts.alert).not.toHaveBeenCalled();
      const live = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: OLD, cancelRequestedAt: OLD }],
      });
      live.jobs.set('cancel-TB1', { name: 'cancel', state: 'delayed' });
      await live.sweeper.sweep(NOW);
      expect(live.alerts.alert).not.toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('chưa rõ'),
      );
    });

    it('báo xong một lần: dời updatedAt nên phút sau không báo lại; dòng manual/rejected không chiếm chỗ take 100 của unknownPass', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: OLD }] });
      await w.sweeper.sweep(NOW);
      expect(w.alerts.alert).toHaveBeenCalledTimes(1);
      w.alerts.alert.mockClear();
      await w.sweeper.sweep(new Date(NOW.getTime() + 60_000));
      expect(w.alerts.alert).not.toHaveBeenCalled();
      // Sau 30 phút nữa mới được xét lại (nhắc lần hai).
      await w.sweeper.sweep(new Date(NOW.getTime() + 31 * 60_000));
      expect(w.alerts.alert).toHaveBeenCalledTimes(1);

      const rows = Array.from({ length: 120 }, (_, i) => ({
        orderCode: `X${i}`,
        pushState: 'UNKNOWN',
        updatedAt: OLD,
        cancelRequestedAt: OLD,
        cancelResult: i % 2 === 0 ? 'manual' : 'rejected',
      }));
      const many = world({
        rows: [
          ...rows,
          { orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: new Date(OLD.getTime() + 1000) },
        ],
      });
      await many.sweeper.sweep(NOW);
      expect(many.alerts.alert).toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('cần kiểm ERP'),
      );
      expect(many.alerts.alert).toHaveBeenCalledTimes(1);
    });

    it('job huỷ hỏng lỗi tạm vừa mới hỏng thì nghỉ (không chạy lại); đã nghỉ đủ thì chạy lại và đánh dấu alerted giữ nguyên retryUntil', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: OLD, updatedAt: OLD }],
      });
      w.jobs.set('cancel-TB1', {
        name: 'cancel',
        state: 'failed',
        failedReason: 'chodeli_inflight',
        finishedOn: NOW.getTime() - 60_000,
        data: { code: 'TB1', retryUntil: '2026-12-30T00:00:00.000Z' },
      });
      await w.sweeper.sweep(NOW);
      expect(w.jobs.get('cancel-TB1')!.state).toBe('failed');
      expect(w.alerts.alert).toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('đang nghỉ'),
      );
      const w2 = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: OLD, updatedAt: OLD }],
      });
      w2.jobs.set('cancel-TB1', {
        name: 'cancel',
        state: 'failed',
        failedReason: 'chodeli_inflight',
        finishedOn: NOW.getTime() - 20 * 60_000,
        data: { code: 'TB1', retryUntil: '2026-12-30T00:00:00.000Z' },
      });
      await w2.sweeper.sweep(NOW);
      expect(w2.jobs.get('cancel-TB1')!.state).toBe('waiting');
      expect(w2.jobs.get('cancel-TB1')!.data).toEqual({
        code: 'TB1',
        retryUntil: '2026-12-30T00:00:00.000Z',
        alerted: true,
      });
    });

    it('job huỷ hỏng dứt khoát mà DB chưa ghi kết quả: ghi bù rejected, không báo "đã xếp lại", lần quét sau không nhặt nữa', async () => {
      const w = world({
        status: 'CANCELLED',
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: OLD, updatedAt: OLD }],
      });
      w.jobs.set('cancel-TB1', {
        name: 'cancel',
        state: 'failed',
        failedReason: CHODELI_CANCEL_MANUAL,
        finishedOn: OLD.getTime(),
      });
      await w.sweeper.sweep(NOW);
      expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'rejected' });
      expect(w.alerts.alert).not.toHaveBeenCalledWith(
        'TB1',
        'stuck',
        expect.stringContaining('xếp lại'),
      );
      await w.sweeper.sweep(new Date(NOW.getTime() + 60_000));
      expect(w.alerts.alert).not.toHaveBeenCalled();
      expect(w.jobs.get('cancel-TB1')!.state).toBe('failed');
    });

    it('đơn UNKNOWN đã "kiểm tay" (ackedAt) thì bộ quét không nhặt, không báo', async () => {
      const w = world({
        rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: OLD, ackedAt: OLD }],
      });
      await w.sweeper.sweep(NOW);
      expect(w.alerts.alert).not.toHaveBeenCalled();
      expect(w.queue.add).not.toHaveBeenCalled();
    });

    it('bộ quét không chạy chồng: lượt thứ hai khi lượt đầu còn dở thoát ngay, không báo hai lần', async () => {
      const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: OLD }] });
      let release!: () => void;
      w.prisma.variation.findMany.mockImplementationOnce(
        (() =>
          new Promise((resolve) => {
            release = () => resolve([{ id: 'v1', sku: 'CDL-cm5rau01' }]);
          })) as never,
      );
      const first = w.sweeper.sweep(NOW);
      expect(await w.sweeper.sweep(NOW)).toBe(0);
      release();
      await first;
      expect(w.alerts.alert).toHaveBeenCalledTimes(1);
      await w.sweeper.sweep(new Date(NOW.getTime() + 31 * 60_000));
      expect(w.prisma.variation.findMany).toHaveBeenCalledTimes(2);
    });
  });

  it('kho giả báo lỗi khi gặp điều kiện where hoặc giá trị data nó không hiểu', async () => {
    const w = world({ rows: [{ orderCode: 'TB1' }] });
    await expect(w.push.findMany({ where: { pushInFlightUntil: null } as never })).rejects.toThrow(
      'không hiểu',
    );
    await expect(
      w.push.updateMany({
        where: { orderCode: 'TB1', cancelRequestedAt: { not: null } } as never,
        data: {},
      }),
    ).rejects.toThrow('chỉ hiểu null');
    await expect(
      w.push.update({ where: { orderCode: 'TB1' }, data: { pushAttempts: { decrement: 1 } } }),
    ).rejects.toThrow();
  });
});
