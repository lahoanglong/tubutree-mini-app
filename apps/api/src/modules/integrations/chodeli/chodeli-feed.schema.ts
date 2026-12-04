import { z } from 'zod';

/** Id of a Chodeli product: becomes part of a unique SKU, so only plain id characters pass. */
export const CHODELI_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * One item of GET /api/public/storefront-menu (chodeli: src/lib/pricing/public-storefront-menu.ts StorefrontMenuItem).
 * `price` stays unknown here on purpose: toVnd() judges it, so a bad price is reported by reason and never thrown.
 */
export const chodeliItemSchema = z.object({
  id: z.string().regex(CHODELI_ID),
  name: z.string().trim().min(1).max(200),
  category: z.string().max(120).default(''),
  unit: z.string().trim().min(1).max(40),
  price: z.unknown(),
  imageUrl: z.string().url().nullable().optional(),
  publicSummary: z.string().max(5000).nullable().optional(),
});
export type ChodeliItem = z.infer<typeof chodeliItemSchema>;

/**
 * The envelope only needs `items`; each item is validated alone by the planner so one bad row cannot sink the feed.
 * Anything that is not this shape throws: a broken answer must never look like "everything left the menu".
 */
export const chodeliFeedSchema = z.object({ items: z.array(z.unknown()) }).passthrough();
