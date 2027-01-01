import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

/** Logo thương hiệu trên thẻ dẫn về trang thương hiệu; chưa có logo thì chữ cái đầu. */
export function BrandMark({ name, logoUrl }: { name: string; logoUrl?: string | null }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: '2.5rem',
        height: '2.5rem',
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderRadius: 'var(--radius-pill)',
        background: 'var(--color-bg-subtle)',
        color: 'var(--color-text-brand)',
        fontWeight: 600,
      }}
    >
      {logoUrl ? <img src={logoUrl} alt="" loading="lazy" onError={hideBrokenImage} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : name.charAt(0)}
    </span>
  );
}
