'use client';

import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { Leaf, ListChecks, Package } from 'lucide-react';
import { wasteCollectCopy, wasteGuestCopy, wasteRulesSheetCopy, wasteStepStrip, type WasteStepKind } from '@tubutree/app-core/waste-copy';
import { wasteCollectStripText, type WasteCollectGuide } from '@tubutree/app-core/waste-collect-guide';
import { Sheet } from '@/components/ui/sheet';
import { miniBtnSecondary } from '@/components/loyalty/mini-surface';

const STEP_ICON: Record<WasteStepKind, LucideIcon> = { pick: ListChecks, deliver: Package, points: Leaf };

/** Dải 3 bước có biểu tượng của màn Đổi rác (bản web của Mini `WasteStepStrip`, cùng lớp CSS ở waste-steps.css). */
export function WasteStepStrip({ flags, guide }: { flags: { dropoff: boolean; mailin: boolean }; guide?: WasteCollectGuide }) {
  const collect = guide ? wasteCollectStripText(guide) : null;
  const strip = (
    <ol className="tubu-waste-steps" aria-label={wasteRulesSheetCopy.stripLabel} data-testid="waste-step-strip">
      {wasteStepStrip(flags).map((s, i) => {
        const StepIcon = STEP_ICON[s.kind];
        return (
          <li key={s.kind} className="tubu-waste-step" data-step={s.kind}>
            <span className="tubu-waste-step-icon text-forest-700" aria-hidden="true">
              <StepIcon className="h-5 w-5" />
              <span className="tubu-waste-step-num">{i + 1}</span>
            </span>
            <span>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
  // Cờ `waste.collect_guide_enabled` tắt (không có `guide`): đúng dải cũ, không thêm phần tử nào.
  if (!collect) return strip;
  return (
    <>
      {strip}
      <p className="mt-2 text-xs text-stone-600" data-testid="waste-collect-line">
        <span className="font-semibold text-stone-900">{wasteCollectCopy.stripLead}</span>
        {`: ${collect}`}
      </p>
    </>
  );
}

export interface WasteRulesSheetProps {
  open: boolean;
  onClose: () => void;
  /** Các bước đầy đủ; rỗng thì không có mục Các bước (sheet mở từ bước chọn món chỉ cần điều kiện từng món). */
  steps?: readonly string[];
  /** Cách giao đang mở cho khách (tên + một dòng); rỗng thì không có mục Cách giao. */
  methods?: readonly { label: string; line: string }[];
  /** Điều kiện nhận từng món (`itemRuleNotes`): chữ đã rời khỏi thẻ món để thẻ chỉ còn tên, tỉ lệ và bộ đếm. */
  items?: readonly { name: string; notes: readonly string[] }[];
  /** Hướng dẫn thu gom (cờ `waste.collect_guide_enabled`): có thì mục "Tubu thu gom những loại này" thay mục điều kiện từng món (cùng điều kiện, kèm món sắp nhận và cân thu tận nhà). */
  guide?: WasteCollectGuide;
  rulesHref: string;
}

/** Sheet "Thể lệ" của màn Đổi rác (bản web của Mini `WasteRulesSheet`): các bước đầy đủ, cách giao đang mở, điều kiện từng món, lối sang trang Thể lệ. */
export function WasteRulesSheet({ open, onClose, steps = [], methods = [], items = [], guide, rulesHref }: WasteRulesSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={wasteRulesSheetCopy.title}
      footer={
        <Link href={rulesHref} onClick={onClose} className={`${miniBtnSecondary} w-full`}>
          {wasteGuestCopy.rulesLink}
        </Link>
      }
    >
      <div className="tubu-waste-rules" data-testid="waste-rules">
        {steps.length > 0 && (
          <section className="tubu-waste-rules-section">
            <h3 className="text-base font-semibold text-stone-900">{wasteRulesSheetCopy.stepsTitle}</h3>
            <ol className="tubu-waste-rules-steps text-sm text-stone-900">
              {steps.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </section>
        )}
        {methods.length > 0 && (
          <section className="tubu-waste-rules-section">
            <h3 className="text-base font-semibold text-stone-900">{wasteRulesSheetCopy.methodsTitle}</h3>
            <ul className="tubu-waste-rules-methods">
              {methods.map((m) => (
                <li key={m.label}>
                  <p className="text-sm font-semibold text-stone-900">{m.label}</p>
                  <p className="text-xs text-stone-600">{m.line}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
        {guide && (guide.accepted.length > 0 || guide.comingSoon.length > 0 || guide.pickupWeightText) && (
          <section className="tubu-waste-rules-section" data-testid="waste-collect-guide">
            <h3 className="text-base font-semibold text-stone-900">{wasteCollectCopy.title}</h3>
            <ul className="tubu-waste-rules-methods">
              {guide.accepted.map((it) => (
                <li key={it.id} data-testid="waste-collect-item">
                  <p className="text-sm font-semibold text-stone-900">{it.name}</p>
                  {it.notes.map((n) => (
                    <p key={n} className="text-xs text-stone-600">
                      {n}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
            {guide.comingSoon.length > 0 && (
              <p className="mt-2 text-xs text-stone-600" data-testid="waste-collect-soon">
                <span className="font-semibold text-stone-900">{wasteCollectCopy.comingSoon}</span>
                {`: ${guide.comingSoon.join(', ')}`}
              </p>
            )}
            {guide.pickupWeightText && (
              <p className="mt-2 text-xs text-stone-600" data-testid="waste-collect-pickup">
                {guide.pickupWeightText}
              </p>
            )}
          </section>
        )}
        {!guide && items.length > 0 && (
          <section className="tubu-waste-rules-section" data-testid="waste-rules-items">
            <h3 className="text-base font-semibold text-stone-900">{wasteRulesSheetCopy.itemsTitle}</h3>
            <ul className="tubu-waste-rules-methods">
              {items.map((it) => (
                <li key={it.name}>
                  <p className="text-sm font-semibold text-stone-900">{it.name}</p>
                  {it.notes.map((n) => (
                    <p key={n} className="text-xs text-stone-600">
                      {n}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}
