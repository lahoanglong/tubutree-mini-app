import { SupportChatForwardProcessor } from './support-chat-forward.processor';

type M = { id: string; conversationId: string; sender: 'CUSTOMER' | 'STAFF' | 'SYSTEM'; body: string; imageUrl: string | null; context: unknown; forwardId: string | null; createdAt: Date };
const m = (id: string, sender: M['sender'], t: number): M => ({ id, conversationId: 'c1', sender, body: `tin ${id}`, imageUrl: null, context: null, forwardId: null, createdAt: new Date(Date.UTC(2026, 11, 8, 3, 0, t)) });

function setup(messages: M[]) {
  const forwards: any[] = [];
  const prisma: any = {
    supportConversation: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', userId: 'u1', code: 'K7Q2', blockedAt: null }) },
    user: { findUnique: jest.fn().mockResolvedValue({ fullName: 'Lan', phone: '0900000234', tier: null }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    supportMessage: {
      findMany: jest.fn(({ where }: any) => Promise.resolve(messages.filter((x) => x.conversationId === where.conversationId && (!where.sender || x.sender === where.sender) && (where.forwardId === undefined || x.forwardId === where.forwardId)))),
      updateMany: jest.fn(({ where, data }: any) => {
        let count = 0;
        for (const x of messages) if (where.id.in.includes(x.id) && x.forwardId === where.forwardId) { x.forwardId = data.forwardId; count++; }
        return Promise.resolve({ count });
      }),
      count: jest.fn(({ where }: any) => Promise.resolve(messages.filter((x) => x.conversationId === where.conversationId && (!where.sender || x.sender === where.sender) && x.forwardId === where.forwardId).length)),
    },
    supportForward: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(({ data }: any) => {
        const f = { id: `f${forwards.length + 1}`, status: 'PENDING', ...data };
        forwards.push(f);
        return Promise.resolve(f);
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$transaction = jest.fn((fn: any) => fn(prisma));
  const config: any = { get: jest.fn().mockResolvedValue('G1') };
  const bridge: any = { send: jest.fn().mockResolvedValue({ ok: true, msgId: 'z1' }) };
  const chat: any = { scheduleForward: jest.fn().mockResolvedValue(undefined) };
  const proc = new SupportChatForwardProcessor(prisma, config, bridge, chat);
  const job: any = { data: { conversationId: 'c1' }, attemptsMade: 0, opts: { attempts: 5 } };
  return { proc, prisma, bridge, chat, job, messages };
}

describe('SupportChatForwardProcessor: chỉ tin KHÁCH mới được chuyển và đặt lịch lại', () => {
  it('hội thoại có tin nhân viên và tin hệ thống (không bao giờ có forwardId): xong tin khách thì không đặt lịch lại mãi', async () => {
    const { proc, chat, job, prisma } = setup([m('a', 'CUSTOMER', 1), m('s1', 'STAFF', 2), m('s2', 'SYSTEM', 3)]);
    await proc.process(job);
    expect(chat.scheduleForward).not.toHaveBeenCalled();
    expect(prisma.supportMessage.count.mock.calls[0][0].where).toEqual({ conversationId: 'c1', sender: 'CUSTOMER', forwardId: null });
  });

  it('tin nhân viên và tin hệ thống không bao giờ nằm trong nội dung đăng lên nhóm Zalo', async () => {
    const { proc, bridge, job, messages } = setup([m('a', 'CUSTOMER', 1), m('s1', 'STAFF', 2), m('s2', 'SYSTEM', 3)]);
    await proc.process(job);
    const text = bridge.send.mock.calls[0][1] as string;
    expect(text).toContain('tin a');
    expect(text).not.toContain('tin s1');
    expect(text).not.toContain('tin s2');
    expect(messages.filter((x) => x.forwardId !== null).map((x) => x.id)).toEqual(['a']);
  });
});
