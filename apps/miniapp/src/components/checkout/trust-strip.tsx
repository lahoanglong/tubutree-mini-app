import { useRef } from 'react';
import type { CheckoutTrustView } from '@tubutree/app-core/commerce/checkout-trust';
import { Box } from '../ui/box';
import { Phone } from 'lucide-react';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { callPhone } from '../../services/zmp-bridge';
import { haptic } from '../../utils/haptic';

/** Dòng VAT và dải cam kết dưới thẻ tổng tiền (cùng nội dung với web). Cả hai trống thì không thêm nút DOM nào. */
export function CheckoutTrust({ vatNote, strip }: { vatNote: string | null; strip: CheckoutTrustView | null }) {
  // Cầu nối gọi điện còn chạy thì cú chạm kế bị bỏ, khỏi mở hai cuộc gọi.
  const calling = useRef(false);
  const call = async (tel: string) => {
    if (calling.current) return;
    calling.current = true;
    try {
      haptic('light');
      await callPhone(tel);
    } finally {
      calling.current = false;
    }
  };
  if (!vatNote && !strip) return null;
  return (
    <Box px={4} pb={2} style={{ background: 'var(--color-bg-surface)' }}>
      {vatNote && (
        <Text variant="caption" tone="secondary" as="div" data-ds="checkout-vat-note">
          {vatNote}
        </Text>
      )}
      {strip && (
        <Box data-ds="checkout-trust-strip" role="list" aria-label={strip.groupAria} flex alignItems="center" style={{ flexWrap: 'wrap', columnGap: 'var(--space-inline-md)', rowGap: 'var(--space-inline-xs)' }}>
          {strip.items.map((it) => {
            if (it.tel) {
              const tel = it.tel;
              return (
                <Box key={it.key} role="listitem">
                  <Button variant="ghost" icon={Phone} style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }} onPress={() => call(tel)}>
                    {it.text}
                  </Button>
                </Box>
              );
            }
            return (
              <Box key={it.key} role="listitem">
                <Text variant="caption" tone="secondary" as="span">
                  {it.text}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
