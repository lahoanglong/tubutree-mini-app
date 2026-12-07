import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AdminListQuery, AdminReplyDto, AdminSettingsDto } from './dto/admin.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { SupportChatController } from './support-chat.controller';

const errs = (cls: new () => object, o: object) => validateSync(plainToInstance(cls, o));
const ok = (cls: new () => object, o: object) => expect(errs(cls, o)).toHaveLength(0);
const bad = (cls: new () => object, o: object) => expect(errs(cls, o).length).toBeGreaterThan(0);

describe('SendMessageDto: độ dài và ký tự', () => {
  const body = { body: 'x' };
  it.each([[7, false], [8, true], [64, true], [65, false]])('clientMsgId dài %i ký tự: hợp lệ = %s', (n, valid) => {
    (valid ? ok : bad)(SendMessageDto, { ...body, clientMsgId: 'a'.repeat(n) });
  });
  it.each(['abcd efgh', 'abcdefgh.1', 'abcdefgh/1', 'abcdefgh😀', 'abcdéfgh1', 'abcdefgh\n'])('clientMsgId %j chứa ký tự ngoài chữ, số, - _: từ chối', (id) => {
    bad(SendMessageDto, { ...body, clientMsgId: id });
  });
  it('clientMsgId nhận chữ hoa, chữ thường, số, gạch ngang, gạch dưới', () => {
    ok(SendMessageDto, { ...body, clientMsgId: 'Ab09-_Zz' });
  });

  it('body cắt khoảng trắng và ký tự vô hình hai đầu rồi mới đo 1.000: khoảng trắng thừa không làm tin dài bị từ chối', () => {
    const dto = plainToInstance(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: `  \u200b${'a'.repeat(1000)}\u00a0 ` });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.body).toBe('a'.repeat(1000));
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: ` ${'a'.repeat(1001)} ` });
  });
  it('body không phải chuỗi bị từ chối (số, mảng, object)', () => {
    for (const body of [5, ['a'], { a: 1 }]) bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', body });
  });
  it('context.orderCode cắt khoảng trắng hai đầu rồi mới đo 40', () => {
    const dto = plainToInstance(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: 'x', context: { orderCode: ` ${'a'.repeat(40)} ` } });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.context?.orderCode).toBe('a'.repeat(40));
  });
  it('imageUrl: tối đa 1.000 ký tự, không có user:pass, host giả mạo, http, chuỗi rỗng', () => {
    const base = 'https://res.cloudinary.com/demo/image/upload/';
    ok(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: base + 'a'.repeat(1000 - base.length) });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: base + 'a'.repeat(1001 - base.length) });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: 'https://user:pw@res.cloudinary.com/a.jpg' });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: 'https://res.cloudinary.com.evil.example/a.jpg' });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: 'http://res.cloudinary.com/a.jpg' });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', imageUrl: '' });
  });
  it('source chỉ nhận MINIAPP hoặc WEB, chữ thường bị từ chối', () => {
    ok(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: 'x', source: 'MINIAPP' });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: 'x', source: 'web' });
    bad(SendMessageDto, { clientMsgId: 'abcdefgh-1', body: 'x', source: 'ADMIN' });
  });
});

describe('AdminReplyDto: kiểu dữ liệu', () => {
  it('body không phải chuỗi, rỗng, hoặc thiếu: từ chối', () => {
    for (const body of [5, ['a'], null, undefined, '']) bad(AdminReplyDto, { body });
    bad(AdminReplyDto, {});
  });
  it('body ký tự vô hình hai đầu coi như rỗng', () => {
    bad(AdminReplyDto, { body: '​​' });
  });
});

describe('AdminSettingsDto', () => {
  it('bỏ trống cả hai là hợp lệ (chỉ sửa trường gửi lên)', () => {
    ok(AdminSettingsDto, {});
  });
  it('enabled chỉ nhận boolean: null, chuỗi, số bị từ chối (null không lọt như "bỏ qua")', () => {
    ok(AdminSettingsDto, { enabled: true });
    ok(AdminSettingsDto, { enabled: false });
    for (const enabled of [null, 'true', 1, 0]) bad(AdminSettingsDto, { enabled });
  });
  it.each([[0, true], [1, true], [64, true], [65, false]])('groupId dài %i ký tự: hợp lệ = %s (rỗng là bỏ chọn nhóm)', (n, valid) => {
    (valid ? ok : bad)(AdminSettingsDto, { groupId: '1'.repeat(n) });
  });
  it('groupId có khoảng trắng, tab, xuống dòng ở đâu cũng bị từ chối (gửi nguyên cho cầu nối nên sẽ sai nhóm)', () => {
    for (const groupId of [' 123', '123 ', '12 3', '12\t3', '12\n3']) bad(AdminSettingsDto, { groupId });
  });
  it('groupId null hoặc không phải chuỗi bị từ chối', () => {
    for (const groupId of [null, 123, ['1']]) bad(AdminSettingsDto, { groupId });
  });
});

describe('AdminListQuery (ô tìm, bộ lọc, con trỏ)', () => {
  it('rỗng hợp lệ', () => {
    ok(AdminListQuery, {});
  });
  it.each([[64, true], [65, false]])('q dài %i ký tự: hợp lệ = %s', (n, valid) => {
    (valid ? ok : bad)(AdminListQuery, { q: 'a'.repeat(n) });
  });
  it('q cắt khoảng trắng hai đầu trước khi đo, và nhận ô tìm bắt đầu bằng #', () => {
    const dto = plainToInstance(AdminListQuery, { q: `  #K7Q2  ` });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.q).toBe('#K7Q2');
    ok(AdminListQuery, { q: ` ${'a'.repeat(64)} ` });
  });
  it('filter chỉ nhận unforwarded', () => {
    ok(AdminListQuery, { filter: 'unforwarded' });
    for (const filter of ['all', 'UNFORWARDED', '', 'blocked']) bad(AdminListQuery, { filter });
  });
  it.each([[64, true], [65, false]])('cursor dài %i ký tự: hợp lệ = %s', (n, valid) => {
    (valid ? ok : bad)(AdminListQuery, { cursor: 'c'.repeat(n) });
  });
  it('q hoặc cursor lặp trên URL (mảng) bị từ chối', () => {
    bad(AdminListQuery, { q: ['a', 'b'] });
    bad(AdminListQuery, { cursor: ['a', 'b'] });
  });
});

describe('SupportChatController', () => {
  // PageQuery không export: lấy lớp từ metadata kiểu tham số của route.
  const PageQuery = (Reflect.getMetadata('design:paramtypes', SupportChatController.prototype, 'page') as (new () => object)[])[1]!;

  it('con trỏ after/before: tối đa 64 ký tự, phải là chuỗi', () => {
    expect(PageQuery.name).toBe('PageQuery');
    ok(PageQuery, {});
    ok(PageQuery, { after: 'a'.repeat(64), before: 'b'.repeat(64) });
    bad(PageQuery, { after: 'a'.repeat(65) });
    bad(PageQuery, { before: 'b'.repeat(65) });
    bad(PageQuery, { after: ['a', 'b'] });
    bad(PageQuery, { before: 5 });
  });

  it('gửi tin bị giới hạn 10 tin mỗi phút mỗi khách', () => {
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', SupportChatController.prototype.send)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', SupportChatController.prototype.send)).toBe(60_000);
  });

  describe('mọi route dùng id người dùng lấy từ phiên đăng nhập, không lấy từ thân hay query', () => {
    const chat = {
      getThread: jest.fn().mockResolvedValue('thread'),
      page: jest.fn().mockResolvedValue('page'),
      send: jest.fn().mockResolvedValue('sent'),
      markRead: jest.fn().mockResolvedValue({ ok: true }),
      unreadCount: jest.fn().mockResolvedValue(3),
    };
    const ctl = new SupportChatController(chat as never);
    beforeEach(() => Object.values(chat).forEach((f) => f.mockClear()));

    it('thread, page, read, summary truyền đúng id phiên', async () => {
      await ctl.thread('u1');
      expect(chat.getThread).toHaveBeenCalledWith('u1');
      await ctl.page('u1', { after: 'm1' } as never);
      expect(chat.page).toHaveBeenCalledWith('u1', { after: 'm1' });
      await ctl.read('u1', { ids: ['m1'], upToId: 'm2', userId: 'nạn-nhân' } as never);
      expect(chat.markRead).toHaveBeenCalledWith('u1', { ids: ['m1'], upToId: 'm2' });
      expect(await ctl.summary('u1')).toEqual({ unreadCount: 3 });
      expect(chat.unreadCount).toHaveBeenCalledWith('u1');
    });

    it('read không có thân (Mini App bản cũ): vẫn gọi markRead với id phiên', async () => {
      await ctl.read('u1', undefined);
      expect(chat.markRead).toHaveBeenCalledWith('u1', { ids: undefined, upToId: undefined });
    });

    it('send: nguồn tách khỏi nội dung, mặc định MINIAPP; không gửi trường lạ thành định danh', async () => {
      await ctl.send('u1', { clientMsgId: 'abcdefgh-1', body: 'a', source: 'WEB' });
      expect(chat.send).toHaveBeenLastCalledWith('u1', { clientMsgId: 'abcdefgh-1', body: 'a' }, 'WEB');
      await ctl.send('u1', { clientMsgId: 'abcdefgh-2', body: 'b' });
      expect(chat.send).toHaveBeenLastCalledWith('u1', { clientMsgId: 'abcdefgh-2', body: 'b' }, 'MINIAPP');
    });
  });
});
