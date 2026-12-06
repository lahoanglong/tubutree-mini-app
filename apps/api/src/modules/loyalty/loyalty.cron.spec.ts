import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { LoyaltyCron } from './loyalty.cron';
import type { LoyaltyService } from './loyalty.service';

function make(recalc: () => Promise<number>) {
  const loyalty = { recalcAllTiers: jest.fn(recalc) };
  const cron = new LoyaltyCron(loyalty as unknown as LoyaltyService);
  return { cron, loyalty };
}

describe('LoyaltyCron.recalcTiers', () => {
  afterEach(() => jest.restoreAllMocks());

  it('thành công: gọi recalcAllTiers một lần và log số thành viên', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const { cron, loyalty } = make(async () => 42);
    await cron.recalcTiers();
    expect(loyalty.recalcAllTiers).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('42'));
  });

  it('đang chạy chồng trong cùng instance: lượt sau bỏ qua, không gọi lần hai', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    let release!: (n: number) => void;
    const { cron, loyalty } = make(() => new Promise<number>((r) => (release = r)));
    const first = cron.recalcTiers();
    await cron.recalcTiers();
    expect(loyalty.recalcAllTiers).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('đang chạy'));
    release(1);
    await first;
  });

  it('recalcAllTiers ném lỗi: không ném ra ngoài, log lỗi, cờ running nhả nên lượt sau vẫn chạy', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    let fail = true;
    const { cron, loyalty } = make(async () => {
      if (fail) throw new Error('db down');
      return 3;
    });
    await expect(cron.recalcTiers()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    fail = false;
    await cron.recalcTiers();
    expect(loyalty.recalcAllTiers).toHaveBeenCalledTimes(2);
  });
});
