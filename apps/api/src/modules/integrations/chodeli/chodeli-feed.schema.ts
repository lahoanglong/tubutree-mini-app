import { z } from 'zod';

/** Id of a Chodeli product: becomes part of a unique SKU, so only plain id characters pass. */
export const CHODELI_ID = /^[A-Za-z0-9_-]{1,64}$/;

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
/** NFC, no zero-width characters, trimmed: the form a stored name must have for a re-plan to see "no change". */
export const cleanText = (s: string): string => s.replace(INVISIBLE, '').normalize('NFC').trim();

const text = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));

/**
 * One item of GET /api/public/storefront-menu (chodeli: src/lib/pricing/public-storefront-menu.ts StorefrontMenuItem).
 * `price` stays unknown here on purpose: toVnd() judges it, so a bad price is reported by reason and never thrown.
 * Optional fields (image, summary, category) degrade instead of failing the row: a bad image must not keep an old price on sale.
 */
export const chodeliItemSchema = z.object({
  id: z.string().regex(CHODELI_ID),
  name: text(200),
  unit: text(40),
  price: z.unknown(),
  /** Giá khách lẻ (B2C): chỉ có khi ERP bật b2c (R51). Có thì là giá bán của Tubu; không có thì dùng `price`. */
  priceB2c: z.unknown().optional(),
  category: z.string().transform(cleanText).pipe(z.string().max(120)).catch(''),
  imageUrl: z.string().url().nullable().catch(null).optional(),
  publicSummary: z.string().nullable().catch(null).optional(),
});
export type ChodeliItem = z.infer<typeof chodeliItemSchema>;

/**
 * The envelope: `branch.code`, `source` and `items`. Each item is validated alone by the planner so one bad row cannot sink
 * the feed. Anything that is not this shape throws: a broken answer must never look like "everything left the menu".
 */
export const chodeliFeedSchema = z
  .object({
    branch: z.object({ code: z.string().min(1) }).passthrough(),
    source: z.literal('DAILY'),
    items: z.array(z.unknown()),
  })
  .passthrough();
