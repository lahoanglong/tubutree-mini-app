import { HttpException } from '@nestjs/common';
import { SHORT_LINK_CLIENT_HEADER, ShortLinksController, shortLinkClientKey } from './short-links.controller';

const req = (headers: Record<string, string>, ip = '10.0.0.9') => ({ headers, ip, socket: { remoteAddress: ip } }) as never;

describe('shortLinkClientKey', () => {
  const OLD = process.env.THROTTLE_BYPASS_TOKEN;
  beforeEach(() => {
    process.env.THROTTLE_BYPASS_TOKEN = 'secret-token';
  });
  afterEach(() => {
    if (OLD === undefined) delete process.env.THROTTLE_BYPASS_TOKEN;
    else process.env.THROTTLE_BYPASS_TOKEN = OLD;
  });
  it('có token đúng: dùng IP khách web chuyển tiếp', () => {
    expect(shortLinkClientKey(req({ 'x-throttle-bypass': 'secret-token', [SHORT_LINK_CLIENT_HEADER]: '1.2.3.4' }))).toBe('fwd:1.2.3.4');
  });
  it('KHÔNG token: bỏ qua header tự khai, dùng IP kết nối (không đổi header để né trần được)', () => {
    expect(shortLinkClientKey(req({ [SHORT_LINK_CLIENT_HEADER]: '1.2.3.4' }))).toBe('ip:10.0.0.9');
    expect(shortLinkClientKey(req({ 'x-throttle-bypass': 'sai', [SHORT_LINK_CLIENT_HEADER]: '1.2.3.4' }))).toBe('ip:10.0.0.9');
  });
  it('token đúng nhưng header rác → IP kết nối', () => {
    expect(shortLinkClientKey(req({ 'x-throttle-bypass': 'secret-token', [SHORT_LINK_CLIENT_HEADER]: 'a b; drop' }))).toBe('ip:10.0.0.9');
  });
  it('env token rỗng → không bao giờ tin header', () => {
    process.env.THROTTLE_BYPASS_TOKEN = '';
    expect(shortLinkClientKey(req({ 'x-throttle-bypass': '', [SHORT_LINK_CLIENT_HEADER]: '1.2.3.4' }))).toBe('ip:10.0.0.9');
  });
});

describe('ShortLinksController.resolve', () => {
  const run = async (result: unknown) => {
    const c = new ShortLinksController({ resolve: jest.fn().mockResolvedValue(result) } as never);
    return c.resolve('ABCD234567', req({})).catch((e: HttpException) => e);
  };
  it('map trạng thái → mã HTTP', async () => {
    expect(await run({ status: 'ok', url: 'https://tubutree.com/' })).toEqual({ url: 'https://tubutree.com/' });
    expect(((await run({ status: 'notfound' })) as HttpException).getStatus()).toBe(404);
    expect(((await run({ status: 'gone' })) as HttpException).getStatus()).toBe(410);
    expect(((await run({ status: 'blocked' })) as HttpException).getStatus()).toBe(429);
  });
});

describe('ShortLinksController.list', () => {
  it('chỉ ADMIN và không cache', () => {
    expect(Reflect.getMetadata('roles', ShortLinksController.prototype.list)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata('__headers__', ShortLinksController.prototype.list)).toEqual(expect.arrayContaining([{ name: 'Cache-Control', value: 'no-store' }]));
  });
  it('trả danh sách của service', async () => {
    const c = new ShortLinksController({ list: jest.fn().mockResolvedValue([{ id: 'L1' }]) } as never);
    expect(await c.list()).toEqual([{ id: 'L1' }]);
  });
});
