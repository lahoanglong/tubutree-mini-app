import { STORY_PARTS, type AssemblyStep, type ProductStoryConfig, type StoryPart, type StoryPhotoCrop } from '@tubutree/shared-types';
import { fillCopy } from '../shop-copy';

/** Một phần đã đủ câu và ảnh, sẵn để vẽ. */
export interface StoryPartView {
  part: StoryPart;
  heading: string;
  body: string;
  photoUrl: string;
  crop?: StoryPhotoCrop;
}

export interface StoryPartGap {
  part: StoryPart;
  missing: ('text' | 'photo')[];
}

/** Khoá viết thẳng để `inline-copy-loader` thay được: khoá ghép lúc chạy kéo cả bảng chữ vào Trang chủ, giỏ và thanh toán. */
const PART_HEADING: Record<StoryPart, () => string> = {
  what: () => fillCopy('story.part.what'),
  made: () => fillCopy('story.part.made'),
  use: () => fillCopy('story.part.use'),
  size: () => fillCopy('story.part.size'),
  who: () => fillCopy('story.part.who'),
};

export const storyPartHeading = (part: StoryPart): string => PART_HEADING[part]();

/** Bước của từng phần, theo thứ tự chuẩn; phần chưa có thì `undefined`. */
export function storyPartSteps(config: Pick<ProductStoryConfig, 'scenes'> | null | undefined): Record<StoryPart, AssemblyStep | undefined> {
  const steps = (config?.scenes ?? []).flatMap((s) => (s.kind === 'ingredient_assembly' ? s.steps : []));
  return Object.fromEntries(STORY_PARTS.map((p) => [p, steps.find((s) => s.part === p)])) as Record<StoryPart, AssemblyStep | undefined>;
}

const photoKey = (s: AssemblyStep): string => JSON.stringify([s.photoUrl, s.crop?.xPct, s.crop?.yPct, s.crop?.wPct]);

/** Phần còn thiếu câu hoặc ảnh. Hai phần dùng đúng một khung ảnh thì phần sau tính là thiếu ảnh. Rỗng là đủ. */
export function storyPartGaps(config: Pick<ProductStoryConfig, 'scenes'> | null | undefined): StoryPartGap[] {
  const steps = storyPartSteps(config);
  const used = new Set<string>();
  const gaps: StoryPartGap[] = [];
  for (const part of STORY_PARTS) {
    const s = steps[part];
    const missing: StoryPartGap['missing'] = [];
    if (!s?.body.trim()) missing.push('text');
    if (!s?.photoUrl || used.has(photoKey(s))) missing.push('photo');
    else used.add(photoKey(s));
    if (missing.length > 0) gaps.push({ part, missing });
  }
  return gaps;
}

/** Năm phần để vẽ, hoặc null khi còn thiếu bất kỳ phần nào: khách không bao giờ thấy câu chuyện nửa vời. */
export function storyParts(config: Pick<ProductStoryConfig, 'scenes'> | null | undefined): StoryPartView[] | null {
  if (!config || storyPartGaps(config).length > 0) return null;
  const steps = storyPartSteps(config);
  return STORY_PARTS.map((part) => {
    const { body, photoUrl, crop } = steps[part]!;
    return { part, heading: storyPartHeading(part), body, photoUrl: photoUrl!, ...(crop ? { crop } : null) };
  });
}

/** Tỉ lệ ngang/dọc của khung ảnh mỗi phần (khớp `aspect-ratio` của `.tubu-story-photo` ở hai app). */
export const STORY_PHOTO_RATIO = 4 / 3;

const pct = (n: number): string => `${Math.round(n * 100) / 100 || 0}%`;

/** Kiểu đặt ảnh (vị trí tuyệt đối trong khung 4:3) để chỉ lộ vùng `crop`; không có `crop` thì ảnh rộng bằng khung, lấy từ mép trên. */
export function photoStyle(crop: StoryPhotoCrop | undefined): { width: string; left: string; top: string } {
  const { xPct, yPct, wPct } = crop ?? { xPct: 0, yPct: 0, wPct: 100 };
  return { width: pct(10000 / wPct), left: pct((-xPct / wPct) * 100), top: pct((-yPct / (wPct / STORY_PHOTO_RATIO)) * 100) };
}

/** Bề rộng cả ảnh (CSS px) khi khung rộng `frame`: chọn bản đổi cỡ theo số này để vùng cắt vẫn nét. */
export const photoWidth = (crop: StoryPhotoCrop | undefined, frame: number): number => Math.round((frame * 100) / (crop?.wPct ?? 100));
