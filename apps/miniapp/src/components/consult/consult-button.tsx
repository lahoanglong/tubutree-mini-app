import { Suspense, lazy, useState } from 'react';
import { ORDERING_PAUSED_CTA, ORDERING_PAUSED_NOTICE_MINI } from'@tubutree/app-core/commerce/ordering-pause';
import { Button, type ButtonProps } from '../ui/button';
import { Text } from '../ui/text';

const ConsultSheet = lazy(() => import('./consult-sheet'));

export type ConsultButtonProps = Pick<ButtonProps, 'variant' | 'size' | 'fullWidth' | 'style' | 'className'>;

export function ConsultButton(props: ConsultButtonProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  return (
    <>
      <Button
        {...props}
        data-testid="consult-button"
        onPress={() => {
          setMounted(true);
          setOpen(true);
        }}
      >
        {ORDERING_PAUSED_CTA}
      </Button>
      {mounted && (
        <Suspense fallback={null}>
          <ConsultSheet open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

export function OrderingNotice() {
  return (
    <Text variant="caption" tone="secondary" as="p" data-testid="ordering-paused-notice">
      {ORDERING_PAUSED_NOTICE_MINI}
    </Text>
  );
}
