import { PAGE_SIZE, SupportChatService } from './support-chat.service';
import { CHAT_ENABLED_KEY } from './support-chat.config';

const NOON = new Date('2026-12-08T12:00:00+07:00');
const PUBLIC_KEYS = ['body', 'clientMsgId', 'context', 'createdAt', 'id', 'imageUrl', 'sender'];
// Giá trị giả dễ bắt trong JSON: nếu một trường riêng tư lọt ra màn khách, chuỗi này hiện ra.
const SECRETS = ['Hoa CSKH', 'adm-secret', 'zalo-secret', 'fwd-secret', 'user-AAA', 'user-BBB', '0900000001', '0900000002'];

type Row = {
  id: string;
  conversationId: string;
  sender: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
  source: string;
  body: string;
  imageUrl: string | null;
  context: unknown;
  clientMsgId: string | null;
  createdAt: Date;
  recalledAt: Date | null;
  seenAt: Date | null;
  staffName: string | null;
  adminUserId: string | null;
  zaloMsgId: string | null;
  forwardId: string | null;
};

const at = (n: number) => new Date(Date.UTC(2026, 11, 8, 0, 0, n));
const row = (o: Partial<Row> & { id: string; conversationId: string }): Row => ({
  sender: 'CUSTOMER', source: 'MINIAPP', body: `tin ${o.id}`, imageUrl: null, context: null, clientMsgId: null, createdAt: at(1),
  recalledAt: null, seenAt: null, staffName: 'Hoa CSKH', adminUserId: 'adm-secret', zaloMsgId: 'zalo-secret', forwardId: 'fwd-secret', ...o,
});

const eq = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);
function matches(r: Record<string, unknown>, where: Record<string, any> | undefined): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k === 'OR') return (v as any[]).some((w) => matches(r, w));
    if (k === 'AND') return (v as any[]).every((w) => matches(r, w));
    const val = r[k] as any;
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('not' in v) return !eq(val, v.not);
      if ('in' in v) return v.in.includes(val);
      if ('gt' in v) return val > v.gt;
      if ('gte' in v) return val >= v.gte;
      if ('lt' in v) return val < v.lt;
      if ('lte' in v) return val <= v.lte;
    }
    return eq(val, v);
  });
}

function setup(o: { rows?: Row[]; blockedC1?: boolean } = {}) {
  const rows: Row[] = o.rows ?? [];
  const convs: Record<string, any>[] = [
    { id: 'c1', userId: 'user-AAA', code: 'K7Q3', customerReadAt: null, lastOffHoursNoticeOn: null, blockedAt: o.blockedC1 ? new Date() : null },
    { id: 'c2', userId: 'user-BBB', code: 'M4N5', customerReadAt: null, lastOffHoursNoticeOn: null, blockedAt: null },
  ];
  const users: Record<string, { phone: string; zaloId: string }> = {
    'user-AAA': { phone: '0900000001', zaloId: 'zalo-a' },
    'user-BBB': { phone: '0900000002', zaloId: 'zalo-b' },
  };
  let seq = 0;
  const sorted = (list: Row[], orderBy: Record<string, 'asc' | 'desc'>[]) =>
    [...list].sort((a, b) => {
      for (const ord of orderBy) {
        const [[k, dir]] = Object.entries(ord) as [[keyof Row, 'asc' | 'desc']];
        const av = a[k] as any;
        const bv = b[k] as any;
        if (av < bv) return dir === 'asc' ? -1 : 1;
        if (av > bv) return dir === 'asc' ? 1 : -1;
      }
      return 0;
    });
  const prisma: any = {
    user: { findUnique: jest.fn(({ where }: any) => Promise.resolve(users[where.id] ?? null)) },
    supportConversation: {
      findUnique: jest.fn(({ where }: any) => Promise.resolve(convs.find((c) => matches(c, where)) ?? null)),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    supportMessage: {
      findFirst: jest.fn(({ where }: any) => Promise.resolve(rows.find((r) => matches(r, where)) ?? null)),
      findMany: jest.fn(({ where, orderBy, take }: any) => {
        const hit = rows.filter((r) => matches(r, where));
        return Promise.resolve((orderBy ? sorted(hit, orderBy) : hit).slice(0, take ?? hit.length));
      }),
      count: jest.fn(({ where }: any) => Promise.resolve(rows.filter((r) => matches(r, where)).length)),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn(({ data }: any) => {
        const made = row({ id: `new${++seq}`, createdAt: new Date(), staffName: null, adminUserId: null, zaloMsgId: null, forwardId: null, ...data });
        rows.push(made);
        return Promise.resolve(made);
      }),
    },
    supportRetiredCode: { findUnique: jest.fn().mockResolvedValue(null) },
    notificationLog: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    supportBridgeStatus: { findUnique: jest.fn().mockResolvedValue(null) },
    order: { findFirst: jest.fn().mockResolvedValue(null) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  prisma.$transaction = jest.fn((fn: any) => fn(prisma));
  const config: any = { get: jest.fn((k: string, fb: unknown) => Promise.resolve(k === CHAT_ENABLED_KEY ? true : fb)) };
  const queue: any = { getJob: jest.fn().mockResolvedValue(null), add: jest.fn().mockResolvedValue({}) };
  return { svc: new SupportChatService(prisma, config, queue), prisma, rows };
}

const noSecrets = (value: unknown) => {
  const json = JSON.stringify(value);
  for (const s of SECRETS) expect(json).not.toContain(s);
};

describe('SupportChatService: khách chỉ thấy hội thoại của mình', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOON }));
  afterEach(() => jest.useRealTimers());

  const twoConversations = () => [
    row({ id: 'a1', conversationId: 'c1', createdAt: at(1) }),
    row({ id: 'b1', conversationId: 'c2', createdAt: at(2) }),
    row({ id: 'a2', conversationId: 'c1', sender: 'STAFF', source: 'ZALO', createdAt: at(3) }),
    row({ id: 'b2', conversationId: 'c2', sender: 'STAFF', source: 'ZALO', createdAt: at(4) }),
    row({ id: 'a3', conversationId: 'c1', createdAt: at(5) }),
  ];

  describe('getThread', () => {
    it('chỉ trả tin của hội thoại mình dù bảng còn tin của khách khác', async () => {
      const { svc } = setup({ rows: twoConversations() });
      expect((await svc.getThread('user-AAA')).messages.map((m) => m.id)).toEqual(['a1', 'a2', 'a3']);
      expect((await svc.getThread('user-BBB')).messages.map((m) => m.id)).toEqual(['b1', 'b2']);
    });

    it('chỉ có 6 trường công khai, không lộ id người dùng, SĐT, id hội thoại', async () => {
      const { svc } = setup({ rows: twoConversations() });
      const thread = await svc.getThread('user-AAA');
      expect(Object.keys(thread).sort()).toEqual(['blocked', 'code', 'enabled', 'hasMore', 'messages', 'slow']);
      for (const m of thread.messages) expect(Object.keys(m).sort()).toEqual(PUBLIC_KEYS);
      noSecrets(thread);
    });

    it('hội thoại bị chặn thì blocked = true (màn khách đóng ô nhập), chưa bị chặn thì false', async () => {
      expect((await setup({ blockedC1: true }).svc.getThread('user-AAA')).blocked).toBe(true);
      expect((await setup().svc.getThread('user-AAA')).blocked).toBe(false);
    });

    it('hội thoại dài: chỉ PAGE_SIZE tin mới nhất của mình, tin khách khác không chen vào', async () => {
      const mine = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => row({ id: `a${String(i).padStart(3, '0')}`, conversationId: 'c1', createdAt: at(i) }));
      const theirs = Array.from({ length: 10 }, (_, i) => row({ id: `b${i}`, conversationId: 'c2', createdAt: at(i) }));
      const { svc } = setup({ rows: [...mine, ...theirs] });
      const t = await svc.getThread('user-AAA');
      expect(t.hasMore).toBe(true);
      expect(t.messages).toHaveLength(PAGE_SIZE);
      expect(t.messages.every((m) => m.id.startsWith('a'))).toBe(true);
    });
  });

  describe('page', () => {
    it('after: chỉ tin của hội thoại mình sau tin mốc, không kéo tin khách khác chen giữa', async () => {
      const { svc } = setup({ rows: twoConversations() });
      const p = await svc.page('user-AAA', { after: 'a1' });
      expect(p.messages.map((m) => m.id)).toEqual(['a2', 'a3']);
      expect(Object.keys(p).sort()).toEqual(['hasMore', 'messages']);
      noSecrets(p);
    });

    it('before: chỉ tin của hội thoại mình trước tin mốc', async () => {
      const { svc } = setup({ rows: twoConversations() });
      expect((await svc.page('user-AAA', { before: 'a3' })).messages.map((m) => m.id)).toEqual(['a1', 'a2']);
      expect((await svc.page('user-BBB', { before: 'b2' })).messages.map((m) => m.id)).toEqual(['b1']);
    });

    it('tin mốc là của khách khác: trang rỗng, không lộ gì', async () => {
      const { svc } = setup({ rows: twoConversations() });
      expect(await svc.page('user-AAA', { after: 'b1' })).toEqual({ messages: [], hasMore: false });
      expect(await svc.page('user-AAA', { before: 'b2' })).toEqual({ messages: [], hasMore: false });
    });
  });

  describe('send trả DTO công khai ở mọi đường về', () => {
    const input = { clientMsgId: 'abcdefgh-0001', body: 'xin chào' };
    const expectPublic = (dto: object) => {
      expect(Object.keys(dto).sort()).toEqual(PUBLIC_KEYS);
      noSecrets(dto);
    };

    it('tin mới tạo', async () => {
      const { svc } = setup();
      const dto = await svc.send('user-AAA', input, 'WEB');
      expectPublic(dto);
      expect(dto).toMatchObject({ sender: 'CUSTOMER', body: 'xin chào', clientMsgId: 'abcdefgh-0001' });
    });

    it('gửi lại cùng clientMsgId: tin đã lưu trả về cũng chỉ có trường công khai', async () => {
      const saved = row({ id: 'a-old', conversationId: 'c1', clientMsgId: 'abcdefgh-0001', body: 'xin chào' });
      const { svc, prisma } = setup({ rows: [saved] });
      const dto = await svc.send('user-AAA', input, 'WEB');
      expectPublic(dto);
      expect(dto.id).toBe('a-old');
      expect(prisma.supportMessage.create).not.toHaveBeenCalled();
    });

    it('tin lọt vào giữa lúc chờ khoá (kiểm lại trong giao dịch thấy tin cũ): trả tin đó dạng công khai', async () => {
      const saved = row({ id: 'a-old', conversationId: 'c1', clientMsgId: 'abcdefgh-0001' });
      const { svc, prisma } = setup({ rows: [saved] });
      const real = prisma.supportMessage.findFirst.getMockImplementation();
      prisma.supportMessage.findFirst.mockImplementationOnce(() => Promise.resolve(null));
      prisma.supportMessage.findFirst.mockImplementation(real);
      const dto = await svc.send('user-AAA', input, 'WEB');
      expectPublic(dto);
      expect(dto.id).toBe('a-old');
      expect(prisma.supportMessage.create).not.toHaveBeenCalled();
    });

    it('thua cuộc đua P2002: trả tin của bên thắng dạng công khai', async () => {
      const winner = row({ id: 'a-win', conversationId: 'c1', clientMsgId: 'abcdefgh-0001' });
      const { svc, prisma } = setup({ rows: [winner] });
      const real = prisma.supportMessage.findFirst.getMockImplementation();
      prisma.supportMessage.findFirst.mockImplementationOnce(() => Promise.resolve(null)).mockImplementationOnce(() => Promise.resolve(null));
      prisma.supportMessage.findFirst.mockImplementation(real);
      prisma.supportMessage.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
      const dto = await svc.send('user-AAA', input, 'WEB');
      expectPublic(dto);
      expect(dto.id).toBe('a-win');
    });
  });

  describe('send: clientMsgId do app khách tự sinh nên chỉ có nghĩa trong hội thoại của chính khách đó', () => {
    it('trùng clientMsgId với tin của khách khác: vẫn tạo tin mới của mình, không trả tin của người kia', async () => {
      const other = row({ id: 'b-old', conversationId: 'c2', clientMsgId: 'abcdefgh-0001', body: 'tin riêng của khách B' });
      const { svc, prisma } = setup({ rows: [other] });
      const dto = await svc.send('user-AAA', { clientMsgId: 'abcdefgh-0001', body: 'tin của khách A' }, 'MINIAPP');
      expect(dto.body).toBe('tin của khách A');
      expect(dto.id).not.toBe('b-old');
      expect(prisma.supportMessage.create).toHaveBeenCalledTimes(1);
      expect(prisma.supportMessage.create.mock.calls[0][0].data).toMatchObject({ conversationId: 'c1', sender: 'CUSTOMER' });
      expect(JSON.stringify(dto)).not.toContain('riêng của khách B');
    });

    it('kiểm trùng ở cả hai chỗ (trước khoá và trong giao dịch) đều lọc theo hội thoại', async () => {
      const { svc, prisma } = setup();
      await svc.send('user-AAA', { clientMsgId: 'abcdefgh-0002', body: 'a' }, 'MINIAPP');
      const lookups = prisma.supportMessage.findFirst.mock.calls.map((c: any[]) => c[0].where).filter((w: any) => 'clientMsgId' in w);
      expect(lookups).toHaveLength(2);
      for (const w of lookups) expect(w).toEqual({ conversationId: 'c1', clientMsgId: 'abcdefgh-0002' });
    });
  });

  describe('send lưu đủ nội dung khách gửi', () => {
    it('chỉ gửi ảnh (không chữ): lưu imageUrl, body rỗng, nguồn WEB, và trả đúng cho khách', async () => {
      const { svc, prisma } = setup();
      const url = 'https://res.cloudinary.com/demo/image/upload/a.jpg';
      const dto = await svc.send('user-AAA', { clientMsgId: 'abcdefgh-0003', imageUrl: url }, 'WEB');
      expect(prisma.supportMessage.create.mock.calls[0][0].data).toMatchObject({ imageUrl: url, body: '', source: 'WEB' });
      expect(dto).toMatchObject({ imageUrl: url, body: '' });
    });

    it('nguồn MINIAPP và WEB được ghi đúng như nơi gửi', async () => {
      const a = setup();
      await a.svc.send('user-AAA', { clientMsgId: 'abcdefgh-0004', body: 'x' }, 'MINIAPP');
      expect(a.prisma.supportMessage.create.mock.calls[0][0].data.source).toBe('MINIAPP');
      const b = setup();
      await b.svc.send('user-AAA', { clientMsgId: 'abcdefgh-0005', body: 'x' }, 'WEB');
      expect(b.prisma.supportMessage.create.mock.calls[0][0].data.source).toBe('WEB');
    });
  });
});
