import type { ProductStoryConfig } from '@tubutree/shared-types';
import { publicImageRef } from '../../common/public-image';
import { stampStoryPhotos } from './story-photos';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const story = (photoUrl?: string): ProductStoryConfig => ({ version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 't', body: 'b', layers: [], part: 'what', ...(photoUrl ? { photoUrl } : {}) }] }] });
const photoOf = (c: ProductStoryConfig | null) => (c?.scenes[0]?.kind === 'ingredient_assembly' ? c.scenes[0].steps[0]!.photoUrl : undefined);

describe('stampStoryPhotos', () => {
  it('ảnh tải thẳng của chính món: đóng đúng mã v mà API công khai trả, kể cả khi mã cũ đã sai', () => {
    const want = publicImageRef('product', 'p1', 1, PNG);
    expect(photoOf(stampStoryPhotos(story('/public-image/product/p1/1'), 'p1', ['https://a.test/0.jpg', PNG]))).toBe(want);
    expect(photoOf(stampStoryPhotos(story('/public-image/product/p1/1?v=0000000000000000'), 'p1', ['https://a.test/0.jpg', PNG]))).toBe(want);
  });

  it('ô đang giữ link thường thì lưu link đó', () => {
    expect(photoOf(stampStoryPhotos(story('/public-image/product/p1/0'), 'p1', ['https://a.test/0.jpg']))).toBe('https://a.test/0.jpg');
  });

  it('ô không còn ảnh, hoặc ảnh không phục vụ được: null', () => {
    expect(stampStoryPhotos(story('/public-image/product/p1/3'), 'p1', [PNG])).toBeNull();
    expect(stampStoryPhotos(story('/public-image/product/p1/0'), 'p1', ['data:image/svg+xml;base64,PHN2Zy8+'])).toBeNull();
  });

  it('ảnh món khác, ảnh link và phần chưa có ảnh giữ nguyên', () => {
    for (const url of ['/public-image/product/p2/0?v=1234567890abcdef', 'https://a.test/x.jpg', undefined]) expect(photoOf(stampStoryPhotos(story(url), 'p1', []))).toBe(url);
  });
});
