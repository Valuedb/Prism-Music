import { useEffect, useState } from 'react';
import type { Song } from '../types';
import { withAlpha } from '../utils/color';
import {
  closeDesktopWindow,
  isDesktopWindowDecorated,
  isDesktopWindowMaximized,
  isTauriRuntime,
  minimizeDesktopWindow,
  startDesktopWindowDragging,
  subscribeDesktopWindowResize,
  toggleMaximizeDesktopWindow,
} from '../utils/tauriBridge';

interface DesktopTitleBarProps {
  theme: any;
  currentSong: Song | null;
  isPlaying: boolean;
}

export const DesktopTitleBar = ({ theme, currentSong, isPlaying }: DesktopTitleBarProps) => {
  const [visible, setVisible] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;

    const refreshWindowState = async () => {
      const decorated = await isDesktopWindowDecorated();
      if (cancelled) return;
      setVisible(!decorated);
      if (!decorated) {
        const maxState = await isDesktopWindowMaximized();
        if (!cancelled) setIsMaximized(maxState);
      }
    };

    void refreshWindowState();

    const unsubResize = subscribeDesktopWindowResize(() => {
      void isDesktopWindowMaximized().then((maxState) => {
        if (!cancelled) setIsMaximized(maxState);
      });
    });

    return () => {
      cancelled = true;
      unsubResize();
    };
  }, []);

  if (!visible) return null;

  const titleText = currentSong
    ? `${isPlaying ? '▶ ' : ''}${currentSong.name}${currentSong.artist ? ` — ${currentSong.artist}` : ''} · Prism Music`
    : 'Prism Music';

  const barBackground = withAlpha(
    theme.colors.surfaceSolid || theme.colors.background,
    theme.isDark ? 0.86 : 0.9
  );
  const hoverSurface = theme.isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.08)';
  const captionColor = theme.colors.textSecondary;

  return (
    <div
      dir="ltr"
      data-tauri-drag-region
      onMouseDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        if (e.button === 0 && e.detail === 1) {
          void startDesktopWindowDragging();
        }
      }}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        void toggleMaximizeDesktopWindow().then(() =>
          isDesktopWindowMaximized().then(setIsMaximized)
        );
      }}
      style={{
        height: '36px',
        minHeight: '36px',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: barBackground,
        backdropFilter: 'blur(28px) saturate(180%)',
        WebkitBackdropFilter: 'blur(28px) saturate(180%)',
        borderBottom: `1px solid ${withAlpha(theme.colors.border || '#ffffff', 0.45)}`,
        userSelect: 'none',
        WebkitUserSelect: 'none',
        position: 'relative',
        zIndex: 80,
        flexShrink: 0,
        boxSizing: 'border-box',
      }}
    >
      {/* لوگو و عنوان برنامه هم‌رنگ با تم فعال */}
      <div
        data-tauri-drag-region
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '9px',
          paddingLeft: '12px',
          paddingRight: '12px',
          minWidth: 0,
          flex: 1,
          height: '100%',
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 200 200"
          aria-hidden="true"
          style={{ flexShrink: 0, borderRadius: '5px', pointerEvents: 'none' }}
        >
          <defs>
            <linearGradient id="dtb-bg" x1="0.2" y1="0" x2="0.8" y2="1">
              <stop offset="0" stopColor="#16212f" />
              <stop offset="1" stopColor="#070b12" />
            </linearGradient>
            <linearGradient id="dtb-p" gradientUnits="userSpaceOnUse" x1="70" y1="36" x2="150" y2="176">
              <stop offset="0" stopColor="#8fe0ff" />
              <stop offset="0.5" stopColor="#35b6f5" />
              <stop offset="1" stopColor="#1f7be0" />
            </linearGradient>
          </defs>
          <rect width="200" height="200" rx="56" fill="url(#dtb-bg)" />
          <g transform="translate(-4 -1)">
            <path
              d="M80 160 V52 H106 A32 32 0 0 1 106 116 H80"
              fill="none"
              stroke="url(#dtb-p)"
              strokeWidth="26"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>

        <span
          data-tauri-drag-region
          style={{
            fontSize: '0.78rem',
            fontWeight: 600,
            color: theme.colors.textPrimary,
            opacity: 0.9,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            letterSpacing: '-0.01em',
          }}
        >
          {titleText}
        </span>
      </div>

      {/* دکمه‌های استاندارد کنترل پنجره ویندوز */}
      <div
        style={{
          display: 'flex',
          alignItems: 'stretch',
          height: '100%',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          aria-label="Minimize"
          onClick={() => void minimizeDesktopWindow()}
          style={{
            width: '46px',
            height: '100%',
            border: 'none',
            background: 'transparent',
            color: captionColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'default',
            transition: 'background-color 0.12s ease, color 0.12s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = hoverSurface;
            e.currentTarget.style.color = theme.colors.textPrimary;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = captionColor;
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M1 5H9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          aria-label={isMaximized ? 'Restore' : 'Maximize'}
          onClick={() =>
            void toggleMaximizeDesktopWindow().then(() =>
              isDesktopWindowMaximized().then(setIsMaximized)
            )
          }
          style={{
            width: '46px',
            height: '100%',
            border: 'none',
            background: 'transparent',
            color: captionColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'default',
            transition: 'background-color 0.12s ease, color 0.12s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = hoverSurface;
            e.currentTarget.style.color = theme.colors.textPrimary;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = captionColor;
          }}
        >
          {isMaximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path
                d="M3 2.5V1.2H8.8V7H7.5M1.2 3H7V8.8H1.2V3Z"
                stroke="currentColor"
                strokeWidth="1.05"
              />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <rect
                x="1.25"
                y="1.25"
                width="7.5"
                height="7.5"
                rx="0.6"
                stroke="currentColor"
                strokeWidth="1.05"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          aria-label="Close"
          onClick={() => void closeDesktopWindow()}
          style={{
            width: '46px',
            height: '100%',
            border: 'none',
            background: 'transparent',
            color: captionColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'default',
            transition: 'background-color 0.12s ease, color 0.12s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#c42b1c';
            e.currentTarget.style.color = '#ffffff';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = captionColor;
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path
              d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
};
