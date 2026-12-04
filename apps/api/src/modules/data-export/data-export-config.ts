/** Cờ xuất dữ liệu cá nhân của khách. Mặc định TẮT: tắt thì GET /me/data-export trả 404. */
export const DATA_EXPORT_ENABLED_KEY = 'me.data_export_enabled';

/** Luật ghi (SystemConfigService.JSON_RULES): máy chủ đọc đúng boolean true, chuỗi "true" sẽ lặng lẽ thành tắt nên bị từ chối ngay khi lưu. */
export const DATA_EXPORT_RULES: Record<string, (value: unknown) => string | null> = {
  [DATA_EXPORT_ENABLED_KEY]: (v) => (typeof v === 'boolean' ? null : 'phải là true/false (chuỗi "true" sẽ lặng lẽ thành tắt)'),
};
