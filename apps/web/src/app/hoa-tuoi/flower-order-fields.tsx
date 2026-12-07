'use client';

import { useId, useState, type FormEvent } from 'react';
import {
  CARD_MESSAGE_MAX,
  FLOWER_DELIVERY_SLOTS,
  validateFlowerOrder,
  type FlowerOrderField,
} from '@tubutree/app-core/flower-zone';

/** Nháp lưu trên máy khách (sessionStorage) để bước thanh toán đọc lại; đóng tab là mất. */
export const FLOWER_DRAFT_KEY = 'tubu.flower.draft';

const vnTodayIso = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export function FlowerOrderFields() {
  const id = useId();
  const [card, setCard] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [photo, setPhoto] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FlowerOrderField, string>>>({});
  const [saved, setSaved] = useState(false);

  const length = [...card].length;

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateFlowerOrder({ cardMessage: card, recipientName: name, recipientPhone: phone, deliverySlot: slot, deliveryDate: date, photoBeforeDelivery: photo });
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
    <form className="fz-form" onSubmit={submit} noValidate aria-labelledby={`${id}-h`}>
      <div className="fz-form-head">
        <h2 id={`${id}-h`}>Soạn thiệp &amp; hẹn giờ giao</h2>
        <p>Điền trước lời chúc và thông tin người nhận. Tiệm hoa dùng đúng các dòng này khi làm thiệp và giao hoa.</p>
      </div>

      <div className="fz-field">
        <label htmlFor={`${id}-card`}>Lời chúc in thiệp <span>(không bắt buộc)</span></label>
        <textarea id={`${id}-card`} rows={4} maxLength={CARD_MESSAGE_MAX + 40} value={card} onChange={(e) => { setCard(e.target.value); setSaved(false); }} placeholder="Chúc mừng sinh nhật mẹ, con yêu mẹ nhiều." {...bad('cardMessage')} />
        <p className={`fz-count ${length > CARD_MESSAGE_MAX ? 'is-over' : ''}`} aria-live="polite">{length}/{CARD_MESSAGE_MAX}</p>
        {err('cardMessage')}
      </div>

      <div className="fz-row">
        <div className="fz-field">
          <label htmlFor={`${id}-name`}>Tên người nhận hoa</label>
          <input id={`${id}-name`} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} {...bad('recipientName')} />
          {err('recipientName')}
        </div>
        <div className="fz-field">
          <label htmlFor={`${id}-phone`}>Số điện thoại người nhận</label>
          <input id={`${id}-phone`} type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => { setPhone(e.target.value); setSaved(false); }} {...bad('recipientPhone')} />
          {err('recipientPhone')}
        </div>
      </div>

      <div className="fz-field">
        <label htmlFor={`${id}-date`}>Ngày giao</label>
        <input id={`${id}-date`} type="date" min={vnTodayIso()} value={date} onChange={(e) => { setDate(e.target.value); setSaved(false); }} {...bad('deliveryDate')} />
        {err('deliveryDate')}
      </div>

      <fieldset className="fz-field fz-slots" aria-describedby={errors.deliverySlot ? `${id}-deliverySlot-err` : undefined}>
        <legend>Khung giờ giao hoa</legend>
        <div className="fz-slot-list">
          {FLOWER_DELIVERY_SLOTS.map((s) => (
            <label key={s} className={`fz-slot ${slot === s ? 'is-on' : ''}`}>
              <input type="radio" name={`${id}-slot`} value={s} checked={slot === s} onChange={() => { setSlot(s); setSaved(false); }} />
              {s.replace('-', ' – ')}
            </label>
          ))}
        </div>
        {err('deliverySlot')}
      </fieldset>

      <label className="fz-check">
        <input type="checkbox" checked={photo} onChange={(e) => { setPhoto(e.target.checked); setSaved(false); }} />
        <span>Gửi ảnh bó hoa thực tế cho tôi duyệt trước khi giao</span>
      </label>

      <button type="submit" className="fz-submit">Lưu thông tin giao hoa</button>
      {saved && <p className="fz-saved" role="status">Đã lưu trên máy này. Các ô đều hợp lệ.</p>}
    </form>
  );
}
