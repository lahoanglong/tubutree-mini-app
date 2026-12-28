import {
  WHEEL_ART as ART,
  WHEEL_BOX as BOX,
  WHEEL_ICON as ICON,
  WHEEL_IMG_Y,
  WHEEL_SLICE_R,
  wheelFacePalette,
  wheelItemLayout,
  wheelLights,
  wheelSlicePath,
} from '@tubutree/app-core/commerce/wheel-face';
import { wheelDecor, type DecorShape } from '@tubutree/app-core/commerce/wheel-decor';
import type { OpenWheel } from '@/lib/wheel-share-meta';

const WHEEL_PX = 500;

/** Tách tiêu đề thành cụm để "Giáng sinh", "Tubu Tree", "3 lượt" không bị ngắt đôi khi xuống dòng (satori đo sai bề rộng khi dùng dấu cách cứng). */
const titleChunks = (s: string) => s.match(/(?:Giáng sinh|Tubu Tree|\d+ lượt|miễn phí|[^\s:]+):?/g) ?? [s];

const shapes = (list: readonly DecorShape[] = []) => list.map((s, i) => <path key={i} d={s.d} fill={s.fill} transform={s.t} />);

/** Hàm trả thẻ SVG chứ không phải thành phần React: satori báo lỗi khi gặp thành phần bên trong `<svg>`. */
function glyph(type: OpenWheel['prizes'][number]['type'], r: number) {
  if (type === 'PHYSICAL_GIFT')
    return (
      <g>
        <circle r={r} fill={ART.white} />
        <g transform={`scale(${r / 85}) translate(-60 -64)`}>
          <rect x="18" y="48" width="84" height="62" rx="6" fill={ART.giftBox} />
          <rect x="12" y="34" width="96" height="18" rx="5" fill={ART.giftLid} />
          <rect x="52" y="34" width="16" height="76" fill={ART.giftRibbon} />
          <path d={ICON.bow} transform="translate(0 6)" fill={ART.giftRibbon} />
        </g>
      </g>
    );
  if (type === 'POINTS')
    return (
      <g>
        <circle r={r} fill={ART.coin[1]} stroke={ART.coinEdge} strokeWidth="1.2" />
        <path d={ICON.leaf} transform={`scale(${r / 20})`} fill={ART.leaf} />
      </g>
    );
  if (type === 'VOUCHER' || type === 'EXTRA_SPIN')
    return (
      <g>
        <circle r={r} fill={ART.ticketBg} stroke={ART.ticket} strokeWidth="1" />
        <path d={ICON.ticket} transform={`scale(${r / 14})`} fill={ART.ticket} />
      </g>
    );
  return (
    <g>
      <circle r={r} fill={ART.cloverBg} stroke={ART.cloverRing} strokeWidth="1" />
      <g transform={`scale(${r / 17.4}) rotate(45)`}>
        {[0, 90, 180, 270].map((a) => (
          <path key={a} d={ICON.petal} transform={`rotate(${a})`} fill={ART.clover} />
        ))}
      </g>
    </g>
  );
}

/**
 * Thẻ chia sẻ 1200x630 của trang quay: chữ bên trái, mặt vòng quay của chính sự kiện bên phải (cùng hình học và bảng màu với trang).
 * Dựng bằng satori: chỉ một phần CSS, và không vẽ được chữ trong SVG nên chữ "QUAY" nằm ở lớp div phủ lên tâm vòng.
 */
export function WheelShareCardImage({ wheel, title, description }: { wheel: OpenWheel; title: string; description: string }) {
  const pal = wheelFacePalette(wheel.event.themeKey);
  const decor = wheelDecor(wheel.event.themeKey);
  const n = wheel.prizes.length;
  const { imgR } = wheelItemLayout(n);
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', background: pal.stage[1], padding: '0 56px', fontFamily: 'BeVietnam' }}>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, paddingRight: 40 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: '0.25em', fontSize: title.length > 40 ? 56 : 64, lineHeight: 1.25, color: pal.title }}>
          {titleChunks(title).map((chunk, i) => (
            <div key={i} style={{ display: 'flex' }}>{chunk}</div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 28, fontSize: 30, lineHeight: 1.45, color: pal.sub }}>
          {description.split(/(?<=\.) /).map((sentence) => (
            <div key={sentence} style={{ display: 'flex' }}>{sentence}</div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', position: 'relative', width: WHEEL_PX, height: WHEEL_PX }}>
        <svg width={WHEEL_PX} height={WHEEL_PX} viewBox={`${-BOX} ${-BOX} ${BOX * 2} ${BOX * 2}`}>
          {shapes(decor?.corners)}
          <circle r="166" fill={pal.rim[1]} />
          <circle r="156" fill={pal.stage[2]} />
          {wheelLights(22, 156, !!decor).map((l, i) => (
            <circle key={i} cx={l.x} cy={l.y} r="3.4" fill={l.phase ? pal.lightOff : pal.lightOn} />
          ))}
          {shapes(decor?.rim)}
          <circle r="144" fill={pal.line} />
          {wheel.prizes.map((p, i) => (
            <g key={p.id}>
              <path d={wheelSlicePath(i, n, WHEEL_SLICE_R)} fill={n > 1 && n % 2 === 1 && i === n - 1 ? pal.sliceC : i % 2 ? pal.sliceB : pal.sliceA} stroke={pal.line} strokeWidth="1" />
              <g transform={`rotate(${((i + 0.5) * 360) / n}) translate(0 ${-WHEEL_IMG_Y})`}>
                {glyph(p.type, imgR)}
              </g>
            </g>
          ))}
          <circle r="42" fill={pal.rim[1]} />
          <circle r="36" fill={pal.hubB} />
          <path d="M-14 -168H14L0 -134Z" fill={pal.rim[0]} stroke={pal.rim[2]} strokeWidth="1.5" />
        </svg>
        <div style={{ position: 'absolute', left: 0, top: 0, width: WHEEL_PX, height: WHEEL_PX, display: 'flex', alignItems: 'center', justifyContent: 'center', color: pal.title, fontSize: 30 }}>QUAY</div>
      </div>
    </div>
  );
}
