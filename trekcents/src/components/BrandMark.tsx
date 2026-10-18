// The MoniSplit mark: two people forming an abstract M on a blue tile. Drawn on the
// same 1024 grid as the app icon so it matches the store listing exactly.
import React from 'react';
import { MONISPLIT_BRAND } from '../brand';
import Svg, { Circle, Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg';

export function BrandMark({ size = 32 }: { size?: number }) {
  const figure = (mirror: boolean, fill: string) => {
    const m = (x: number) => (mirror ? 1024 - x : x);
    return (
      <>
        <Circle cx={m(335)} cy={318} r={73} fill={fill} />
        <Line x1={m(322)} y1={470} x2={m(322)} y2={718} stroke={fill} strokeWidth={120} strokeLinecap="round" />
        <Line x1={m(335)} y1={468} x2={m(444)} y2={548} stroke={fill} strokeWidth={110} strokeLinecap="round" />
      </>
    );
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Defs>
        <LinearGradient id="brandTile" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={MONISPLIT_BRAND.blueTop} />
          <Stop offset="1" stopColor={MONISPLIT_BRAND.blueDeep} />
        </LinearGradient>
      </Defs>
      <Rect width={1024} height={1024} rx={230} fill="url(#brandTile)" />
      {figure(false, MONISPLIT_BRAND.white)}
      {figure(true, MONISPLIT_BRAND.cyan)}
    </Svg>
  );
}
