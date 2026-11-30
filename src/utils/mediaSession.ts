import type { Song } from '../types/index.ts';

interface MediaSessionCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek?: (time: number) => void;
  onSeekBy?: (deltaSeconds: number) => void;
}

const DEFAULT_ARTWORK_SIZES = ['96x96', '128x128', '192x192', '256x256', '512x512'] as const;

/**
 * آماده‌سازی لیست کاور معتبر برای Windows SMTC / MediaSession:
 * - تشخیص MIME واقعی data URL (مثل image/png یا image/webp)
 * - جایگزینی کاورهای SVG با آیکون PNG برنامه تا در ویجت مدیای ویندوز بدون خطا نمایش داده شود
 */
export const buildMediaSessionArtwork = (cover?: string): MediaImage[] => {
  const trimmed = (cover || '').trim();
  const isSvgData = /^data:image\/svg\+xml/i.test(trimmed);

  if (trimmed && !isSvgData) {
    const mimeMatch = trimmed.match(/^data:(image\/[a-z0-9.+-]+)/i);
    const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
    return DEFAULT_ARTWORK_SIZES.map((sizes) => ({
      src: trimmed,
      sizes,
      type: mimeType,
    }));
  }

  return [
    { src: '/app-icon.png', sizes: '128x128', type: 'image/png' },
    { src: '/app-icon.png', sizes: '512x512', type: 'image/png' },
  ];
};

/**
 * مدیریت هماهنگی اطلاعات و رویدادهای پخش با Media Session API بومی سیستم‌عامل
 * (Windows 10/11 Media Controls, Keyboard Media Keys, Lockscreen Widget)
 */
export const syncMediaSession = (
  song: Song | null,
  isPlaying: boolean,
  callbacks: MediaSessionCallbacks
) => {
  if (typeof window === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }

  if (!song) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    try {
      navigator.mediaSession.setPositionState?.();
    } catch {
      // ignore unsupported reset
    }
    return;
  }

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.name,
      artist: song.artist,
      album: song.album || 'Prism Music',
      artwork: buildMediaSessionArtwork(song.cover),
    });

    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

    navigator.mediaSession.setActionHandler('play', () => callbacks.onPlay());
    navigator.mediaSession.setActionHandler('pause', () => callbacks.onPause());
    navigator.mediaSession.setActionHandler('stop', () => callbacks.onPause());
    navigator.mediaSession.setActionHandler('previoustrack', () => callbacks.onPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => callbacks.onNext());

    if (callbacks.onSeek) {
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime !== undefined && callbacks.onSeek) {
          callbacks.onSeek(details.seekTime);
        }
      });
    }

    if (callbacks.onSeekBy) {
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        callbacks.onSeekBy?.(-(details.seekOffset ?? 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        callbacks.onSeekBy?.(details.seekOffset ?? 10);
      });
    }
  } catch {
    // MediaSession ممکن است در برخی محیط‌های خاص دسترسی ندهد
  }
};

/** به‌روزرسانی نوار زمان زنده روی کنترلر مدیای ویندوز */
export const syncMediaSessionPosition = (duration: number, position: number, playbackRate = 1) => {
  if (
    typeof window === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return;
  }
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) {
    return;
  }
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.max(0, Math.min(duration, position)),
      playbackRate,
    });
  } catch {
    // نادیده گرفتن خطا در مرورگرهای قدیمی
  }
};
