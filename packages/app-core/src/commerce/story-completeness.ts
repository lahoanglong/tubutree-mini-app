import { STORY_PARTS, type ProductStoryConfig, type StoryPart } from '@tubutree/shared-types';
import { storyPartGaps, storyPartHeading, storyPartSteps } from './story-parts';

export type CheckState = 'ok' | 'missing';
/** `auto`: phần đang lấy từ bản mẫu, admin chưa sửa. `custom`: admin đã tự soạn hoặc sửa. */
export type CheckSource = 'auto' | 'custom';

export interface CompletenessRow {
  part: StoryPart;
  label: string;
  state: CheckState;
  source: CheckSource;
  note: string;
}

export interface StoryCompleteness {
  rows: CompletenessRow[];
  /** `blocked`: còn phần thiếu nên khách không thấy khối nào. `ready`: đủ 5 phần. */
  verdict: 'ready' | 'blocked';
  /** Số phần còn thiếu. */
  missing: number;
}

export interface CompletenessContext {
  /** Admin chưa lưu cấu hình riêng: mọi phần đang là bản mẫu. */
  unsaved: boolean;
  /** Bản mẫu của sản phẩm, để nhận ra phần đã lưu nhưng chưa ai sửa. */
  baseline?: ProductStoryConfig | null;
  /** false khi ảnh của phần trỏ tới ô ảnh sản phẩm không còn. Bỏ trống coi như còn. */
  photoAvailable?: (photoUrl: string) => boolean;
}

export function checkStoryCompleteness(config: ProductStoryConfig, ctx: CompletenessContext): StoryCompleteness {
  const steps = storyPartSteps(config);
  const base = storyPartSteps(ctx.baseline);
  const gaps = new Map(storyPartGaps(config).map((g) => [g.part, g.missing]));
  const rows = STORY_PARTS.map((part): CompletenessRow => {
    const step = steps[part];
    const same = step !== undefined && JSON.stringify([step.body, step.photoUrl, step.crop]) === JSON.stringify([base[part]?.body, base[part]?.photoUrl, base[part]?.crop]);
    const need: string[] = [];
    if (gaps.get(part)?.includes('text')) need.push('chưa có câu');
    if (gaps.get(part)?.includes('photo')) need.push(step?.photoUrl ? 'ảnh trùng khung với phần trước' : 'chưa có ảnh');
    else if (step?.photoUrl && ctx.photoAvailable?.(step.photoUrl) === false) need.push('ảnh đã chọn không còn trong ảnh sản phẩm');
    return { part, label: storyPartHeading(part), state: need.length > 0 ? 'missing' : 'ok', source: ctx.unsaved || same ? 'auto' : 'custom', note: need.join(', ') || 'có câu và ảnh' };
  });
  const missing = rows.filter((r) => r.state === 'missing').length;
  return { rows, verdict: missing > 0 ? 'blocked' : 'ready', missing };
}
