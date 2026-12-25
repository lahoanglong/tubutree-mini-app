import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';

export const OG_MAX_THUMBS = 4;
const TILE = 236;
const GAP = 24;

/**
 * Ảnh xem trước 1200x630 khi dán link giỏ vào Zalo, dựng bằng satori (mọi khối nhiều con phải khai `display: 'flex'`). Không in giá: Zalo giữ
 * ảnh nhiều ngày, giá in trên ảnh sẽ lệch giá hôm nay.
 */
export function SharedCartOgCard({ count, thumbnails }: { count: number; thumbnails: string[] }) {
  const more = count - thumbnails.length;
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#f7f5ef', padding: 56, fontFamily: 'BeVietnam' }}>
      <div style={{ display: 'flex', fontSize: 68, color: '#1c2b22', lineHeight: 1.15 }}>{fillLazyCopy('cartShare.title')}</div>
      <div style={{ display: 'flex', fontSize: 38, color: '#5b6b60', marginTop: 10 }}>{fillLazyCopy('cartShare.sub', { n: count })}</div>
      <div style={{ display: 'flex', flex: 1, alignItems: 'center' }}>
        {thumbnails.map((src, i) => (
          <div key={i} style={{ display: 'flex', position: 'relative', width: TILE, height: TILE, marginRight: GAP }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} width={TILE} height={TILE} alt="" style={{ width: TILE, height: TILE, objectFit: 'cover', borderRadius: 28 }} />
            {more > 0 && i === thumbnails.length - 1 && (
              <div
                style={{ display: 'flex', position: 'absolute', right: 12, bottom: 12, padding: '6px 20px', borderRadius: 999, background: '#1c2b22', color: '#ffffff', fontSize: 34 }}
              >
                {`+${more}`}
              </div>
            )}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', fontSize: 32, color: '#2f5d3a' }}>Tubu Tree</div>
    </div>
  );
}
