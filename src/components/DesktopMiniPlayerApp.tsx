import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  GripHorizontal,
  Heart,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import type {
  DesktopMiniPlayerAction,
  DesktopMiniPlayerState,
  DesktopMiniPlayerTick,
} from '../types';
import { withAlpha } from '../utils/color';
import {
  applyDesktopWebViewHardening,
  startDesktopWindowDragging,
} from '../utils/tauriBridge';
import { CoverImage } from './CoverImage';
import { MarqueeText } from './MarqueeText';
import { MiniEqualizer } from './MiniEqualizer';
import { ProgressScrubber } from './ProgressScrubber';
import { VolumeIcon, VolumeScrubber } from './VolumeScrubber';

const COMPACT_WINDOW_SIZE = { width: 324, height: 96 };
const EXPANDED_WINDOW_SIZE = { width: 340, height: 256 };

interface LiveClockAnchor {
  baseTime: number;
  duration: number;
  capturedAtPerf: number;
  isPlaying: boolean;
}

const sendAction = (action: DesktopMiniPlayerAction): void => {
  window.desktopRuntime?.emitMiniPlayerAction?.(action);
};

export const DesktopMiniPlayerApp: React.FC = () => {
  const [state, setState] = useState<DesktopMiniPlayerState | null>(null);
  const [liveTime, setLiveTime] = useState(0);
  const [liveDuration, setLiveDuration] = useState(0);
  const [isCompact, setIsCompact] = useState(false);

  const compactFillRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<LiveClockAnchor>({
    baseTime: 0,
    duration: 0,
    capturedAtPerf: 0,
    isPlaying: false,
  });

  const getLiveTime = useCallback(() => {
    const anchor = clockRef.current;
    const elapsedSec = anchor.isPlaying
      ? Math.max(0, (performance.now() - anchor.capturedAtPerf) / 1000)
      : 0;
    const computed =
      anchor.duration > 0
        ? Math.min(anchor.duration, anchor.baseTime + elapsedSec)
        : anchor.baseTime + elapsedSec;
    return {
      currentTime: computed,
      duration: anchor.duration,
    };
  }, []);

  useEffect(() => {
    const cleanupHardening = applyDesktopWebViewHardening();
    return () => {
      cleanupHardening();
    };
  }, []);

  // همگام‌سازی استایل ریشه پنجره شناور تا حاشیه سفید یا اسکرول‌بار دیده نشود
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isDark = state?.theme.isDark ?? true;
    const bgSolid = isDark ? '#111218' : '#f4f5f8';
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.overflow = 'hidden';
    root.style.height = '100%';
    root.style.backgroundColor = bgSolid;
    document.body.style.margin = '0';
    document.body.style.padding = '0';
    document.body.style.overflow = 'hidden';
    document.body.style.width = '100vw';
    document.body.style.height = '100vh';
    document.body.style.backgroundColor = bgSolid;
    if (state?.theme.fontFamily) {
      root.style.setProperty('--app-font', state.theme.fontFamily);
    }
    if (state?.song) {
      document.title = `${state.song.name} — Prism Music`;
    } else {
      document.title = 'Prism Music Mini';
    }
  }, [state]);

  // دریافت وضعیت کامل و تیک‌های زمانی از پنجره اصلی و ارسال درخواست وضعیت در شروع
  useEffect(() => {
    const unlistenState = window.desktopRuntime?.onMiniPlayerState?.((nextState) => {
      clockRef.current = {
        baseTime: Number.isFinite(nextState.currentTime) ? nextState.currentTime : 0,
        duration: Number.isFinite(nextState.duration) ? nextState.duration : 0,
        capturedAtPerf: performance.now(),
        isPlaying: nextState.isPlaying,
      };
      setLiveTime(clockRef.current.baseTime);
      setLiveDuration(clockRef.current.duration);
      setState(nextState);
    });

    const unlistenTick = window.desktopRuntime?.onMiniPlayerTick?.((tick: DesktopMiniPlayerTick) => {
      const safeTime = Number.isFinite(tick.currentTime) ? tick.currentTime : 0;
      const safeDur = Number.isFinite(tick.duration) ? tick.duration : clockRef.current.duration;
      clockRef.current = {
        baseTime: safeTime,
        duration: safeDur,
        capturedAtPerf: performance.now(),
        isPlaying: tick.isPlaying,
      };
      setLiveTime(safeTime);
      setLiveDuration(safeDur);
      setState((prev) =>
        prev
          ? {
              ...prev,
              currentTime: safeTime,
              duration: safeDur,
              isPlaying: tick.isPlaying,
            }
          : prev
      );
    });

    sendAction({ type: 'request-state' });
    return () => {
      unlistenState?.();
      unlistenTick?.();
    };
  }, []);

  // تلاش مجدد کوتاه تا اولین وضعیت از پنجره اصلی دریافت شود
  useEffect(() => {
    if (state) return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      sendAction({ type: 'request-state' });
      if (attempts >= 8) {
        window.clearInterval(timer);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [state]);

  // بروزرسانی نرم ۶۰fps نوار پیشرفت باریک در حالت فشرده
  useEffect(() => {
    if (!isCompact) return;
    const ratioFallback =
      liveDuration > 0 ? Math.min(1, Math.max(0, liveTime / liveDuration)) : 0;
    if (compactFillRef.current) {
      compactFillRef.current.style.transform = `scaleX(${ratioFallback})`;
    }
    if (!state?.isPlaying) return;

    let rafId = 0;
    const tick = () => {
      const live = getLiveTime();
      if (compactFillRef.current) {
        const dur = live.duration > 0 ? live.duration : liveDuration;
        const r = dur > 0 ? Math.min(1, Math.max(0, live.currentTime / dur)) : 0;
        compactFillRef.current.style.transform = `scaleX(${r})`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [getLiveTime, isCompact, liveDuration, liveTime, state?.isPlaying]);

  // کلید Space برای پخش/توقف سریع وقتی فوکوس روی پنجره شناور است
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, [role="slider"]')) return;
      e.preventDefault();
      sendAction({ type: 'toggle' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleCompactMode = useCallback(() => {
    setIsCompact((prev) => {
      const next = !prev;
      const size = next ? COMPACT_WINDOW_SIZE : EXPANDED_WINDOW_SIZE;
      void window.desktopRuntime?.resizeMiniPlayerWindow?.(size.width, size.height);
      return next;
    });
  }, []);

  const handleWindowDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a, [data-no-drag="true"]')) return;
    e.preventDefault();
    void startDesktopWindowDragging();
  }, []);

  const handleReturnToApp = useCallback(() => {
    sendAction({ type: 'expand-main' });
    void window.desktopRuntime?.focusMainWindow?.();
    void window.desktopRuntime?.closeMiniPlayerWindow?.();
  }, []);

  const handleClose = useCallback(() => {
    sendAction({ type: 'close' });
    void window.desktopRuntime?.closeMiniPlayerWindow?.();
  }, []);

  const handleSeek = useCallback((time: number) => {
    clockRef.current = {
      ...clockRef.current,
      baseTime: time,
      capturedAtPerf: performance.now(),
    };
    setLiveTime(time);
    sendAction({ type: 'seek', time });
  }, []);

  const handleVolumeChange = useCallback((nextVol: number) => {
    setState((prev) => (prev ? { ...prev, volume: nextVol } : prev));
    sendAction({ type: 'volume', volume: nextVol });
  }, []);

  const isDark = state?.theme.isDark ?? true;
  const isRtl = state?.theme.direction === 'rtl';
  const primaryColor = state?.theme.primaryColor || '#0a84ff';
  const textPrimary = state?.theme.textPrimary || (isDark ? '#ffffff' : '#18181b');
  const textSecondary =
    state?.theme.textSecondary || (isDark ? 'rgba(255,255,255,0.68)' : 'rgba(24,24,27,0.65)');
  const borderColor =
    state?.theme.borderColor || (isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.1)');
  const iconDim = textSecondary;

  const isPlaying = Boolean(state?.isPlaying);
  const currentSong = state?.song ?? null;
  const volume = state?.volume ?? 1;
  const maxVolFactor = state?.maxVolFactor ?? 1;
  const isShuffle = Boolean(state?.isShuffle);
  const repeatMode = state?.repeatMode ?? 'off';
  const labels = state?.labels;

  const iconBtnStyle: React.CSSProperties = {
    background: 'none',
    border: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    lineHeight: 0,
    cursor: 'pointer',
    borderRadius: '50%',
    flexShrink: 0,
    transition: 'background-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
  };

  return (
    <div
      dir="ltr"
      style={{
        width: '100vw',
        height: '100vh',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: isDark
          ? `radial-gradient(circle at 14% 12%, ${withAlpha(primaryColor, isPlaying ? 0.22 : 0.12)} 0%, #12131a 68%)`
          : `radial-gradient(circle at 14% 12%, ${withAlpha(primaryColor, isPlaying ? 0.14 : 0.08)} 0%, #f5f6fa 68%)`,
        border: `1px solid ${withAlpha(primaryColor, isPlaying ? 0.34 : 0.2)}`,
        color: textPrimary,
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* نوار عنوان قابل کشیدن روی کل صفحه ویندوز */}
      <div
        onPointerDown={handleWindowDragStart}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: isCompact ? '6px 10px 5px' : '8px 10px 6px',
          borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)'}`,
          cursor: 'grab',
          touchAction: 'none',
          direction: isRtl ? 'rtl' : 'ltr',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
          <GripHorizontal size={14} color={textSecondary} style={{ flexShrink: 0, opacity: 0.72 }} />
          <MiniEqualizer active={isPlaying && Boolean(currentSong)} color={primaryColor} size="sm" />
          <span
            style={{
              fontSize: '0.7188rem',
              fontWeight: 700,
              color: textSecondary,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {labels?.popupView || 'Prism Music'}
          </span>
        </div>

        <div
          data-no-drag="true"
          style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}
        >
          <button
            type="button"
            onClick={handleToggleCompactMode}
            title={
              isCompact
                ? labels?.expandPopup || 'Expand Pop-up'
                : labels?.compactMode || 'Compact Mode'
            }
            aria-label={
              isCompact
                ? labels?.expandPopup || 'Expand Pop-up'
                : labels?.compactMode || 'Compact Mode'
            }
            style={{
              ...iconBtnStyle,
              width: '26px',
              height: '26px',
              borderRadius: '8px',
              color: textSecondary,
            }}
          >
            {isCompact ? <ChevronDown size={15} /> : <Minimize2 size={14} />}
          </button>

          <button
            type="button"
            onClick={handleReturnToApp}
            title={labels?.returnToApp || 'Return to App'}
            aria-label={labels?.returnToApp || 'Return to App'}
            style={{
              ...iconBtnStyle,
              width: '26px',
              height: '26px',
              borderRadius: '8px',
              color: textSecondary,
            }}
          >
            <Maximize2 size={14} />
          </button>

          <button
            type="button"
            onClick={handleClose}
            title={labels?.close || 'Close'}
            aria-label={labels?.close || 'Close'}
            style={{
              ...iconBtnStyle,
              width: '26px',
              height: '26px',
              borderRadius: '8px',
              color: textSecondary,
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {isCompact ? (
        /* حالت نوار فشرده شناور روی سایر پنجره‌ها */
        <div
          onPointerDown={handleWindowDragStart}
          style={{
            position: 'relative',
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '6px 12px 9px',
            cursor: 'grab',
            touchAction: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '3px',
              backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
              overflow: 'hidden',
            }}
          >
            <div
              ref={compactFillRef}
              style={{
                height: '100%',
                width: '100%',
                transformOrigin: 'left center',
                transform: `scaleX(${
                  liveDuration > 0 ? Math.min(1, Math.max(0, liveTime / liveDuration)) : 0
                })`,
                backgroundColor: primaryColor,
                willChange: 'transform',
              }}
            />
          </div>

          <div
            data-no-drag="true"
            onClick={() => {
              if (currentSong) handleReturnToApp();
            }}
            title={labels?.returnToApp || 'Return to App'}
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              overflow: 'hidden',
              flexShrink: 0,
              cursor: currentSong ? 'pointer' : 'default',
              border: `1px solid ${borderColor}`,
            }}
          >
            <CoverImage
              src={currentSong?.cover}
              alt=""
              iconSize={16}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>

          <div style={{ flex: 1, minWidth: 0, direction: isRtl ? 'rtl' : 'ltr' }}>
            <MarqueeText
              text={currentSong?.name || labels?.noSongSelected || 'Prism Music'}
              speedPxPerSec={28}
              gapPx={28}
              style={{
                fontWeight: 700,
                fontSize: '0.8125rem',
                color: textPrimary,
              }}
            />
            <MarqueeText
              text={currentSong?.artist || 'Prism Music'}
              speedPxPerSec={26}
              gapPx={28}
              style={{
                fontSize: '0.6875rem',
                color: textSecondary,
                marginTop: '1px',
              }}
            />
          </div>

          <div
            data-no-drag="true"
            style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}
          >
            <button
              type="button"
              onClick={() => sendAction({ type: 'prev' })}
              title={labels?.previous || 'Previous'}
              style={{ ...iconBtnStyle, width: '30px', height: '32px', color: textPrimary }}
            >
              <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => sendAction({ type: 'toggle' })}
              title={isPlaying ? labels?.pause || 'Pause' : labels?.play || 'Play'}
              style={{ ...iconBtnStyle, width: '34px', height: '34px', color: textPrimary }}
            >
              {isPlaying ? (
                <svg width="27" height="27" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M5.5 3.5A1.5 1.5 0 0 1 7 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5m5 0A1.5 1.5 0 0 1 12 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5" />
                </svg>
              ) : (
                <svg
                  width="27"
                  height="27"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  style={{ transform: 'translateX(1px)' }}
                >
                  <path d="M11.596 8.697l-6.363 3.692c-.54.313-1.233-.066-1.233-.697V4.308c0-.63.692-1.01 1.233-.696l6.363 3.692a.802.802 0 0 1 0 1.393z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              onClick={() => sendAction({ type: 'next' })}
              title={labels?.next || 'Next'}
              style={{ ...iconBtnStyle, width: '30px', height: '32px', color: textPrimary }}
            >
              <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                <path d="M7.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C.713 12.69 0 12.345 0 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                <path d="M15.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C8.713 12.69 8 12.345 8 11.692V4.308c0-.653.713-.998 1.233-.696z" />
              </svg>
            </button>
          </div>
        </div>
      ) : (
        /* حالت کامل کارت شناور دسکتاپ */
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          {/* اطلاعات آهنگ (قابل کشیدن برای جابه‌جایی پنجره) */}
          <div
            onPointerDown={handleWindowDragStart}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '11px',
              padding: '10px 13px 4px',
              cursor: 'grab',
              touchAction: 'none',
              direction: isRtl ? 'rtl' : 'ltr',
            }}
          >
            <div
              data-no-drag="true"
              onClick={() => {
                if (currentSong) handleReturnToApp();
              }}
              title={labels?.returnToApp || 'Return to App'}
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '13px',
                overflow: 'hidden',
                flexShrink: 0,
                cursor: currentSong ? 'pointer' : 'default',
                border: `1px solid ${borderColor}`,
                boxShadow: isPlaying
                  ? `0 6px 18px ${withAlpha(primaryColor, 0.34)}`
                  : '0 4px 12px rgba(0,0,0,0.2)',
              }}
            >
              <CoverImage
                src={currentSong?.cover}
                alt=""
                iconSize={20}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <MarqueeText
                text={currentSong?.name || labels?.noSongSelected || 'Prism Music'}
                speedPxPerSec={30}
                gapPx={30}
                style={{
                  fontWeight: 700,
                  fontSize: '0.9063rem',
                  color: textPrimary,
                }}
              />
              <MarqueeText
                text={currentSong?.artist || 'Prism Music'}
                speedPxPerSec={28}
                gapPx={30}
                style={{
                  fontSize: '0.75rem',
                  color: textSecondary,
                  marginTop: '3px',
                }}
              />
            </div>

            {currentSong && (
              <button
                type="button"
                data-no-drag="true"
                onClick={() => {
                  setState((prev) =>
                    prev && prev.song
                      ? { ...prev, song: { ...prev.song, isFavorite: !prev.song.isFavorite } }
                      : prev
                  );
                  sendAction({ type: 'toggle-favorite' });
                }}
                title={
                  currentSong.isFavorite
                    ? labels?.removeFromFavorites || 'Remove from Favourites'
                    : labels?.addToFavorites || 'Add to Favourites'
                }
                style={{
                  ...iconBtnStyle,
                  width: '32px',
                  height: '32px',
                  color: currentSong.isFavorite ? '#ff3b30' : iconDim,
                }}
              >
                <Heart
                  size={18}
                  fill={currentSong.isFavorite ? '#ff3b30' : 'none'}
                  color={currentSong.isFavorite ? '#ff3b30' : iconDim}
                  strokeWidth={2}
                />
              </button>
            )}
          </div>

          {/* نوار پیشرفت */}
          <div data-no-drag="true" style={{ padding: '2px 13px 0' }}>
            <ProgressScrubber
              songKey={`desktop-mini-${currentSong?.id || 'none'}`}
              currentTime={liveTime}
              duration={liveDuration}
              onSeek={handleSeek}
              isPlaying={isPlaying}
              getLiveTime={getLiveTime}
              primaryColor={primaryColor}
              trackBgColor={isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.1)'}
              timeTextColor={textSecondary}
              glowColor={`0 0 10px ${withAlpha(primaryColor, 0.55)}`}
              isDarkSurface={isDark}
              tooltipTextColor={textPrimary}
              variant="bar"
            />
          </div>

          {/* کنترل‌های پخش */}
          <div
            data-no-drag="true"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '2px 12px 4px',
            }}
          >
            <button
              type="button"
              onClick={() => sendAction({ type: 'toggle-shuffle' })}
              title={
                isShuffle
                  ? labels?.shuffleOn || 'Shuffle On'
                  : labels?.shuffleOff || 'Shuffle Off'
              }
              style={{
                ...iconBtnStyle,
                width: '32px',
                height: '32px',
                position: 'relative',
                color: isShuffle ? primaryColor : iconDim,
              }}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M0 3.5A.5.5 0 0 1 .5 3H1c2.202 0 3.827 1.24 4.874 2.418.49.552.865 1.102 1.126 1.532.26-.43.636-.98 1.126-1.532C9.173 4.24 10.798 3 13 3v1c-1.798 0-3.173 1.01-4.126 2.082A9.6 9.6 0 0 0 7.556 8a9.6 9.6 0 0 0 1.317 1.918C9.828 10.99 11.204 12 13 12v1c-2.202 0-3.827-1.24-4.874-2.418A10.6 10.6 0 0 1 7 9.05c-.26.43-.636.98-1.126 1.532C4.827 11.76 3.202 13 1 13H.5a.5.5 0 0 1 0-1H1c1.798 0 3.173-1.01 4.126-2.082A9.6 9.6 0 0 0 6.444 8a9.6 9.6 0 0 0-1.317-1.918C4.172 5.01 2.796 4 1 4H.5a.5.5 0 0 1-.5-.5"
                />
                <path d="M13 5.466V1.534a.25.25 0 0 1 .41-.192l2.36 1.966c.12.1.12.284 0 .384l-2.36 1.966a.25.25 0 0 1-.41-.192m0 9v-3.932a.25.25 0 0 1 .41-.192l2.36 1.966c.12.1.12.284 0 .384l-2.36 1.966a.25.25 0 0 1-.41-.192" />
              </svg>
              {isShuffle && (
                <span
                  style={{
                    position: 'absolute',
                    bottom: '0px',
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor: primaryColor,
                    boxShadow: `0 0 10px ${primaryColor}`,
                  }}
                />
              )}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={() => sendAction({ type: 'prev' })}
                title={labels?.previous || 'Previous'}
                style={{ ...iconBtnStyle, width: '36px', height: '36px', color: textPrimary }}
              >
                <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                  <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                </svg>
              </button>

              <button
                type="button"
                onClick={() => sendAction({ type: 'toggle' })}
                title={isPlaying ? labels?.pause || 'Pause' : labels?.play || 'Play'}
                style={{
                  ...iconBtnStyle,
                  width: '42px',
                  height: '42px',
                  color: textPrimary,
                }}
              >
                {isPlaying ? (
                  <svg width="33" height="33" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M5.5 3.5A1.5 1.5 0 0 1 7 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5m5 0A1.5 1.5 0 0 1 12 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5" />
                  </svg>
                ) : (
                  <svg
                    width="33"
                    height="33"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    style={{ transform: 'translateX(1.5px)' }}
                  >
                    <path d="M11.596 8.697l-6.363 3.692c-.54.313-1.233-.066-1.233-.697V4.308c0-.63.692-1.01 1.233-.696l6.363 3.692a.802.802 0 0 1 0 1.393z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                onClick={() => sendAction({ type: 'next' })}
                title={labels?.next || 'Next'}
                style={{ ...iconBtnStyle, width: '36px', height: '36px', color: textPrimary }}
              >
                <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M7.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C.713 12.69 0 12.345 0 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                  <path d="M15.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C8.713 12.69 8 12.345 8 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                </svg>
              </button>
            </div>

            <button
              type="button"
              onClick={() => sendAction({ type: 'toggle-repeat' })}
              title={
                repeatMode === 'one'
                  ? labels?.repeatOne || 'Repeat One'
                  : repeatMode === 'all'
                  ? labels?.repeatAll || 'Repeat All'
                  : labels?.repeatOff || 'Repeat Off'
              }
              style={{
                ...iconBtnStyle,
                width: '32px',
                height: '32px',
                position: 'relative',
                color: repeatMode !== 'off' ? primaryColor : iconDim,
              }}
            >
              {repeatMode === 'one' ? (
                <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M11 4v1.466a.25.25 0 0 0 .41.192l2.36-1.966a.25.25 0 0 0 0-.384l-2.36-1.966a.25.25 0 0 0-.41.192V3H5a5 5 0 0 0-4.48 7.223.5.5 0 0 0 .896-.446A4 4 0 0 1 5 4zm4.48 1.777a.5.5 0 0 0-.896.446A4 4 0 0 1 11 12H5.001v-1.466a.25.25 0 0 0-.41-.192l-2.36 1.966a.25.25 0 0 0 0 .384l2.36 1.966a.25.25 0 0 0 .41-.192V13h6a5 5 0 0 0 4.48-7.223Z" />
                  <path d="M9 5.5a.5.5 0 0 0-.854-.354l-1.75 1.75a.5.5 0 1 0 .708.708L8 6.707V10.5a.5.5 0 0 0 1 0z" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M11 5.466V4H5a4 4 0 0 0-3.584 5.777.5.5 0 1 1-.896.446A5 5 0 0 1 5 3h6V1.534a.25.25 0 0 1 .41-.192l2.36 1.966c.12.1.12.284 0 .384l-2.36 1.966a.25.25 0 0 1-.41-.192m3.81.086a.5.5 0 0 1 .67.225A5 5 0 0 1 11 13H5v1.466a.25.25 0 0 1-.41.192l-2.36-1.966a.25.25 0 0 1 0-.384l2.36-1.966a.25.25 0 0 1 .41.192V12h6a4 4 0 0 0 3.585-5.777.5.5 0 0 1 .225-.67Z" />
                </svg>
              )}
              {repeatMode !== 'off' && (
                <span
                  style={{
                    position: 'absolute',
                    bottom: '0px',
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor: primaryColor,
                    boxShadow: `0 0 10px ${primaryColor}`,
                  }}
                />
              )}
            </button>
          </div>

          {/* نوار ولوم */}
          <div
            data-no-drag="true"
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.05 : -0.05;
              const next = Math.max(0, Math.min(maxVolFactor, Math.round((volume + delta) * 100) / 100));
              handleVolumeChange(next);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '0 14px 10px',
            }}
          >
            <button
              type="button"
              onClick={() => sendAction({ type: 'toggle-mute' })}
              title={volume === 0 ? labels?.unmute || 'Unmute' : labels?.mute || 'Mute'}
              style={{ ...iconBtnStyle, width: '22px', height: '22px', color: iconDim }}
            >
              <VolumeIcon level={volume === 0 ? 'mute' : 'off'} size={15} />
            </button>

            <VolumeScrubber
              volume={volume}
              maxVolume={maxVolFactor}
              onChange={handleVolumeChange}
              primaryColor={primaryColor}
              trackBgColor={isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.1)'}
              glowColor={`0 0 10px ${withAlpha(primaryColor, 0.55)}`}
              isDarkSurface={isDark}
              tooltipTextColor={textPrimary}
              height={18}
              restScaleY={0.54}
              showTooltip={true}
            />

            <button
              type="button"
              onClick={() => handleVolumeChange(maxVolFactor)}
              title={labels?.maxVolume || 'Max Volume'}
              style={{ ...iconBtnStyle, width: '22px', height: '22px', color: iconDim }}
            >
              <VolumeIcon level="up" size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
