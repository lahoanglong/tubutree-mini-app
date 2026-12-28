'use client';

import { useId, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { submitB2bInquiry, type B2bInquiryReceipt } from '@tubutree/app-core/api/b2b-gifting';
import {
  B2B_COMPANY_MAX,
  B2B_GIFTING_KINDS,
  b2bFormErrors,
  type B2bGiftPhoto,
  b2bQtyHint,
  b2bTierRows,
  newB2bClientKey,
  parseB2bQty,
  type B2bField,
  type B2bGiftingKind,
  type B2bGiftingTier,
} from '@tubutree/app-core/commerce/b2b-gifting';
import { parseB2bPhone } from '@tubutree/shared-types';
import { fillB2b } from '@tubutree/app-core/b2b-gifting-copy';
import { PageHeader } from '@/components/ui/page-header';
import { Card } from '@/components/mini/card';
import { Chip } from '@/components/mini/chip';
import { KeyValueRow } from '@/components/mini/key-value-row';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { Button } from '@/components/mini/button';
import { EmptyState } from '@/components/mini/empty-state';
import { Heading, Text } from '@/components/mini/text';
import { GuestField } from '@/components/checkout/guest-field';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { PAGE_WIDE } from '@/lib/page-frame';
import BackLink from '@/components/back-link';
import { ProductThumbRow } from '@/components/mini/product-thumb';

const BODY: CSSProperties = { display: 'grid', gap: 'var(--space-stack-md)' };
const STACK: CSSProperties = { display: 'grid', gap: 'var(--space-stack-sm)' };
const CHIPS: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-inline-sm)' };
/**
 * Quà tặng doanh nghiệp trên web, cùng khối và số đo với Mini `/corporate-gifts`: bảng chiết khấu, ba ô (tên công ty, SĐT, số phần quà)
 * và một nút "Nhận báo giá". `tiers` do máy chủ đọc từ cấu hình công khai; cờ tắt thì page.tsx đã trả 404.
 */
export function CorporateGiftsView({ tiers, photos = [] }: { tiers: readonly B2bGiftingTier[]; photos?: readonly B2bGiftPhoto[] }) {
  const router = useRouter();
  const ids = { company: useId(), phone: useId(), qty: useId() };

  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [qtyRaw, setQtyRaw] = useState('');
  const [kind, setKind] = useState<B2bGiftingKind | null>(null);
  const [touched, setTouched] = useState<Partial<Record<B2bField, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [done, setDone] = useState<B2bInquiryReceipt | null>(null);
  const openedAt = useRef(Date.now());
  const clientKey = useRef(newB2bClientKey());
  const inFlight = useRef(false);
  const trapRef = useRef<HTMLInputElement>(null);

  const title = fillB2b('b2b.title');
  const goHome = () => router.push('/');

  if (done) {
    return (
      <div className={`${PAGE_WIDE} md:py-6`}>
        <BackLink href="/">← Trang chủ</BackLink>
        <PageHeader title={title} parentHref="/" className="md:mt-1" />
        <div role="status" data-testid="b2b-done" className="md:max-w-3xl">
          <EmptyState art="sprout" heading={fillB2b('b2b.done.title')} body={fillB2b('b2b.done.body', { pct: done.discountPct })} ctaLabel={fillB2b('b2b.done.cta')} onCta={goHome} />
        </div>
      </div>
    );
  }

  const qty = parseB2bQty(qtyRaw);
  const errors = b2bFormErrors({ company, phone, qty }, tiers);
  const shown = (f: B2bField) => (attempted || touched[f] ? errors[f] : undefined);
  const touch = (f: B2bField) => setTouched((t) => (t[f] ? t : { ...t, [f]: true }));
  const rows = b2bTierRows(tiers, qty);

  const submit = async () => {
    if (inFlight.current) return;
    if (Object.keys(errors).length > 0) {
      setAttempted(true);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setSendError(null);
    try {
      const receipt = await submitB2bInquiry(coreHttp, {
        companyName: company.trim(),
        phone: parseB2bPhone(phone) ?? phone,
        quantity: qty as number,
        ...(kind ? { kind } : {}),
        source: 'web',
        clientKey: clientKey.current,
        website: trapRef.current?.value ?? '',
        fillMs: Date.now() - openedAt.current,
      });
      setDone(receipt);
    } catch (e) {
      setSendError(actionErrorText(e) || fillB2b('b2b.err.send'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const field = (f: B2bField, id: string) => ({
    id,
    disabled: busy,
    'aria-invalid': shown(f) ? true : undefined,
    onBlur: () => touch(f),
    className: `${shown(f) ? ui.fieldError : ui.field} mt-1`,
  });

  return (
    <div className={`${PAGE_WIDE} pb-4 md:py-6`}>
      <BackLink href="/">← Trang chủ</BackLink>
      <PageHeader title={title} parentHref="/" className="md:mt-1" />
      <div style={BODY} className="pt-4 md:pt-2 md:max-w-3xl">
        <Text variant="body-sm" tone="secondary" as="p">
          {fillB2b('b2b.lead')}
        </Text>

        <ProductThumbRow items={photos} testId="b2b-photos" />
        <div role="group" aria-label={fillB2b('b2b.kindLabel')} style={CHIPS}>
          {B2B_GIFTING_KINDS.map((k) => (
            <Chip key={k} variant="choice" selected={kind === k} onPress={() => setKind((cur) => (cur === k ? null : k))}>
              {fillB2b(`b2b.kind.${k}`)}
            </Chip>
          ))}
        </div>

        <Card variant="outline" padding={16}>
          <section aria-labelledby="b2b-tiers-h" data-testid="b2b-tiers">
            <Heading id="b2b-tiers-h" variant="title-sm" font="ui" as="h2">
              {fillB2b('b2b.tiersTitle')}
            </Heading>
            {rows.map((r) => (
              <KeyValueRow key={r.key} label={r.range} value={r.pct} tone={r.active ? 'success' : 'primary'} emphasis={r.active} dataDs={r.active ? 'b2b-tier-active' : undefined} />
            ))}
          </section>
        </Card>

        <Card variant="outline" padding={16}>
          <form
            aria-labelledby="b2b-form-h"
            style={STACK}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Heading id="b2b-form-h" variant="title-sm" font="ui" as="h2">
              {fillB2b('b2b.formTitle')}
            </Heading>
            <GuestField id={ids.company} label={fillB2b('b2b.company')} error={shown('company')}>
              <input
                {...field('company', ids.company)}
                value={company}
                maxLength={B2B_COMPANY_MAX}
                autoComplete="organization"
                aria-describedby={shown('company') ? `${ids.company}-err` : undefined}
                onChange={(e) => setCompany(e.target.value)}
              />
            </GuestField>
            <GuestField id={ids.phone} label={fillB2b('b2b.phone')} error={shown('phone')}>
              <input
                {...field('phone', ids.phone)}
                value={phone}
                type="tel"
                inputMode="tel"
                maxLength={20}
                autoComplete="tel"
                aria-describedby={shown('phone') ? `${ids.phone}-err` : undefined}
                onChange={(e) => setPhone(e.target.value)}
              />
            </GuestField>
            <GuestField id={ids.qty} label={fillB2b('b2b.quantity')} error={shown('quantity')} hint={shown('quantity') ? undefined : b2bQtyHint(tiers, qty)}>
              <input
                {...field('quantity', ids.qty)}
                value={qtyRaw}
                inputMode="numeric"
                maxLength={7}
                aria-describedby={shown('quantity') ? `${ids.qty}-err` : `${ids.qty}-hint`}
                onChange={(e) => setQtyRaw(e.target.value)}
              />
            </GuestField>
            {/* Ô bẫy cho máy tự điền: ẩn khỏi người dùng và trình đọc màn hình, không nhận Tab. */}
            <div aria-hidden="true" className="sr-only">
              <label>
                Website
                <input ref={trapRef} name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
              </label>
            </div>
            {sendError && (
              <p role="alert" className={ui.error}>
                {sendError}
              </p>
            )}
            <div className="hidden md:block">
              <Button type="submit" loading={busy}>
                {fillB2b('b2b.submit')}
              </Button>
            </div>
          </form>
        </Card>
      </div>
      <StickyActionBar label={title}>
        <Button fullWidth loading={busy} onPress={() => void submit()}>
          {fillB2b('b2b.submit')}
        </Button>
      </StickyActionBar>
    </div>
  );
}
