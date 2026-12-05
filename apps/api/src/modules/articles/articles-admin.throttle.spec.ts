import { ArticlesAdminController } from './articles-admin.controller';

const limitOf = (name: keyof ArticlesAdminController) => ({
  limit: Reflect.getMetadata('THROTTLER:LIMITdefault', ArticlesAdminController.prototype[name]),
  ttl: Reflect.getMetadata('THROTTLER:TTLdefault', ArticlesAdminController.prototype[name]),
});

describe('ArticlesAdminController: trần riêng cho route gọi LLM', () => {
  it.each(['aiDraft', 'aiSeoDraft'] as const)('%s có trần riêng thấp hơn mặc định 300/phút', (name) => {
    const { limit, ttl } = limitOf(name);
    expect(typeof limit).toBe('number');
    expect(limit).toBeLessThanOrEqual(10);
    expect(ttl).toBe(60_000);
  });
});
