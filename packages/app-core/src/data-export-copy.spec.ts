import { describe, expect, it } from 'vitest';
import { DATA_EXPORT_COPY, dataExportErrorText } from './data-export-copy';

describe('dataExportErrorText', () => {
  it('429 báo đã tải trong 24 giờ, 404 báo chưa mở, còn lại báo lỗi chung', () => {
    expect(dataExportErrorText(429)).toBe(DATA_EXPORT_COPY.tooSoon);
    expect(dataExportErrorText(404)).toBe(DATA_EXPORT_COPY.unavailable);
    expect(dataExportErrorText(500)).toBe(DATA_EXPORT_COPY.failed);
    expect(dataExportErrorText(undefined)).toBe(DATA_EXPORT_COPY.failed);
  });
});
