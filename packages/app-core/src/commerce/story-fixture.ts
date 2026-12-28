import { STORY_PARTS, type AssemblyStep, type ProductStoryConfig } from '@tubutree/shared-types';

/** Câu chuyện giả đủ 5 phần cho spec của hai app (không vào gói khách). `drop` bỏ bớt phần cuối để dựng câu chuyện thiếu. */
export function fivePartStory(over: { enabled?: boolean; drop?: number } = {}): ProductStoryConfig {
  const steps = STORY_PARTS.map((part): AssemblyStep => ({ title: part, body: `Câu của phần ${part}.`, layers: [], part, photoUrl: `https://cdn.test/${part}.jpg` }));
  return { version: 1, enabled: over.enabled ?? true, scenes: [{ kind: 'ingredient_assembly', steps: steps.slice(0, steps.length - (over.drop ?? 0)) }] };
}
