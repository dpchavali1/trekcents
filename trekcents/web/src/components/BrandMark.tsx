// The MoniSplit mark: two figures shaking hands on a blue tile. Drawn on the
// same 1024 grid as the app icon so it matches the store listing exactly.
import { useId } from 'react';

export function BrandMark({ size = 40 }: { size?: number }) {
  const gradient = `brand-tile-${useId().replace(/:/g, '')}`;
  const figure = (mirror: boolean, fill: string) => {
    const m = (x: number) => (mirror ? 1024 - x : x);
    return (
      <g fill={fill} stroke={fill} strokeLinecap="round">
        <circle cx={m(335)} cy={318} r={73} stroke="none" />
        <line x1={m(322)} y1={470} x2={m(322)} y2={718} strokeWidth={120} />
        <line x1={m(335)} y1={468} x2={m(444)} y2={548} strokeWidth={110} />
      </g>
    );
  };
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2648E2" />
          <stop offset="1" stopColor="#0E24B0" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="230" fill={`url(#${gradient})`} />
      {figure(false, '#F7F8FC')}
      {figure(true, '#60CDD6')}
    </svg>
  );
}
