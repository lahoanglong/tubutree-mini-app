import { describe, expect, it } from 'vitest';
import type { WheelMission, WheelState } from '../api/event-wheel';
import { WHEEL_CHANNELS, isMapsMission, mapsStoreUrl, prizeTiles, questTask, taskProgress, taskWindow, wheelTask, wheelTaskCopy, wheelTasks, type WheelChannel } from './wheel-tasks';

const m = (code: string, title: string, over: Partial<WheelMission> = {}): WheelMission => ({
  code,
  title,
  url: 'https://x.vn',
  sub: '+1 lượt',
  kind: 'open',
  label: 'Mở & Follow',
  waitMs: null,
  ...over,
});

describe('nhiệm vụ vòng quay: một dòng, tên ngắn', () => {
  // Mã và tên đúng như dữ liệu PROD ngày 28/12.
  it.each([
    ['FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree', 'shopee', 'Tubu Tree'],
    ['FOLLOW_SHOPEE_FUWA3E_TQ', 'Follow Shopee Fuwa3e Official (Toàn Quốc)', 'shopee', 'Fuwa3e'],
    ['FOLLOW_SHOPEE_FUWA3E_HCM', 'Follow Shopee Fuwa3e Store (HCM)', 'shopee', 'Fuwa3e HCM'],
    ['FOLLOW_TIKTOK_FUWA3E', 'Follow TikTok Fuwa3e', 'tiktok', 'Fuwa3e'],
    ['FOLLOW_FACEBOOK_TUBUTREE', 'Follow Fanpage Facebook Tubu Tree', 'facebook', 'Tubu Tree'],
    ['FOLLOW_ZALO_FUWA3E', 'Quan tâm Zalo OA Fuwa3e Official', 'zalo', 'Fuwa3e'],
    ['FOLLOW_YOUTUBE_TUBUTREE', 'Subscribe YouTube Tubu Tree', 'youtube', 'Tubu Tree'],
    ['FOLLOW_LAZADA_FUWA3E', 'Follow Lazada Fuwa3e Vietnam', 'lazada', 'Fuwa3e'],
    ['FOLLOW_INSTAGRAM_TUBUTREE', 'Follow Instagram Tubu Tree', 'instagram', 'Tubu Tree'],
    ['FOLLOW_X_TUBUTREE', 'Follow X (Twitter) Tubu Tree', 'x', 'Tubu Tree'],
    ['FOLLOW_SHOPEE_SOKFARM', 'Follow Shopee Sokfarm Mật Hoa Dừa', 'shopee', 'Sokfarm'],
  ])('%s', (code, title, channel, name) => {
    const t = wheelTask(m(code, title));
    expect(t).toMatchObject({ channel, name, reward: '+1', button: 'Theo dõi' });
    expect(t.aria).toBe(`Theo dõi ${name} trên ${WHEEL_CHANNELS[channel as WheelChannel].label}`);
  });

  it('nhãn hay kênh lạ do quản trị thêm: bỏ động từ và tên kênh ở đầu, không mất tên', () => {
    expect(wheelTask(m('FOLLOW_SHOPEE_ABC', 'Follow Shopee Nhà Mộc'))).toMatchObject({ channel: 'shopee', name: 'Nhà Mộc' });
    expect(wheelTask(m('FOLLOW_THREADS_ABC', 'Follow Threads Nhà Mộc'))).toMatchObject({ channel: 'other', name: 'Threads Nhà Mộc' });
    expect(wheelTask(m('FOLLOW_ABC', 'Follow'))).toMatchObject({ name: 'Follow' });
  });

  it('Google Maps: dòng nhiệm vụ không nói theo dõi, đánh giá hay sao', () => {
    const t = wheelTask(m('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { label: 'Ghé xem' }));
    expect(t).toMatchObject({ channel: 'maps', name: 'Tubu Tree', button: 'Ghé xem', aria: 'Ghé xem Tubu Tree trên Google Maps' });
    expect(JSON.stringify(t)).not.toMatch(/đánh giá| sao|Theo dõi/i);
    expect(isMapsMission('FOLLOW_GOOGLEMAPS_TUBUTREE')).toBe(true);
    expect(isMapsMission('FOLLOW_SHOPEE_TUBUTREE')).toBe(false);
  });

  it('việc trong Tubu Tree: tên ngắn, tiến độ và số lượt giữ đúng', () => {
    const go = (code: string, title: string, label: string, sub: string) => wheelTask(m(code, title, { kind: 'go', label, sub, url: null }));
    expect(go('DAILY_CHECKIN', 'Điểm danh mỗi ngày', 'Điểm danh', '+1 lượt · đã nhận 2 lần')).toMatchObject({ channel: 'checkin', name: 'Mỗi ngày', reward: '+1', button: 'Điểm danh' });
    expect(go('VIEW_PRODUCTS_3', 'Xem 3 sản phẩm hoặc đọc 1 bài Cẩm nang', 'Xem sản phẩm', '+1 lượt · 1/3')).toMatchObject({ channel: 'view', name: 'Xem 3 món · 1/3', hint: 'hoặc đọc 1 bài', button: 'Xem', aria: 'Xem 3 món · 1/3' });
    expect(wheelTask(m('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo'))).toMatchObject({ name: 'Pineboo', hint: 'Theo dõi Shopee' });
    expect(go('FRIEND_FIRST_ORDER', 'Bạn bè đặt đơn đầu', 'Mời bạn', '+2 lượt')).toMatchObject({ name: 'Bạn bè đặt đơn đầu' });
    expect(wheelTask(m('FOLLOW_X_XANHSHOP', 'Follow Xanh Shop')).name).toBe('Xanh Shop');
    expect(go('REFER_FRIEND', 'Mời bạn bè vào Tubu Tree', 'Mời bạn', '+2 lượt')).toMatchObject({ channel: 'invite', reward: '+2', button: 'Mời' });
    expect(go('ORDER_199K', 'Đặt đơn từ 199.000đ', 'Mua sắm', '+2 lượt')).toMatchObject({ channel: 'order', name: 'Đặt đơn từ 199.000đ', button: 'Mua' });
  });

  it('nút theo trạng thái: chờ đếm ngược, nhận lượt, đã xong', () => {
    const base = m('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree', { kind: 'claim', label: 'Nhận +1 lượt', waitMs: 3000 });
    expect(wheelTask(base, 0)).toMatchObject({ kind: 'wait', button: 'Chờ 3 giây' });
    expect(wheelTask(base, 3000)).toMatchObject({ kind: 'claim', button: 'Nhận lượt' });
    expect(wheelTask({ ...base, kind: 'done', label: 'Đã nhận' }, 3000)).toMatchObject({ kind: 'done', button: 'Đã nhận' });
  });

  it('gộp mọi nhóm, giữ thứ tự máy chủ để dòng đang rời đi đứng nguyên chỗ', () => {
    const items = [m('FOLLOW_A', 'a', { kind: 'done' }), m('FOLLOW_B', 'b'), m('FOLLOW_C', 'c', { kind: 'done' }), m('FOLLOW_D', 'd')];
    const groups = [
      { title: '1', collapsed: false, items: items.slice(0, 2) },
      { title: '2', collapsed: true, items: items.slice(2) },
    ];
    expect(wheelTasks(groups).map((x) => x.code)).toEqual(['FOLLOW_A', 'FOLLOW_B', 'FOLLOW_C', 'FOLLOW_D']);
    expect(taskProgress(wheelTasks(groups))).toEqual({ done: 2, total: 4, text: 'Đã làm 2/4' });
  });

  describe('dòng đang hiện', () => {
    const rows = (done: string) => [...done].map((d, i) => ({ key: `k${i}`, done: d === 'x' }));
    const keys = (r: { key: string }[]) => r.map((x) => x.key);

    it('ẩn việc đã xong, hiện tối đa 5 việc chưa làm, đếm phần sau nút Xem thêm', () => {
      const w = taskWindow(rows('x.x......'), new Set(), false);
      expect(keys(w.shown)).toEqual(['k1', 'k3', 'k4', 'k5', 'k6']);
      expect([w.more, w.allDone]).toEqual([2, false]);
      expect(keys(taskWindow(rows('x.x......'), new Set(), true).shown)).toEqual(['k1', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']);
    });

    it('dòng đang rời đi đứng nguyên chỗ và còn chiếm một trong 5 chỗ, đi rồi dòng kế mới lên', () => {
      const w = taskWindow(rows('.x.....'), new Set(['k1']), false);
      expect(keys(w.shown)).toEqual(['k0', 'k1', 'k2', 'k3', 'k4']);
      expect(w.more).toBe(2);
      expect(keys(taskWindow(rows('.x.....'), new Set(), false).shown)).toEqual(['k0', 'k2', 'k3', 'k4', 'k5']);
    });

    it('lượt đang chờ nhận không nằm khuất sau Xem thêm, vẫn giữ thứ tự', () => {
      const list = rows('.......').map((r, i) => ({ ...r, ready: i === 6 }));
      const w = taskWindow(list, new Set(), false);
      expect(keys(w.shown)).toEqual(['k0', 'k1', 'k2', 'k3', 'k6']);
      expect(w.more).toBe(2);
    });

    it('báo xong khi mọi việc đã làm và không còn dòng nào đang rời đi', () => {
      expect(taskWindow(rows('xx'), new Set(), false)).toEqual({ shown: [], more: 0, allDone: true });
      expect(taskWindow(rows('xx'), new Set(['k1']), false).allDone).toBe(false);
      expect(taskWindow([], new Set(), false).allDone).toBe(false);
    });
  });

  it('nhiệm vụ thêm của sự kiện dùng cùng logo và cùng cách rút tên', () => {
    const q = { platform: 'zalo', title: 'Quan tâm Zalo OA Tubu Tree', reward: 2, kind: 'ZALO_OA', done: 0, max: 1 } as const;
    expect(questTask(q)).toEqual({ channel: 'zalo', name: 'Tubu Tree', hint: 'Theo dõi Zalo', reward: '+2' });
    expect(questTask({ ...q, platform: 'other', kind: 'INVITE', title: 'Mời bạn mới vào quay cùng', max: 3, done: 1 })).toMatchObject({ channel: 'invite', name: 'Mời bạn mới · 1/3' });
    expect(questTask({ ...q, platform: 'other', kind: 'SHARE_WIN', title: 'Chia sẻ quà vừa trúng' })).toMatchObject({ channel: 'share', name: 'Chia sẻ quà vừa trúng' });
  });

  it('đường lùi về trang cửa hàng có khi có việc Google Maps, đã làm hay chưa đều như nhau', () => {
    const list = (code: string, kind: WheelMission['kind']) => [{ title: '', collapsed: false, items: [m(code, 'x', { url: 'https://search.google.com/local/writereview?placeid=x', kind })] }];
    expect(mapsStoreUrl(list('FOLLOW_GOOGLEMAPS_TUBUTREE', 'open'))).toBe('https://maps.app.goo.gl/YvyHoDZ2NQi9TxuHA');
    expect(mapsStoreUrl(list('FOLLOW_GOOGLEMAPS_TUBUTREE', 'done'))).toBe('https://maps.app.goo.gl/YvyHoDZ2NQi9TxuHA');
    expect(mapsStoreUrl(list('FOLLOW_X_TUBUTREE', 'open'))).toBeNull();
  });

  it('chữ quanh việc Google Maps: lượt tính cho việc mở trang; không xin đánh giá, không xin 5 sao, không nhận là đã kiểm', () => {
    expect(wheelTaskCopy.mapsNote).toBe('Mở trang rồi quay lại đây là nhận được lượt, không phụ thuộc bạn có viết đánh giá hay chấm mấy sao.');
    const all = [wheelTaskCopy.visit, wheelTaskCopy.backMaps, wheelTaskCopy.mapsTitle, wheelTaskCopy.mapsNote, wheelTaskCopy.mapsStore, wheelTaskCopy.mapsStoreCopy].join(' ');
    expect(all).not.toMatch(/5 sao|năm sao|đánh giá tốt|đã đánh giá|cảm ơn|đánh giá giúp|viết đánh giá để/i);
  });
});

describe('lưới quà', () => {
  const p = (label: string, type: string, over: object = {}) => ({ id: label, label, type, d: '', angle: 0, text: '', fill: '', ...over }) as WheelState['prizes'][number];

  it('bỏ ô chúc may mắn, gộp quà trùng tên, giữ ảnh và lối vào trang món, kèm quà trong rương', () => {
    const gift = { imageUrl: 'https://x/1.jpg', slug: 'nuoc-giat' };
    expect(
      prizeTiles({
        prizes: [p('Nước giặt', 'PHYSICAL_GIFT', gift), p('Nước giặt', 'PHYSICAL_GIFT', gift), p('500 Điểm Xanh', 'POINTS'), p('Chúc may mắn lần sau', 'NONE')],
        milestones: [{ at: 3, name: 'Rương Bạc', labels: ['Rương Bạc: Giảm 15.000đ', '200 Điểm Xanh'], opened: false }],
      }),
    ).toEqual([
      { label: 'Nước giặt', type: 'PHYSICAL_GIFT', ...gift },
      { label: '500 Điểm Xanh', type: 'POINTS', imageUrl: null, slug: null },
      // Rương chỉ phát mã giảm giá hoặc điểm: không được vẽ thành hộp quà hiện vật.
      { label: 'Rương Bạc: Giảm 15.000đ', type: 'VOUCHER', imageUrl: null, slug: null },
      { label: '200 Điểm Xanh', type: 'POINTS', imageUrl: null, slug: null },
    ]);
  });
});
