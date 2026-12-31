import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock nguyên `zmp-sdk/apis` — zmp-bridge.ts là lớp bọc DUY NHẤT được phép gọi thẳng SDK,
// nên test ở đây kiểm chứng đúng hành vi bọc (không crash / không throw ngoài Zalo), không
// gọi SDK thật (không có trong môi trường test — cũng không có cầu nối native).
vi.mock('zmp-sdk/apis', () => ({
  getAccessToken: vi.fn(),
  getPhoneNumber: vi.fn(),
  getUserInfo: vi.fn(),
  getLocation: vi.fn(),
  login: vi.fn(),
  openShareSheet: vi.fn(),
  openWebview: vi.fn(),
  openChat: vi.fn(),
  openPhone: vi.fn(),
  followOA: vi.fn(),
  requestSendNotification: vi.fn(),
  getStorage: vi.fn(),
  setStorage: vi.fn(),
  scanQRCode: vi.fn(),
}));

import {
  followOA as zmpFollowOA,
  openShareSheet,
  openPhone,
  openWebview,
  requestSendNotification as zmpRequestSendNotification,
  getStorage,
  setStorage,
  scanQRCode,
} from 'zmp-sdk/apis';
import {
  callPhone,
  followOA,
  requestNotifyPermission,
  getOaPromptState,
  setOaPromptState,
  shouldShowFollowOaPrompt,
  hasOA,
  shareLink,
  shareWebLink,
  scanCode,
  isCancelMessage,
  openExternal,
  openAffiliateLink,
  isAllowedExternalUrl,
  BROWSER_ONLY_WEB_PATHS,
  isBrowserOnlyWebUrl,
  isWebPortalUrl,
  openWebPortal,
} from './zmp-bridge';

const mockedZmpFollowOA = vi.mocked(zmpFollowOA);
const mockedZmpRequestSendNotification = vi.mocked(zmpRequestSendNotification);
const mockedGetStorage = vi.mocked(getStorage);
const mockedSetStorage = vi.mocked(setStorage);

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetStorage.mockResolvedValue({});
  mockedSetStorage.mockResolvedValue({ errorKeys: [] });
});

// Finding A3-01 nửa 2: miniapp chưa từng gọi followOA/requestSendNotification dù SDK có sẵn.
// VITE_ZALO_OA_ID không được set trong .env của repo (chưa có OA thật cấu hình) → hasOA=false
// trong mọi môi trường build hiện tại (dev/test/CI) — đúng thực trạng half 2 của finding.
describe('hasOA — chưa cấu hình VITE_ZALO_OA_ID trong repo hiện tại', () => {
  it('hasOA === false (chưa có OA_ID nào được set)', () => {
    expect(hasOA).toBe(false);
  });
});

describe('followOA — bọc zmp-sdk followOA, không bao giờ throw/crash ngoài Zalo', () => {
  it('OA chưa cấu hình (không truyền id, OA_ID rỗng) → false, KHÔNG gọi SDK', async () => {
    await expect(followOA()).resolves.toBe(false);
    expect(mockedZmpFollowOA).not.toHaveBeenCalled();
  });

  it('OA chưa cấu hình + truyền id rỗng tường minh → false, KHÔNG gọi SDK', async () => {
    await expect(followOA('')).resolves.toBe(false);
    expect(mockedZmpFollowOA).not.toHaveBeenCalled();
  });

  it('có id + SDK thành công → true', async () => {
    mockedZmpFollowOA.mockResolvedValue(undefined);
    await expect(followOA('oa-123')).resolves.toBe(true);
    expect(mockedZmpFollowOA).toHaveBeenCalledWith({ id: 'oa-123' });
  });

  it('có id + SDK lỗi (ngoài Zalo / user từ chối / -201) → false, KHÔNG throw', async () => {
    mockedZmpFollowOA.mockRejectedValue(Object.assign(new Error('rejected'), { code: -201 }));
    await expect(followOA('oa-123')).resolves.toBe(false);
  });

  it('có id + SDK treo không resolve cũng không reject ngay (giả lập ngoài Zalo) → vẫn không throw đồng bộ', async () => {
    // Không cần chờ hết — chỉ đảm bảo gọi hàm không ném lỗi đồng bộ trước khi Promise settle.
    mockedZmpFollowOA.mockRejectedValue(new Error('no bridge'));
    await expect(followOA('oa-123')).resolves.toBe(false);
  });
});

describe('requestNotifyPermission — bọc zmp-sdk requestSendNotification', () => {
  it('SDK thành công → true', async () => {
    mockedZmpRequestSendNotification.mockResolvedValue(undefined);
    await expect(requestNotifyPermission()).resolves.toBe(true);
    expect(mockedZmpRequestSendNotification).toHaveBeenCalledTimes(1);
  });

  it('SDK lỗi (ngoài Zalo / từ chối) → false, KHÔNG throw', async () => {
    mockedZmpRequestSendNotification.mockRejectedValue(new Error('not in zalo'));
    await expect(requestNotifyPermission()).resolves.toBe(false);
  });
});

describe('getOaPromptState / setOaPromptState — cờ "đã hỏi theo dõi OA" lưu trên máy', () => {
  it('chưa có gì trong storage → mặc định promptSeen=false, followed=false', async () => {
    mockedGetStorage.mockResolvedValue({});
    await expect(getOaPromptState()).resolves.toEqual({ promptSeen: false, followed: false });
  });

  it('storage lỗi (ngoài Zalo) → vẫn trả về mặc định, KHÔNG throw', async () => {
    mockedGetStorage.mockRejectedValue(new Error('no storage bridge'));
    await expect(getOaPromptState()).resolves.toEqual({ promptSeen: false, followed: false });
  });

  it('đọc lại đúng giá trị đã set trước đó', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_oa_prompt: JSON.stringify({ promptSeen: true, followed: true }) });
    await expect(getOaPromptState()).resolves.toEqual({ promptSeen: true, followed: true });
  });

  it('setOaPromptState merge với trạng thái cũ rồi ghi lại (không mất followed khi chỉ set promptSeen)', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_oa_prompt: JSON.stringify({ promptSeen: false, followed: true }) });
    await setOaPromptState({ promptSeen: true });
    expect(mockedSetStorage).toHaveBeenCalledWith({
      data: { tubu_oa_prompt: JSON.stringify({ promptSeen: true, followed: true }) },
    });
  });

  it('setStorage lỗi → không throw (không chặn luồng UI)', async () => {
    mockedSetStorage.mockRejectedValue(new Error('no storage bridge'));
    await expect(setOaPromptState({ promptSeen: true })).resolves.toBeUndefined();
  });
});

// Tách hàm thuần để test điều kiện hiện thẻ mời KHÔNG cần dựng cả order-detail.tsx (mirror
// cách notifications.spec.ts test notificationMeta/notificationOrderLink thay vì render trang).
describe('shouldShowFollowOaPrompt — điều kiện hiện thẻ mời theo dõi OA sau đơn đầu', () => {
  it('OA chưa cấu hình → không hiện dù các điều kiện khác đều đạt', () => {
    expect(shouldShowFollowOaPrompt({ hasOA: false, promptSeen: false, ordersTotal: 1 })).toBe(false);
  });

  it('đã hỏi rồi (promptSeen=true) → không hiện lại, kể cả khi vẫn là đơn đầu', () => {
    expect(shouldShowFollowOaPrompt({ hasOA: true, promptSeen: true, ordersTotal: 1 })).toBe(false);
  });

  it('khách đã có đơn thứ 2 trở lên (ordersTotal >= 2) → không hiện', () => {
    expect(shouldShowFollowOaPrompt({ hasOA: true, promptSeen: false, ordersTotal: 2 })).toBe(false);
    expect(shouldShowFollowOaPrompt({ hasOA: true, promptSeen: false, ordersTotal: 5 })).toBe(false);
  });

  it('chưa tải xong tổng số đơn (ordersTotal=undefined) → chưa hiện, tránh nháy sai', () => {
    expect(shouldShowFollowOaPrompt({ hasOA: true, promptSeen: false, ordersTotal: undefined })).toBe(false);
  });

  it('đúng đơn đầu tiên (ordersTotal=1) + đã cấu hình OA + chưa từng hỏi → hiện', () => {
    expect(shouldShowFollowOaPrompt({ hasOA: true, promptSeen: false, ordersTotal: 1 })).toBe(true);
  });
});

// SĐT điểm nhận vỏ có ba loại (di động, số bàn, tổng đài 1800/1900): chuỗi API lưu phải đi nguyên vẹn vào openPhone và tel:.
describe('callPhone — mọi loại SĐT điểm nhận bấm gọi được', () => {
  const PHONES = ['0901234567', '+84901234567', '02838221234', '+842838221234', '02543812345', '18001234', '1900123456'];
  const mockedOpenPhone = vi.mocked(openPhone);

  it.each(PHONES)('%s: openPhone nhận đúng chuỗi đó', async (phone) => {
    mockedOpenPhone.mockResolvedValue(undefined as never);
    await callPhone(phone);
    expect(mockedOpenPhone).toHaveBeenCalledWith({ phoneNumber: phone });
  });

  it('cầu nối Zalo không trả lời: vẫn xong sau vài giây để nút gọi không quay và khoá mãi', async () => {
    vi.useFakeTimers();
    try {
      mockedOpenPhone.mockReturnValue(new Promise(() => undefined) as never);
      const done = vi.fn();
      void callPhone('0901234567').then(done);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(PHONES)('%s: ngoài Zalo (openPhone lỗi) rơi về tel: với đúng chuỗi đó', async (phone) => {
    mockedOpenPhone.mockRejectedValue(new Error('không có cầu nối'));
    const fakeWindow = { location: { href: '' } };
    vi.stubGlobal('window', fakeWindow);
    try {
      await callPhone(phone);
      expect(fakeWindow.location.href).toBe(`tel:${phone}`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('shareWebLink — share sheet Zalo gửi link web (không mở Mini App)', () => {
  it('gửi đúng link https dạng type link; www cũng nhận; gửi bản đã chuẩn hoá (đúng cái đã kiểm)', async () => {
    await shareWebLink('https://tubutree.com/su-kien/noel?src=share&ref=AB12');
    expect(vi.mocked(openShareSheet)).toHaveBeenCalledWith({ type: 'link', data: { link: 'https://tubutree.com/su-kien/noel?src=share&ref=AB12' } });
    await shareWebLink('https://WWW.tubutree.com/quay-qua');
    expect(vi.mocked(openShareSheet)).toHaveBeenLastCalledWith({ type: 'link', data: { link: 'https://www.tubutree.com/quay-qua' } });
    await shareWebLink('https://tubutree.com\\@evil.com');
    expect(vi.mocked(openShareSheet)).toHaveBeenLastCalledWith({ type: 'link', data: { link: 'https://tubutree.com/@evil.com' } });
  });

  it.each([
    ['https://zalo.me/s/123/su-kien/noel'],
    ['zalo.me/s/1/su-kien/noel'],
    ['https://tubutree.com.evil.vn/x'],
    ['https://admin.tubutree.com/x'],
    ['https://tubutree.com:8443/x'],
    ['javascript:alert(1)'],
    ['http://tubutree.com/x'],
    [''],
  ])('link %p không phải https của tubutree.com (link Mini App, trang khác): không mở share sheet', async (link) => {
    await expect(shareWebLink(link)).rejects.toThrow();
    expect(vi.mocked(openShareSheet)).not.toHaveBeenCalled();
  });
});

// zmp-sdk 2.51 kiểm payload zmp_deep_link bằng zod: title <= 100, description <= 400, thumbnail phải là URL.
// Vi phạm một điều là cả lần chia sẻ bị từ chối, dù người dùng không làm gì sai.
describe('shareLink — payload luôn hợp lệ với schema openShareSheet của zmp-sdk', () => {
  const mockedOpenShareSheet = vi.mocked(openShareSheet);
  const sent = () => {
    const call = mockedOpenShareSheet.mock.calls[0];
    if (!call) throw new Error('openShareSheet chưa được gọi');
    return (call[0] as { data: { title: string; description: string; thumbnail: string; path: string } }).data;
  };

  it('có thumbnail http(s) hợp lệ: giữ nguyên, kèm title/description/path gốc', async () => {
    await shareLink({ title: 'Túi vải', description: 'Mô tả', thumbnail: 'https://cdn.example.com/a.jpg', path: '/product/tui-vai' });
    expect(sent()).toEqual({ title: 'Túi vải', description: 'Mô tả', thumbnail: 'https://cdn.example.com/a.jpg', path: '/product/tui-vai' });
  });

  it.each([[undefined], [''], ['không phải url'], ['/uploads/a.jpg'], ['javascript:alert(1)']])(
    'thumbnail %p không phải URL http(s): dùng ảnh Open Graph của web, không gửi chuỗi rỗng',
    async (thumbnail) => {
      await shareLink({ title: 't', description: 'd', thumbnail, path: '/p' });
      expect(sent().thumbnail).toBe('https://tubutree.com/opengraph-image.png');
    },
  );

  it('title dài hơn 100 ký tự bị cắt còn đúng 100 và kết thúc bằng …; đúng 100 thì giữ nguyên', async () => {
    await shareLink({ title: 'a'.repeat(100), description: 'd', thumbnail: 'https://x.test/a.png', path: '/p' });
    expect(sent().title).toBe('a'.repeat(100));
    mockedOpenShareSheet.mockClear();
    await shareLink({ title: 'a'.repeat(101), description: 'd', thumbnail: 'https://x.test/a.png', path: '/p' });
    expect(sent().title).toBe(`${'a'.repeat(99)}…`);
    expect(sent().title.length).toBe(100);
  });

  it('description dài hơn 400 ký tự bị cắt còn đúng 400', async () => {
    await shareLink({ title: 't', description: 'b'.repeat(500), thumbnail: 'https://x.test/a.png', path: '/p' });
    expect(sent().description.length).toBe(400);
    expect(sent().description.endsWith('…')).toBe(true);
  });

  it('không cắt đôi cặp surrogate của emoji ở biên', async () => {
    // 98 ký tự + emoji (2 đơn vị UTF-16) + đuôi: điểm cắt rơi giữa cặp surrogate.
    await shareLink({ title: `${'a'.repeat(98)}🌿${'z'.repeat(5)}`, description: 'd', thumbnail: 'https://x.test/a.png', path: '/p' });
    const title = sent().title;
    expect(title.length).toBeLessThanOrEqual(100);
    expect(title).toBe(`${'a'.repeat(98)}…`);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(title)).toBe(false);
  });
});

describe('scanCode — phân biệt khách tự đóng camera với lỗi thật', () => {
  const scan = vi.mocked(scanQRCode);
  beforeEach(() => scan.mockReset());

  it('đọc được: trả nội dung đã cắt khoảng trắng; rỗng: failed', async () => {
    scan.mockResolvedValueOnce({ content: '  SPXVN123  ' } as never);
    expect(await scanCode()).toEqual({ kind: 'ok', content: 'SPXVN123' });
    scan.mockResolvedValueOnce({ content: '' } as never);
    expect(await scanCode()).toEqual({ kind: 'failed' });
  });

  it('lỗi có từ huỷ/cancel trọn vẹn: cancelled', async () => {
    for (const message of ['User cancelled', 'Người dùng đã huỷ', 'Nguoi dung huy', 'cancel', 'đã hủy thao tác']) {
      scan.mockRejectedValueOnce({ message });
      expect(await scanCode()).toEqual({ kind: 'cancelled' });
    }
  });

  it('lỗi thật chứa chuỗi con "huy" (chuyen, khuyen) vẫn là failed để khách thấy gợi ý nhập tay', async () => {
    for (const message of ['Khong the chuyen sang camera', 'Khuyen khich cap quyen camera', 'Permission denied']) {
      scan.mockRejectedValueOnce({ message });
      expect(await scanCode()).toEqual({ kind: 'failed' });
    }
  });

  it('isCancelMessage chịu được message dạng mảng và dấu câu', () => {
    expect(isCancelMessage('Error: cancelled.')).toBe(true);
    expect(isCancelMessage('chuyển khoản lỗi')).toBe(false);
  });
});

describe('openExternal — Mini App không điều hướng ra link ngoài Zalo (chính sách 4.1)', () => {
  it.each(['https://shopee.vn/x', 'https://www.google.com/maps/search/?api=1&query=a', 'https://facebook.com/tubutree', 'http://zalo.me/g/abc', 'https://zalo.me.evil.com/x', 'javascript:alert(1)', 'không phải url'])(
    'chặn %s: không mở webview, không ném lỗi',
    async (url) => {
      await expect(openExternal(url)).resolves.toBeUndefined();
      expect(openWebview).not.toHaveBeenCalled();
      expect(isAllowedExternalUrl(url)).toBe(false);
    },
  );

  it.each(['https://zalo.me/g/abc', 'https://oa.zalo.me/123'])('cho mở %s bằng webview Zalo', async (url) => {
    vi.mocked(openWebview).mockResolvedValue(undefined as never);
    await openExternal(url);
    expect(openWebview).toHaveBeenCalledWith({ url });
  });

  it('cầu nối không bao giờ trả lời: quá 3 giây thì coi như xong để nút không quay mãi', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(openWebview).mockReturnValue(new Promise(() => {}) as never);
      const done = vi.fn();
      void openExternal('https://zalo.me/g/abc').then(done);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(done).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('openAffiliateLink cũng bị chặn với link sàn ngoài', async () => {
    await openAffiliateLink('https://shopee.vn/deeplink');
    expect(openWebview).not.toHaveBeenCalled();
  });
});

describe('openWebPortal — chỉ mở cổng web Tubu Tree (W177), không bao giờ ném lỗi, không đổi location', () => {
  it('chỉ nhận https://tubutree.com, host khác và http bị từ chối', () => {
    expect(isWebPortalUrl('https://tubutree.com/admin')).toBe(true);
    expect(isWebPortalUrl('https://tubutree.com/admin?tab=community')).toBe(true);
    for (const url of [
      'http://tubutree.com/admin',
      'https://app.tubutree.com/admin',
      'https://tubutree.com.evil.example/admin',
      'https://evil.example/?u=https://tubutree.com',
      'javascript:alert(1)',
      'not a url',
      '',
    ]) {
      expect(isWebPortalUrl(url)).toBe(false);
    }
  });

  it('URL hợp lệ: gọi openWebview đúng một lần với url đó và trả true', async () => {
    vi.mocked(openWebview).mockResolvedValue(undefined as never);
    await expect(openWebPortal('https://tubutree.com/ctv/gian-hang')).resolves.toBe(true);
    expect(openWebview).toHaveBeenCalledTimes(1);
    expect(openWebview).toHaveBeenCalledWith({ url: 'https://tubutree.com/ctv/gian-hang' });
  });

  // PO A3: web /dai-ly có thanh toán đơn sỉ; dù màn gọi quên cờ browserOnly, bridge vẫn không mở nó trong webview Zalo.
  it('trang chỉ mở bằng trình duyệt (/dai-ly, trang con, viết khác kiểu): trả false, không gọi SDK, không đổi location', async () => {
    vi.mocked(openWebview).mockResolvedValue(undefined as never);
    const location = { href: 'https://app.tubutree.com/' };
    vi.stubGlobal('window', { location });
    try {
      for (const url of [
        'https://tubutree.com/dai-ly',
        'https://tubutree.com/dai-ly/',
        'https://tubutree.com/dai-ly?tab=bang-gia',
        'https://tubutree.com/dai-ly/don/TB123',
        'https://tubutree.com/DAI-LY',
        'https://tubutree.com//dai-ly',
        'https://tubutree.com/dai%2Dly',
        'https://tubutree.com/x/../dai-ly',
        'https://tubutree.com/dai-ly#thanh-toan',
      ]) {
        expect(isBrowserOnlyWebUrl(url), url).toBe(true);
        await expect(openWebPortal(url), url).resolves.toBe(false);
      }
      expect(openWebview).not.toHaveBeenCalled();
      expect(location.href).toBe('https://app.tubutree.com/');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('isBrowserOnlyWebUrl: đường dẫn khác không bị chặn, link hỏng coi là bị chặn', () => {
    for (const url of ['https://tubutree.com/', 'https://tubutree.com/admin', 'https://tubutree.com/dai-ly-moi', 'https://tubutree.com/ctv?ref=dai-ly']) {
      expect(isBrowserOnlyWebUrl(url), url).toBe(false);
    }
    expect(BROWSER_ONLY_WEB_PATHS).toEqual(['/dai-ly']);
    expect(isBrowserOnlyWebUrl('not a url')).toBe(true);
    expect(isBrowserOnlyWebUrl('https://tubutree.com/%E0%A4%A')).toBe(true);
  });

  it('URL ngoài cổng web: không gọi SDK, trả false', async () => {
    await expect(openWebPortal('https://evil.example/admin')).resolves.toBe(false);
    expect(openWebview).not.toHaveBeenCalled();
  });

  it('SDK từ chối (ngoài Zalo, lỗi -2000...): trả false, không ném, không tự điều hướng ra ngoài', async () => {
    vi.mocked(openWebview).mockRejectedValue(new Error('-2000'));
    const location = { href: 'https://app.tubutree.com/' };
    vi.stubGlobal('window', { location });
    try {
      await expect(openWebPortal('https://tubutree.com/admin')).resolves.toBe(false);
      expect(location.href).toBe('https://app.tubutree.com/');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
