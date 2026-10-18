// The MoniSplit mark: two people forming an abstract M on a blue tile. Drawn on the
// same 1024 grid as the app icon so it matches the store listing exactly.
import { useId } from 'react';
import { MONISPLIT_BRAND } from '../../../src/brand';

export function BrandMark({ size = 40 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  const gradient = `brand-tile-${id}`;
  const figure = (mirror: boolean, fill: string) => {
    const m = (x: number) => (mirror ? 1024 - x : x);
    return (
      <g fill={fill} stroke={fill} strokeLinecap="round" clipPath={`url(#brand-${mirror ? 'right' : 'left'}-${id})`}>
        <circle cx={m(335)} cy={318} r={73} stroke="none" />
        <line x1={m(322)} y1={470} x2={m(322)} y2={718} strokeWidth={120} />
        <line x1={m(335)} y1={468} x2={512} y2={598} strokeWidth={110} />
      </g>
    );
  };
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={MONISPLIT_BRAND.blueTop} />
          <stop offset="1" stopColor={MONISPLIT_BRAND.blueDeep} />
        </linearGradient>
        <clipPath id={`brand-left-${id}`}><polygon points="0,0 659,0 363,1024 0,1024" /></clipPath>
        <clipPath id={`brand-right-${id}`}><polygon points="687,0 1024,0 1024,1024 391,1024" /></clipPath>
      </defs>
      <rect width="1024" height="1024" rx="230" fill={`url(#${gradient})`} />
      {figure(false, MONISPLIT_BRAND.white)}
      {figure(true, MONISPLIT_BRAND.cyan)}
    </svg>
  );
}
