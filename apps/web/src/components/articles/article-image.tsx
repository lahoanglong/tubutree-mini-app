'use client';

import type { ImgHTMLAttributes } from 'react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

/** Ảnh trong Cẩm nang (thẻ bài, ảnh đại diện, ảnh trong thân bài): ảnh ở máy chủ ngoài hỏng thì ẩn, không hiện icon ảnh gãy. */
export function ArticleImage(props: ImgHTMLAttributes<HTMLImageElement>) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- ảnh bài ở máy chủ ngoài (blog, Cloudinary), next/image đang tắt tối ưu toàn web; alt do nơi gọi truyền
  return <img {...props} onError={hideBrokenImage} />;
}
