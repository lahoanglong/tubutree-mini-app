// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSavedInvoice, saveInvoice } from './saved-invoice';

const EMPTY = { taxCode: '', companyName: '', address: '', email: '' };

describe('loadSavedInvoice (W93)', () => {
  beforeEach(() => localStorage.clear());

  it('chưa lưu → trống', () => {
    expect(loadSavedInvoice()).toEqual(EMPTY);
  });
  it('lưu rồi đọc lại đủ 4 trường', () => {
    const inv = { taxCode: '0319585995', companyName: 'Công ty A', address: '1 Đường B', email: 'a@b.vn' };
    saveInvoice(inv);
    expect(loadSavedInvoice()).toEqual(inv);
  });
  it('thiếu trường hoặc sai kiểu → trường đó để trống, không ném lỗi khi .trim()', () => {
    localStorage.setItem('tubu_invoice', JSON.stringify({ companyName: 'Công ty A', taxCode: 123, email: null }));
    const got = loadSavedInvoice();
    expect(got).toEqual({ ...EMPTY, companyName: 'Công ty A' });
    expect(() => got.taxCode.trim()).not.toThrow();
  });
  it('JSON hỏng, null, mảng, chuỗi → trống', () => {
    for (const raw of ['{oops', 'null', '"x"', '123']) {
      localStorage.setItem('tubu_invoice', raw);
      expect(loadSavedInvoice(), raw).toEqual(EMPTY);
    }
  });
});
