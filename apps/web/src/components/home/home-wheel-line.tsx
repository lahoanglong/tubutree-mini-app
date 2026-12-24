import Link from 'next/link';
import { ChevronRight, Gift } from 'lucide-react';
import { CAMPAIGN_WHEEL_TARGET } from '@tubutree/shared-types';
import { homeText } from '@/lib/home-text';
import { Icon, Text } from '@/components/mini';

/** Lối vào vòng quay ở đầu Trang chủ khi có sự kiện đang mở mà chưa có banner nào dẫn tới đó. */
export function HomeWheelLine() {
  return (
    <Link
      href={CAMPAIGN_WHEEL_TARGET}
      className="tubu-press flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-card)] border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] no-underline"
      style={{ padding: 'var(--space-stack-sm) var(--space-inline-md)' }}
    >
      <Icon icon={Gift} tone="brand" style={{ flex: 'none' }} />
      <span className="min-w-0 flex-1">
        <Text variant="body-sm" as="span" style={{ display: 'block', fontWeight: 600 }}>
          {homeText.wheelTitle}
        </Text>
        <Text variant="caption" tone="secondary" as="span" style={{ display: 'block' }}>
          {homeText.wheelHint}
        </Text>
      </span>
      <Icon icon={ChevronRight} size="sm" tone="current" />
    </Link>
  );
}
