import { registerOrderMirrorTouch, touchOrderMirror } from './mss-order-mirror.touch';

describe('touchOrderMirror', () => {
  afterEach(() => registerOrderMirrorTouch(null));

  it('chưa đăng ký: không làm gì, không ném', async () => {
    await expect(touchOrderMirror('o1')).resolves.toBeUndefined();
  });

  it('đã đăng ký: gọi với id đơn', async () => {
    const fn = jest.fn().mockResolvedValue('recorded');
    registerOrderMirrorTouch(fn);
    await touchOrderMirror('o1');
    expect(fn).toHaveBeenCalledWith('o1');
  });

  it('bộ ghi ném: nuốt, đơn của khách không nhận ngoại lệ', async () => {
    registerOrderMirrorTouch(() => Promise.reject(new Error('boom')));
    await expect(touchOrderMirror('o1')).resolves.toBeUndefined();
  });

  it('gỡ đăng ký (null) thì ngừng gọi', async () => {
    const fn = jest.fn().mockResolvedValue(undefined);
    registerOrderMirrorTouch(fn);
    registerOrderMirrorTouch(null);
    await touchOrderMirror('o1');
    expect(fn).not.toHaveBeenCalled();
  });
});
