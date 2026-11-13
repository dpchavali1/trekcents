// Line icons drawn on a 24-unit grid, so they look the same on every phone
// (Unicode glyphs like ⚙ and ⋯ render differently per OS). Icons are
// decorative: the control that holds one carries the text label or
// accessibilityLabel.
import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

// [cx, cy, r, filled]
type Dot = readonly [number, number, number, boolean?];
const ICONS = {
  plus: { paths: ['M12 5v14', 'M5 12h14'] },
  close: { paths: ['M6 6l12 12', 'M18 6L6 18'] },
  check: { paths: ['M5 12.5l4.5 4.5L19 7'] },
  // Money in (you get back) and money out (you owe), the banking-app convention.
  arrowIn: { paths: ['M17 7L7 17', 'M16 17H7V8'] },
  arrowOut: { paths: ['M7 17L17 7', 'M8 7h9v9'] },
  pin: { paths: ['M12 16v5', 'M9 3h6l-1 6 3 3v2H7v-2l3-3z'] },
  eye: { paths: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z'], dots: [[12, 12, 3]] },
  eyeOff: { paths: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M4 4l16 16'], dots: [[12, 12, 3]] },
  chevronDown: { paths: ['M6 9l6 6 6-6'] },
  chevronLeft: { paths: ['M15 6l-6 6 6 6'] },
  chevronRight: { paths: ['M9 6l6 6-6 6'] },
  more: { dots: [[5, 12, 1.7, true], [12, 12, 1.7, true], [19, 12, 1.7, true]] },
  settings: { paths: ['M9.9 5.1 L10.4 2.5 L13.6 2.5 L14.1 5.1 L15.4 5.6 L17.5 4.2 L19.8 6.5 L18.4 8.6 L18.9 9.9 L21.5 10.4 L21.5 13.6 L18.9 14.1 L18.4 15.4 L19.8 17.5 L17.5 19.8 L15.4 18.4 L14.1 18.9 L13.6 21.5 L10.4 21.5 L9.9 18.9 L8.6 18.4 L6.5 19.8 L4.2 17.5 L5.6 15.4 L5.1 14.1 L2.5 13.6 L2.5 10.4 L5.1 9.9 L5.6 8.6 L4.2 6.5 L6.5 4.2 L8.6 5.6z'], dots: [[12, 12, 3]] },
  alert: { paths: ['M12 3.5L2.5 20h19L12 3.5z', 'M12 10v4.5'], dots: [[12, 17.3, 1.1, true]] },
  upload: { paths: ['M12 16V5', 'M7 10l5-5 5 5', 'M5 19h14'] },
  sync: { paths: ['M20 12a8 8 0 0 1-14.3 4.9', 'M4 12a8 8 0 0 1 14.3-4.9', 'M18.3 3.2v3.9h-3.9', 'M5.7 20.8v-3.9h3.9'] },
  users: { paths: ['M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5', 'M16 4.8a3.2 3.2 0 0 1 0 6.4', 'M17.5 13.7c2 .6 3.5 2.4 3.5 5.3'], dots: [[9, 8, 3.2]] },
  userPlus: { paths: ['M4 19c0-3.3 2.7-5.5 6-5.5 1.3 0 2.5.3 3.4.9', 'M18 13v6', 'M15 16h6'], dots: [[10, 8, 3.2]] },
  share: { paths: ['M12 15V4', 'M8 8l4-4 4 4', 'M7 11H5v9h14v-9h-2'] },
  tag: { paths: ['M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9z'], dots: [[8, 8, 1.3, true]] },
  removed: { paths: ['M9 9l6 6', 'M15 9l-6 6'], dots: [[12, 12, 9]] },
  clock: { paths: ['M12 7v5l3 2'], dots: [[12, 12, 9]] },
  search: { paths: ['M15.8 15.8l4.7 4.7'], dots: [[10.5, 10.5, 6.5]] },
  play: { paths: ['M8 5.5v13l10.5-6.5z'] },
  flag: { paths: ['M5 21V4', 'M5 4h12l-2.5 4 2.5 4H5'] },
  camera: { paths: ['M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z'], dots: [[12, 13.5, 3.5]] },
  receipt: { paths: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6'] },
  balance: { paths: ['M12 4v16', 'M8 20h8', 'M5 8h14', 'M5 8l-2.5 6a2.5 2.5 0 0 0 5 0z', 'M19 8l-2.5 6a2.5 2.5 0 0 0 5 0z'] },
  phone: { paths: ['M7.5 3h9a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M11 18h2'] },
  lock: { paths: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'] },
  textSize: { paths: ['M3 18l5-12 5 12', 'M5 14h6', 'M15 18l3-7 3 7', 'M16.2 15.5h3.6'] },
  user: { paths: ['M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6'], dots: [[12, 8, 4]] },
  sun: { paths: ['M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'M5.3 5.3l1.4 1.4', 'M17.3 17.3l1.4 1.4', 'M5.3 18.7l1.4-1.4', 'M17.3 6.7l1.4-1.4'], dots: [[12, 12, 4]] },
  globe: { paths: ['M3 12h18', 'M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9', 'M12 3c-2.5 2.6-3.8 5.6-3.8 9s1.3 6.4 3.8 9'], dots: [[12, 12, 9]] },
  bell: { paths: ['M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'] },
  help: { paths: ['M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4'], dots: [[12, 12, 9], [12, 16.8, 0.7, true]] },
  info: { paths: ['M12 11v6'], dots: [[12, 12, 9], [12, 7.8, 0.7, true]] },
  mail: { paths: ['M3.5 6h17v12h-17z', 'M3.5 7l8.5 6 8.5-6'] },
} satisfies Record<string, { paths?: readonly string[]; dots?: readonly Dot[] }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 24, color, strokeWidth = 2 }: { name: IconName; size?: number; color: string; strokeWidth?: number }) {
  const icon: { paths?: readonly string[]; dots?: readonly Dot[] } = ICONS[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} importantForAccessibility="no-hide-descendants">
      {icon.paths?.map((d) => (
        <Path key={d} d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {icon.dots?.map(([cx, cy, r, filled]) => (
        <Circle
          key={`${cx},${cy}`}
          cx={cx}
          cy={cy}
          r={r}
          fill={filled ? color : 'none'}
          stroke={filled ? 'none' : color}
          strokeWidth={strokeWidth}
        />
      ))}
    </Svg>
  );
}
