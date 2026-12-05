import { useMemo } from 'react';
import { resolveStoryV2, type StoryBrandInput, type StorySceneV2View, type StoryStepView } from '@tubutree/app-core/commerce/story-v2';
import { ecoFactText, hostOf } from '@tubutree/app-core/eco/fact-lines';
import { ecoGrams } from '@tubutree/app-core/eco/facts';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import '../../css/story-v2.css';

/**
 * Cảnh câu chuyện v2 ở trang chi tiết Mini App (cờ product_story.v2_enabled). Chunk tải lười: trang chỉ tải khi `wantsStoryV2` (story-v2-gate.ts) đúng, nên cờ tắt thì
 * gói đầu và trang y như cũ. Dùng chung `resolveStoryV2` với web: chỉ số liệu đã duyệt, bỏ loại đã hiện ở Điểm nổi bật, không có ghi chú quyền dùng. Webview Zalo không mở
 * link ngoài nên nguồn chỉ ghi tên miền bằng chữ (như khối Điểm nổi bật). Cảnh v1 trong cấu hình v2 không vào view v2 và không vẽ ở đây.
 */

export interface StoryScenesV2Props {
  config: unknown;
  ecoFacts: unknown;
  brand: StoryBrandInput | null | undefined;
  variationId: string | null | undefined;
  /** Loại số liệu khối Điểm nổi bật đang vẽ thật (`pdpShownEcoKinds`/hàng `pdpHighlights`). */
  shownEcoKinds?: readonly string[];
}

const source = (url: string): string | null => {
  const host = hostOf(url);
  return host ? fillCopy('eco.sourceOf', { host }) : null;
};

function Steps({ steps }: { steps: readonly StoryStepView[] }) {
  return (
    <ol className="tubu-story2-list">
      {steps.map((st, i) => {
        const src = source(st.source.url);
        return (
          <li key={`${i}-${st.title}`} data-testid="story2-step" className="tubu-story2-item">
            <p className="tubu-story2-text">{st.title}</p>
            {st.body ? <p className="tubu-story2-sub">{st.body}</p> : null}
            {src ? <p className="tubu-story2-source">{src}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}

function Block({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section data-testid={id} aria-label={title} className="tubu-story2-block">
      <h3 className="tubu-story2-title">{title}</h3>
      {children}
    </section>
  );
}

function renderScene(sc: StorySceneV2View, i: number): React.ReactNode {
  switch (sc.kind) {
    case 'facts_infographic': {
      const rows = sc.facts.flatMap((f) => {
        const line = ecoFactText({ ...f, variationId: null });
        const src = source(f.sourceUrl);
        if (!line || !src) return [];
        const grams = sc.display === 'number' && f.kind === 'PLASTIC_AVOIDED' ? ecoGrams(f.valueGrams) : null;
        return [
          <li key={f.id ?? `${f.kind}-${f.sourceUrl}`} data-testid="story2-fact" data-display={sc.display} className="tubu-story2-item">
            {grams ? <p className="tubu-story2-big">{grams}</p> : null}
            <p className="tubu-story2-text">{line}</p>
            <p className="tubu-story2-source">{src}</p>
          </li>,
        ];
      });
      return rows.length > 0 ? (
        <Block key={i} id="story2-facts" title={fillCopy('story2.facts')}>
          <ul className="tubu-story2-list">{rows}</ul>
        </Block>
      ) : null;
    }
    case 'brand_origin':
      return (
        <Block key={i} id="story2-brand" title={fillCopy('story2.brand')}>
          {sc.origin ? <p className="tubu-story2-text">{sc.origin}</p> : null}
          {sc.story ? <p className="tubu-story2-sub">{sc.story}</p> : null}
          {sc.storyImages?.map((src) => <img key={src} src={src} alt="" loading="lazy" decoding="async" className="tubu-story2-img" onError={hideBrokenImage} />)}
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

export function StoryScenesV2({ config, ecoFacts, brand, variationId, shownEcoKinds }: StoryScenesV2Props) {
  const view = useMemo(() => resolveStoryV2({ config, ecoFacts, brand, variationId, flagOn: true, shownEcoKinds }), [config, ecoFacts, brand, variationId, shownEcoKinds]);
  const blocks = view?.scenes.map(renderScene).filter(Boolean) ?? [];
  if (blocks.length === 0) return null;
  return (
    <div data-testid="story2-root" className="tubu-story2">
      {blocks}
    </div>
  );
}
