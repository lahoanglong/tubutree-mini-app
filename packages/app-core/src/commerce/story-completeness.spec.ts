import { describe, expect, it } from 'vitest';
import { STORY_PARTS, type AssemblyStep, type ProductStoryConfig } from '@tubutree/shared-types';
import { checkStoryCompleteness } from './story-completeness';

const steps = (): AssemblyStep[] => STORY_PARTS.map((part, i) => ({ part, title: part, body: `Câu ${i}.`, layers: [], photoUrl: `https://a.test/${i}.jpg` }));
const config = (s = steps()): ProductStoryConfig => ({ version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps: s }] });

describe('checkStoryCompleteness', () => {
  it('đủ 5 phần: sẵn sàng, mỗi phần một dòng', () => {
    const r = checkStoryCompleteness(config(), { unsaved: false });
    expect(r.verdict).toBe('ready');
    expect(r.missing).toBe(0);
    expect(r.rows.map((x) => x.label)).toEqual(['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua']);
  });
  it('thiếu câu, thiếu ảnh, trùng khung ảnh, ảnh đã gỡ: chặn và nói rõ thiếu gì', () => {
    const s = steps();
    s[0] = { ...s[0]!, body: ' ' };
    s[1] = { ...s[1]!, photoUrl: undefined };
    s[3] = { ...s[3]!, photoUrl: s[2]!.photoUrl };
    const r = checkStoryCompleteness(config(s), { unsaved: false, photoAvailable: (u) => !u.endsWith('/4.jpg') });
    expect(r.verdict).toBe('blocked');
    expect(r.missing).toBe(4);
    expect(r.rows.map((x) => x.note)).toEqual(['chưa có câu', 'chưa có ảnh', 'có câu và ảnh', 'ảnh trùng khung với phần trước', 'ảnh đã chọn không còn trong ảnh sản phẩm']);
  });
  it('chưa có phần nào: cả 5 đều thiếu', () => {
    expect(checkStoryCompleteness({ version: 1, enabled: true, scenes: [] }, { unsaved: true }).missing).toBe(5);
  });
  it('nguồn: chưa lưu là mẫu; đã lưu thì chỉ phần khác mẫu tính là chỉnh tay', () => {
    expect(checkStoryCompleteness(config(), { unsaved: true }).rows.every((x) => x.source === 'auto')).toBe(true);
    const s = steps();
    s[2] = { ...s[2]!, body: 'Khác.' };
    expect(checkStoryCompleteness(config(s), { unsaved: false, baseline: config() }).rows.map((x) => x.source)).toEqual(['auto', 'auto', 'custom', 'auto', 'auto']);
  });
});
