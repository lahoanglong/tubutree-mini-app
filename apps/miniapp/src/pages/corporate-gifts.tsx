import { useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Page, useNavigate } from 'zmp-ui';
import { giftLandingQuery } from '@tubutree/app-core/queries/bundle';
import { ProductThumbRow } from '../components/ui/product-thumb';
import { submitB2bInquiry, type B2bInquiryReceipt } from '@tubutree/app-core/api/b2b-gifting';
import {
  B2B_COMPANY_MAX,
  B2B_GIFTING_KINDS,
  b2bFormErrors,
  b2bGiftPhotos,
  b2bQtyHint,
  b2bTierRows,
  newB2bClientKey,
  parseB2bQty,
  type B2bField,
  type B2bGiftingKind,
} from '@tubutree/app-core/commerce/b2b-gifting';
import { parseB2bPhone } from '@tubutree/shared-types';
import { fillB2b } from '@tubutree/app-core/b2b-gifting-copy';
import { PageHeader } from '../components/ui/page-header';
import { Card } from '../components/ui/card';
import { Chip } from '../components/ui/chip';
import { Input } from '../components/ui/input';
import { KeyValueRow } from '../components/ui/key-value-row';
import { Skeleton } from '../components/ui/skeleton';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { Heading, Text } from '../components/ui/text';
import { usePublicConfig } from '../hooks/use-public-config';
import { useNotify } from '../hooks/use-notify';
import { getErrorMessage } from '../services/api';
import { coreHttp } from '../services/core-http';
import NotFoundPage from './not-found';

const PAGE_STYLE: CSSProperties = { background: 'var(--color-bg-canvas)', paddingBottom: 'calc(var(--sticky-bar-h, 6rem) + var(--space-stack-md))' };
const BODY: CSSProperties = { padding: 'var(--space-inset-page) var(--space-inset-page) 0', display: 'grid', gap: 'var(--space-stack-md)' };
const STACK: CSSProperties = { display: 'grid', gap: 'var(--space-stack-sm)' };
const CHIPS: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-inline-sm)' };
/**
 * Quà tặng doanh nghiệp (cờ `b2b.gifting_enabled`): bảng chiết khấu theo số phần quà, rồi ba ô (tên công ty, SĐT, số phần) và một nút
 * "Nhận báo giá". Dòng bảng khớp số đang gõ sáng lên. Cờ tắt thì như một đường dẫn không tồn tại, kể cả tên trang cũng không hiện. Cùng luật, chữ và bảng với web `/qua-tang-doanh-nghiep` (app-core `commerce/b2b-gifting`).
 */
export default function CorporateGiftsPage() {
  const cfg = usePublicConfig();
  const navigate = useNavigate();
  const { notify } = useNotify();
  const tiers = cfg.b2bGifting?.tiers;
  const giftsQ = useQuery({ ...giftLandingQuery(coreHttp), enabled: Boolean(tiers) });
  const photos = b2bGiftPhotos(giftsQ.data?.combos ?? []);

  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [qtyRaw, setQtyRaw] = useState('');
  const [kind, setKind] = useState<B2bGiftingKind | null>(null);
  const [touched, setTouched] = useState<Partial<Record<B2bField, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<B2bInquiryReceipt | null>(null);
  const openedAt = useRef(Date.now());
  const clientKey = useRef(newB2bClientKey());
  const inFlight = useRef(false);

  const title = fillB2b('b2b.title');
  if (!tiers) {
    if (cfg.isSettled) return <NotFoundPage />;
    return (
      <Page style={PAGE_STYLE}>
        <div style={BODY}>
          <Skeleton height={180} />
          <Skeleton height={220} />
        </div>
      </Page>
    );
  }

  if (done) {
    return (
      <Page style={PAGE_STYLE}>
        <PageHeader title={title} />
        <div role="status" data-testid="b2b-done">
          <EmptyState
            art="sprout"
            heading={fillB2b('b2b.done.title')}
            body={fillB2b('b2b.done.body', { pct: done.discountPct })}
            ctaLabel={fillB2b('b2b.done.cta')}
            onCta={() => navigate('/', { replace: true })}
          />
        </div>
      </Page>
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
    try {
      const receipt = await submitB2bInquiry(coreHttp, {
        companyName: company.trim(),
        phone: parseB2bPhone(phone) ?? phone,
        quantity: qty as number,
        ...(kind ? { kind } : {}),
        source: 'miniapp',
        clientKey: clientKey.current,
        website: '',
        fillMs: Date.now() - openedAt.current,
      });
      setDone(receipt);
    } catch (e) {
      notify({ type: 'error', text: getErrorMessage(e) || fillB2b('b2b.err.send') });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const fieldError = (id: string, msg: string | undefined) =>
    msg ? (
      <div id={id}>
        <Text variant="caption" tone="danger" as="p">
          {msg}
        </Text>
      </div>
    ) : null;

  return (
    <Page style={PAGE_STYLE}>
      <PageHeader title={title} />
      <div style={BODY}>
        <Text variant="body-sm" tone="secondary" as="p">
          {fillB2b('b2b.lead')}
        </Text>

        {/* Giữ chỗ lúc đang tải để hàng ảnh về không đẩy các nút bên dưới. */}
        {giftsQ.isLoading ? <Skeleton height={76} /> : <ProductThumbRow items={photos} testId="b2b-photos" />}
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
          <section aria-labelledby="b2b-form-h" style={STACK}>
            <Heading id="b2b-form-h" variant="title-sm" font="ui" as="h2">
              {fillB2b('b2b.formTitle')}
            </Heading>
            <div>
              <Input
                label={fillB2b('b2b.company')}
                value={company}
                maxLength={B2B_COMPANY_MAX}
                autoComplete="organization"
                status={shown('company') ? 'error' : ''}
                aria-describedby={shown('company') ? 'b2b-company-err' : undefined}
                onChange={(e) => setCompany(e.target.value)}
                onBlur={() => touch('company')}
                disabled={busy}
              />
              {fieldError('b2b-company-err', shown('company'))}
            </div>
            <div>
              <Input
                label={fillB2b('b2b.phone')}
                value={phone}
                type="tel"
                inputMode="tel"
                maxLength={20}
                autoComplete="tel"
                inputClassName="tubu-nums"
                status={shown('phone') ? 'error' : ''}
                aria-describedby={shown('phone') ? 'b2b-phone-err' : undefined}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => touch('phone')}
                disabled={busy}
              />
              {fieldError('b2b-phone-err', shown('phone'))}
            </div>
            <div>
              <Input
                label={fillB2b('b2b.quantity')}
                value={qtyRaw}
                inputMode="numeric"
                maxLength={7}
                inputClassName="tubu-nums"
                status={shown('quantity') ? 'error' : ''}
                aria-describedby="b2b-qty-hint"
                onChange={(e) => setQtyRaw(e.target.value)}
                onBlur={() => touch('quantity')}
                disabled={busy}
              />
              {shown('quantity') ? (
                fieldError('b2b-qty-hint', shown('quantity'))
              ) : (
                <div id="b2b-qty-hint" role="status" data-testid="b2b-qty-hint">
                  <Text variant="caption" tone="secondary" as="p">
                    {b2bQtyHint(tiers, qty)}
                  </Text>
                </div>
              )}
            </div>
          </section>
        </Card>
      </div>
      <StickyActionBar
        label={title}
        primary={
          <Button fullWidth loading={busy} onPress={() => void submit()} data-testid="b2b-submit">
            {fillB2b('b2b.submit')}
          </Button>
        }
      />
    </Page>
  );
}
