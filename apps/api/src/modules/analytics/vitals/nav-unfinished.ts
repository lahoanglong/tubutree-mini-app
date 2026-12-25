import type { PrismaService } from '../../../prisma/prisma.service';

/** Lượt chuyển trang không xong (`NAV` có `done` false) theo trang khách muốn tới và nhóm khung nhìn. */
export interface NavUnfinishedRow {
  route: string;
  viewport: string;
  /** Mọi lượt chuyển tới trang đó, xong hay không. */
  samples: number;
  unfinished: number;
}

/** Chỉ trang có ít nhất một lượt không xong, nhiều lượt nhất trước. Mốc thời gian là `receivedAt` (giờ máy chủ). */
export async function navUnfinished(
  prisma: Pick<PrismaService, '$queryRaw'>,
  opts: { since: Date; until: Date; limit: number },
): Promise<NavUnfinishedRow[]> {
  const rows = await prisma.$queryRaw<NavUnfinishedRow[]>`
    SELECT n.route, n.viewport, count(*)::int AS samples, (count(*) FILTER (WHERE n.done = 'false'))::int AS unfinished
    FROM (
      SELECT e.props->>'route' AS route, e.props->>'vp' AS viewport, e.props->>'done' AS done
      FROM analytics_events e
      WHERE e."eventName" = 'web_vital' AND e."receivedAt" >= ${opts.since} AND e."receivedAt" <= ${opts.until}
        AND e.props->>'name' = 'NAV' AND e.props->>'route' IS NOT NULL
    ) n
    GROUP BY n.route, n.viewport
    HAVING count(*) FILTER (WHERE n.done = 'false') > 0
    ORDER BY unfinished DESC, n.route, n.viewport
    LIMIT ${opts.limit}`;
  return rows.map((r) => ({ route: r.route, viewport: r.viewport, samples: Number(r.samples), unfinished: Number(r.unfinished) }));
}
