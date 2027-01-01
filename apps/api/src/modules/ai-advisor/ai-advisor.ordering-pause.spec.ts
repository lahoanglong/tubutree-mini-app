import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AiAdvisorService } from './ai-advisor.service';
import { ORDERING_PAUSED_ADVISOR_NOTICE, OFFICIAL_MARKETPLACE_LINKS } from './ordering-paused-prompt';
import type { PrismaService } from '../../prisma/prisma.service';
import type { LlmClient } from './llm.client';
import type { FaqService } from '../faq/faq.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runInClientChannel } from '../../common/client-channel';

const MINI_NOTICE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng.';

const appCore = (file: string) => readFileSync(join(__dirname, '../../../../../packages/app-core/src', file), 'utf8');

async function systemPrompt(paused: boolean | Error) {
  const complete = jest.fn().mockResolvedValue('ok');
  const prisma = { product: { findMany: jest.fn().mockResolvedValue([]) }, user: { findUnique: jest.fn().mockResolvedValue({ phone: '0901234567', zaloId: 'z' }) } } as unknown as PrismaService;
  const llm = { isConfigured: () => true, complete } as unknown as LlmClient;
  const faq = { listActive: jest.fn().mockResolvedValue([]) } as unknown as FaqService;
  const config = {
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (paused instanceof Error) throw paused;
      return key === 'checkout.ordering_paused' ? paused : fallback;
    }),
  } as unknown as SystemConfigService;
  await new AiAdvisorService(prisma, llm, faq, undefined, config).chat('u1', 'mua thế nào');
  return (complete.mock.calls[0]![0] as { content: string }[])[0]!.content;
}

describe('AI tư vấn khi tạm ngưng đặt hàng', () => {
  it('prompt thêm câu đã duyệt và link gian hàng chính hãng; mở bán hoặc không đọc được khoá thì không thêm', async () => {
    const paused = await systemPrompt(true);
    expect(paused).toContain(ORDERING_PAUSED_ADVISOR_NOTICE);
    for (const c of OFFICIAL_MARKETPLACE_LINKS) expect(paused).toContain(c.url);
    for (const other of [false, new Error('db')] as const) {
      const open = await systemPrompt(other);
      expect(open).not.toContain(ORDERING_PAUSED_ADVISOR_NOTICE);
      expect(open).not.toContain('shopee.vn');
      expect(open).toBe(await systemPrompt(false));
    }
  });

  it('Mini App: câu không nói "trên web" và không có link sàn; mở bán thì prompt Mini không đổi', async () => {
    const mini = <T>(fn: () => T) => runInClientChannel({ miniapp: true, hideRestricted: false }, fn);
    const paused = await mini(() => systemPrompt(true));
    expect(paused).toContain(MINI_NOTICE);
    expect(paused).not.toContain(ORDERING_PAUSED_ADVISOR_NOTICE);
    for (const c of OFFICIAL_MARKETPLACE_LINKS) expect(paused).not.toContain(c.url);
    expect(paused).not.toContain('link gian hàng');
    expect(await mini(() => systemPrompt(false))).toBe(await systemPrompt(false));
    expect(appCore('commerce/ordering-pause.ts')).toContain(`ORDERING_PAUSED_NOTICE_MINI = '${MINI_NOTICE}'`);
  });

  it('câu và link trùng nguyên văn với nguồn của web (app-core)', () => {
    expect(appCore('commerce/ordering-pause.ts')).toContain(`ORDERING_PAUSED_NOTICE = '${ORDERING_PAUSED_ADVISOR_NOTICE}'`);
    const urls = [...appCore('channels/official-channels.ts').split('OFFICIAL_MARKETPLACES: readonly OfficialChannel[] = [')[1]!.split('];')[0]!.matchAll(/url: '([^']+)'/g)].map((m) => m[1]);
    expect(OFFICIAL_MARKETPLACE_LINKS.map((c) => c.url)).toEqual(urls);
  });
});
