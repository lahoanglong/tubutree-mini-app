// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { checkStoryCompleteness } from '@tubutree/app-core/commerce/story-completeness';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { render, type Rendered } from '@/test-utils/dom';
import { StoryCompletenessPanel, storyPublication, type StoryPublication } from './story-completeness-panel';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

const on = fivePartStory();
const off = fivePartStory({ enabled: false });
const show = (publication: StoryPublication, drop = 0) => {
  const r = render(<StoryCompletenessPanel result={checkStoryCompleteness(fivePartStory({ drop }), { unsaved: false, baseline: null })} publication={publication} />);
  mounted.push(r);
  return r.container;
};
const text = (c: ParentNode, id: string) => c.querySelector(`[data-testid="${id}"]`)?.textContent ?? '';

describe('storyPublication', () => {
  it.each([
    ['không có gì', null, false, null, 'none'],
    ['chưa lưu, bản mẫu đang bật', null, true, on, 'runtime'],
    ['chưa lưu, bản mẫu tắt', undefined, true, off, 'none'],
    ['đã lưu, bật, đủ 5 phần', on, true, null, 'live'],
    ['đã lưu, bật, thiếu phần', on, false, null, 'incomplete'],
    ['đã lưu mà tắt thắng bản mẫu', off, true, on, 'draft'],
  ] as const)('%s', (_name, config, complete, fallback, want) => {
    expect(storyPublication(config, complete, fallback)).toBe(want);
  });
});

describe('StoryCompletenessPanel', () => {
  it.each([
    ['live', 'Đang bật công khai', 'khách đang thấy'],
    ['incomplete', 'Đã bật nhưng chưa hiện', 'khách chưa thấy'],
    ['draft', 'Bản nháp chờ duyệt', 'chưa hiển thị cho khách'],
    ['runtime', 'Đang hiện bản mẫu', 'khách đang thấy bản mẫu'],
    ['none', 'Chưa có câu chuyện', 'khách chưa thấy'],
  ] as const)('"%s": chip "%s" kèm lời nói rõ khách thấy gì', (state, label, note) => {
    const c = show(state);
    expect(c.querySelector('[data-testid="story-status"]')!.getAttribute('data-status')).toBe(state);
    expect(text(c, 'story-status')).toBe(label);
    expect(text(c, 'story-status-note')).toContain(note);
  });

  it('kết luận theo số phần thiếu, mỗi phần một dòng', () => {
    expect(text(show('live'), 'story-completeness-verdict')).toBe('Đủ 5 phần, mỗi phần có câu và ảnh.');
    const c = show('incomplete', 2);
    expect(text(c, 'story-completeness-verdict')).toContain('Còn 2 phần thiếu');
    expect(Array.from(c.querySelectorAll('[data-testid="story-check-row"]')).map((r) => r.getAttribute('data-state'))).toEqual(['ok', 'ok', 'ok', 'missing', 'missing']);
  });
});
