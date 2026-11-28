import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { clampTooltipCenterPx, computeScrubPosition } from '../utils/time';
import { withAlpha } from '../utils/color';

export type VolumeIconLevel = 'auto' | 'mute' | 'off' | 'low' | 'down' | 'medium' | 'up';

export const VolumeIcon = memo(({
  volume = 1,
  level = 'auto',
  size = 16,
}: {
  volume?: number;
  level?: VolumeIconLevel;
  size?: number;
}) => {
  const waveCount: 0 | 1 | 2 | 3 =
    level !== 'auto'
      ? level === 'mute'
        ? 0
        : level === 'off' || level === 'low'
        ? 1
        : level === 'down' || level === 'medium'
        ? 2
        : 3
      : volume <= 0
      ? 0
      : volume < 0.34
      ? 1
      : volume < 0.67
      ? 2
      : 3;

  const isMuted = waveCount === 0;
  const waveTransition = { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: `${size}px`,
        height: `${size}px`,
        flexShrink: 0,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ display: 'block', overflow: 'visible' }}
      >
        {/* بدنه ثابت بلندگو در همه سطوح بدون جابه‌جایی افقی */}
        <path
          d="M3 9.75A1.25 1.25 0 0 1 4.25 8.5H6.7L10.75 5.15A0.85 0.85 0 0 1 12.15 5.8V18.2A0.85 0.85 0 0 1 10.75 18.85L6.7 15.5H4.25A1.25 1.25 0 0 1 3 14.25Z"
          fill="currentColor"
        />

        {/* علامت بی‌صدا (X) در حالت میوت */}
        <motion.g
          initial={false}
          animate={{
            opacity: isMuted ? 1 : 0,
            scale: isMuted ? 1 : 0.55,
          }}
          transition={waveTransition}
          style={{ transformOrigin: '17.5px 12px', willChange: 'transform, opacity' }}
        >
          <path
            d="M15.2 9.7L19.8 14.3M19.8 9.7L15.2 14.3"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </motion.g>

        {/* موج ۱ (کم) */}
        <motion.path
          d="M14.32 9.46A3.8 3.8 0 0 1 14.32 14.54"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          initial={false}
          animate={{
            opacity: waveCount >= 1 ? 1 : 0,
            scale: waveCount >= 1 ? 1 : 0.65,
            x: waveCount >= 1 ? 0 : -1.4,
          }}
          transition={waveTransition}
          style={{ transformOrigin: '12px 12px', willChange: 'transform, opacity' }}
        />

        {/* موج ۲ (متوسط) */}
        <motion.path
          d="M16.1 7.4A6.5 6.5 0 0 1 16.1 16.6"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          initial={false}
          animate={{
            opacity: waveCount >= 2 ? 1 : 0,
            scale: waveCount >= 2 ? 1 : 0.72,
            x: waveCount >= 2 ? 0 : -1.8,
          }}
          transition={waveTransition}
          style={{ transformOrigin: '12px 12px', willChange: 'transform, opacity' }}
        />

        {/* موج ۳ (زیاد) */}
        <motion.path
          d="M17.77 5.27A9.2 9.2 0 0 1 17.77 18.73"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          initial={false}
          animate={{
            opacity: waveCount >= 3 ? 1 : 0,
            scale: waveCount >= 3 ? 1 : 0.78,
            x: waveCount >= 3 ? 0 : -2.2,
          }}
          transition={waveTransition}
          style={{ transformOrigin: '12px 12px', willChange: 'transform, opacity' }}
        />
      </svg>
    </span>
  );
});

VolumeIcon.displayName = 'VolumeIcon';

export interface VolumeScrubberProps {
  volume: number;
  maxVolume?: number;
  onChange: (nextVolume: number) => void;
  onDragStateChange?: (isDragging: boolean) => void;
  primaryColor: string;
  trackBgColor: string;
  glowColor?: string;
  isDarkSurface?: boolean;
  tooltipTextColor?: string;
  height?: number;
  restScaleY?: number;
  showTooltip?: boolean;
  ariaLabel?: string;
}

interface HoverState {
  ratio: number;
  trackWidth: number;
}

export const VolumeScrubber = memo(({
  volume,
  maxVolume = 1,
  onChange,
  onDragStateChange,
  primaryColor,
  trackBgColor,
  glowColor,
  isDarkSurface = true,
  tooltipTextColor,
  height = 20,
  restScaleY = 0.62,
  showTooltip = true,
  ariaLabel = 'Volume',
}: VolumeScrubberProps) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const dragPointerIdRef = useRef<number | null>(null);
  const latestDragRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  const onDragStateChangeRef = useRef(onDragStateChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onDragStateChangeRef.current = onDragStateChange;
  }, [onDragStateChange]);

  const safeMax = Number.isFinite(maxVolume) ? Math.max(0.2, Math.min(1, maxVolume)) : 1;
  const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(safeMax, volume)) : 0;

  const [isHovering, setIsHovering] = useState(false);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [dragVolume, setDragVolume] = useState<number | null>(null);

  const isDragging = dragVolume !== null;
  const displayVolume = isDragging ? dragVolume : safeVolume;
  const displayRatio = Math.max(0, Math.min(1, displayVolume));

  useLayoutEffect(() => {
    if (fillRef.current) {
      fillRef.current.style.transition = isDragging
        ? 'none'
        : 'transform 0.14s cubic-bezier(0.22, 1, 0.36, 1)';
      fillRef.current.style.transform = `scaleX(${displayRatio})`;
    }
  }, [displayRatio, isDragging]);

  const measurePointer = useCallback(
    (clientX: number): { ratio: number; nextVolume: number; trackWidth: number } | null => {
      const el = trackRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const { ratio } = computeScrubPosition(clientX, rect.left, rect.width, 1);
      const clampedRatio = Math.min(safeMax, Math.max(0, ratio));
      const nextVolume = Math.round(clampedRatio * 100) / 100;
      return { ratio: clampedRatio, nextVolume, trackWidth: rect.width };
    },
    [safeMax]
  );

  useEffect(() => {
    if (!isDragging) return;

    const handleWindowPointerMove = (ev: PointerEvent) => {
      if (dragPointerIdRef.current !== null && ev.pointerId !== dragPointerIdRef.current) return;
      const measured = measurePointer(ev.clientX);
      if (!measured) return;
      latestDragRef.current = measured.nextVolume;
      setDragVolume(measured.nextVolume);
      setHoverState({ ratio: measured.ratio, trackWidth: measured.trackWidth });
      onChangeRef.current(measured.nextVolume);
    };

    const finishDrag = (ev: PointerEvent, commit: boolean) => {
      if (dragPointerIdRef.current !== null && ev.pointerId !== dragPointerIdRef.current) return;
      const measured = measurePointer(ev.clientX);
      const pending = latestDragRef.current;

      if (commit && (measured || pending !== null)) {
        onChangeRef.current(measured ? measured.nextVolume : (pending as number));
      }

      dragPointerIdRef.current = null;
      latestDragRef.current = null;
      setDragVolume(null);
      onDragStateChangeRef.current?.(false);

      const el = trackRef.current;
      if (el && ev.pointerType !== 'touch') {
        const rect = el.getBoundingClientRect();
        const inside =
          ev.clientX >= rect.left &&
          ev.clientX <= rect.right &&
          ev.clientY >= rect.top &&
          ev.clientY <= rect.bottom;
        if (inside && rect.width > 0) {
          const { ratio } = computeScrubPosition(ev.clientX, rect.left, rect.width, 1);
          setIsHovering(true);
          setHoverState({ ratio: Math.min(safeMax, Math.max(0, ratio)), trackWidth: rect.width });
          return;
        }
      }
      setIsHovering(false);
      setHoverState(null);
    };

    const handleWindowPointerUp = (ev: PointerEvent) => finishDrag(ev, true);
    const handleWindowPointerCancel = (ev: PointerEvent) => finishDrag(ev, false);
    const handleWindowBlur = () => {
      dragPointerIdRef.current = null;
      latestDragRef.current = null;
      setDragVolume(null);
      setIsHovering(false);
      setHoverState(null);
      onDragStateChangeRef.current?.(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [isDragging, measurePointer, safeMax]);

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    setIsHovering(true);
    const measured = measurePointer(e.clientX);
    if (measured) {
      setHoverState({ ratio: measured.ratio, trackWidth: measured.trackWidth });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    setIsHovering(true);
    const measured = measurePointer(e.clientX);
    if (measured) {
      setHoverState({ ratio: measured.ratio, trackWidth: measured.trackWidth });
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    setIsHovering(false);
    if (!isDragging) {
      setHoverState(null);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const measured = measurePointer(e.clientX);
    if (!measured) return;

    dragPointerIdRef.current = e.pointerId;
    latestDragRef.current = measured.nextVolume;
    setDragVolume(measured.nextVolume);
    setHoverState({ ratio: measured.ratio, trackWidth: measured.trackWidth });
    onDragStateChangeRef.current?.(true);
    onChangeRef.current(measured.nextVolume);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = Math.min(safeMax, Math.round((safeVolume + 0.05) * 100) / 100);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = Math.max(0, Math.round((safeVolume - 0.05) * 100) / 100);
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = safeMax;
    }
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      onChange(next);
    }
  };

  const showHoverUi = isDragging || (isHovering && hoverState !== null);
  const hoverPercent = hoverState ? hoverState.ratio * 100 : null;
  const hoverValue = isDragging
    ? displayVolume
    : hoverState
    ? hoverState.ratio
    : displayVolume;
  const hoverLabel = `${Math.round(hoverValue * 100)}`;
  const tooltipCenterPx = hoverState
    ? clampTooltipCenterPx(hoverState.ratio, hoverState.trackWidth, 14)
    : 0;
  const resolvedTooltipText = tooltipTextColor || (isDarkSurface ? '#ffffff' : '#111827');
  const ghostHoverColor = withAlpha(primaryColor, isDarkSurface ? 0.34 : 0.28);

  return (
    <div
      ref={trackRef}
      dir="ltr"
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.round(safeMax * 100)}
      aria-valuenow={Math.round(displayVolume * 100)}
      aria-valuetext={`${Math.round(displayVolume * 100)}%`}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      style={{
        flex: 1,
        position: 'relative',
        height: `${height}px`,
        display: 'flex',
        alignItems: 'center',
        cursor: 'pointer',
        touchAction: 'none',
        userSelect: 'none',
        outline: 'none',
      }}
    >
      {/* نمایش درصد دقیق قسمت هاور شده به سبک نوار پیشرفت */}
      {showTooltip && showHoverUi && hoverState && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 4px)',
            left: 0,
            transform: `translate3d(${Math.round(tooltipCenterPx)}px, 0, 0) translateX(-50%)`,
            color: resolvedTooltipText,
            textShadow: isDarkSurface
              ? '0 1px 6px rgba(0, 0, 0, 0.72)'
              : '0 1px 4px rgba(255, 255, 255, 0.85)',
            fontSize: '0.6875rem',
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1.1,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 40,
          }}
        >
          {hoverLabel}
        </div>
      )}

      {/* خط پس‌زمینه و پرشدگی ولوم با بزرگنمایی نرم روی GPU */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '6px',
          backgroundColor: trackBgColor,
          borderRadius: '999px',
          transformOrigin: 'center center',
          transform: showHoverUi ? 'scaleY(1)' : `scaleY(${restScaleY})`,
          transition: 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)',
          willChange: 'transform',
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        {showHoverUi && hoverPercent !== null && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: `${hoverPercent}%`,
              backgroundColor: ghostHoverColor,
              borderRadius: 0,
            }}
          />
        )}

        <div
          ref={fillRef}
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            backgroundColor: primaryColor,
            borderRadius: 0,
            boxShadow: showHoverUi ? glowColor : undefined,
            transformOrigin: 'left center',
            willChange: 'transform',
          }}
        />
      </div>

      {/* نشانگر عمودی دقیق موقعیت نشانگر روی نوار هنگام هاور */}
      {showHoverUi && hoverPercent !== null && !isDragging && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: `${hoverPercent}%`,
            top: '50%',
            transform: 'translate3d(-50%, -50%, 0)',
            width: '2px',
            height: '10px',
            borderRadius: '2px',
            backgroundColor: isDarkSurface
              ? 'rgba(255, 255, 255, 0.85)'
              : 'rgba(15, 23, 42, 0.65)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
});

VolumeScrubber.displayName = 'VolumeScrubber';
