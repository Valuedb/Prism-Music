import React from 'react';

interface MiniEqualizerProps {
  active: boolean;
  color?: string;
  size?: 'sm' | 'md';
}

/**
 * اکولایزر مینیاتوری هموار با انیمیشن CSS Compositor-Only (scaleY) روی کاور آلبوم‌ها و خواننده‌ها.
 * استفاده از انیمیشن CSS باعث می‌شود هنگام سوییچ سریع بین تب‌ها درون AnimatePresence هرگز فریز نشود.
 */
export const MiniEqualizer: React.FC<MiniEqualizerProps> = ({
  active,
  color = '#ffffff',
  size = 'md',
}) => {
  const height = size === 'sm' ? 13 : 16;
  const barWidth = size === 'sm' ? '2.5px' : '3px';
  const gap = size === 'sm' ? '2px' : '2.5px';

  const baseBarStyle: React.CSSProperties = {
    width: barWidth,
    height: `${height}px`,
    borderRadius: '2px',
    backgroundColor: color,
    display: 'block',
  };

  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'flex-end',
        gap,
        height: `${height}px`,
        filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45))',
      }}
    >
      <span
        className={active ? 'mini-eq-bar mini-eq-bar-1' : 'mini-eq-bar'}
        style={{
          ...baseBarStyle,
          transform: active ? undefined : 'scaleY(0.35)',
        }}
      />
      <span
        className={active ? 'mini-eq-bar mini-eq-bar-2' : 'mini-eq-bar'}
        style={{
          ...baseBarStyle,
          transform: active ? undefined : 'scaleY(0.68)',
        }}
      />
      <span
        className={active ? 'mini-eq-bar mini-eq-bar-3' : 'mini-eq-bar'}
        style={{
          ...baseBarStyle,
          transform: active ? undefined : 'scaleY(0.48)',
        }}
      />
    </span>
  );
};
