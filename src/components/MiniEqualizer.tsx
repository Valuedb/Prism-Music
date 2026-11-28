import React from 'react';

interface MiniEqualizerProps {
  active: boolean;
  color?: string;
  size?: 'sm' | 'md';
}

const SYMMETRIC_REST_SCALES = [0.34, 0.68, 0.96, 0.68, 0.34] as const;
const SYMMETRIC_BAR_CLASSES = [
  'mini-eq-bar mini-eq-bar-sym-edge-a',
  'mini-eq-bar mini-eq-bar-sym-mid-a',
  'mini-eq-bar mini-eq-bar-sym-center',
  'mini-eq-bar mini-eq-bar-sym-mid-b',
  'mini-eq-bar mini-eq-bar-sym-edge-b',
] as const;

/**
 * اکولایزر مینیاتوری متقارن و مرکزچین با انیمیشن CSS Compositor-Only (scaleY).
 * با ابعاد فشرده طراحی شده تا در هیچ تبی با کاور، دکمه‌ها یا ستون‌های لیست تداخل نداشته باشد.
 */
export const MiniEqualizer: React.FC<MiniEqualizerProps> = ({
  active,
  color = '#ffffff',
  size = 'md',
}) => {
  const height = size === 'sm' ? 14 : 18;
  const barWidth = size === 'sm' ? '2px' : '2.5px';
  const gap = size === 'sm' ? '1.5px' : '2px';

  const baseBarStyle: React.CSSProperties = {
    width: barWidth,
    height: `${height}px`,
    borderRadius: '999px',
    backgroundColor: color,
    display: 'block',
    flexShrink: 0,
  };

  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap,
        height: `${height}px`,
        filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.4))',
        flexShrink: 0,
      }}
    >
      {SYMMETRIC_BAR_CLASSES.map((barClass, idx) => (
        <span
          key={idx}
          className={active ? barClass : 'mini-eq-bar'}
          style={{
            ...baseBarStyle,
            transform: active ? undefined : `scaleY(${SYMMETRIC_REST_SCALES[idx]})`,
          }}
        />
      ))}
    </span>
  );
};
