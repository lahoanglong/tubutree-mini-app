import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Phone } from 'lucide-react';
import { ORDERING_PAUSED_CTA } from '@tubutree/app-core/commerce/ordering-pause';
import { tubuZaloUrl } from '@tubutree/app-core/order-zalo';
import { BottomSheet } from '../ui/bottom-sheet';
import { Icon } from '../ui/icon';
import { ListRow } from '../ui/list-row';
import { DEFAULT_SUPPORT, fetchSupportContact } from '../../pages/about-data';
import { platformBridge } from '../../services/platform-bridge';
import { openExternal } from '../../services/zmp-bridge';
import { usePublicConfig } from '../../hooks/use-public-config';
import { formatPhoneDisplay } from '../../utils/phone';

export default function ConsultSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tubuZaloPhone } = usePublicConfig();
  const supportQ = useQuery({ queryKey: ['support-contact'], queryFn: fetchSupportContact, staleTime: 10 * 60_000 });
  const hotline = (supportQ.isError ? DEFAULT_SUPPORT : supportQ.data)?.hotline ?? null;
  const openZalo = () => {
    void (platformBridge.oa.available ? platformBridge.oa.openChat() : openExternal(tubuZaloUrl(tubuZaloPhone)));
  };
  return (
    <BottomSheet open={open} onClose={onClose} title={ORDERING_PAUSED_CTA}>
      <ListRow icon={<Icon icon={MessageCircle} tone="brand" />} title="Nhắn Zalo" onPress={openZalo} />
      {hotline && (
        <ListRow
          icon={<Icon icon={Phone} tone="brand" />}
          title={`Gọi ${formatPhoneDisplay(hotline)}`}
          onPress={() => platformBridge.callPhone(hotline)}
        />
      )}
    </BottomSheet>
  );
}
