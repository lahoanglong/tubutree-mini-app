'use client';

import { useState } from 'react';
import { MarketplaceCardNotice } from '@/components/admin/marketplace-card-notice';
import { BTN_PRIMARY, BTN_XS_SECONDARY, Field, INPUT_CLASS, ToneBadge, chipClass } from '@/components/admin/ui';
import { copyText } from '@/lib/copy-text';
import { downloadBlob, qrPngBlob } from '@/lib/insert-qr';
import { printInsertQrCard, sellerQrCardSvg } from '@/lib/insert-qr-card';
import { useFreeShipThreshold } from '@/lib/use-free-ship-threshold';
import { CHANNELS, SELLER_MESSAGES_APPROVED, activeSituations, buildSellerLink, sellerMessage, type ChannelKey } from './seller-link-kit';

/** Chọn người nhận và nơi gửi là có ngay link, mã QR, thẻ in và mẫu tin; không lưu gì lên máy chủ. */
export function SellerLinkDesk() {
  const [situations] = useState(() => activeSituations(Date.now()));
  const [situation, setSituation] = useState(situations[0]!);
  const [channel, setChannel] = useState<ChannelKey>(situation.channel);
  const [name, setName] = useState(situation.name);
  const [target, setTarget] = useState(situation.target);
  const [copied, setCopied] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const freeShipFrom = useFreeShipThreshold();
  const result = buildSellerLink({ channel, name, target });
  const message = result.ok && channel !== 'the' ? sellerMessage(situation, result.url, freeShipFrom) : null;

  const pick = (key: string) => {
    const s = situations.find((x) => x.key === key)!;
    setSituation(s);
    setChannel(s.channel);
    setName(s.name);
    setTarget(s.target);
    setFailure(null);
  };
  const copy = async (text: string) => {
    setFailure(null);
    if (await copyText(text)) setCopied(text);
    else {
      setCopied(null);
      setFailure('Chưa sao chép được. Bấm giữ vào chữ để chép tay.');
    }
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Trình duyệt không tạo được ảnh.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Tạo link" className="space-y-3 rounded-card border border-stone-200 bg-stone-0 p-4">
      <Field label="Gửi cho ai">
        <select name="situation" value={situation.key} onChange={(e) => pick(e.target.value)} className={`${INPUT_CLASS} min-h-11`}>
          {situations.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <div>
        <span id="seller-channel" className="text-xs font-medium text-stone-700">
          Gửi ở đâu
        </span>
        <div className="mt-1 flex flex-wrap gap-2" role="group" aria-labelledby="seller-channel">
          {CHANNELS.filter((c) => c.key !== 'the' || situation.key !== 'san').map((c) => (
            <button key={c.key} type="button" aria-pressed={channel === c.key} onClick={() => setChannel(c.key)} className={chipClass(channel === c.key)}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Tên link" hint="Mỗi nhóm hoặc đợt gửi một tên. Không ghi tên hay số điện thoại của khách.">
          <input name="link-name" value={name} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} className={`${INPUT_CLASS} min-h-11`} />
        </Field>
        <Field label="Trang mở ra" hint="Dán link tubutree.com hoặc đường dẫn, ví dụ /san-pham/…">
          <input name="target" value={target} maxLength={2048} autoComplete="off" spellCheck={false} onChange={(e) => setTarget(e.target.value)} className={`${INPUT_CLASS} min-h-11`} />
        </Field>
      </div>

      {result.ok ? (
        <>
          <p data-seller-url className="break-all rounded-control bg-stone-100 px-3 py-2 text-sm text-stone-900">
            {result.url}
          </p>
          <div data-card-print className="flex flex-wrap gap-2">
            {channel === 'the' && <MarketplaceCardNotice />}
            <button type="button" onClick={() => void copy(result.url)} className={`${BTN_PRIMARY} min-h-11`}>
              {copied === result.url ? 'Đã sao chép' : 'Sao chép link'}
            </button>
            <button type="button" disabled={busy} onClick={() => void run(async () => downloadBlob(await qrPngBlob(result.url), `qr-${result.link}.png`))} className={`${BTN_XS_SECONDARY} min-h-11`}>
              Tải mã QR
            </button>
            {channel === 'the' && (
              <button type="button" disabled={busy} onClick={() => void run(() => printInsertQrCard(sellerQrCardSvg(result.url, { unit: 'mm', freeShipFrom })))} className={`${BTN_XS_SECONDARY} min-h-11`}>
                In thẻ A6
              </button>
            )}
          </div>
        </>
      ) : (
        <p role="alert" className="text-xs text-danger-fg">
          {result.problem}
        </p>
      )}
      {failure && (
        <p role="alert" className="text-xs text-danger-fg">
          {failure}
        </p>
      )}

      {message && (
        <div data-seller-message className="space-y-2 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Mẫu tin</h2>
            {!SELLER_MESSAGES_APPROVED && <ToneBadge tone="warning">Bản nháp, chờ chủ duyệt</ToneBadge>}
          </div>
          <p className="break-words text-sm text-stone-700">{message}</p>
          <button type="button" disabled={!SELLER_MESSAGES_APPROVED} onClick={() => void copy(message)} className={`${BTN_XS_SECONDARY} min-h-11`}>
            {copied === message ? 'Đã chép tin' : 'Chép tin'}
          </button>
        </div>
      )}
    </section>
  );
}
