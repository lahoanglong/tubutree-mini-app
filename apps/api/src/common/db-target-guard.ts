/**
 * TẠM (stub cùng chữ ký ý định với module dùng chung của T3): chốt DB đích cho script ghi dữ liệu. Khi `common/db-target-guard.ts` của T3 có SHA thì bỏ tệp này,
 * rebase lên nhánh T3 và chỉnh import ở `scripts/import-product-images.ts` + `catalog/product-images-import.core.ts`.
 *
 * Luật: thiếu/hỏng DATABASE_URL → dừng; khoá query lặp → dừng; `hostaddr` → dừng; `host` chỉ nhận khi là đường dẫn socket (bắt đầu bằng "/"); nhãn
 * `user@host:port/db` theo giá trị mà Prisma thật sự dùng (host socket thay hostname); kết nối bằng đúng `url` đã kiểm (datasources), mật khẩu không bao giờ vào nhãn.
 */
export const EXIT_USAGE = 2;

export class DbGuardError extends Error {
  readonly exitCode = EXIT_USAGE;
}

export interface DbTarget {
  label: string;
  url: string;
}

export function resolveDbTarget(databaseUrl: string | undefined): DbTarget {
  if (!databaseUrl) throw new DbGuardError('Thiếu DATABASE_URL: không biết sẽ ghi vào DB nào.');
  let u: URL;
  try {
    u = new URL(databaseUrl);
  } catch {
    throw new DbGuardError('DATABASE_URL không đọc được.');
  }
  const keys = [...u.searchParams.keys()];
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) throw new DbGuardError(`Từ chối: DATABASE_URL lặp khoá "${dup}" nên không biết giá trị nào được dùng.`);
  if (u.searchParams.has('hostaddr')) throw new DbGuardError('Từ chối: DATABASE_URL có tham số hostaddr nên không xác nhận được máy chủ thật.');
  const hostParam = u.searchParams.get('host');
  if (hostParam !== null && !hostParam.startsWith('/')) throw new DbGuardError('Từ chối: DATABASE_URL có tham số host không phải đường dẫn socket nên không xác nhận được máy chủ thật.');
  const host = hostParam ?? u.hostname;
  const user = decodeURIComponent(u.username);
  return { label: `${user ? `${user}@` : ''}${host}:${u.port || '5432'}${u.pathname}`, url: databaseUrl };
}

export function assertApplyAllowed(args: { apply: boolean; confirmDb: string | null }, target: DbTarget): void {
  if (args.apply && args.confirmDb !== target.label) throw new DbGuardError(`Kiểm lại đúng DB đích rồi chạy lại với --confirm-db=${target.label}`);
}
