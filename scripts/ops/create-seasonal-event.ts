/**
 * Lối vào từ gốc repo. Phần việc nằm ở `apps/api/src/modules/event-wheel/create-event.cli.ts` (PROD chỉ có `dist/` nên không chạy file này trên PROD).
 *
 *   pnpm --filter @tubutree/api exec tsx ../../scripts/ops/create-seasonal-event.ts --file=<json|-> [--dry-run | --apply --confirm-db=<host:port/db>]
 */
import { main } from '../../apps/api/src/modules/event-wheel/create-event.cli';

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
