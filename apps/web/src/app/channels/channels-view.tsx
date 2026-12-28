'use client';

// Thành phần Mini (Icon nhận component icon) là client: cả view chạy ở client, HTML vẫn dựng sẵn ở máy chủ.
import Link from 'next/link';
import {
  Camera,
  CircleCheck,
  CircleMinus,
  CircleX,
  ExternalLink,
  Gift,
  Headset,
  MessageCircle,
  Music2,
  PackageCheck,
  Phone,
  PlayCircle,
  ScanLine,
  Store,
  ThumbsUp,
  type LucideIcon,
} from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import {
  OFFICIAL_MARKETPLACES,
  OFFICIAL_SOCIALS,
  channelCompareRows,
  channelsClaimLine,
  channelsCopy,
  channelsReturnLine,
  channelsWelcomeLine,
  type ChannelKind,
  type CompareCell,
  type OfficialChannel,
} from '@tubutree/app-core/channels/official-channels';
import { Card, Heading, Icon, ListRow, Section, SectionHeader, Text } from '@/components/mini';
import { PageHeader } from '@/components/ui/page-header';
import { ui } from '@/lib/guest-ui';
import { PAGE_NARROW } from '@/lib/page-frame';
import { formatPhoneDisplay } from '@/lib/phone-display';

const KIND_ICON: Record<ChannelKind, LucideIcon> = {
  shopee: Store,
  lazada: Store,
  facebook: ThumbsUp,
  tiktok: Music2,
  youtube: PlayCircle,
  instagram: Camera,
};

const MARK: Record<CompareCell['mark'], { icon: LucideIcon; color: string; label: string }> = {
  yes: { icon: CircleCheck, color: 'var(--color-text-success)', label: 'Có' },
  partial: { icon: CircleMinus, color: 'var(--color-text-warning)', label: 'Có điều kiện' },
  no: { icon: CircleX, color: 'var(--color-text-tertiary)', label: 'Không' },
};

/** Cột tubutree.com tô nền nhạt để mắt dừng ở cột này trước. */
const WEB_COL_BG = 'var(--color-action-secondary-bg)';
const CELL = 'px-2 py-2.5 text-left align-top';
const ROW_LINE = '1px solid var(--color-border-subtle)';

function MarkCell({ cell, highlight }: { cell: CompareCell; highlight?: boolean }) {
  const m = MARK[cell.mark];
  return (
    <td className={CELL} style={highlight ? { background: WEB_COL_BG } : undefined}>
      <span className="flex items-start gap-1">
        <m.icon aria-hidden="true" className="mt-px h-4 w-4 flex-none" style={{ color: m.color }} />
        <Text variant="caption" tone={cell.mark === 'no' ? 'tertiary' : 'primary'}>
          <span className="sr-only">{m.label}: </span>
          {cell.text}
        </Text>
      </span>
    </td>
  );
}

function CompareTable({ config }: { config?: PublicConfig }) {
  const rows = channelCompareRows(config);
  return (
    <Card variant="outline" padding={0} style={{ overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }} data-testid="channels-compare">
        <caption className="sr-only">{channelsCopy('compareCaption')}</caption>
        <thead>
          <tr style={{ borderBottom: ROW_LINE }}>
            <th scope="col" className={`${CELL} hidden md:table-cell md:w-[22%]`}>
              <Text variant="label" tone="secondary">{channelsCopy('colBenefit')}</Text>
            </th>
            <th scope="col" className={CELL}>
              <Text variant="label" tone="secondary">{channelsCopy('colMarketplace')}</Text>
            </th>
            <th scope="col" className={CELL} style={{ background: WEB_COL_BG }}>
              <Text variant="label" tone="brand">{channelsCopy('colWeb')}</Text>
            </th>
          </tr>
        </thead>
        {/* Điện thoại: tên quyền lợi nằm cả hàng ngang vì cột nhãn riêng quá hẹp, chữ gãy đôi. Từ md đủ rộng cho cột nhãn. */}
        {rows.map((r, i) => (
          <tbody key={r.key} data-row={r.key} style={i < rows.length - 1 ? { borderBottom: ROW_LINE } : undefined}>
            <tr className="md:hidden">
              <th scope="rowgroup" colSpan={2} className="px-2 pt-2.5 text-left">
                <Text variant="body-sm" style={{ fontWeight: 600 }}>{r.label}</Text>
              </th>
            </tr>
            <tr>
              <th scope="row" className={`${CELL} hidden md:table-cell`}>
                <Text variant="body-sm" style={{ fontWeight: 600 }}>{r.label}</Text>
              </th>
              <MarkCell cell={r.marketplace} />
              <MarkCell cell={r.web} highlight />
            </tr>
          </tbody>
        ))}
      </table>
    </Card>
  );
}

function SupportBlock({ config }: { config?: PublicConfig }) {
  const hotline = config?.support?.hotline;
  const zalo = config?.tubuZaloPhone?.replace(/\D/g, '');
  const chatOn = config?.chat?.enabled === true;
  const lines: { icon: LucideIcon; text: string }[] = [
    { icon: Headset, text: channelsCopy('supportPeople') },
    { icon: PackageCheck, text: channelsReturnLine(config) },
    { icon: MessageCircle, text: channelsCopy('supportAdvice') },
  ];
  return (
    <Card variant="raised" padding={16}>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {lines.map((l) => (
          <li key={l.text} className="flex items-start gap-2">
            <Icon icon={l.icon} size="sm" tone="brand" />
            <Text variant="body-sm">{l.text}</Text>
          </li>
        ))}
      </ul>
      <div className="mt-3.5 flex flex-wrap gap-2">
        {chatOn && (
          <Link href="/ho-tro/chat" className={ui.btnPrimary}>
            {channelsCopy('supportChat')}
          </Link>
        )}
        {zalo && (
          <a href={`https://zalo.me/${zalo}`} target="_blank" rel="noopener noreferrer" className={chatOn ? ui.btnSecondary : ui.btnPrimary}>
            {channelsCopy('supportZalo')}
            <span className="sr-only"> {channelsCopy('opensNewTab')}</span>
          </a>
        )}
        {hotline && (
          <a href={`tel:${hotline.replace(/[^\d+]/g, '')}`} className={ui.btnSecondary}>
            <Phone aria-hidden="true" className="mr-1.5 h-4 w-4" />
            {channelsCopy('supportCall', { phone: formatPhoneDisplay(hotline) })}
          </a>
        )}
      </div>
    </Card>
  );
}

function ChannelList({ items, label }: { items: readonly OfficialChannel[]; label: string }) {
  return (
    <Card variant="outline" padding={0}>
      <ul aria-label={label} className="m-0 list-none px-3 py-0">
        {items.map((c, i) => (
          <li key={c.url} style={i < items.length - 1 ? { borderBottom: ROW_LINE } : undefined}>
            <a href={c.url} target="_blank" rel="noopener noreferrer" data-channel={c.kind} className="block text-inherit no-underline">
              <ListRow
                icon={<Icon icon={KIND_ICON[c.kind]} size="md" tone="muted" />}
                title={c.name}
                subtitle={
                  <>
                    {c.handle}
                    <span className="sr-only"> {channelsCopy('opensNewTab')}</span>
                  </>
                }
                trailing={<Icon icon={ExternalLink} size="sm" tone="muted" />}
              />
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * Trang Kênh chính thức (chỉ web). Thứ tự khối là chủ ý: lời mời mua thẳng trên web và bảng so sánh đứng trước, gian hàng sàn đứng sau
 * dạng hàng chữ nhạt, để khách biết Tubu có trên sàn (yên tâm hàng thật) mà vẫn chọn mua ở đây.
 */
export function ChannelsView({ config }: { config?: PublicConfig }) {
  const welcome = channelsWelcomeLine(config);
  const claim = channelsClaimLine(config);
  return (
    <main className={`${PAGE_NARROW} pb-8 pt-4`} data-testid="channels-page">
      <PageHeader title={channelsCopy('title')} subtitle={channelsCopy('intro')} backHref="/" />

      <Section id="channels-hero" label={channelsCopy('heroTitle')}>
        <Card variant="raised" padding={16}>
          <Heading variant="title-md" as="h2">
            {channelsCopy('heroTitle')}
          </Heading>
          <Text variant="body-sm" tone="secondary" as="p" className="mt-1">
            {channelsCopy('heroBody')}
          </Text>
          {welcome && (
            <p className="mb-0 mt-2.5 flex items-start gap-1.5" data-testid="channels-welcome">
              <Icon icon={Gift} size="sm" tone="brand" />
              <Text variant="body-sm" tone="brand" style={{ fontWeight: 600 }}>
                {welcome}
              </Text>
            </p>
          )}
          <Link href="/san-pham" className={`${ui.btnPrimary} mt-3.5 w-full`}>
            {channelsCopy('heroCta')}
          </Link>
        </Card>
      </Section>

      <Section id="channels-compare" spacing="section">
        <SectionHeader title={channelsCopy('compareTitle')} />
        <CompareTable config={config} />
      </Section>

      <Section id="channels-support" spacing="section">
        <SectionHeader title={channelsCopy('supportTitle')} />
        <SupportBlock config={config} />
      </Section>

      {claim && (
        <Section id="channels-claim" spacing="section" label={channelsCopy('claimTitle')}>
          <Card variant="flat" padding={16}>
            <Heading variant="title-sm" as="h2" font="ui">
              {channelsCopy('claimTitle')}
            </Heading>
            <Text variant="body-sm" tone="secondary" as="p" className="mt-1">
              {claim}
            </Text>
            <Link href="/quet-ma" className={`${ui.btnSecondary} mt-3`}>
              <ScanLine aria-hidden="true" className="mr-1.5 h-4 w-4" />
              {channelsCopy('claimCta')}
            </Link>
          </Card>
        </Section>
      )}

      <Section id="channels-marketplaces" spacing="section">
        <SectionHeader title={channelsCopy('marketplacesTitle')} subtitle={channelsCopy('marketplacesSub')} />
        <ChannelList items={OFFICIAL_MARKETPLACES} label={channelsCopy('marketplacesTitle')} />
      </Section>

      <Section id="channels-socials" spacing="section">
        <SectionHeader title={channelsCopy('socialsTitle')} subtitle={channelsCopy('socialsSub')} />
        <ChannelList items={OFFICIAL_SOCIALS} label={channelsCopy('socialsTitle')} />
      </Section>

      <Section id="channels-bottom" spacing="section" label={channelsCopy('bottomCta')}>
        <Link href="/san-pham" className={`${ui.btnPrimary} w-full`}>
          {channelsCopy('bottomCta')}
        </Link>
      </Section>
    </main>
  );
}
