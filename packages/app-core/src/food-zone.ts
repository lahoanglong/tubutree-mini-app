/** Khu Thực phẩm B2C "Giao bởi Chợ Deli": phần thuần nằm ở shared-types (API cũng dùng); đây là cửa vào cho Mini App và web, cùng spec ở food-zone.spec.ts. */
export {
  b2bPackGrams,
  CHODELI_BRAND,
  CHODELI_SKU_PREFIX,
  DEFAULT_RETAIL_RULES,
  FOOD_PARTNER_BADGE,
  FULFILLMENT_PARTNER_CHODELI,
  fulfillmentPartnerOfSkus,
  imageHygiene,
  isChodeliProduct,
  isChodeliSku,
  isWholePackUnit,
  retailPacks,
  stripB2bWords,
} from '@tubutree/shared-types';
export type { FoodZoneConfig, FulfillmentPartnerOfOrder, ImageHygieneOptions, ImageHygieneResult, ImageIssue, ImageProbe, RetailPack, RetailRules } from '@tubutree/shared-types';
