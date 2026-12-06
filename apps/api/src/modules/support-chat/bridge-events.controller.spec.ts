import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { BridgeEventsController } from './bridge-events.controller';

function make(secret: string, result: any = { status: 200, body: { ok: true } }) {
  const service: any = { handle: jest.fn().mockResolvedValue(result) };
  const config: any = { get: jest.fn().mockReturnValue(secret) };
  return { ctl: new BridgeEventsController(service, config), service };
}
const ev: any = { type: 'undo', groupId: 'g', msgId: 'm' };

describe('BridgeEventsController', () => {
  it.each([[undefined], [''], ['Bearer sai'], ['Bearer s3cret-x'], ['s3cret']])('Bearer sai (%p) thì 401', async (h) => {
    const { ctl, service } = make('s3cret');
    await expect(ctl.events(ev, h)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(service.handle).not.toHaveBeenCalled();
  });

  it('secret trống: 401 kể cả khi gửi Bearer rỗng, ở mọi môi trường', async () => {
    const { ctl } = make('');
    for (const h of [undefined, 'Bearer ', 'Bearer']) await expect(ctl.events(ev, h)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('Bearer phải đứng ĐẦU header: "x Bearer s3cret" hay "Basic Bearer s3cret" bị từ chối', async () => {
    const { ctl, service } = make('s3cret');
    for (const h of ['x Bearer s3cret', 'Basic Bearer s3cret', ' Bearer s3cret']) await expect(ctl.events(ev, h)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(service.handle).not.toHaveBeenCalled();
  });

  it('secret trống: Bearer có khoảng trắng hay chuỗi bất kỳ cũng không qua (không có chế độ mở)', async () => {
    const { ctl, service } = make('');
    for (const h of ['Bearer  ', 'Bearer x', 'Bearer ']) await expect(ctl.events(ev, h)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(service.handle).not.toHaveBeenCalled();
  });

  it('Bearer đúng thì chuyển cho service', async () => {
    const { ctl, service } = make('s3cret');
    expect(await ctl.events(ev, 'Bearer s3cret')).toEqual({ ok: true });
    expect(service.handle).toHaveBeenCalledWith(ev);
  });

  it('503 của service thành ServiceUnavailableException({retry:true})', async () => {
    const { ctl } = make('s3cret', { status: 503, body: { retry: true } });
    const err = await ctl.events(ev, 'Bearer s3cret').catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ retry: true });
  });

  const msg = { type: 'message', groupId: 'g', msgId: 'm1', cliMsgId: 'c1', uidFrom: 'u', dName: 'A', isSelf: false, ts: 1, text: 'hi', imageUrl: null, quote: null };
  it('body hợp lệ đủ ba loại sự kiện thì chuyển cho service', async () => {
    const { ctl, service } = make('s3cret');
    const state = { type: 'state', state: 'CONNECTED', since: '2026-12-06T00:00:00Z', lastError: null, zaloUid: null, displayName: null };
    const quoted = { ...msg, quote: { globalMsgId: 'g1', cliMsgId: 'c0', text: 'câu gốc' }, unsupportedType: 'sticker' };
    for (const e of [msg, ev, state, quoted, { ...msg, ts: null }]) await ctl.events(e as any, 'Bearer s3cret');
    expect(service.handle).toHaveBeenCalledTimes(5);
  });

  it.each([
    ['msgId là số', { ...msg, msgId: 123 }],
    ['thiếu groupId', { ...msg, groupId: undefined }],
    ['type lạ', { type: 'boom' }],
    ['không phải object', 'x'],
    ['mảng', []],
    ['isSelf sai kiểu', { ...msg, isSelf: 'yes' }],
    ['ts không phải số', { ...msg, ts: 'now' }],
    ['since không phải ngày', { type: 'state', state: 'CONNECTED', since: 'abc', lastError: null, zaloUid: null, displayName: null }],
    ['state lạ', { type: 'state', state: 'UNREACHABLE', since: 's', lastError: null, zaloUid: null, displayName: null }],
  ])('Bearer đúng nhưng body sai (%s) thì 400, service không bị gọi', async (_n, body) => {
    const { ctl, service } = make('s3cret');
    await expect(ctl.events(body as any, 'Bearer s3cret')).rejects.toBeInstanceOf(BadRequestException);
    expect(service.handle).not.toHaveBeenCalled();
  });

  it('Bearer sai vẫn 401 trước khi kiểm body', async () => {
    const { ctl } = make('s3cret');
    await expect(ctl.events({ type: 'boom' } as any, 'Bearer sai')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  describe('trường tuỳ chọn thiếu (undefined) coi như null, không 400', () => {
    const base = { type: 'message', groupId: 'g', msgId: 'm1', cliMsgId: 'c1', uidFrom: 'u', dName: 'A', isSelf: false, ts: 1 };
    it('message cầu nối cũ: không có text/imageUrl/quote', async () => {
      const { ctl, service } = make('s3cret');
      await ctl.events({ ...base } as any, 'Bearer s3cret');
      expect(service.handle).toHaveBeenCalledWith(expect.objectContaining({ text: null, imageUrl: null, quote: null }));
    });
    it('quote không có text (bản types đầu tiên)', async () => {
      const { ctl, service } = make('s3cret');
      await ctl.events({ ...base, text: 'x', quote: { globalMsgId: 'g1', cliMsgId: 'c0' } } as any, 'Bearer s3cret');
      expect(service.handle).toHaveBeenCalledWith(expect.objectContaining({ quote: { globalMsgId: 'g1', cliMsgId: 'c0', text: null } }));
    });
    it('state không có lastError/zaloUid/displayName', async () => {
      const { ctl, service } = make('s3cret');
      await ctl.events({ type: 'state', state: 'NEED_QR', since: '2026-12-06T00:00:00.000Z' } as any, 'Bearer s3cret');
      expect(service.handle).toHaveBeenCalledWith(expect.objectContaining({ lastError: null, zaloUid: null, displayName: null }));
    });
    it('trường bắt buộc vẫn 400 kể cả khi tuỳ chọn thiếu hết', async () => {
      const { ctl, service } = make('s3cret');
      await expect(ctl.events({ ...base, msgId: 7 } as any, 'Bearer s3cret')).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctl.events({ ...base, text: 5 } as any, 'Bearer s3cret')).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctl.events({ ...base, quote: { globalMsgId: 1, cliMsgId: 'c' } } as any, 'Bearer s3cret')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.handle).not.toHaveBeenCalled();
    });
  });
});
