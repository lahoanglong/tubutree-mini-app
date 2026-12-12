import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH } from '@tubutree/shared-types';
import { TURNSTILE_ACTION_PHOTO_CLAIM } from '../auth/web-login/turnstile';
import {
  ExternalGuestPhotoClaimsController,
  ExternalPhotoClaimsAdminController,
  PHOTO_CAPTCHA_FAILED_MESSAGE,
  PHOTO_CAPTCHA_REQUIRED_MESSAGE,
  SubmitGuestExternalPhotoClaimDto,
} from './external-photo-claims.controller';

/** JPEG hợp lệ ở phần đầu (FF D8 FF) dài đúng `len` ký tự. */
const jpeg = (len: number) => {
  const head = 'data:image/jpeg;base64,/9j/';
  return head + 'A'.repeat(len - head.length);
};
const dto = (over: Record<string, unknown> = {}) => ({ code: 'SPXVN0123456789', channel: 'shopee', phone: '0901000001', photos: [jpeg(1_000)], ...over });
const req = { ip: '1.2.3.4', headers: {} } as never;

describe('R61 E3: lối gửi ảnh đơn khi chưa đăng nhập', () => {
  const setup = (kind: 'off' | 'ok' | 'missing' | 'rejected' | 'unreachable') => {
    const photos = { submitGuest: jest.fn(async () => ({ state: 'REVIEW' })) };
    const turnstile = { verify: jest.fn(async () => (kind === 'rejected' ? { kind, codes: ['x'] } : kind === 'unreachable' ? { kind, detail: 'timeout' } : { kind })) };
    return { photos, turnstile, ctl: new ExternalGuestPhotoClaimsController(photos as never, turnstile as never) };
  };

  it('Turnstile tắt: gửi như cũ, không chuyển token vào service', async () => {
    const t = setup('off');
    await t.ctl.submit(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto({ captchaToken: 'tk' })), req);
    expect(t.turnstile.verify).toHaveBeenCalledWith('tk', expect.any(String), TURNSTILE_ACTION_PHOTO_CLAIM);
    expect(t.photos.submitGuest).toHaveBeenCalledWith(expect.not.objectContaining({ captchaToken: expect.anything() }));
  });
  it('Turnstile bật mà thiếu token: 400 CAPTCHA_REQUIRED, không lưu yêu cầu', async () => {
    const t = setup('missing');
    await expect(t.ctl.submit(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto()), req)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CAPTCHA_REQUIRED', message: PHOTO_CAPTCHA_REQUIRED_MESSAGE }),
    });
    expect(t.photos.submitGuest).not.toHaveBeenCalled();
  });
  it('token bị Cloudflare từ chối: 400 CAPTCHA_FAILED, không lưu yêu cầu', async () => {
    const t = setup('rejected');
    await expect(t.ctl.submit(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto({ captchaToken: 'bad' })), req)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CAPTCHA_FAILED', message: PHOTO_CAPTCHA_FAILED_MESSAGE }),
    });
    expect(t.photos.submitGuest).not.toHaveBeenCalled();
  });
  it('token đúng, hoặc Cloudflare không trả lời: cho qua', async () => {
    for (const k of ['ok', 'unreachable'] as const) {
      const t = setup(k);
      await t.ctl.submit(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto({ captchaToken: 'tk' })), req);
      expect(t.photos.submitGuest).toHaveBeenCalledTimes(1);
    }
  });
  it(`ảnh dài quá ${EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH} ký tự bị từ chối ở DTO; đúng trần thì nhận`, () => {
    expect(validateSync(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto({ photos: [jpeg(EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH)] })))).toHaveLength(0);
    const errs = validateSync(plainToInstance(SubmitGuestExternalPhotoClaimDto, dto({ photos: [jpeg(EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH + 4)] })));
    expect(errs.map((e) => e.property)).toContain('photos');
  });
});

describe('R61 E3: admin tải ảnh theo dòng', () => {
  it('GET :id/photos gọi photosForAdmin', async () => {
    const photos = { photosForAdmin: jest.fn(async (id: string) => ({ id, photos: ['x'] })) };
    const ctl = new ExternalPhotoClaimsAdminController(photos as never);
    await expect(ctl.photosOf('p1')).resolves.toEqual({ id: 'p1', photos: ['x'] });
  });
});
