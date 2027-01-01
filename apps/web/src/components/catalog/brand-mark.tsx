// Nguồn: apps/miniapp/src/components/catalog/brand-mark.tsx
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

/** Logo thương hiệu trên thẻ dẫn về trang thương hiệu; chưa có logo thì chữ cái đầu. */
export function BrandMark({ name, logoUrl }: { name: string; logoUrl?: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-full bg-[var(--color-bg-subtle)] font-semibold text-[color:var(--color-text-brand)]"
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt="" loading="lazy" onError={hideBrokenImage} width={40} height={40} className="h-full w-full object-cover" />
      ) : (
        name.charAt(0)
      )}
    </span>
  );
}
