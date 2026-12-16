import type { NoelActionProps } from './xmas-track';

/**
 * Tách khỏi `xmas-track` để chunk thẻ Noel ở Trang chủ và chunk Vườn không cùng import một tệp (tệp dùng chung hai chunk lazy bị bundler đẩy vào entry Mini).
 * `snowOn`: trạng thái SAU khi khách bấm.
 */
export function snowActionProps(snowOn: boolean): NoelActionProps {
  return { action: snowOn ? 'snow_on' : 'snow_off' };
}
