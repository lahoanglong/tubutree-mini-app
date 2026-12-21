import { recordOaFollow } from './zalo-oa-follow';

function db() {
  const rows = new Map<string, { appUserId: string; oaUserId: string; followed: boolean }>();
  return {
    rows,
    zaloOaFollower: {
      upsert: jest.fn(async (a: any) => {
        const row = rows.get(a.where.appUserId);
        rows.set(a.where.appUserId, row ? { ...row, ...a.update } : a.create);
      }),
    },
  };
}

describe('recordOaFollow', () => {
  it('follow rồi unfollow: lưu id OA và trạng thái mới nhất theo user_id_by_app', async () => {
    const d = db();
    expect(await recordOaFollow(d as any, { event_name: 'follow', user_id_by_app: 'app1', follower: { id: 'oa1' } })).toBe(true);
    expect(d.rows.get('app1')).toEqual({ appUserId: 'app1', oaUserId: 'oa1', followed: true });
    expect(await recordOaFollow(d as any, { event_name: 'unfollow', user_id_by_app: 'app1', follower: { id: 'oa1' } })).toBe(true);
    expect(d.rows.get('app1')).toMatchObject({ followed: false });
  });

  it('sự kiện khác follow/unfollow không phải việc của hàm này', async () => {
    const d = db();
    expect(await recordOaFollow(d as any, { event_name: 'user_send_text' })).toBe(false);
    expect(d.zaloOaFollower.upsert).not.toHaveBeenCalled();
  });

  it('tên sự kiện trùng thuộc tính của Object (constructor, toString, __proto__) không bị coi là follow', async () => {
    const d = db();
    for (const event_name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(await recordOaFollow(d as any, { event_name, user_id_by_app: 'app1', follower: { id: 'oa1' } })).toBe(false);
    }
    expect(d.zaloOaFollower.upsert).not.toHaveBeenCalled();
  });

  it('thiếu id hoặc id sai kiểu (số vượt 2^53, object) thì bỏ qua êm', async () => {
    const d = db();
    expect(await recordOaFollow(d as any, { event_name: 'follow', follower: { id: 'oa1' } })).toBe(true);
    expect(await recordOaFollow(d as any, { event_name: 'follow', user_id_by_app: 2 ** 60, follower: { id: 'oa1' } })).toBe(true);
    expect(await recordOaFollow(d as any, { event_name: 'follow', user_id_by_app: 'a', follower: { id: { x: 1 } } })).toBe(true);
    expect(d.zaloOaFollower.upsert).not.toHaveBeenCalled();
  });
});
