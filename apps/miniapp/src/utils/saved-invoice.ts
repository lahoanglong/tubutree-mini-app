export interface SavedInvoice {
  taxCode: string;
  companyName: string;
  address: string;
  email: string;
}

const KEY = 'tubu_invoice';
const EMPTY: SavedInvoice = { taxCode: '', companyName: '', address: '', email: '' };

/**
 * Hoá đơn VAT lần trước (đỡ nhập lại). Dữ liệu hỏng hoặc thiếu trường (bản cũ, sửa tay) không được làm sập màn thanh toán:
 * từng trường không phải chuỗi thì để trống, như web (`apps/web/src/lib/saved-invoice.ts`).
 */
export function loadSavedInvoice(): SavedInvoice {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Record<keyof SavedInvoice, unknown>> | null;
      if (p && typeof p === 'object') {
        return {
          taxCode: typeof p.taxCode === 'string' ? p.taxCode : '',
          companyName: typeof p.companyName === 'string' ? p.companyName : '',
          address: typeof p.address === 'string' ? p.address : '',
          email: typeof p.email === 'string' ? p.email : '',
        };
      }
    }
  } catch {
    /* dữ liệu hỏng hoặc chế độ riêng tư: nhập lại */
  }
  return { ...EMPTY };
}

export function saveInvoice(invoice: SavedInvoice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(invoice));
  } catch {
    /* hết dung lượng: lần sau nhập lại, không được làm hỏng đơn vừa đặt */
  }
}
