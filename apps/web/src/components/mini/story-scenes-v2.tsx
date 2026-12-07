'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import type { StoryFactView, StorySceneV2View, StoryStepView, StoryV2View } from '@tubutree/app-core/commerce/story-v2';
import { ecoFactText, hostOf } from '@tubutree/app-core/eco/fact-lines';
import { ecoGrams } from '@tubutree/app-core/eco/facts';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/**
 * Cảnh câu chuyện v2 của trang chi tiết web (cờ product_story.v2_enabled): bốn khối viết thành HTML thường (chữ có ngay trong SSR, không cần JS):
 * số liệu đã duyệt, về nhãn hàng, quy trình, cách dùng. Dữ liệu đã qua `resolveStoryV2` nên ghi chú quyền dùng không bao giờ tới đây. Cảnh v1 nằm trong
 * cấu hình v2 do khung câu chuyện cũ vẽ, không vẽ ở đây.
 */

const SOURCE_LINK = 'inline-flex min-h-11 items-center break-words text-sm font-semibold text-forest-700 underline';

function SourceLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={SOURCE_LINK}>
      {label}
    </a>
  );
}

function FactRow({ fact, display }: { fact: StoryFactView; display: 'bar' | 'ring' | 'number' }) {
  const host = hostOf(fact.sourceUrl);
  const line = ecoFactText({ ...fact, variationId: null });
  if (!host || !line) return null;
  const grams = fact.kind === 'PLASTIC_AVOIDED' ? ecoGrams(fact.valueGrams) : null;
  return (
    <li data-testid="story2-fact" data-display={display} className="grid min-w-0 grid-cols-1 gap-1 rounded-card border border-[var(--color-border-subtle)] p-3">
      {display === 'number' && grams ? <span className="text-2xl font-bold break-words text-[color:var(--color-text-brand)]">{grams}</span> : null}
      <span className="min-w-0 break-words text-sm text-[color:var(--color-text-primary)]">{line}</span>
      <SourceLink href={fact.sourceUrl} label={`${fillWebCopy('story2.source')} · ${host}`} />
    </li>
  );
}

function Steps({ steps }: { steps: readonly StoryStepView[] }) {
  return (
    <ol className="grid min-w-0 grid-cols-1 gap-3">
      {steps.map((st, i) => (
        <li key={`${i}-${st.title}`} data-testid="story2-step" className="grid min-w-0 grid-cols-1 gap-1">
          <span className="min-w-0 break-words font-semibold text-[color:var(--color-text-primary)]">{st.title}</span>
          {st.body ? <span className="min-w-0 break-words text-sm text-[color:var(--color-text-secondary)]">{st.body}</span> : null}
          {st.source.url.startsWith('https://') ? <SourceLink href={st.source.url} label={fillWebCopy('story2.source')} /> : null}
        </li>
      ))}
    </ol>
  );
}

function Block({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section data-testid={id} aria-label={title} className="grid min-w-0 grid-cols-1 gap-2">
      <h3 className="text-base font-bold text-[color:var(--color-text-primary)]">{title}</h3>
      {children}
    </section>
  );
}

function scene(sc: StorySceneV2View, i: number): React.ReactNode {
  switch (sc.kind) {
    case 'facts_infographic': {
      const rows = sc.facts.map((f) => <FactRow key={f.id ?? `${f.kind}-${f.sourceUrl}`} fact={f} display={sc.display} />).filter(Boolean);
      return rows.length > 0 ? (
        <Block key={i} id="story2-facts" title={fillCopy('story2.facts')}>
          <ul className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2">{rows}</ul>
        </Block>
      ) : null;
    }
    case 'brand_origin':
      return (
        <Block key={i} id="story2-brand" title={fillCopy('story2.brand')}>
          {sc.origin ? <p className="min-w-0 break-words text-sm font-semibold text-[color:var(--color-text-primary)]">{sc.origin}</p> : null}
          {sc.story ? <p className="min-w-0 break-words text-sm text-[color:var(--color-text-secondary)]">{sc.story}</p> : null}
          {sc.storyImages ? (
            <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2">
              {sc.storyImages.map((src) => (
                // eslint-disable-next-line @next/next/no-img-element -- ảnh nhãn hàng ngoài miền next/image, https đã kiểm ở resolver.
                <img key={src} src={src} alt="" loading="lazy" decoding="async" className="h-auto max-w-full rounded-card" onError={hideBrokenImage} />
              ))}
            </div>
          ) : null}
        </Block>
      );
    case 'process_timeline':
      return (
        <Block key={i} id="story2-process" title={fillCopy('story2.process')}>
          <Steps steps={sc.steps} />
        </Block>
      );
    case 'usage_steps':
      return (
        <Block key={i} id="story2-usage" title={fillCopy('story2.usage')}>
          <Steps steps={sc.steps} />
        </Block>
      );
    default:
      return null;
  }
}

export function StoryScenesV2({ view }: { view: StoryV2View }) {
  const blocks = view.scenes.map(scene).filter(Boolean);
  if (blocks.length === 0) return null;
  return (
    <div data-testid="story2-root" className="grid min-w-0 grid-cols-1 gap-5">
      {blocks}
    </div>
  );
}
