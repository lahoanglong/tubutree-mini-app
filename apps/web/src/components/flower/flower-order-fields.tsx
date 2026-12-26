'use client';

import { FlowerCardPreview } from './flower-card-preview';
import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  CARD_MESSAGE_MAX,
  FLOWER_CARD_TEMPLATES,
  FLOWER_DELIVERY_SLOTS,
  FLOWER_MAX_DAYS_AHEAD,
  flowerDateHint,
  flowerSlotAvailable,
  pickFlowerSlotForDate,
  validateFlowerOrder,
  type FlowerOrderField,
  type FlowerOrderInput,
} from '@tubutree/app-core/flower-zone';
import { flowerExpressCountdown } from '@tubutree/shared-types';
import { serverNow } from '@tubutree/app-core/server-clock';
import { useTickingNow } from '@/components/zone/food-cutoff-countdown';
import { useHydrated } from '@/lib/use-hydrated';
import { usePublicConfig } from '@/lib/use-public-config';
import './flower-zone.css';

import { FLOWER_CARD_EVENT, FLOWER_DRAFT_KEY } from './flower-draft';

export { FLOWER_DRAFT_KEY, readFlowerDraft } from './flower-draft';

const vnIso = (now: Date, plusDays = 0) => new Date(now.getTime() + 7 * 3_600_000 + plusDays * 86_400_000).toISOString().slice(0, 10);

interface FlowerOrderFieldsProps {
  /** `draft`: trang khu hoa, có nút lưu nháp. `checkout`: nằm trong thanh toán, báo giá trị lên cha, không nút riêng. */
  mode?: 'draft' | 'checkout';
  /** Giá trị ban đầu (thanh toán đọc nháp). */
  initial?: FlowerOrderInput;
  /** Chế độ thanh toán: gọi mỗi khi khách đổi ô, cha giữ giá trị để gửi cùng đơn. */
  onInput?: (input: FlowerOrderInput) => void;
  /** Chế độ thanh toán: hiện lỗi từng ô (cha bật sau khi khách bấm đặt mà còn thiếu). */
  showErrors?: boolean;
  disabled?: boolean;
  /**
   * Người nhận khách đã khai ở biểu mẫu của cha: hai ô người nhận hoa theo giá trị này cho tới khi khách tự gõ. Khi đang theo, `onInput` báo hai ô đó là
   * `null` để cha tự lấy giá trị mới nhất lúc gửi đơn.
   */
  contact?: { name: string; phone: string };
}

export function FlowerOrderFields({ mode = 'draft', initial, onInput, showErrors = false, disabled = false, contact }: FlowerOrderFieldsProps = {}) {
  const id = useId();
  const [card, setCard] = useState(initial?.cardMessage ?? '');
  const [ownName, setName] = useState(initial?.recipientName ?? null);
  const [ownPhone, setPhone] = useState(initial?.recipientPhone ?? null);
  const name = ownName ?? contact?.name ?? '';
  const phone = ownPhone ?? contact?.phone ?? '';
  const [date, setDate] = useState(initial?.deliveryDate ?? '');
  const [slot, setSlot] = useState(initial?.deliverySlot ?? '');
  const [photo, setPhoto] = useState(initial?.photoBeforeDelivery === true);
  const [hideSender, setHideSender] = useState(initial?.hideSender === true);
  const [submitErrors, setErrors] = useState<Partial<Record<FlowerOrderField, string>>>({});
  const [saved, setSaved] = useState(false);
  const checkout = mode === 'checkout';
  // Giờ máy chủ đã đồng bộ, chạy mỗi 30 giây: khung bị khoá, dòng đếm ngược và lỗi ô cùng một mốc với luật máy chủ.
  const now = useTickingNow(new Date());
  // Dòng đếm ngược đổi theo giờ: chỉ vẽ sau hydrate để HTML máy chủ và lượt hydrate đầu giống nhau (#418).
  const hydrated = useHydrated();
  const input: FlowerOrderInput = { cardMessage: card, recipientName: name, recipientPhone: phone, deliverySlot: slot, deliveryDate: date, photoBeforeDelivery: photo, hideSender };
  const off = usePublicConfig().zoneDaysOff?.flower;
  const live = validateFlowerOrder(input, now, off);
  const errors = checkout ? (showErrors && !live.ok ? live.errors : {}) : submitErrors;
  // Báo cha sau mỗi lần vẽ có đổi ô; cha so sánh giá trị nên không lặp vô hạn.
  const report = (patch: Partial<FlowerOrderInput>) => onInput?.({ ...input, ...(contact ? { recipientName: ownName, recipientPhone: ownPhone } : {}), ...patch });

  // Trợ lý viết thiệp ở khối ngay trên điền lời chúc vào đây; ở thanh toán ô này do cha giữ nên không nghe.
  useEffect(() => {
    if (checkout) return;
    const onCard = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === 'string') { setCard(text); setSaved(false); }
    };
    window.addEventListener(FLOWER_CARD_EVENT, onCard);
    return () => window.removeEventListener(FLOWER_CARD_EVENT, onCard);
  }, [checkout]);

  const length = [...card].length;
  // Hoả tốc trong ngày: chọn hôm nay thì một dòng đếm ngược tới khung sớm nhất còn kịp; hết khung hay chọn trúng ngày nghỉ thì mời chọn ngày khác.
  // Chưa chọn ngày thì không vẽ: lịch giao phía trên (trang khu, trang sản phẩm) đã nói câu này. Ô ngày đã báo lỗi thì không nhắc lại cùng câu.
  const today = vnIso(now);
  const dateHint = hydrated && !errors.deliveryDate ? flowerDateHint(date, now, off) : null;
  const counting = date === today && flowerExpressCountdown(now, off).open;

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateFlowerOrder({ cardMessage: card, recipientName: name, recipientPhone: phone, deliverySlot: slot, deliveryDate: date, photoBeforeDelivery: photo, hideSender }, new Date(serverNow()), off);
    if (!r.ok) {
      setErrors(r.errors);
      setSaved(false);
      return;
    }
    setErrors({});
    try {
      window.sessionStorage.setItem(FLOWER_DRAFT_KEY, JSON.stringify(r.value));
    } catch {
      /* trình duyệt chặn lưu: vẫn báo đã kiểm đủ ô, khách nhập lại ở bước sau */
    }
    setSaved(true);
  }

  const err = (f: FlowerOrderField) => (errors[f] ? <p className="fz-error" id={`${id}-${f}-err`} role="alert">{errors[f]}</p> : null);
  const bad = (f: FlowerOrderField) => (errors[f] ? { 'aria-invalid': true, 'aria-describedby': `${id}-${f}-err` } : {});

  return (
    <form className={`fz-form ${checkout ? 'fz-form-embedded' : ''}`} onSubmit={submit} noValidate aria-labelledby={`${id}-h`}>
      <fieldset className="fz-lock" disabled={disabled}>
      <div className="fz-form-head">
        <h2 id={`${id}-h`}>{checkout ? 'Thiệp & giờ giao hoa' : 'Soạn thiệp & hẹn giờ giao'}</h2>
        {!checkout && <p>Điền trước lời chúc và thông tin người nhận. Tiệm hoa dùng đúng các dòng này khi làm thiệp và giao hoa.</p>}
      </div>

      <div className="fz-field">
        <label htmlFor={`${id}-card`}>Lời chúc in thiệp <span>(không bắt buộc)</span></label>
        <div className="fz-chips" role="group" aria-label="Câu chúc có sẵn">
          {FLOWER_CARD_TEMPLATES.map((t) => (
            <button key={t.key} type="button" className={`fz-chip ${card === t.text ? 'is-on' : ''}`} aria-pressed={card === t.text} onClick={() => { setCard(t.text); setSaved(false); report({ cardMessage: t.text }); }}>
              {t.label}
            </button>
          ))}
        </div>
        <textarea id={`${id}-card`} rows={4} maxLength={CARD_MESSAGE_MAX + 40} value={card} onChange={(e) => { setCard(e.target.value); setSaved(false); report({ cardMessage: e.target.value }); }} placeholder="Chúc mừng sinh nhật mẹ, con yêu mẹ nhiều." {...bad('cardMessage')} />
        <p className={`fz-count ${length > CARD_MESSAGE_MAX ? 'is-over' : ''}`} aria-live="polite">{length}/{CARD_MESSAGE_MAX}</p>
        <FlowerCardPreview message={card} recipientName={name} />
        {err('cardMessage')}
      </div>

      <div className="fz-row">
        <div className="fz-field">
          <label htmlFor={`${id}-name`}>Tên người nhận hoa</label>
          <input id={`${id}-name`} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); report({ recipientName: e.target.value }); }} {...bad('recipientName')} />
          {err('recipientName')}
        </div>
        <div className="fz-field">
          <label htmlFor={`${id}-phone`}>Số điện thoại người nhận</label>
          <input id={`${id}-phone`} type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => { setPhone(e.target.value); setSaved(false); report({ recipientPhone: e.target.value }); }} {...bad('recipientPhone')} />
          {err('recipientPhone')}
        </div>
      </div>

      <div className="fz-field">
        <label htmlFor={`${id}-date`}>Ngày giao</label>
        <input id={`${id}-date`} type="date" min={today} max={vnIso(now, FLOWER_MAX_DAYS_AHEAD)} value={date} onChange={(e) => { const next = pickFlowerSlotForDate(e.target.value, slot, new Date(serverNow()), off); setDate(e.target.value); setSlot(next); setSaved(false); report({ deliveryDate: e.target.value, deliverySlot: next }); }} {...bad('deliveryDate')} />
        {err('deliveryDate')}
      </div>

      <fieldset className="fz-field fz-slots" aria-describedby={errors.deliverySlot ? `${id}-deliverySlot-err` : undefined}>
        <legend>Khung giờ giao hoa</legend>
        <div className="fz-slot-list">
          {FLOWER_DELIVERY_SLOTS.map((s) => (
            <label key={s} className={`fz-slot ${slot === s ? 'is-on' : ''}`}>
              <input type="radio" name={`${id}-slot`} value={s} checked={slot === s} disabled={!flowerSlotAvailable(date, s, now, off)} onChange={() => { setSlot(s); setSaved(false); report({ deliverySlot: s }); }} />
              {s.replace('-', ' – ')}
            </label>
          ))}
        </div>
        {dateHint && (
          <p className="fz-hint" data-testid="flower-express-hint" role={counting ? 'timer' : 'status'}>
            {dateHint}
          </p>
        )}
        {err('deliverySlot')}
      </fieldset>

      <label className="fz-check">
        <input type="checkbox" checked={photo} onChange={(e) => { setPhoto(e.target.checked); setSaved(false); report({ photoBeforeDelivery: e.target.checked }); }} />
        <span>Gửi ảnh bó hoa thực tế cho tôi duyệt trước khi giao</span>
      </label>
      <label className="fz-check">
        <input type="checkbox" checked={hideSender} onChange={(e) => { setHideSender(e.target.checked); setSaved(false); report({ hideSender: e.target.checked }); }} />
        <span>Ẩn tên tôi: không ghi tên người tặng trên thiệp và khi giao</span>
      </label>

      {!checkout && <button type="submit" className="fz-submit">Lưu thông tin giao hoa</button>}
      {!checkout && saved && <p className="fz-saved" role="status">Đã lưu trên máy này. Các ô đều hợp lệ.</p>}
      </fieldset>
    </form>
  );
}
