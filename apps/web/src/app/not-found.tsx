import type { Metadata } from 'next';
import { NotFoundView } from './not-found-view';

// Tab trình duyệt phải nói rõ đây là trang không tồn tại; Next đã tự thêm noindex cho 404.
export const metadata: Metadata = { title: 'Không tìm thấy trang' };

export default function NotFound() {
  return <NotFoundView />;
}
