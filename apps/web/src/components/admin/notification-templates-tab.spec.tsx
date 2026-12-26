// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NotificationTemplatesTab, filterTemplates, znsSubmissionSummary } from './notification-templates-tab';
import { byText, click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** Biểu mẫu của một mẫu tin nằm sau nút "Sửa" của dòng. */
const openRow = (root: ParentNode, code: string) => {
  const row = root.querySelector<HTMLElement>(`[data-template="${code}"]`)!;
  click(byText(row, 'button', 'Sửa'));
  return row;
};

const TEMPLATES = [
  {
    id: 'nt-confirmed',
    code: 'ORDER_CONFIRMED',
    channel: 'ZNS',
    zaloTemplateId: null,
    bodyTemplate: 'Đơn {{order_code}} đã được xác nhận.',
    delivery: 'ZNS_MISSING_TEMPLATE_ID',
    sent30d: { INAPP: 40, ZNS: 0 },
    variables: [{ key: 'order_code', label: 'mã đơn hàng' }],
  },
  {
    id: 'nt-shipped',
    code: 'ORDER_SHIPPED',
    channel: 'ZNS',
    zaloTemplateId: '231570',
    bodyTemplate: 'Đơn {{order_code}} đã giao vận.',
    delivery: 'ZNS',
    sent30d: { INAPP: 0, ZNS: 3 },
    variables: [{ key: 'order_code', label: 'mã đơn hàng' }],
  },
  {
    id: 'nt-streak',
    code: 'GAME_STREAK_REMINDER',
    channel: 'INAPP',
    zaloTemplateId: null,
    bodyTemplate: 'Giữ lửa chuỗi điểm danh nhé!',
    delivery: 'INAPP',
    sent30d: { INAPP: 120, ZNS: 0 },
    variables: null,
  },
  {
    id: 'nt-welcome',
    code: 'WELCOME_VOUCHER',
    channel: 'INAPP',
    zaloTemplateId: null,
    bodyTemplate: 'Tặng mã {{code}} giảm {{value}}đ',
    delivery: 'INAPP',
    sent30d: { INAPP: 5, ZNS: 0 },
    variables: [
      { key: 'code', label: 'mã' },
      { key: 'value', label: 'giá trị mã' },
    ],
  },
];

function stub(patch: { status?: number; body: unknown } = { body: { code: 'ORDER_CONFIRMED' } }) {
  const m = mockFetch({
    '/admin/notification-templates/': () => patch,
    '/admin/notification-templates': { body: TEMPLATES },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  return { patches: () => m.calls.filter((c) => c.init?.method === 'PATCH') };
}

describe('NotificationTemplatesTab (Mẫu thông báo)', () => {
  it('nói rõ template nào khách chỉ thấy trong app, template ZNS nào còn thiếu mã mẫu', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const text = container.textContent ?? '';
    expect(text).toContain('Thiếu mã mẫu Zalo');
    expect(text).toContain('Chỉ trong app');
    expect(text).toContain('40 lượt / 30 ngày');
    // Số mẫu thiếu mã nằm sẵn trên nút, không phải mở ra mới biết.
    const register = byText(container, 'button', 'Đăng ký mẫu Zalo')!;
    expect(register.textContent).toBe('Đăng ký mẫu Zalo (1)');
    click(register);
    expect(container.textContent).toContain('1 mẫu gửi Zalo chưa có mã mẫu');
  });

  it('dòng danh sách gọi bằng tên thường ngày và một nút Sửa; mã, kênh, ô nhập chỉ ra khi mở dòng', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    expect(container.textContent).not.toMatch(/[A-Z]{2,}_[A-Z]/);
    expect(container.textContent).not.toContain('{{');
    const row = container.querySelector<HTMLElement>('[data-template="ORDER_CONFIRMED"]')!;
    expect(row.querySelector('[data-name]')!.textContent).toBe('Đã nhận đơn');
    expect(row.textContent).toContain('Đơn [mã đơn hàng] đã được xác nhận.');
    expect(row.querySelectorAll('button')).toHaveLength(1);
    expect(row.querySelector('input, select, textarea')).toBeNull();
    expect(row.querySelector('button')!.getAttribute('aria-label')).toBe('Sửa mẫu Đã nhận đơn');
    openRow(container, 'ORDER_CONFIRMED');
    expect(row.querySelector('[data-code]')!.textContent).toContain('ORDER_CONFIRMED');
    expect(row.querySelector('textarea')).not.toBeNull();
  });

  it('gập dòng khi chưa lưu: chữ đang gõ còn nguyên và dòng ghi "Chưa lưu"', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const row = openRow(container, 'WELCOME_VOUCHER');
    typeInto(row.querySelector('textarea'), 'Tặng mã {{code}} nhé');
    click(byText(row, 'button', 'Đóng'));
    expect(row.querySelector('textarea')).toBeNull();
    expect(row.textContent).toContain('Chưa lưu');
    click(byText(row, 'button', 'Sửa'));
    expect(row.querySelector('textarea')!.value).toBe('Tặng mã {{code}} nhé');
  });

  it('người khác vừa sửa mẫu: danh sách tải lại thì dòng chưa đụng tới nhận chữ mới, không ghi "Chưa lưu"', async () => {
    let list: typeof TEMPLATES = TEMPLATES;
    const m = mockFetch({
      '/admin/notification-templates/': () => {
        list = TEMPLATES.map((t) => (t.code === 'WELCOME_VOUCHER' ? { ...t, bodyTemplate: 'Chữ người khác vừa sửa' } : t.code === 'GAME_STREAK_REMINDER' ? { ...t, bodyTemplate: 'Điểm danh đi nào!' } : t));
        return { body: {} };
      },
      '/admin/notification-templates': () => ({ body: list }),
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const saved = openRow(container, 'GAME_STREAK_REMINDER');
    typeInto(saved.querySelector('textarea'), 'Điểm danh đi nào!');
    click(byText(saved, 'button', 'Lưu'));
    await flush(8);
    expect(saved.querySelector('textarea')!.value).toBe('Điểm danh đi nào!');
    expect(container.textContent).not.toContain('Chưa lưu');
    expect(openRow(container, 'WELCOME_VOUCHER').querySelector('textarea')!.value).toBe('Chữ người khác vừa sửa');
  });

  it('nhân viên: số mẫu thiếu mã trên nút, trong ô lọc và trong lời hướng dẫn là một số', async () => {
    const rows = TEMPLATES.slice(0, 1).flatMap((t) => [{ ...t, staffEditable: false }, { ...t, id: 'nt-cart', code: 'CART_ABANDONED', staffEditable: true }]);
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/notification-templates': { body: rows } }).fn));
    const { container } = mount(<NotificationTemplatesTab canEditAll={false} />);
    await flush();
    const register = byText(container, 'button', 'Đăng ký mẫu Zalo')!;
    expect(register.textContent).toBe('Đăng ký mẫu Zalo (1)');
    click(register);
    expect(container.textContent).toContain('1 mẫu gửi Zalo chưa có mã mẫu');
  });

  it('ô tìm: ra theo tên (không cần dấu), theo nội dung và theo mã kỹ thuật', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const find = (term: string) => {
      typeInto(container.querySelector('input[type="search"]'), term);
      return Array.from(container.querySelectorAll('[data-template]:not([hidden])')).map((e) => e.getAttribute('data-template'));
    };
    typeInto(openRow(container, 'WELCOME_VOUCHER').querySelector('textarea'), 'Đang viết dở');
    expect(find('da nhan don')).toEqual(['ORDER_CONFIRMED']);
    expect(find('chuỗi điểm danh')).toEqual(['GAME_STREAK_REMINDER']);
    expect(find('order_shipped')).toEqual(['ORDER_SHIPPED']);
    expect(find('khong co gi')).toEqual([]);
    expect(container.textContent).toContain('Không có mẫu nào khớp.');
    // Tìm mẫu khác rồi quay lại không được làm mất chữ đang viết dở.
    expect(find('')).toHaveLength(4);
    expect(container.querySelector<HTMLTextAreaElement>('[data-template="WELCOME_VOUCHER"] textarea')!.value).toBe('Đang viết dở');
  });

  it('điền mã mẫu Zalo đã duyệt rồi lưu → PATCH đúng template, gửi kênh ZNS + mã', async () => {
    const api = stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const row = openRow(container, 'ORDER_CONFIRMED');
    typeInto(row.querySelector('input[name="zaloTemplateId"]'), '231570');
    click(byText(row, 'button', 'Lưu'));
    await flush();
    const [call] = api.patches();
    expect(call!.url).toContain('/admin/notification-templates/ORDER_CONFIRMED');
    expect(JSON.parse(String(call!.init!.body))).toEqual({
      channel: 'ZNS',
      zaloTemplateId: '231570',
      bodyTemplate: 'Đơn {{order_code}} đã được xác nhận.',
    });
    expect(row.textContent).toContain('Đã lưu');
  });

  it('chọn ZNS mà chưa nhập mã → nút Lưu khoá, kèm lời nhắc; lỗi từ API hiện nguyên văn', async () => {
    stub({ status: 400, body: { message: 'Mã mẫu ZNS là dãy số Zalo cấp khi duyệt mẫu (vd 231570).' } });
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const row = openRow(container, 'GAME_STREAK_REMINDER');
    selectValue(row.querySelector('select[name="channel"]'), 'ZNS');
    const save = byText(row, 'button', 'Lưu') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(row.textContent).toContain('Kênh Zalo cần mã mẫu');
    typeInto(row.querySelector('input[name="zaloTemplateId"]'), 'abc');
    click(save);
    await flush();
    expect(row.textContent).toContain('Mã mẫu ZNS là dãy số Zalo cấp khi duyệt mẫu');
  });

  it('QTUI-02: sửa chữ của mẫu ZNS đang thiếu mã sẵn → Lưu bật, vẫn nhắc cảnh báo; xoá mã đang có thì khoá', async () => {
    const api = stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const row = openRow(container, 'ORDER_CONFIRMED');
    const save = byText(row, 'button', 'Lưu') as HTMLButtonElement;
    typeInto(row.querySelector('textarea[name="bodyTemplate"]'), 'Đơn {{order_code}} đã xác nhận rồi.');
    expect(save.disabled).toBe(false);
    expect(row.textContent).toContain('Kênh Zalo cần mã mẫu');
    click(save);
    await flush();
    const [call] = api.patches();
    expect(JSON.parse(String(call!.init!.body))).toMatchObject({ channel: 'ZNS', zaloTemplateId: null, bodyTemplate: 'Đơn {{order_code}} đã xác nhận rồi.' });

    const shipped = openRow(container, 'ORDER_SHIPPED');
    const shippedSave = byText(shipped, 'button', 'Lưu') as HTMLButtonElement;
    typeInto(shipped.querySelector('textarea[name="bodyTemplate"]'), 'Đơn {{order_code}} đã giao vận rồi.');
    expect(shippedSave.disabled).toBe(false);
    typeInto(shipped.querySelector('input[name="zaloTemplateId"]'), '');
    expect(shippedSave.disabled).toBe(true);
    expect(shipped.textContent).toContain('Kênh Zalo cần mã mẫu');
  });

  it('mẫu ZNS có lượt lỗi: admin thấy số lượt và mã + lý do Zalo trả về của lần gần nhất', async () => {
    const failing = {
      id: 'nt-ship',
      code: 'ORDER_SHIPPING',
      channel: 'ZNS',
      zaloTemplateId: '231570',
      bodyTemplate: 'Đơn đang giao.',
      delivery: 'ZNS',
      sent30d: { INAPP: 10, ZNS: 4 },
      znsFailed30d: 3,
      znsLastError: { text: 'ZNS lỗi -118: user not exist', at: '2026-10-01T03:04:59.000Z' },
    };
    const m = mockFetch({ '/admin/notification-templates': { body: [failing, ...TEMPLATES] } });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    // Dòng đang gập cũng phải thấy có lỗi, không phải mở từng mẫu mới biết.
    expect(container.querySelector('[data-template="ORDER_SHIPPING"]')!.textContent).toContain('3 lượt gửi Zalo lỗi');
    const row = openRow(container, 'ORDER_SHIPPING');
    expect(row.querySelector('[data-zns-failure]')?.textContent).toContain('3 lượt gửi Zalo lỗi trong 30 ngày');
    expect(row.textContent).toContain('ZNS lỗi -118: user not exist');
    expect(openRow(container, 'ORDER_CONFIRMED').querySelector('[data-zns-failure]')).toBeNull();
  });

  it('NTF-01: nhắc hạ hạng ZNS bằng khoá cấu hình riêng → thẻ nói rõ mã lấy từ khoá nào, mẫu khác không có dòng đó', async () => {
    const tier = {
      id: 'nt-tier',
      code: 'TIER_DROP_NOTICE',
      channel: 'INAPP',
      zaloTemplateId: null,
      bodyTemplate: 'Hạng sắp hết hạn.',
      delivery: 'ZNS',
      sent30d: { INAPP: 0, ZNS: 0 },
      znsConfigKey: 'loyalty.tier_drop_zns_template_id',
    };
    const m = mockFetch({ '/admin/notification-templates': { body: [tier, ...TEMPLATES] } });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    expect(openRow(container, 'TIER_DROP_NOTICE').textContent).toContain('loyalty.tier_drop_zns_template_id');
    expect(openRow(container, 'ORDER_CONFIRMED').textContent).not.toContain('loyalty.tier_drop_zns_template_id');
  });

  it('nhân viên Marketing: chỉ thấy mẫu khuyến mãi, sửa nội dung được, không đổi kênh / mã mẫu ZNS', async () => {
    const promo = {
      id: 'nt-flash',
      code: 'FLASH_STARTING',
      channel: 'INAPP',
      zaloTemplateId: null,
      bodyTemplate: 'Flash sale sắp mở',
      delivery: 'INAPP',
      sent30d: { INAPP: 5, ZNS: 0 },
      staffEditable: true,
    };
    const m = mockFetch({
      '/admin/notification-templates/': { body: { code: 'FLASH_STARTING' } },
      '/admin/notification-templates': { body: [...TEMPLATES.map((t) => ({ ...t, staffEditable: false })), promo] },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<NotificationTemplatesTab canEditAll={false} />);
    await flush();
    expect(container.querySelector('[data-template="ORDER_CONFIRMED"]')).toBeNull();
    expect(container.textContent).toContain('Mẫu đơn hàng, tiền, đối tác chỉ quản trị viên sửa');
    const row = openRow(container, 'FLASH_STARTING');
    expect(row.querySelector<HTMLSelectElement>('select[name="channel"]')!.disabled).toBe(true);
    expect(row.querySelector<HTMLInputElement>('input[name="zaloTemplateId"]')!.disabled).toBe(true);
    typeInto(row.querySelector('textarea[name="bodyTemplate"]'), 'Flash sale 20h tối nay');
    click(byText(row, 'button', 'Lưu'));
    await flush();
    const patch = m.calls.find((c) => c.init?.method === 'PATCH')!;
    expect(patch.url).toContain('/admin/notification-templates/FLASH_STARTING');
    expect(JSON.parse(String(patch.init!.body))).toMatchObject({ bodyTemplate: 'Flash sale 20h tối nay', channel: 'INAPP' });
  });

  // D7-24: đường dẫn trong repo không mở được với nhân viên vận hành.
  it('D7-24: hướng dẫn đăng ký ZNS bằng chữ, không dẫn tới đường dẫn docs/ trong repo', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    click(byText(container, 'button', 'Đăng ký mẫu Zalo'));
    const text = container.textContent ?? '';
    expect(text).toContain('Đăng ký mẫu tin trên Zalo');
    expect(text).not.toMatch(/docs\/|GO-LIVE-KEYS|\.md/);
  });

  it('liệt kê biến dùng được đúng theo mẫu, không còn gợi ý {{order_code}} cho mẫu mã giảm giá', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const welcome = openRow(container, 'WELCOME_VOUCHER');
    const chips = [...welcome.querySelectorAll('[data-variables] button')].map((b) => b.textContent);
    expect(chips).toEqual(['mã {{code}}', 'giá trị mã {{value}}']);
    expect(welcome.textContent).not.toContain('{{order_code}}');
    expect(container.textContent).not.toContain('biến dạng');
    expect(openRow(container, 'GAME_STREAK_REMINDER').querySelector('[data-variables]')).toBeNull();
  });

  it('bấm biến thì thêm vào cuối nội dung; gõ biến không thuộc mẫu thì báo lỗi và khoá nút Lưu', async () => {
    const api = stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    const row = openRow(container, 'WELCOME_VOUCHER');
    click(byText(row, 'button', /giá trị mã/));
    expect((row.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Tặng mã {{code}} giảm {{value}}đ{{value}}');
    typeInto(row.querySelector('textarea'), 'Tặng mã {{order_code}}');
    const save = byText(row, 'button', 'Lưu') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(row.querySelector('[role=alert]')?.textContent).toContain('{{order_code}}');
    expect(row.querySelector('[role=alert]')?.textContent).toContain('{{code}}, {{value}}');
    typeInto(row.querySelector('textarea'), 'Tặng mã {{code}}');
    expect(save.disabled).toBe(false);
    click(save);
    await flush();
    expect(JSON.parse(String(api.patches()[0]!.init!.body)).bodyTemplate).toBe('Tặng mã {{code}}');
  });
});

describe('NotificationTemplatesTab: tab Xem trước', () => {
  const REMINDERS = '/admin/notifications/reminder-previews';
  const REMINDER = { key: 'cart', name: 'Nhắc giỏ bỏ quên', flags: [], on: false, channel: 'Trong app', conditions: [], sampleText: 'Bạn còn 1 món trong giỏ', sampleNote: null };
  const setup = async (canEditAll: boolean) => {
    const m = mockFetch({
      '/admin/notification-templates/preview': { body: { items: [], summary: { total: 0, withProblems: 0 } } },
      '/admin/notification-templates': { body: TEMPLATES },
      [`${REMINDERS}/cart`]: { status: 500, body: {} },
      [REMINDERS]: { body: [REMINDER] },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<NotificationTemplatesTab canEditAll={canEditAll} />);
    await flush(8);
    const asked = (path: string) => m.calls.some((c) => c.url.includes(path));
    const tab = (label: string) => byText(container.querySelector('[role="group"][aria-label="Mục mẫu thông báo"]')!, 'button', label)!;
    return { container, asked, tab };
  };

  it('quản trị viên: mở mặc định là Mẫu tin, chưa đếm khách; bấm Xem trước mới tải tin nhắc và ghi #xem-truoc; quay lại thì bỏ dấu #', async () => {
    window.history.replaceState(null, '', '/admin?tab=notificationTemplates');
    const { container, asked, tab } = await setup(true);
    expect(tab('Mẫu tin').getAttribute('aria-pressed')).toBe('true');
    expect(asked(REMINDERS)).toBe(false);
    typeInto(openRow(container, 'WELCOME_VOUCHER').querySelector('textarea'), 'Đang viết dở');

    click(tab('Xem trước'));
    await flush(8);
    expect(window.location.search + window.location.hash).toBe('?tab=notificationTemplates#xem-truoc');
    expect(container.querySelector('section[aria-label="Nhắc giỏ bỏ quên"]')).not.toBeNull();
    expect(byText(container, 'button', 'Xem trước & kiểm tra mọi tin gửi khách')).not.toBeNull();

    click(tab('Mẫu tin'));
    await flush();
    expect(window.location.search + window.location.hash).toBe('?tab=notificationTemplates');
    expect(container.querySelector<HTMLTextAreaElement>('[data-template="WELCOME_VOUCHER"] textarea')!.value).toBe('Đang viết dở');
  });

  it('mở bằng link #xem-truoc: vào thẳng tab Xem trước', async () => {
    window.history.replaceState(null, '', '/admin?tab=notificationTemplates#xem-truoc');
    const { container, tab } = await setup(true);
    expect(tab('Xem trước').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('section[aria-label="Nhắc giỏ bỏ quên"]')).not.toBeNull();
  });

  it('nhân viên Marketing: tab Xem trước mở sẵn phần kiểm tra tin, không gọi API đếm khách chỉ dành cho quản trị viên', async () => {
    window.history.replaceState(null, '', '/admin?tab=notificationTemplates#xem-truoc');
    const { container, asked } = await setup(false);
    expect(asked('/admin/notification-templates/preview')).toBe(true);
    expect(asked(REMINDERS)).toBe(false);
    expect(container.querySelector('section[aria-label="Nhắc giỏ bỏ quên"]')).toBeNull();
  });
});

describe('NotificationTemplatesTab: ô lọc kênh gửi + bản xin duyệt mẫu Zalo', () => {
  afterEach(() => {
    Reflect.deleteProperty(window.navigator, 'clipboard');
  });

  const shown = (root: ParentNode) => Array.from(root.querySelectorAll('[data-template]:not([hidden])')).map((e) => e.getAttribute('data-template'));
  const filterBox = (root: ParentNode) => root.querySelector<HTMLSelectElement>('select[aria-label="Lọc theo kênh gửi"]')!;
  const openRegister = (root: ParentNode) => click(byText(root, 'button', 'Đăng ký mẫu Zalo'));

  it('bản tóm tắt: chỉ mẫu chưa gửi được ZNS, lượt gửi 30 ngày nhiều trước, {{x}} đổi thành <x>, tham số kèm nghĩa', () => {
    expect(znsSubmissionSummary(TEMPLATES as never)).toBe(
      [
        'Mẫu ZNS cần đăng ký: 3 mẫu, lượt gửi 30 ngày nhiều trước.',
        '1. Mẫu chưa đặt tên, mã GAME_STREAK_REMINDER (120 lượt / 30 ngày)\nNội dung: Giữ lửa chuỗi điểm danh nhé!\nTham số: không có',
        '2. Đã nhận đơn, mã ORDER_CONFIRMED (40 lượt / 30 ngày)\nNội dung: Đơn <order_code> đã được xác nhận.\nTham số: <order_code> (mã đơn hàng)',
        '3. Chào bạn mới, tặng mã giảm giá, mã WELCOME_VOUCHER (5 lượt / 30 ngày)\nNội dung: Tặng mã <code> giảm <value>đ\nTham số: <code> (mã), <value> (giá trị mã)',
      ].join('\n\n'),
    );
    expect(znsSubmissionSummary(filterTemplates(TEMPLATES as never, 'ZNS'))).toBe('');
    expect(filterTemplates(TEMPLATES as never, 'INAPP').map((t) => t.code)).toEqual(['GAME_STREAK_REMINDER', 'WELCOME_VOUCHER']);
  });

  it('ô lọc kèm số đếm; chọn mục nào chỉ còn mẫu của mục đó; mục không còn mẫu cần xin thì nút chép khoá', async () => {
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    openRegister(container);
    expect(Array.from(filterBox(container).options).map((o) => o.textContent)).toEqual(['Tất cả (4)', 'Thiếu mã mẫu Zalo (1)', 'Đang gửi Zalo (1)', 'Chỉ trong app (2)']);
    expect(filterBox(container).value).toBe('all');
    expect(shown(container)).toHaveLength(4);

    selectValue(filterBox(container), 'ZNS_MISSING_TEMPLATE_ID');
    await flush();
    expect(shown(container)).toEqual(['ORDER_CONFIRMED']);
    expect((byText(container, 'button', 'Chép bản xin duyệt') as HTMLButtonElement).textContent).toContain('(1 mẫu)');

    selectValue(filterBox(container), 'ZNS');
    await flush();
    expect(shown(container)).toEqual(['ORDER_SHIPPED']);
    expect((byText(container, 'button', 'Chép bản xin duyệt') as HTMLButtonElement).disabled).toBe(true);

    selectValue(filterBox(container), 'INAPP');
    await flush();
    expect(shown(container)).toEqual(expect.arrayContaining(['GAME_STREAK_REMINDER', 'WELCOME_VOUCHER']));
    expect(shown(container)).toHaveLength(2);
  });

  it('chép 1 chạm: ghi đúng bản tóm tắt của mục đang lọc vào clipboard và báo đã chép', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    stub();
    const { container } = mount(<NotificationTemplatesTab />);
    await flush();
    openRegister(container);
    selectValue(filterBox(container), 'ZNS_MISSING_TEMPLATE_ID');
    await flush();
    click(byText(container, 'button', 'Chép bản xin duyệt'));
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]![0] as string;
    expect(copied).toBe(znsSubmissionSummary(filterTemplates(TEMPLATES as never, 'ZNS_MISSING_TEMPLATE_ID')));
    expect(copied).toContain('ORDER_CONFIRMED');
    expect(copied).not.toContain('GAME_STREAK_REMINDER');
    expect(byText(container, '[role="status"]', 'Đã chép 1 mẫu, dán vào đơn đăng ký trên Zalo.')).not.toBeNull();
  });

  it('cảnh báo lệch cờ: hiện khi mẫu CART_ABANDONED thiếu {{urgency}} và cờ bật; mẫu không bị sửa', async () => {
    const cart = { ...TEMPLATES[2], id: 'nt-cart', code: 'CART_ABANDONED', bodyTemplate: 'Giỏ còn món. Hoàn tất đơn ngay trước khi hết hàng nhé.', variables: null };
    const m = mockFetch({
      '/admin/notification-templates': { body: [cart, ...TEMPLATES] },
      '/admin/config': { body: [{ key: 'remarketing.cart_abandon_low_stock_wording_enabled', value: true, description: null, category: 'remarketing' }] },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const r = mount(<NotificationTemplatesTab />);
    await flush();
    const box = r.container.querySelector('[data-template-warnings]');
    expect(box?.textContent).toContain('Giỏ hàng bỏ quên');
    expect(box?.textContent).not.toContain('CART_ABANDONED');
    expect(box?.textContent).toContain('{{urgency}}');
    expect(m.calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
  });

  it('không đọc được cấu hình (lỗi quyền): không cảnh báo, danh sách mẫu vẫn hiện', async () => {
    const m = mockFetch({ '/admin/notification-templates': { body: TEMPLATES }, '/admin/config': { status: 403, body: { message: 'x' } } });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const r = mount(<NotificationTemplatesTab />);
    await flush();
    expect(r.container.querySelector('[data-template-warnings]')).toBeNull();
    expect(r.container.querySelector('[data-template="ORDER_CONFIRMED"]')).not.toBeNull();
  });
});
