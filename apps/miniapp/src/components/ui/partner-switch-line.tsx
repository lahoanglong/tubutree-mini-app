import { useNavigate } from 'zmp-ui';
import { ChevronRight } from 'lucide-react';
import { PARTNER_SWITCH } from '@tubutree/app-core/ctv-dashboard';
import { haptic } from '../../utils/haptic';
import { Button } from './button';
import { Icon } from './icon';

const TARGETS = {
  dealer: { path: '/dealer', label: PARTNER_SWITCH.toDealer },
  ctv: { path: '/affiliate', label: PARTNER_SWITCH.toCtv },
} as const;

/** Lối sang kênh còn lại (đại lý ↔ cộng tác viên), đặt ở cuối trang. */
export function PartnerSwitchLine({ to }: { to: keyof typeof TARGETS }) {
  const navigate = useNavigate();
  const { path, label } = TARGETS[to];
  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-stack-sm) var(--space-inset-page) var(--space-inset-page)' }}>
      <Button
        variant="ghost"
        onPress={() => {
          haptic('light');
          navigate(path);
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-stack-xs)', whiteSpace: 'nowrap' }}>
          {label}
          <Icon icon={ChevronRight} size="sm" />
        </span>
      </Button>
    </div>
  );
}
