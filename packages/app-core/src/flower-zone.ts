/**
 * Khu Hoa & Quà tặng. Logic thuần nằm ở `@tubutree/shared-types` (API không import app-core); tệp này giữ đường `@tubutree/app-core/flower-zone`
 * cho web và Mini App.
 */
export {
  FLOWER_ZONE_FLAG,
  FLOWER_FULFILLMENT_PARTNER,
  FLOWER_BADGE_TEXT,
  FLOWER_STOREFRONT_SLUG,
  FLOWER_ZONE_PATH,
  FLOWER_PRODUCT_SLUG_PREFIX,
  FLOWER_OCCASIONS,
  flowerOccasionTags,
  isFlowerProductSlug,
  CARD_MESSAGE_MAX,
  RECIPIENT_NAME_MIN,
  RECIPIENT_NAME_MAX,
  FLOWER_DELIVERY_SLOTS,
  FLOWER_LEGACY_SLOTS,
  FLOWER_CARD_TEMPLATES,
  FLOWER_DELIVERY_WINDOW,
  FLOWER_LEAD_MINUTES,
  FLOWER_MAX_DAYS_AHEAD,
  flowerDateHint,
  flowerSlotAvailable,
  pickFlowerSlotForDate,
  validateFlowerOrder,
  normalizeFlowerInput,
  buildFlowerFulfillmentPayload,
  isFlowerOrder,
  composeFlowerNote,
  storedFlowerOf,
  parseStoredFlower,
} from '@tubutree/shared-types';
export type {
  FlowerOccasionKey,
  FlowerDeliverySlot,
  FlowerOrderInput,
  FlowerOrderValue,
  FlowerOrderField,
  FlowerOrderResult,
  FlowerFulfillmentPayload,
  StoredFlower,
} from '@tubutree/shared-types';
