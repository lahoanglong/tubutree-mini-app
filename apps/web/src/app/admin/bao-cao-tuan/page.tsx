import { redirect } from 'next/navigation';

/** Đường dẫn cũ của "Báo cáo tuần", nay là tab "Tuần" trong Báo cáo. */
export default function WeeklyReportRedirect() {
  redirect('/admin?tab=reportWeekly');
}
