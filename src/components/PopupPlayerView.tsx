import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronDown,
  GripHorizontal,
  Heart,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  X,
} from 'lucide-react';
import type { RepeatMode, Song } from '../types';
import { withAlpha } from '../utils/color';
import {
  clampPopupPosition,
  copyDocumentStylesToPipWindow,
  drawPipCanvasFrame,
  getDefaultPopupPosition,
  getDocumentPipApi,
  supportsDocumentPip,
  supportsVideoPip,
  type PopupPosition,
} from '../utils/pipRenderer';
import { formatTrackTime } from '../utils/time';
import { CoverImage } from './CoverImage';
import { MarqueeText } from './MarqueeText';
import { MiniEqualizer } from './MiniEqualizer';
import { ProgressScrubber } from './ProgressScrubber';
import { VolumeIcon, VolumeScrubber } from './VolumeScrubber';

interface PopupPlayerViewProps {
  isOpen: boolean;
  onClose: () => void;
  onExpandFullScreen: () => void;
  currentSong: Song | null;
  isPlaying: boolean;
  onTogglePlay: () => void;
  playNext: () => boolean | void;
  playPrev: () => boolean | void;
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  getLiveTime?: () => { currentTime: number; duration: number } | null;
  volume: number;
  maxVolFactor?: number;
  onVolumeChange?: (vol: number) => void;
  onToggleMute: () => void;
  isShuffle: boolean;
  onToggleShuffle: () => void;
  repeatMode: RepeatMode;
  onToggleRepeat: () => void;
  isQueueOpen: boolean;
  onToggleQueue: () => void;
  onToggleFavorite?: (id: string) => void;
  t: any;
  theme: any;
}

export const PopupPlayerView: React.FC<PopupPlayerViewProps> = ({
  isOpen,
  onClose,
  onExpandFullScreen,
  currentSong,
  isPlaying,
  onTogglePlay,
  playNext,
  playPrev,
  currentTime,
  duration,
  onSeek,
  getLiveTime,
  volume,
  maxVolFactor = 1,
  onVolumeChange,
  onToggleMute,
  isShuffle,
  onToggleShuffle,
  repeatMode,
  onToggleRepeat,
  isQueueOpen,
  onToggleQueue,
  onToggleFavorite,
  t,
  theme,
}) => {
  const isRtl = theme?.direction === 'rtl' || t?.direction === 'rtl';
  const primaryColor: string = theme?.colors?.primary || '#0a84ff';
  const textPrimary: string = theme?.colors?.textPrimary || (theme.isDark ? '#ffffff' : '#18181b');
  const textSecondary: string =
    theme?.colors?.textSecondary || (theme.isDark ? 'rgba(255,255,255,0.68)' : 'rgba(24,24,27,0.65)');
  const iconDim = textSecondary;

  const [isCompact, setIsCompact] = useState(false);
  const [viewport, setViewport] = useState(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
  );
  const [position, setPosition] = useState<PopupPosition | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [docPipWindow, setDocPipWindow] = useState<Window | null>(null);
  const [isVideoPipActive, setIsVideoPipActive] = useState(false);
  const [pipNotice, setPipNotice] = useState<string | null>(null);

  const popupRef = useRef<HTMLDivElement>(null);
  const compactFillRef = useRef<HTMLDivElement>(null);
  const getLiveTimeRef = useRef(getLiveTime);
  const durationRef = useRef(duration);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    captureEl?: HTMLElement | null;
  } | null>(null);
  const pipNoticeTimerRef = useRef<number | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipCoverImgRef = useRef<HTMLImageElement | null>(null);
  const pipStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    getLiveTimeRef.current = getLiveTime;
    durationRef.current = duration;
  }, [duration, getLiveTime]);

  const popupWidth = Math.min(isCompact ? 316 : 334, Math.max(256, viewport.width - 24));
  const estimatedHeight = isCompact ? 94 : 254;
  const [measuredHeight, setMeasuredHeight] = useState<number>(estimatedHeight);

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const el = popupRef.current;
    if (!el || !isOpen) return;
    const updateHeight = () => {
      const h = el.offsetHeight;
      if (h > 0) setMeasuredHeight(h);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isCompact, isOpen, pipNotice, viewport.width]);

  // همگام‌سازی نرم ۶۰fps نوار پیشرفت در حالت نوار فشرده
  useEffect(() => {
    if (!isOpen || !isCompact) return;
    const ratioFallback =
      duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
    if (compactFillRef.current) {
      compactFillRef.current.style.transform = `scaleX(${ratioFallback})`;
    }
    if (!isPlaying || !getLiveTimeRef.current) return;

    let rafId = 0;
    const tick = () => {
      const live = getLiveTimeRef.current?.();
      if (live && compactFillRef.current) {
        const dur = live.duration > 0 ? live.duration : durationRef.current;
        const r = dur > 0 ? Math.min(1, Math.max(0, live.currentTime / dur)) : 0;
        compactFillRef.current.style.transform = `scaleX(${r})`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [currentSong?.id, currentTime, duration, isCompact, isOpen, isPlaying]);

  const showPipNotice = useCallback((msg: string) => {
    if (pipNoticeTimerRef.current) {
      window.clearTimeout(pipNoticeTimerRef.current);
    }
    setPipNotice(msg);
    pipNoticeTimerRef.current = window.setTimeout(() => {
      setPipNotice(null);
      pipNoticeTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (pipNoticeTimerRef.current) window.clearTimeout(pipNoticeTimerRef.current);
    };
  }, []);

  // جای‌گذاری اولیه بالای PlayerBar یا مهار مختصات در محدوده صفحه
  const activePopupHeight = measuredHeight > 0 ? measuredHeight : estimatedHeight;
  const resolvedPos: PopupPosition = !position
    ? getDefaultPopupPosition({
        popupWidth,
        popupHeight: activePopupHeight,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        margin: 18,
        bottomOffset: viewport.width < 768 ? 86 : 118,
        isRtl,
      })
    : clampPopupPosition({
        x: position.x,
        y: position.y,
        popupWidth,
        popupHeight: activePopupHeight,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        margin: 10,
      });

  const handleToggleCompactMode = () => {
    // حفظ مختصات هدر بالای پاپ‌آپ تا هنگام باز و بسته کردن کارت، پنجره زیر دست کاربر نپرد
    setPosition({ x: resolvedPos.x, y: resolvedPos.y });
    setIsCompact((prev) => !prev);
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, [data-no-drag="true"]')) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: resolvedPos.x,
      origY: resolvedPos.y,
      captureEl: e.currentTarget,
    };
    setIsDragging(true);
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const actualH = popupRef.current?.offsetHeight || activePopupHeight;
      const next = clampPopupPosition({
        x: drag.origX + (e.clientX - drag.startX),
        y: drag.origY + (e.clientY - drag.startY),
        popupWidth,
        popupHeight: actualH,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        margin: 8,
      });
      setPosition(next);
    };

    const endDrag = (pointerId?: number) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      if (typeof pointerId === 'number' && pointerId !== drag.pointerId) return;
      try {
        if (drag.captureEl?.hasPointerCapture?.(drag.pointerId)) {
          drag.captureEl.releasePointerCapture(drag.pointerId);
        }
      } catch {
        // ignore release error
      }
      dragStateRef.current = null;
      setIsDragging(false);
    };

    const handleUp = (e: PointerEvent) => endDrag(e.pointerId);
    const handleBlur = () => endDrag();

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [activePopupHeight, isDragging, popupWidth]);

  // بستن پنجره‌های سیستم PiP هنگام بسته شدن PopupPlayerView
  const closeSystemPip = useCallback(() => {
    if (docPipWindow && !docPipWindow.closed) {
      docPipWindow.close();
    }
    setDocPipWindow(null);

    if (typeof document !== 'undefined' && document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => {});
    }
    if (pipVideoRef.current) {
      pipVideoRef.current.pause();
      pipVideoRef.current.srcObject = null;
    }
    if (pipStreamRef.current) {
      pipStreamRef.current.getTracks().forEach((tr) => tr.stop());
      pipStreamRef.current = null;
    }
    setIsVideoPipActive(false);
  }, [docPipWindow]);

  useEffect(() => {
    if (!isOpen) {
      closeSystemPip();
      setIsDragging(false);
      dragStateRef.current = null;
    }
  }, [closeSystemPip, isOpen]);

  // همگام‌سازی تصویر کاور و فریم‌های Video Picture-in-Picture هنگام فعال بودن
  useEffect(() => {
    if (!isVideoPipActive || !currentSong?.cover) {
      pipCoverImgRef.current = null;
      return;
    }
    let cancelled = false;
    const img = new Image();
    if (/^https?:/i.test(currentSong.cover)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (!cancelled) pipCoverImgRef.current = img;
    };
    img.onerror = () => {
      if (!cancelled) pipCoverImgRef.current = null;
    };
    img.src = currentSong.cover;
    return () => {
      cancelled = true;
    };
  }, [currentSong?.cover, isVideoPipActive]);

  useEffect(() => {
    if (!isVideoPipActive || !pipCanvasRef.current) return;
    const canvas = pipCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderNow = () => {
      const live = getLiveTime?.();
      drawPipCanvasFrame(ctx, canvas.width, canvas.height, {
        song: currentSong,
        coverImg: pipCoverImgRef.current,
        primaryColor,
        currentTime: live ? live.currentTime : currentTime,
        duration: live && live.duration > 0 ? live.duration : duration,
        isPlaying,
        fontFamily: theme?.fonts?.main,
      });
    };

    renderNow();
    const timer = window.setInterval(renderNow, 500);
    return () => window.clearInterval(timer);
  }, [
    currentSong,
    currentTime,
    duration,
    getLiveTime,
    isPlaying,
    isVideoPipActive,
    primaryColor,
    theme?.fonts?.main,
  ]);

  const handleToggleSystemPip = async () => {
    if (docPipWindow && !docPipWindow.closed) {
      docPipWindow.close();
      setDocPipWindow(null);
      return;
    }
    if (isVideoPipActive) {
      closeSystemPip();
      return;
    }

    // اولویت ۱: Document Picture-in-Picture (پنجره شناور تعاملی سیستم)
    if (supportsDocumentPip()) {
      const api = getDocumentPipApi();
      if (api) {
        try {
          const pipWin = await api.requestWindow({
            width: 344,
            height: 192,
          });
          copyDocumentStylesToPipWindow(pipWin);
          pipWin.document.title = currentSong ? `${currentSong.name} — Prism Music` : 'Prism Music';
          pipWin.document.body.style.margin = '0';
          pipWin.document.body.style.backgroundColor = theme?.isDark ? '#111217' : '#f4f5f8';
          pipWin.document.body.style.overflow = 'hidden';
          pipWin.document.body.style.fontFamily = theme?.fonts?.main || 'system-ui, sans-serif';

          pipWin.addEventListener(
            'pagehide',
            () => {
              setDocPipWindow(null);
            },
            { once: true }
          );

          setDocPipWindow(pipWin);
          return;
        } catch {
          // اگر مرورگر یا iframe اجازه Document PiP نداد، به Video PiP می‌رویم
        }
      }
    }

    // اولویت ۲: Video Picture-in-Picture با رندر کاور و نوار پیشرفت روی بوم
    if (supportsVideoPip()) {
      try {
        if (!pipCanvasRef.current) {
          const c = document.createElement('canvas');
          c.width = 480;
          c.height = 270;
          pipCanvasRef.current = c;
        }
        const canvas = pipCanvasRef.current;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const live = getLiveTime?.();
          drawPipCanvasFrame(ctx, canvas.width, canvas.height, {
            song: currentSong,
            coverImg: pipCoverImgRef.current,
            primaryColor,
            currentTime: live ? live.currentTime : currentTime,
            duration: live && live.duration > 0 ? live.duration : duration,
            isPlaying,
            fontFamily: theme?.fonts?.main,
          });
        }

        if (!pipVideoRef.current) {
          const v = document.createElement('video');
          v.muted = true;
          v.playsInline = true;
          v.autoplay = true;
          v.style.position = 'fixed';
          v.style.width = '1px';
          v.style.height = '1px';
          v.style.opacity = '0';
          v.style.pointerEvents = 'none';
          document.body.appendChild(v);
          pipVideoRef.current = v;
        }

        const video = pipVideoRef.current;
        const stream = canvas.captureStream(2);
        pipStreamRef.current = stream;
        video.srcObject = stream;
        await video.play();

        video.addEventListener(
          'leavepictureinpicture',
          () => {
            if (pipStreamRef.current) {
              pipStreamRef.current.getTracks().forEach((tr) => tr.stop());
              pipStreamRef.current = null;
            }
            setIsVideoPipActive(false);
          },
          { once: true }
        );

        await video.requestPictureInPicture();
        setIsVideoPipActive(true);
        return;
      } catch {
        // در برخی محیط‌های محدود، Video PiP نیز ممکن است مسدود باشد — پاک‌سازی استریم
        if (pipVideoRef.current) {
          pipVideoRef.current.pause();
          pipVideoRef.current.srcObject = null;
        }
        if (pipStreamRef.current) {
          pipStreamRef.current.getTracks().forEach((tr) => tr.stop());
          pipStreamRef.current = null;
        }
        setIsVideoPipActive(false);
      }
    }

    showPipNotice(
      t.systemPipUnavailableNotice ||
        (isRtl
          ? 'پنجره شناور سیستم در این محیط محدود است؛ از نمای پاپ‌آپ داخلی استفاده کنید.'
          : 'System Picture-in-Picture is unavailable in this frame.')
    );
  };

  useEffect(() => {
    return () => {
      if (pipVideoRef.current && pipVideoRef.current.parentNode) {
        pipVideoRef.current.parentNode.removeChild(pipVideoRef.current);
        pipVideoRef.current = null;
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  const isSystemPipOpen = Boolean((docPipWindow && !docPipWindow.closed) || isVideoPipActive);
  const canTrySystemPip = supportsDocumentPip() || supportsVideoPip();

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
    <>
      {createPortal(
        <AnimatePresence>
          {isOpen && (
            <motion.div
              ref={popupRef}
              key="popup-player-view"
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 10 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              dir="ltr"
              style={{
                position: 'fixed',
                left: `${resolvedPos.x}px`,
                top: `${resolvedPos.y}px`,
                width: `${popupWidth}px`,
                zIndex: 999990,
                borderRadius: isCompact ? '18px' : '22px',
                border: `1px solid ${withAlpha(primaryColor, isPlaying ? 0.34 : 0.18)}`,
                boxShadow: theme.isDark
                  ? `0 18px 48px rgba(0, 0, 0, 0.52), 0 0 24px ${withAlpha(primaryColor, isPlaying ? 0.2 : 0.08)}`
                  : `0 16px 40px rgba(0, 0, 0, 0.16), 0 0 22px ${withAlpha(primaryColor, isPlaying ? 0.16 : 0.06)}`,
                color: textPrimary,
                overflow: 'hidden',
                userSelect: 'none',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  background: theme.glass?.bar?.background || (theme.isDark ? 'rgba(22, 23, 28, 0.88)' : 'rgba(255, 255, 255, 0.9)'),
                  backdropFilter: 'blur(32px) saturate(190%)',
                  WebkitBackdropFilter: 'blur(32px) saturate(190%)',
                }}
              >
                {/* هدر مشترک بالای پاپ‌آپ (دکمه‌های بستن و کنترل پنجره همیشه بالا هستند تا اسم آهنگ فضا داشته باشد) */}
                <div
                  onPointerDown={handleDragStart}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: isCompact ? '6px 10px 5px' : '8px 10px 6px',
                    borderBottom: `1px solid ${theme.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)'}`,
                    cursor: isDragging ? 'grabbing' : 'grab',
                    touchAction: 'none',
                    direction: isRtl ? 'rtl' : 'ltr',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                    <GripHorizontal size={14} color={textSecondary} style={{ flexShrink: 0, opacity: 0.7 }} />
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
                      {t.popupView || 'پاپ‌آپ ویو'}
                    </span>
                  </div>

                  <div
                    data-no-drag="true"
                    style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}
                  >
                    {canTrySystemPip && (
                      <button
                        type="button"
                        onClick={handleToggleSystemPip}
                        title={t.systemFloatingWindow || 'پنجره شناور سیستم'}
                        aria-label={t.systemFloatingWindow || 'System Picture-in-Picture'}
                        style={{
                          ...iconBtnStyle,
                          width: '26px',
                          height: '26px',
                          borderRadius: '8px',
                          backgroundColor: isSystemPipOpen
                            ? withAlpha(primaryColor, 0.2)
                            : 'transparent',
                          color: isSystemPipOpen ? primaryColor : textSecondary,
                        }}
                      >
                        <PictureInPicture2 size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleToggleCompactMode}
                      title={
                        isCompact
                          ? t.expandPopupCard || 'نمای کامل پاپ‌آپ'
                          : t.compactPopupMode || 'حالت نوار فشرده'
                      }
                      aria-label={
                        isCompact
                          ? t.expandPopupCard || 'Expand Pop-up'
                          : t.compactPopupMode || 'Compact Mode'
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
                      onClick={() => {
                        onClose();
                        onExpandFullScreen();
                      }}
                      title={t.fullPlayerLabel || 'پخش تمام‌صفحه'}
                      aria-label={t.fullPlayerLabel || 'Full Player'}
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
                      onClick={onClose}
                      title={t.close || 'بستن'}
                      aria-label={t.close || 'Close'}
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

                {/* پیام راهنمای غیرمزاحم در صورت محدودیت پنجره سیستم در iframe */}
                {pipNotice && (
                  <div
                    style={{
                      padding: '6px 12px',
                      fontSize: '0.6875rem',
                      fontWeight: 600,
                      color: primaryColor,
                      backgroundColor: withAlpha(primaryColor, 0.12),
                      borderBottom: `1px solid ${withAlpha(primaryColor, 0.24)}`,
                      direction: isRtl ? 'rtl' : 'ltr',
                      textAlign: 'center',
                    }}
                  >
                    {pipNotice}
                  </div>
                )}

                {isCompact ? (
                  /* حالت نوار جمع‌وجور (Compact Strip) با فضای کامل برای نام آهنگ و خواننده */
                  <div
                    onPointerDown={handleDragStart}
                    style={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 12px 11px',
                      cursor: isDragging ? 'grabbing' : 'grab',
                      touchAction: 'none',
                    }}
                  >
                    {/* نوار پیشرفت باریک با بروزرسانی نرم ۶۰fps */}
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: '3px',
                        backgroundColor: theme.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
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
                            duration > 0
                              ? Math.min(1, Math.max(0, currentTime / duration))
                              : 0
                          })`,
                          backgroundColor: primaryColor,
                          willChange: 'transform',
                        }}
                      />
                    </div>

                    {/* کاور */}
                    <div
                      data-no-drag="true"
                      onClick={() => {
                        if (!currentSong) return;
                        onClose();
                        onExpandFullScreen();
                      }}
                      title={t.fullPlayerLabel || 'پخش تمام‌صفحه'}
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        overflow: 'hidden',
                        flexShrink: 0,
                        cursor: currentSong ? 'pointer' : 'default',
                        border: `1px solid ${theme.colors.border}`,
                      }}
                    >
                      <CoverImage
                        src={currentSong?.cover}
                        alt=""
                        iconSize={16}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    </div>

                    {/* نام آهنگ و خواننده */}
                    <div style={{ flex: 1, minWidth: 0, direction: isRtl ? 'rtl' : 'ltr' }}>
                      <MarqueeText
                        text={currentSong?.name || t.noSongSelected || '---'}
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

                    {/* دکمه‌های کنترل پخش هم‌شکل نوار اصلی برنامه */}
                    <div
                      data-no-drag="true"
                      style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}
                    >
                      <button
                        type="button"
                        onClick={() => playPrev()}
                        title={t.previous || 'Previous'}
                        style={{ ...iconBtnStyle, width: '30px', height: '32px', color: textPrimary }}
                      >
                        <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                          <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={onTogglePlay}
                        title={isPlaying ? t.pause || 'Pause' : t.play || 'Play'}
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
                        onClick={() => playNext()}
                        title={t.next || 'Next'}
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
                  /* حالت کارت کامل پاپ‌آپ (Expanded Card) */
                  <>
                    {/* اطلاعات آهنگ */}
                    <div
                      onPointerDown={handleDragStart}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '11px',
                        padding: '11px 13px 6px',
                        cursor: isDragging ? 'grabbing' : 'grab',
                        touchAction: 'none',
                        direction: isRtl ? 'rtl' : 'ltr',
                      }}
                    >
                      <div
                        data-no-drag="true"
                        onClick={() => {
                          if (!currentSong) return;
                          onClose();
                          onExpandFullScreen();
                        }}
                        title={t.fullPlayerLabel || 'پخش تمام‌صفحه'}
                        style={{
                          width: '54px',
                          height: '54px',
                          borderRadius: '13px',
                          overflow: 'hidden',
                          flexShrink: 0,
                          cursor: currentSong ? 'pointer' : 'default',
                          border: `1px solid ${theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.1)'}`,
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
                          text={currentSong?.name || t.noSongSelected || '---'}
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

                      {currentSong && onToggleFavorite && (
                        <button
                          type="button"
                          data-no-drag="true"
                          onClick={() => onToggleFavorite(currentSong.id)}
                          title={
                            currentSong.isFavorite
                              ? t.removeFromFavorites || 'Remove from Favourites'
                              : t.addToFavorites || 'Add to Favourites'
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

                    {/* نوار پیشرفت تعاملی */}
                    <div data-no-drag="true" style={{ padding: '4px 13px 2px' }}>
                      <ProgressScrubber
                        songKey={`popup-${currentSong?.id || 'none'}`}
                        currentTime={currentTime}
                        duration={duration}
                        onSeek={onSeek}
                        isPlaying={isPlaying}
                        getLiveTime={getLiveTime}
                        primaryColor={primaryColor}
                        trackBgColor={theme.isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.1)'}
                        timeTextColor={textSecondary}
                        glowColor={`0 0 10px ${withAlpha(primaryColor, 0.55)}`}
                        isDarkSurface={Boolean(theme.isDark)}
                        tooltipTextColor={textPrimary}
                        variant="bar"
                      />
                    </div>

                    {/* دکمه‌های کنترل پخش هم‌شکل نوار اصلی برنامه */}
                    <div
                      data-no-drag="true"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '4px 12px 6px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <button
                          type="button"
                          onClick={onToggleShuffle}
                          title={isShuffle ? t.shuffleOn || 'Shuffle On' : t.shuffleOff || 'Shuffle Off'}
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
                      </div>

                      {/* کنترل‌های مرکزی اصلی بدون پس‌زمینه دایره‌ای، منطبق با PlayerBar */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => playPrev()}
                          title={t.previous || 'Previous'}
                          style={{ ...iconBtnStyle, width: '36px', height: '36px', color: textPrimary }}
                        >
                          <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                            <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                          </svg>
                        </button>

                        <button
                          type="button"
                          onClick={onTogglePlay}
                          title={isPlaying ? t.pause || 'Pause' : t.play || 'Play'}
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
                          onClick={() => playNext()}
                          title={t.next || 'Next'}
                          style={{ ...iconBtnStyle, width: '36px', height: '36px', color: textPrimary }}
                        >
                          <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M7.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C.713 12.69 0 12.345 0 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                            <path d="M15.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C8.713 12.69 8 12.345 8 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                          </svg>
                        </button>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <button
                          type="button"
                          onClick={onToggleRepeat}
                          title={
                            repeatMode === 'one'
                              ? t.repeatOne || 'Repeat One'
                              : repeatMode === 'all'
                              ? t.repeatAll || 'Repeat All'
                              : t.repeatOff || 'Repeat Off'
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

                        <button
                          type="button"
                          data-queue-toggle="true"
                          onClick={onToggleQueue}
                          title={`${t.queue || 'Play Queue'} (Q)`}
                          style={{
                            ...iconBtnStyle,
                            width: '32px',
                            height: '32px',
                            borderRadius: '8px',
                            color: isQueueOpen ? primaryColor : iconDim,
                          }}
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" />
                          </svg>
                        </button>
                      </div>
                    </div>

                    {/* نوار افقی ولوم هم‌شکل نوار پیشرفت */}
                    <div
                      data-no-drag="true"
                      onWheel={(e) => {
                        if (!onVolumeChange) return;
                        e.preventDefault();
                        const delta = e.deltaY < 0 ? 0.05 : -0.05;
                        onVolumeChange(Math.max(0, Math.min(maxVolFactor, volume + delta)));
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
                        onClick={onToggleMute}
                        title={volume === 0 ? t.unmute || 'Unmute' : t.mute || 'Mute'}
                        style={{ ...iconBtnStyle, width: '22px', height: '22px', color: iconDim }}
                      >
                        <VolumeIcon level={volume === 0 ? 'mute' : 'off'} size={15} />
                      </button>

                      <VolumeScrubber
                        volume={volume}
                        maxVolume={maxVolFactor}
                        onChange={(nextVol) => {
                          if (onVolumeChange) {
                            onVolumeChange(nextVol);
                          } else if (nextVol === 0 || volume === 0) {
                            onToggleMute();
                          }
                        }}
                        primaryColor={primaryColor}
                        trackBgColor={
                          theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.1)'
                        }
                        glowColor={`0 0 10px ${withAlpha(primaryColor, 0.55)}`}
                        isDarkSurface={Boolean(theme.isDark)}
                        tooltipTextColor={textPrimary}
                        height={18}
                        restScaleY={0.54}
                        showTooltip={true}
                        ariaLabel={t.volume || 'Volume'}
                      />

                      <button
                        type="button"
                        onClick={() => onVolumeChange?.(maxVolFactor)}
                        title={t.maxVolume || 'Max Volume'}
                        style={{ ...iconBtnStyle, width: '22px', height: '22px', color: iconDim }}
                      >
                        <VolumeIcon level="up" size={15} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* پنجره Document Picture-in-Picture (همیشه روی تمام پنجره‌ها در مرورگرهای پشتیبان) */}
      {docPipWindow &&
        !docPipWindow.closed &&
        createPortal(
          <div
            style={{
              height: '100vh',
              width: '100vw',
              boxSizing: 'border-box',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              background: theme?.isDark
                ? `radial-gradient(circle at 18% 20%, ${withAlpha(primaryColor, 0.24)} 0%, #111217 72%)`
                : `radial-gradient(circle at 18% 20%, ${withAlpha(primaryColor, 0.14)} 0%, #f5f6fa 72%)`,
              color: textPrimary,
              fontFamily: theme?.fonts?.main || 'system-ui, sans-serif',
              userSelect: 'none',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                direction: isRtl ? 'rtl' : 'ltr',
              }}
            >
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '11px',
                  overflow: 'hidden',
                  flexShrink: 0,
                  border: `1px solid ${theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.1)'}`,
                }}
              >
                <CoverImage
                  src={currentSong?.cover}
                  alt=""
                  iconSize={18}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '0.875rem',
                    color: textPrimary,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {currentSong?.name || t.noSongSelected || '---'}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.75rem',
                    color: textSecondary,
                    marginTop: '2px',
                  }}
                >
                  <MiniEqualizer active={isPlaying && Boolean(currentSong)} color={primaryColor} size="sm" />
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {currentSong?.artist || 'Prism Music'}
                  </span>
                </div>
              </div>

              {currentSong && onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(currentSong.id)}
                  title={
                    currentSong.isFavorite
                      ? t.removeFromFavorites || 'Remove from Favourites'
                      : t.addToFavorites || 'Add to Favourites'
                  }
                  style={{
                    ...iconBtnStyle,
                    width: '30px',
                    height: '30px',
                    color: currentSong.isFavorite ? '#ff3b30' : iconDim,
                  }}
                >
                  <Heart
                    size={16}
                    fill={currentSong.isFavorite ? '#ff3b30' : 'none'}
                    color={currentSong.isFavorite ? '#ff3b30' : iconDim}
                  />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  docPipWindow.close();
                  setDocPipWindow(null);
                }}
                title={t.returnToApp || 'بازگشت به برنامه'}
                style={{
                  ...iconBtnStyle,
                  width: '28px',
                  height: '28px',
                  borderRadius: '8px',
                  color: textSecondary,
                }}
              >
                <Maximize2 size={14} />
              </button>
            </div>

            {/* نوار پیشرفت کلیک‌پذیر پنجره شناور سیستم */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', direction: 'ltr' }}>
              <div
                onClick={(e) => {
                  if (duration <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  onSeek(ratio * duration);
                }}
                style={{
                  height: '6px',
                  borderRadius: '999px',
                  backgroundColor: theme.isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.1)',
                  cursor: duration > 0 ? 'pointer' : 'default',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${
                      duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
                    }%`,
                    backgroundColor: primaryColor,
                    borderRadius: '999px',
                  }}
                />
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '0.6875rem',
                  color: textSecondary,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>{formatTrackTime(currentTime)}</span>
                <span>{formatTrackTime(duration)}</span>
              </div>
            </div>

            {/* کنترل‌های اصلی */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '14px',
                direction: 'ltr',
              }}
            >
              <button
                type="button"
                onClick={() => playPrev()}
                title={t.previous || 'Previous'}
                style={{ ...iconBtnStyle, width: '34px', height: '34px', color: textPrimary }}
              >
                <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                  <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
                </svg>
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                title={isPlaying ? t.pause || 'Pause' : t.play || 'Play'}
                style={{
                  ...iconBtnStyle,
                  width: '40px',
                  height: '40px',
                  color: textPrimary,
                }}
              >
                {isPlaying ? (
                  <svg width="30" height="30" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M5.5 3.5A1.5 1.5 0 0 1 7 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5m5 0A1.5 1.5 0 0 1 12 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5" />
                  </svg>
                ) : (
                  <svg
                    width="30"
                    height="30"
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
                onClick={() => playNext()}
                title={t.next || 'Next'}
                style={{ ...iconBtnStyle, width: '34px', height: '34px', color: textPrimary }}
              >
                <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M7.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C.713 12.69 0 12.345 0 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                  <path d="M15.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C8.713 12.69 8 12.345 8 11.692V4.308c0-.653.713-.998 1.233-.696z" />
                </svg>
              </button>
            </div>
          </div>,
          docPipWindow.document.body
        )}
    </>
  );
};
