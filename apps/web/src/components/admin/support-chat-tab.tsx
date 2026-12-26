'use client';

import { useState } from 'react';
import { SideDrawer, useNarrowScreen } from './side-drawer';
import { UserDetailDrawer } from './user-detail-drawer';
import { BridgeAlert } from './support-chat/bridge-alert';
import { ConversationDetail } from './support-chat/conversation-detail';
import { ConversationList } from './support-chat/conversation-list';

/** Chiều rộng từ đó hai cột (danh sách | tin) có chỗ: trùng điểm gãy `lg` của lưới bên dưới. */
const TWO_COLUMN_PX = 1024;

/**
 * Chat CSKH: hội thoại với khách (ADMIN + nhân viên CSKH). Nối Zalo nằm ở Cấu hình, ở đây chỉ báo một dòng khi mất kết nối.
 * Khổ hẹp mở hội thoại trong ngăn kéo toàn màn, để tin không nằm dưới cả danh sách.
 */
export function SupportChatTab({
  isAdmin,
  onOpenBridge,
  onOpenOrder,
  onOpenUserOrders,
}: {
  isAdmin: boolean;
  /** Sang chỗ nối lại Zalo; không truyền khi người xem không mở được Cấu hình. */
  onOpenBridge?: () => void;
  /** Mã đơn trong tin của khách: sang tab Đơn hàng mở đúng đơn đó. */
  onOpenOrder?: (code: string) => void;
  /** "Xem tất cả N đơn" trong hồ sơ khách: sang tab Đơn hàng lọc theo khách. */
  onOpenUserOrders?: (userId: string, label: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  // Hồ sơ khách mở chồng lên hội thoại (cùng kiểu tab Đơn hàng): đóng hồ sơ là về đúng hội thoại đang trả lời.
  const [profileId, setProfileId] = useState<string | null>(null);
  const narrow = useNarrowScreen(TWO_COLUMN_PX);
  const detail = (id: string) => <ConversationDetail key={id} id={id} onOpenUser={setProfileId} onOpenOrder={onOpenOrder} />;
  return (
    <div className="space-y-3">
      <BridgeAlert onOpenBridge={onOpenBridge} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <ConversationList selectedId={selected} onSelect={setSelected} />
        {narrow ? (
          selected && (
            <SideDrawer title="Hội thoại với khách" onClose={() => setSelected(null)}>
              {detail(selected)}
            </SideDrawer>
          )
        ) : selected ? (
          detail(selected)
        ) : (
          <p className="text-sm text-stone-500">Chọn một hội thoại để xem tin.</p>
        )}
      </div>
      {profileId && (
        <UserDetailDrawer userId={profileId} isAdmin={isAdmin} onClose={() => setProfileId(null)} onOpenOrder={onOpenOrder} onOpenUserOrders={onOpenUserOrders} />
      )}
    </div>
  );
}
