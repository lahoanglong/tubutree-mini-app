import { SupportChatAdminService } from './support-chat-admin.service';

const RAW_PHONE = '0900000234';
const MASKED_PHONE = '09•••••234';

type Msg = { id: string; conversationId: string; forwardId: string | null; sender: string; body: string; imageUrl: string | null; context: unknown; createdAt: Date };
const msg = (o: Partial<Msg> & { id: string }): Msg => ({
  conversationId: 'c1', forwardId: 'f1', sender: 'CUSTOMER', body: `nội dung ${o.id}`, imageUrl: null, context: null, createdAt: new Date('2026-12-08T03:00:00Z'), ...o,
});

function setup(o: { messages?: Msg[]; listRows?: unknown[] } = {}) {
  const messages = o.messages ?? [];
  const forward = { id: 'f1', conversationId: 'c1', status: 'FAILED', zaloMsgId: null, attempts: 1, lastError: 'x', createdAt: new Date(), updatedAt: new Date('2026-12-08T00:00:00Z') };
  const prisma: any = {
    supportConversation: {
      findUnique: jest.fn().mockResolvedValue({ id: 'c1', userId: 'u1', code: 'K7Q2', blockedAt: null, blockedByUserId: null, user: { id: 'u1', fullName: 'Lan', phone: RAW_PHONE } }),
      findMany: jest.fn().mockResolvedValueOnce(o.listRows ?? []).mockResolvedValue([]),
    },
    supportMessage: {
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(messages.filter((m) => Object.entries(where).every(([k, v]) => (m as Record<string, unknown>)[k] === v)))),
    },
    supportForward: {
      findUnique: jest.fn().mockResolvedValue(forward),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ fullName: 'Lan', phone: RAW_PHONE, phoneVerifiedAt: new Date(), tier: null }) },
  };
  const config: any = { get: jest.fn() };
  const bridge: any = { send: jest.fn().mockResolvedValue({ ok: true, msgId: 'zm1' }) };
  const notifier: any = { scheduleReplyBell: jest.fn() };
  return { svc: new SupportChatAdminService(prisma, config, bridge, notifier), prisma, bridge };
}

const convRow = (last: { body: string; sender?: string; imageUrl?: string | null } | null) => ({
  id: 'c1', code: 'K7Q2', blockedAt: null, lastMessageAt: new Date(), user: { id: 'u1', fullName: 'Lan', phone: RAW_PHONE },
  messages: last ? [{ sender: 'CUSTOMER', imageUrl: null, ...last }] : [],
});

describe('SupportChatAdminService.list: dòng cuối trong danh sách', () => {
  it('cắt đúng 80 ký tự: tin dài không đổ cả nội dung vào danh sách', async () => {
    const { svc } = setup({ listRows: [convRow({ body: 'a'.repeat(200) })] });
    const r = await svc.list({});
    expect(r.items[0]!.lastMessage!.body).toBe('a'.repeat(80));
  });

  it('cắt theo ký tự, không chẻ đôi emoji ở ranh giới', async () => {
    const { svc } = setup({ listRows: [convRow({ body: `${'a'.repeat(79)}😀😀😀` })] });
    const body = (await svc.list({})).items[0]!.lastMessage!.body;
    expect(Array.from(body)).toHaveLength(80);
    expect(body).toBe(`${'a'.repeat(79)}😀`);
    expect(body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('tin ngắn giữ nguyên, hasImage false; tin chỉ có ảnh: body rỗng, hasImage true', async () => {
    const { svc } = setup({ listRows: [convRow({ body: 'chào shop' }), convRow({ body: '', imageUrl: 'https://res.cloudinary.com/demo/a.jpg' })] });
    const r = await svc.list({});
    expect(r.items[0]!.lastMessage).toEqual({ sender: 'CUSTOMER', body: 'chào shop', hasImage: false });
    expect(r.items[1]!.lastMessage).toEqual({ sender: 'CUSTOMER', body: '', hasImage: true });
  });

  it('hội thoại chưa có tin: lastMessage null', async () => {
    const { svc } = setup({ listRows: [convRow(null)] });
    expect((await svc.list({})).items[0]!.lastMessage).toBeNull();
  });

  it.each(['##k7q2', '###K7Q2'])('ô tìm %j: bỏ mọi dấu # đầu rồi khớp mã K7Q2', async (q) => {
    const { svc, prisma } = setup();
    await svc.list({ q });
    const or = prisma.supportConversation.findMany.mock.calls[0][0].where.AND[0].OR;
    expect(or).toContainEqual({ code: 'K7Q2' });
  });
});

describe('SupportChatAdminService.get: tra trạng thái chuyển', () => {
  it('nhiều tin cùng một lần chuyển: tra một lần, mỗi id một lần, không có id rỗng', async () => {
    const { svc, prisma } = setup({
      messages: [msg({ id: 'm1', forwardId: 'f1' }), msg({ id: 'm2', forwardId: 'f1' }), msg({ id: 'm3', forwardId: null, sender: 'STAFF' }), msg({ id: 'm4', forwardId: 'f2' })],
    });
    await svc.get('c1');
    expect(prisma.supportForward.findMany).toHaveBeenCalledTimes(1);
    expect([...prisma.supportForward.findMany.mock.calls[0][0].where.id.in].sort()).toEqual(['f1', 'f2']);
  });

  it('chưa tin nào được chuyển (forwardId null hết): không tra bảng chuyển', async () => {
    const { svc, prisma } = setup({ messages: [msg({ id: 'm1', forwardId: null }), msg({ id: 'm2', forwardId: null, sender: 'STAFF' })] });
    const r = await svc.get('c1');
    expect(prisma.supportForward.findMany).not.toHaveBeenCalled();
    expect(r.messages.every((m) => m.forward === null)).toBe(true);
  });
});

describe('SupportChatAdminService.resend: chỉ gửi lại đúng tin của lần chuyển đó', () => {
  const mixed = () => [
    msg({ id: 'm1', body: 'tin thuộc lần chuyển f1' }),
    msg({ id: 'm2', forwardId: 'f2', body: 'tin thuộc lần chuyển khác f2' }),
    msg({ id: 'm3', forwardId: null, body: 'tin khách chưa chuyển' }),
    msg({ id: 'm4', conversationId: 'c2', body: 'tin của khách khác nhưng trùng mã f1' }),
  ];

  it('chỉ truy vấn tin của đúng hội thoại và đúng lần chuyển', async () => {
    const { svc, prisma } = setup({ messages: mixed() });
    await svc.resend('f1');
    expect(prisma.supportMessage.findMany.mock.calls[0][0].where).toEqual({ conversationId: 'c1', forwardId: 'f1' });
  });

  it('nội dung đăng lên nhóm Zalo không lẫn tin của lần chuyển khác, tin chưa chuyển, hay tin của khách khác', async () => {
    const { svc, bridge } = setup({ messages: mixed() });
    await svc.resend('f1');
    const [key, text] = bridge.send.mock.calls[0] as [string, string];
    expect(key).toBe('f1');
    expect(text).toContain('tin thuộc lần chuyển f1');
    expect(text).not.toContain('lần chuyển khác');
    expect(text).not.toContain('chưa chuyển');
    expect(text).not.toContain('khách khác');
  });

  it('SĐT trên đầu tin gửi lại bị che, không lộ số đầy đủ', async () => {
    const { svc, bridge } = setup({ messages: mixed() });
    await svc.resend('f1');
    const text = bridge.send.mock.calls[0][1] as string;
    expect(text.split('\n')[0]).toBe(`#K7Q2 · Lan · ${MASKED_PHONE}`);
    expect(text).not.toContain(RAW_PHONE);
  });
});
