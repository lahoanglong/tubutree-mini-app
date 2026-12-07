import { BridgeEventsService } from './bridge-events.service';

type Ev = Parameters<BridgeEventsService['handle']>[0];
const msg = (o: Record<string, unknown> = {}): Ev =>
  ({ type: 'message', groupId: 'g1', msgId: 'z100', cliMsgId: 'c100', uidFrom: 'u9', dName: 'Hoa CSKH', isSelf: false, ts: Date.now(), text: '#K7Q2 Dạ vâng', imageUrl: null, quote: null, ...o }) as Ev;

function setup() {
  const created: any[] = [];
  const prisma: any = {
    supportForward: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) },
    supportConversation: {
      findUnique: jest.fn(({ where }: any) => Promise.resolve(where.code === 'K7Q2' ? { id: 'c1', userId: 'u1', code: 'K7Q2', blockedAt: null } : null)),
      update: jest.fn().mockResolvedValue({}),
    },
    supportMessage: {
      create: jest.fn(({ data }: any) => {
        created.push(data);
        return Promise.resolve({ id: `m${created.length}`, createdAt: new Date(), ...data });
      }),
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    supportRecallTombstone: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
    supportBridgeStatus: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
  };
  const notifier: any = { scheduleReplyBell: jest.fn().mockResolvedValue(undefined) };
  return { svc: new BridgeEventsService(prisma, notifier), created };
}

describe('BridgeEventsService: tin trả lời của nhân viên', () => {
  it('tên người gõ lấy từ Zalo; tên rỗng thành null để màn admin không hiện ô tên trống', async () => {
    const a = setup();
    await a.svc.handle(msg({ dName: 'Hoa CSKH' }));
    expect(a.created[0].staffName).toBe('Hoa CSKH');
    const b = setup();
    await b.svc.handle(msg({ dName: '' }));
    expect(b.created[0].staffName).toBeNull();
  });

  it('tin KHÔNG phải dội lại (isSelf false) mà mở đầu giống đầu tin chuyển vẫn tới khách: chỉ isSelf mới bị coi là dội lại', async () => {
    const { svc, created } = setup();
    const r = await svc.handle(msg({ isSelf: false, text: '#K7Q2 · Dạ em chào chị ạ' }));
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ conversationId: 'c1', sender: 'STAFF', source: 'ZALO' });
  });

  it('cùng nội dung nhưng isSelf true (cầu nối tự dội lại): bỏ, không lưu', async () => {
    const { svc, created } = setup();
    await svc.handle(msg({ isSelf: true, text: '#K7Q2 · Lan · 09•••••234\n—\nxin chào' }));
    expect(created).toHaveLength(0);
  });
});
