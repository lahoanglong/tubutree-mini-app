/**
 * Khung xem trước tấm thiệp chúc mừng, ngay dưới ô lời chúc của đơn Hoa La Vie Est Belle: khách thấy lời chúc sẽ in trên thiệp trông thế nào trước khi đặt.
 * CHỈ UI, thuần hiển thị: nhận chữ khách đang gõ, không gọi API, không đổi giá, không ghi gì. Chữ lấy đúng phần máy chủ sẽ in (xuống dòng giữ nguyên, trắng đầu/cuối cắt).
 * Chưa nhập lời chúc: khung nói rõ "thiệp để trống" (đơn vẫn đặt được, lời chúc không bắt buộc), không bịa lời mẫu.
 */
export interface FlowerCardPreviewProps {
  message: string;
  recipientName?: string;
}

export function FlowerCardPreview({ message, recipientName }: FlowerCardPreviewProps) {
  const text = message.trim();
  const to = recipientName?.trim();
  return (
    <figure className="fz-card-preview" data-testid="flower-card-preview" aria-label="Xem trước tấm thiệp">
      <figcaption className="fz-card-preview-cap">Xem trước thiệp</figcaption>
      <div className="fz-card-sheet" data-empty={text === '' ? 'true' : undefined}>
        {to ? <p className="fz-card-to">Gửi {to}</p> : null}
        {text === '' ? (
          <p className="fz-card-body fz-card-empty">Thiệp để trống (không có lời chúc in kèm)</p>
        ) : (
          <p className="fz-card-body">{text}</p>
        )}
        <p className="fz-card-from">La Vie Est Belle</p>
      </div>
    </figure>
  );
}
