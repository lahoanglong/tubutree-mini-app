import type { Metadata } from 'next';
import { NotFoundLazy } from './not-found-lazy';

// Tab trình duyệt phải nói rõ đây là trang không tồn tại; Next đã tự thêm noindex cho 404.
export const metadata: Metadata = { title: 'Không tìm thấy trang' };

export default function NotFound() {
  return <NotFoundLazy />;
}
