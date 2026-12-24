import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ api: { post: vi.fn() } }));

import { api } from './api';
import { reportLaunchLinkClick,__resetLinkClickForTest } from './affiliate-api';
import { __resetEntrySourceForTest } from '../utils/entry-source';

const post = vi.mocked(api.post);

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { id: 'o1', code: 'TUBU1' } });
});

describe('reportLaunchLinkClick — đếm lượt mở link CTV (D3-06)', () => {
  const launchWith = (search: string) => vi.stubGlobal('window', { location: { search, hash: '' } });

  beforeEach(() => {
    __resetEntrySourceForTest();
    __resetLinkClickForTest();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetEntrySourceForTest();
  });

  it('mở app bằng link có l= → báo đúng một lần mã link', async () => {
    launchWith('?ref=ABCD1234&l=aB3_x-9');
    post.mockResolvedValue({ data: { counted: true } });
    reportLaunchLinkClick();
    reportLaunchLinkClick();
    await Promise.resolve();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/affiliate/click', { shortCode: 'aB3_x-9' });
  });

  it('link không có l= (mã giới thiệu thường) → không báo gì', () => {
    launchWith('?ref=ABCD1234');
    reportLaunchLinkClick();
    expect(post).not.toHaveBeenCalled();
  });

  it('mở app trần → không báo gì', () => {
    launchWith('');
    reportLaunchLinkClick();
    expect(post).not.toHaveBeenCalled();
  });

  it('API lỗi → nuốt lỗi, không văng ra màn hình', async () => {
    launchWith('?ref=ABCD1234&l=aB3_x-9');
    post.mockRejectedValue(new Error('500'));
    expect(() => reportLaunchLinkClick()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});
