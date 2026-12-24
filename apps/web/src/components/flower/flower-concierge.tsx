'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { FLOWER_BUDGETS, FLOWER_DEFAULT_BUDGET, pickFlowers, writeFlowerCard, type ConciergeOccasion, type ConciergeProduct, type ConciergeTone, type FlowerCardResult } from '@tubutree/app-core/api/concierge';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { coreHttp } from '@/lib/core-http';
import { ApiError } from '@/lib/client-api';
import { formatVnd } from '@/lib/format-vnd';
import { loginHref } from '@/lib/return-to';
import { FlowerThumb } from '@/app/hoa-tuoi/flower-thumb';
import { FLOWER_CARD_EVENT } from './flower-draft';
import './flower-zone.css';

const TONES: readonly { key: ConciergeTone; label: string }[] = [
  { key: 'am-ap', label: 'Ấm áp' },
  { key: 'vui', label: 'Vui tươi' },
  { key: 'trang-trong', label: 'Trang trọng' },
];

type ErrorKind = 'signIn' | 'error';

/** 401 = chưa đăng nhập: mời đăng nhập thay vì báo lỗi chung. */
const errorKind = (e: unknown): ErrorKind => (e instanceof ApiError && e.status === 401 ? 'signIn' : 'error');

/** Lỗi đặt ngay dưới nút vừa bấm: đặt cuối khối thì trên điện thoại nó nằm ngoài màn hình và khách tưởng bấm không ăn. */
function ConciergeError({ kind }: { kind: ErrorKind }) {
  return kind === 'signIn' ? (
    <p role="alert">
      {fillLazyCopy('concierge.signIn')} <Link href={loginHref('/hoa-tuoi')}>Đăng nhập</Link>
    </p>
  ) : (
    <p role="alert">{fillLazyCopy('concierge.error')}</p>
  );
}

/**
 * AI tư vấn chọn hoa theo dịp + ngân sách và viết thiệp, đặt trên trang /hoa-tuoi, gập sẵn thành một dòng để lưới hoa không bị đẩy xuống.
 * Chọn mẫu do máy chủ tính trên hàng thật còn tồn, khách chưa đăng nhập cũng xem được; AI chỉ viết lời chúc (cần đăng nhập; hỏng hay chưa bật thì ra
 * câu mẫu). Lời chúc đi vào ô thiệp của form đặt hoa qua sự kiện, không tự đặt đơn.
 * `occasions`: các dịp đang còn mẫu bán; dịp không có mẫu nào thì không mời, không dịp nào thì không có hộp.
 */
export function FlowerConcierge({ occasions }: { occasions: readonly ConciergeOccasion[] }) {
  const id = useId();
  const [chosen, setOccasion] = useState<ConciergeOccasion | null>(null);
  const occasion = chosen && occasions.includes(chosen) ? chosen : occasions[0];
  const [budget, setBudget] = useState<number>(FLOWER_DEFAULT_BUDGET);
  const [picks, setPicks] = useState<{ products: ConciergeProduct[]; overBudget: boolean } | null>(null);
  const [tone, setTone] = useState<ConciergeTone>('am-ap');
  const [recipient, setRecipient] = useState('');
  const [note, setNote] = useState('');
  const [card, setCard] = useState<FlowerCardResult | null>(null);
  const [used, setUsed] = useState(false);
  const [busy, setBusy] = useState<'pick' | 'card' | null>(null);
  const [error, setError] = useState<{ at: 'pick' | 'card'; kind: ErrorKind } | null>(null);

  if (!occasion) return null;

  async function onPick(occasion: ConciergeOccasion) {
    setBusy('pick');
    setError(null);
    try {
      setPicks(await pickFlowers(coreHttp, occasion, budget));
    } catch (e) {
      setError({ at: 'pick', kind: errorKind(e) });
    } finally {
      setBusy(null);
    }
  }

  async function onCard(occasion: ConciergeOccasion) {
    setBusy('card');
    setError(null);
    setUsed(false);
    try {
      setCard(await writeFlowerCard(coreHttp, { occasion, tone, ...(recipient.trim() && { recipient: recipient.trim() }), ...(note.trim() && { note: note.trim() }) }));
    } catch (e) {
      setError({ at: 'card', kind: errorKind(e) });
    } finally {
      setBusy(null);
    }
  }

  function applyCard(text: string) {
    window.dispatchEvent(new CustomEvent(FLOWER_CARD_EVENT, { detail: text }));
    setUsed(true);
  }

  return (
    <details className="fz-compose fz-fold" aria-label={fillLazyCopy('concierge.flowerTitle')} data-testid="flower-concierge">
      <summary>
        <h2>{fillLazyCopy('concierge.flowerTitle')}</h2>
      </summary>
      <p>{fillLazyCopy('concierge.flowerSub')}</p>

      <div className="fz-field">
        <span id={`${id}-occ`}>Dịp tặng</span>
        <div className="fz-chips" role="group" aria-labelledby={`${id}-occ`}>
          {FLOWER_OCCASIONS.filter((o) => occasions.includes(o.key)).map((o) => (
            <button key={o.key} type="button" className={`fz-chip ${occasion === o.key ? 'is-on' : ''}`} aria-pressed={occasion === o.key} onClick={() => setOccasion(o.key)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="fz-field">
        <span id={`${id}-bud`}>Ngân sách</span>
        <div className="fz-chips" role="group" aria-labelledby={`${id}-bud`}>
          {FLOWER_BUDGETS.map((b) => (
            <button key={b} type="button" className={`fz-chip ${budget === b ? 'is-on' : ''}`} aria-pressed={budget === b} onClick={() => setBudget(b)}>
              {formatVnd(b)}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className="fz-chip is-on" disabled={busy !== null} onClick={() => onPick(occasion)}>
        {busy === 'pick' ? '…' : fillLazyCopy('concierge.flowerGo')}
      </button>
      {error?.at === 'pick' && <ConciergeError kind={error.kind} />}

      {picks && (
        <div data-testid="flower-concierge-picks">
          {picks.products.length === 0 ? (
            <p className="fz-empty">{fillLazyCopy('concierge.flowerEmpty')}</p>
          ) : (
            <>
              <ul className="fz-grid">
                {picks.products.map((p) => (
                  <li key={p.id}>
                    <Link className="fz-card" href={`/san-pham/${p.slug}`}>
                      <div className="fz-frame">{p.thumbnail && <FlowerThumb src={p.thumbnail} alt={p.name} />}</div>
                      <h3 className="fz-name">{p.name}</h3>
                      <span className="fz-price">{formatVnd(p.price)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              {picks.overBudget && <p role="note">{fillLazyCopy('concierge.flowerOver')}</p>}
            </>
          )}
        </div>
      )}

      <h3>{fillLazyCopy('concierge.cardTitle')}</h3>
      <div className="fz-chips" role="group" aria-label="Giọng văn">
        {TONES.map((t) => (
          <button key={t.key} type="button" className={`fz-chip ${tone === t.key ? 'is-on' : ''}`} aria-pressed={tone === t.key} onClick={() => setTone(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="fz-field">
        <label htmlFor={`${id}-to`}>{fillLazyCopy('concierge.cardRecipient')}</label>
        <input id={`${id}-to`} type="text" maxLength={60} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
      </div>
      <div className="fz-field">
        <label htmlFor={`${id}-note`}>{fillLazyCopy('concierge.cardNote')}</label>
        <input id={`${id}-note`} type="text" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button type="button" className="fz-chip is-on" disabled={busy !== null} onClick={() => onCard(occasion)}>
        {busy === 'card' ? '…' : fillLazyCopy('concierge.cardGo')}
      </button>
      {error?.at === 'card' && <ConciergeError kind={error.kind} />}
      {card && (
        <div data-testid="flower-concierge-card">
          {card.source === 'template' && <p role="note">{fillLazyCopy('concierge.cardTemplate')}</p>}
          <ul>
            {card.cards.map((text) => (
              <li key={text}>
                <blockquote>{text}</blockquote>
                <button type="button" className="fz-chip" onClick={() => applyCard(text)}>{fillLazyCopy('concierge.cardUse')}</button>
              </li>
            ))}
          </ul>
          {used && <p role="status">{fillLazyCopy('concierge.cardUsed')}</p>}
        </div>
      )}

    </details>
  );
}
