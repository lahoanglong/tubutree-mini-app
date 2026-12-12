// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARKETPLACE_CLAIM_COPY as COPY } from '@tubutree/app-core/marketplace-claim-copy';
import { PHOTO_CLAIM_COPY as PHOTO } from '@tubutree/app-core/marketplace-photo-claim-copy';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

const IMG = 'data:image/jpeg;base64,/9j/AAAA';
const mocks = vi.hoisted(() => ({
  cfg: {} as Record<string, unknown>,
  phase: 'authenticated' as string,
  post: vi.fn(),
  get: vi.fn(),
  siteKey: null as string | null,
  captchaAction: null as string | null,
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ SessionUnavailable: () => <p data-testid="session-unavailable" /> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: (path: string, opts?: unknown) => mocks.get(path, opts),
    post: (path: string, body?: unknown) => mocks.post(path, body),
    patch: vi.fn(),
  },
}));
vi.mock('@/components/points/post-scan-offer-lazy', () => ({ PostScanOffer: () => null }));
vi.mock('@/lib/code-scan-zxing', () => ({ createDecoder: () => ({ decodeSource: () => [] }) }));
// Nén ảnh cần canvas (jsdom không có): thay ô chọn ảnh bằng nút thêm sẵn một ảnh đã nén.
// R61 E3: ô Turnstile thật cần script Cloudflare; thay bằng bản giả ghi lại hành động và trả token cố định khi có khoá.
vi.mock('@/app/dang-nhap/use-turnstile', async (orig) => ({
  ...(await orig<typeof import('@/app/dang-nhap/use-turnstile')>()),
  useTurnstile: (siteKey: string | null, action: string) => {
    if (siteKey) mocks.captchaAction = action;
    return { containerRef: { current: null }, enabled: Boolean(siteKey), getToken: async () => (siteKey ? 'tok-1' : null) };
  },
}));
vi.mock('@/components/evidence-upload', () => ({
  EvidenceUpload: ({ value, onChange, max, maxDataUrlLength }: { value: string[]; onChange: (v: string[]) => void; max: number; maxDataUrlLength?: number }) => (
    <button type="button" data-testid="fake-upload" data-max={max} data-max-len={maxDataUrlLength} onClick={() => onChange([...value, IMG])}>
      {value.length} ảnh
    </button>
  ),
}));

import { ScanView } from './scan-view';

let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(<ScanView />);
  await flush(4);
  return mounted.container;
};
const buttonByText = (c: ParentNode, text: string) => Array.from(c.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes(text)) ?? null;
const searching = { status: 'SEARCHING', claimId: null, channel: null, maskedCode: 'SPX***789', points: null, expectedCreditAt: null, message: 'ok' };
const submitCode = async (c: HTMLElement, code = 'SPXVN123456789') => {
  click(c.querySelector('[data-testid="claim-manual-toggle"]'));
  typeInto(c.querySelector<HTMLInputElement>('input[type="text"]'), code);
  act(() => void buttonByText(c, COPY.submit)!.click());
  await flush(4);
};
const step = (c: HTMLElement) => c.querySelector<HTMLFormElement>('[data-testid="photo-claim-step"]');
const sendPhotos = async (c: HTMLElement) => {
  act(() => void buttonByText(step(c)!, PHOTO.submit)!.click());
  await flush(4);
};

beforeEach(() => {
  mocks.cfg = { isLoaded: true, loyalty: { marketplaceEarnPct: 5, marketplaceClaimEnabled: true } };
  mocks.phase = 'authenticated';
  mocks.post.mockReset();
  mocks.get.mockReset();
  mocks.siteKey = null;
  mocks.captchaAction = null;
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/me') return { phone: '0901234567' };
    if (path === '/me/loyalty') return { pointsBalance: 0 };
    if (path === '/me/external-points/claims') return { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] };
    if (path === '/config/public') return { turnstileSiteKey: mocks.siteKey };
    throw new Error(`chưa mock ${path}`);
  });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('/quet-ma — R52 chụp ảnh đơn khi mã chưa có trên hệ thống', () => {
  it('mã đã thấy đơn (CLAIMED): không hiện bước chụp ảnh', async () => {
    mocks.post.mockResolvedValue({ ...searching, status: 'CLAIMED', claimId: 'c1', channel: 'Shopee', points: 1000, expectedCreditAt: new Date().toISOString() });
    const c = await mount();
    await submitCode(c);
    expect(step(c)).toBeNull();
  });

  it('chưa thấy đơn (SEARCHING): hiện bước chụp ảnh, tối đa 3 ảnh; thiếu sàn hoặc ảnh thì nhắc, không gọi API', async () => {
    mocks.post.mockResolvedValue(searching);
    const c = await mount();
    await submitCode(c);
    const form = step(c)!;
    expect(form).not.toBeNull();
    expect(form.textContent).toContain(PHOTO.title);
    expect(form.querySelector('[data-testid="fake-upload"]')!.getAttribute('data-max')).toBe('3');
    mocks.post.mockClear();
    await sendPhotos(c);
    expect(c.querySelector('[data-testid="photo-claim-error"]')?.textContent).toBe(PHOTO.needChannel);
    click(buttonByText(form, 'Shopee'));
    await sendPhotos(c);
    expect(c.querySelector('[data-testid="photo-claim-error"]')?.textContent).toBe(PHOTO.needPhoto);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('khách đã đăng nhập: gửi mã vừa quét (đã chuẩn hoá ở máy chủ) + sàn + ảnh qua photo-claims; hiện câu đã nhận', async () => {
    mocks.post.mockResolvedValueOnce(searching).mockResolvedValueOnce({ id: 'p1', state: 'REVIEW', maskedCode: 'SPX***789', existing: false, message: 'Tubu Tree đã nhận ảnh đơn SPX***789.' });
    const c = await mount();
    await submitCode(c);
    click(buttonByText(step(c)!, 'TikTok Shop'));
    click(c.querySelector('[data-testid="fake-upload"]'));
    await sendPhotos(c);
    expect(mocks.post).toHaveBeenLastCalledWith('/me/external-points/photo-claims', { code: 'SPXVN123456789', channel: 'tiktok', photos: [IMG] });
    expect(c.querySelector('[data-testid="photo-claim-done"]')?.textContent).toBe('Tubu Tree đã nhận ảnh đơn SPX***789.');
    expect(step(c)).toBeNull();
  });

  it('khách chưa đăng nhập: gửi kèm SĐT đã nhập (chuẩn hoá) qua guest-photo-claims', async () => {
    mocks.phase = 'guest';
    mocks.post.mockResolvedValueOnce(searching).mockResolvedValueOnce({ id: 'p1', state: 'REVIEW', maskedCode: 'SPX***789', existing: false, message: 'ok' });
    const c = await mount();
    typeInto(c.querySelector<HTMLInputElement>('[data-testid="guest-phone"] input'), '0912 345 678');
    await submitCode(c);
    click(buttonByText(step(c)!, 'Lazada'));
    click(c.querySelector('[data-testid="fake-upload"]'));
    await sendPhotos(c);
    expect(mocks.post).toHaveBeenLastCalledWith('/external-points/guest-photo-claims', { code: 'SPXVN123456789', channel: 'lazada', photos: [IMG], phone: '0912345678' });
  });

  it('R61 E3: máy chủ bật Turnstile: khách chưa đăng nhập gửi kèm token của ô "photo_claim"; ảnh nén dưới trần 400 nghìn ký tự', async () => {
    mocks.phase = 'guest';
    mocks.siteKey = 'site-key';
    mocks.post.mockResolvedValueOnce(searching).mockResolvedValueOnce({ id: 'p1', state: 'REVIEW', maskedCode: 'SPX***789', existing: false, message: 'ok' });
    const c = await mount();
    typeInto(c.querySelector<HTMLInputElement>('[data-testid="guest-phone"] input'), '0912 345 678');
    await submitCode(c);
    expect(c.querySelector('[data-testid="fake-upload"]')?.getAttribute('data-max-len')).toBe('400000');
    click(buttonByText(step(c)!, 'Lazada'));
    click(c.querySelector('[data-testid="fake-upload"]'));
    await flush(4);
    await sendPhotos(c);
    expect(mocks.captchaAction).toBe('photo_claim');
    expect(mocks.post).toHaveBeenLastCalledWith('/external-points/guest-photo-claims', {
      code: 'SPXVN123456789',
      channel: 'lazada',
      photos: [IMG],
      phone: '0912345678',
      captchaToken: 'tok-1',
    });
  });

  it('API từ chối (mã đã được gửi ảnh): hiện câu lỗi của máy chủ, giữ form', async () => {
    const { ApiError } = await import('@/lib/client-api');
    mocks.post.mockResolvedValueOnce(searching).mockRejectedValueOnce(new ApiError('Mã này đã được gửi ảnh để kiểm tra.', 409, 'PHOTO_TAKEN'));
    const c = await mount();
    await submitCode(c);
    click(buttonByText(step(c)!, 'Shopee'));
    click(c.querySelector('[data-testid="fake-upload"]'));
    await sendPhotos(c);
    expect(c.querySelector('[data-testid="photo-claim-error"]')?.textContent).toContain('đã được gửi ảnh');
    expect(step(c)).not.toBeNull();
  });
});
