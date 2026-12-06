import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { SaveTemplateDto } from './dealer.controller';

const item = { variationId: 'v1', quantity: 1 };
const keysFor = async (plain: Record<string, unknown>) => {
  const errs = await validate(plainToInstance(SaveTemplateDto, plain));
  const walk = (list: import('class-validator').ValidationError[]): string[] =>
    list.flatMap((e) => [...Object.keys(e.constraints ?? {}), ...walk(e.children ?? [])]);
  return walk(errs);
};

// BAOMAT-10: tên mẫu và số dòng không có trần, một đại lý lưu được mẫu nặng cả MB.
describe('SaveTemplateDto', () => {
  it('mẫu bình thường hợp lệ, tới 120 ký tự tên và 100 dòng', async () => {
    expect(await keysFor({ name: 'Đơn tuần', items: [item] })).toEqual([]);
    expect(await keysFor({ name: 'x'.repeat(120), items: Array(100).fill(item) })).toEqual([]);
  });
  it('tên dài hơn 120 ký tự → maxLength', async () => {
    expect(await keysFor({ name: 'x'.repeat(121), items: [item] })).toContain('maxLength');
  });
  it('hơn 100 dòng → arrayMaxSize', async () => {
    expect(await keysFor({ name: 'Đơn', items: Array(101).fill(item) })).toContain('arrayMaxSize');
  });
  it('P-T2-602: dòng quá 9999 cái hoặc mã phân loại quá 64 ký tự → max / maxLength', async () => {
    expect(await keysFor({ name: 'Đơn', items: [{ variationId: 'v1', quantity: 10_000 }] })).toContain('max');
    expect(await keysFor({ name: 'Đơn', items: [{ variationId: 'x'.repeat(65), quantity: 1 }] })).toContain('maxLength');
  });
});
