import { BadRequestException } from '@nestjs/common';
import { parseBridgeEvent } from './parse-bridge-event';

const msg = (o: Record<string, unknown> = {}) => ({
  type: 'message', groupId: 'g1', msgId: 'm1', cliMsgId: 'c1', uidFrom: 'u1', dName: 'Tên', isSelf: false, ts: 1_700_000_000_000, text: 'xin chào', ...o,
});
const state = (o: Record<string, unknown> = {}) => ({ type: 'state', state: 'CONNECTED', since: '2026-12-06T10:00:00.000Z', ...o });
const reject = (raw: unknown) => {
  try { parseBridgeEvent(raw); } catch (e) { expect(e).toBeInstanceOf(BadRequestException); return (e as BadRequestException).message; }
  throw new Error('phải bị từ chối');
};

describe('parseBridgeEvent: thân và kiểu sự kiện', () => {
  it.each([[null], [undefined], ['chuỗi'], [42], [[]], [true]])('thân %p không phải object: 400', (raw) => {
    expect(reject(raw)).toContain('thân phải là object');
  });
  it.each([[{}], [{ type: 'khac' }], [{ type: 'MESSAGE' }], [{ type: 5 }]])('kiểu lạ %p: 400, không đi tiếp', (raw) => {
    expect(reject(raw)).toContain('type lạ');
  });
});

describe('parseBridgeEvent: undo', () => {
  it('đủ groupId và msgId: nhận nguyên văn', () => {
    const e = { type: 'undo', groupId: 'g', msgId: 'm' };
    expect(parseBridgeEvent(e)).toEqual(e);
  });
  it.each([[{ type: 'undo', groupId: 'g' }], [{ type: 'undo', msgId: 'm' }], [{ type: 'undo', groupId: 1, msgId: 'm' }], [{ type: 'undo', groupId: 'g', msgId: 2 }]])('thiếu hoặc sai kiểu %p: 400', (raw) => {
    expect(reject(raw)).toContain('undo thiếu');
  });
});

describe('parseBridgeEvent: state', () => {
  it.each(['CONNECTED', 'CONNECTING', 'NEED_QR', 'KICKED', 'ERROR'])('trạng thái %s hợp lệ', (s) => {
    expect(parseBridgeEvent(state({ state: s }))).toMatchObject({ type: 'state', state: s });
  });
  it.each([['connected'], ['OFFLINE'], [''], [1]])('trạng thái lạ %p: 400', (s) => {
    expect(reject(state({ state: s }))).toContain('state lạ');
  });
  it.each([[undefined], ['không phải ngày'], [123], [null]])('since %p: 400', (since) => {
    expect(reject(state({ since }))).toContain('since phải là ngày');
  });
  it('trường tuỳ chọn thiếu hoặc null: chuẩn hoá về null (cầu nối cũ không bị bỏ tin)', () => {
    expect(parseBridgeEvent(state())).toMatchObject({ lastError: null, zaloUid: null, displayName: null });
    expect(parseBridgeEvent(state({ lastError: null, zaloUid: null }))).toMatchObject({ lastError: null, zaloUid: null });
  });
  it('trường tuỳ chọn có giá trị chuỗi: giữ nguyên', () => {
    expect(parseBridgeEvent(state({ lastError: 'lỗi', zaloUid: 'z1', displayName: 'Tubu' }))).toMatchObject({ lastError: 'lỗi', zaloUid: 'z1', displayName: 'Tubu' });
  });
  it.each([['lastError'], ['zaloUid'], ['displayName']])('%s sai kiểu (số): 400', (k) => {
    expect(reject(state({ [k]: 5 }))).toContain('state sai kiểu trường');
  });
});

describe('parseBridgeEvent: message', () => {
  it('tin hợp lệ: giữ trường, quote mặc định null, text/imageUrl thiếu thành null', () => {
    const out = parseBridgeEvent(msg({ text: undefined })) as unknown as Record<string, unknown>;
    expect(out).toMatchObject({ type: 'message', msgId: 'm1', text: null, imageUrl: null, quote: null });
  });
  it.each([['groupId'], ['msgId'], ['cliMsgId'], ['uidFrom'], ['dName']])('%s thiếu hoặc không phải chuỗi: 400', (k) => {
    expect(reject(msg({ [k]: undefined }))).toContain('sai kiểu trường chữ');
    expect(reject(msg({ [k]: 7 }))).toContain('sai kiểu trường chữ');
  });
  it('isSelf phải là boolean (chuỗi "false" không được)', () => {
    expect(reject(msg({ isSelf: 'false' }))).toContain('isSelf phải là boolean');
    expect(reject(msg({ isSelf: undefined }))).toContain('isSelf phải là boolean');
    expect(parseBridgeEvent(msg({ isSelf: true }))).toMatchObject({ isSelf: true });
  });
  it('ts: số hoặc null được nhận (NaN thành null qua JSON không làm mất tin trả lời); chuỗi/thiếu bị từ chối', () => {
    expect(parseBridgeEvent(msg({ ts: null }))).toMatchObject({ ts: null });
    expect(parseBridgeEvent(msg({ ts: 0 }))).toMatchObject({ ts: 0 });
    expect(reject(msg({ ts: '123' }))).toContain('ts phải là số');
    expect(reject(msg({ ts: undefined }))).toContain('ts phải là số');
  });
  it('text và imageUrl sai kiểu: 400', () => {
    expect(reject(msg({ text: 5 }))).toContain('text/imageUrl sai kiểu');
    expect(reject(msg({ imageUrl: {} }))).toContain('text/imageUrl sai kiểu');
  });
  it('unsupportedType: thiếu/null/chuỗi được, số bị từ chối', () => {
    expect(() => parseBridgeEvent(msg({ unsupportedType: null }))).not.toThrow();
    expect(() => parseBridgeEvent(msg({ unsupportedType: 'sticker' }))).not.toThrow();
    expect(reject(msg({ unsupportedType: 5 }))).toContain('unsupportedType sai kiểu');
  });
  it('quote đủ: chuẩn hoá, text thiếu thành null', () => {
    const out = parseBridgeEvent(msg({ quote: { globalMsgId: 'G', cliMsgId: 'C' } })) as unknown as { quote: unknown };
    expect(out.quote).toEqual({ globalMsgId: 'G', cliMsgId: 'C', text: null });
    const withText = parseBridgeEvent(msg({ quote: { globalMsgId: 'G', cliMsgId: 'C', text: 'trích' } })) as unknown as { quote: unknown };
    expect(withText.quote).toEqual({ globalMsgId: 'G', cliMsgId: 'C', text: 'trích' });
  });
  it('quote null hoặc thiếu: null; quote sai kiểu hoặc thiếu mã: 400', () => {
    expect((parseBridgeEvent(msg({ quote: null })) as unknown as { quote: unknown }).quote).toBeNull();
    expect(reject(msg({ quote: 'x' }))).toContain('quote sai kiểu');
    expect(reject(msg({ quote: [] }))).toContain('quote sai kiểu');
    // Mảng mang đủ hai trường như một object: vẫn là mảng, không phải quote.
    const arr = Object.assign([], { globalMsgId: 'G', cliMsgId: 'C' });
    expect(reject(msg({ quote: arr }))).toContain('quote sai kiểu');
    expect(reject(msg({ quote: { globalMsgId: 'G' } }))).toContain('quote sai kiểu');
    expect(reject(msg({ quote: { cliMsgId: 'C' } }))).toContain('quote sai kiểu');
    expect(reject(msg({ quote: { globalMsgId: 'G', cliMsgId: 'C', text: 5 } }))).toContain('quote.text sai kiểu');
  });
});
