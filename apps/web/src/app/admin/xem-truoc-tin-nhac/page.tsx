import { redirect } from 'next/navigation';

/** Đường dẫn cũ của "Xem trước tin nhắc", nay là tab "Xem trước" trong Mẫu thông báo. */
export default function ReminderPreviewRedirect() {
  redirect('/admin?tab=notificationTemplates#xem-truoc');
}
