import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OnboardingDto } from './users.controller';

const errs = (segments: unknown) => validate(plainToInstance(OnboardingDto, { segments }));

describe('POST /me/onboarding: segments', () => {
  it('danh sách mã ngắn hợp lệ', async () => {
    expect(await errs(['mom_baby', 'skincare', 'eco'])).toEqual([]);
    expect(await errs([])).toEqual([]);
  });

  it('phần tử dài quá 40 ký tự bị chặn (không lưu chuỗi lớn vào metadata rồi trả ở mọi GET /me)', async () => {
    const e = await errs(Array.from({ length: 20 }, () => 'a'.repeat(12_000)));
    expect(e.some((x) => x.property === 'segments' && 'maxLength' in (x.constraints ?? {}))).toBe(true);
  });

  it('đúng 40 ký tự vẫn qua, 41 bị chặn', async () => {
    expect(await errs(['a'.repeat(40)])).toEqual([]);
    expect((await errs(['a'.repeat(41)])).length).toBe(1);
  });

  it('quá 20 phần tử vẫn bị chặn như cũ', async () => {
    expect((await errs(Array.from({ length: 21 }, () => 'a'))).length).toBe(1);
  });
});
