import { redirect } from 'next/navigation';

/** Đường dẫn cũ của "Link rút gọn", nay là một tab của trang "Link". */
export default function ShortLinksRedirect() {
  redirect('/admin/link-ban-hang?tab=rut-gon');
}
