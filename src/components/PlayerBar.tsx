import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Heart, PictureInPicture2 } from 'lucide-react';
import { DEFAULT_PLAYBACK_PREFERENCES, PLAY_COUNT_THRESHOLD_SECONDS } from '../player/constants';
import type { DisplaySettings, PlaybackPreferences, Playlist, RepeatMode, SleepTimerState, Song, SoundSettings } from '../types';
import { FullScreenPlayer } from './FullScreenPlayer';
import { PopupPlayerView } from './PopupPlayerView';
import { QueueDrawer } from './QueueDrawer';
import { CoverImage } from './CoverImage';
import { MarqueeText } from './MarqueeText';
import { ProgressScrubber } from './ProgressScrubber';
import { VolumeIcon, VolumeScrubber } from './VolumeScrubber';
import { syncMediaSession, syncMediaSessionPosition } from '../utils/mediaSession';
import { DEFAULT_SOUND_SETTINGS, audioEffects } from '../player/audioEffects';
import { DEFAULT_DISPLAY_SETTINGS } from '../theme';
import { mixHex, withAlpha } from '../utils/color';
import { usePersistentState } from '../hooks/usePersistentState';
import { STORAGE_KEYS } from '../storage/keys';
import { readJSON, writeJSON } from '../storage/safeStorage';
import { getAudioBlob } from '../storage/mediaStore';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import {
  DesktopAudioSourceCache,
  applyAudioCorsPolicy,
  shouldResolveDesktopBlobSource,
} from '../utils/desktopAudioSource';
import { syncDesktopWindowTitle } from '../utils/tauriBridge';

/**
 * رنگ‌ها و متریال نوار پلیر Prism Music هماهنگ با پالت و تم روشن/تاریک:
 * - سطح شیشه‌ای نوار (پس‌زمینه، لبه و سایه) از theme.glass.bar می‌آید (src/theme.ts)
 * - رنگ متن‌ها و آیکون‌ها از پالت فعال می‌آید تا با تم روشن و تیره کاملاً هماهنگ باشد
 */
const getBarPalette = (theme: any) => ({
  title: theme.colors.textPrimary || (theme.isDark ? '#ffffff' : '#1d1f1f'),
  secondary: theme.colors.textSecondary || (theme.isDark ? 'rgba(235, 235, 245, 0.65)' : 'rgba(60, 60, 67, 0.65)'),
  icon: theme.colors.textPrimary || (theme.isDark ? '#ffffff' : '#1d1d1f'),
  iconDim: theme.colors.textSecondary || (theme.isDark ? 'rgba(235, 235, 245, 0.65)' : 'rgba(60, 60, 67, 0.65)'),
});

/** افکت لمس/کلیک نرم و ساده دکمه‌های نوار پخش (بدون تاری یا پرش در هاور) */
const BUTTON_CSS = `
.pb-btn { transition: opacity 0.16s ease; }
.pb-btn:active:not(:disabled) { opacity: 0.6; transition-duration: 0.08s; }
`;

interface PlayerBarProps {
  currentSong: Song | null;
  queue: Song[];
  currentQueueIndex?: number;
  removeFromQueue: (index: number) => void;
  removeFromQueueIndices?: (indices: number[]) => void;
  onPlayNextInQueue?: (index: number) => void;
  playNext: () => boolean;
  playPrev: () => boolean;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  repeatMode: RepeatMode;
  setRepeatMode: (mode: RepeatMode) => void;
  isShuffle: boolean;
  setIsShuffle: (val: boolean) => void;
  playToken: number;
  onSongPlayed: (id: string) => void;
  onSongStarted?: (id: string) => void;
  onToggleFavorite?: (id: string) => void;
  t: any;
  theme: any;
  onPlayStateChange?: (isPlaying: boolean) => void;
  onPlayQueueSong?: (index: number) => void;
  onClearQueue?: () => void;
  onShuffleQueue?: () => void;
  playlists?: Playlist[];
  onAddSongToPlaylist?: (playlistId: string, song: Song) => void;
  onAddSongsToPlaylist?: (playlistId: string, songs: Song[]) => void;
  onCreatePlaylist?: (name: string, songs: Song[]) => void;
  onSelectTabIndex?: (index: number) => void;
  onOpenSettings?: () => void;
  sleepTimer?: SleepTimerState;
  onClearSleepTimer?: () => void;
  peekNext?: () => Song | null;
  soundSettings?: SoundSettings;
  displaySettings?: DisplaySettings;
  playbackPrefs?: PlaybackPreferences;
  onUpdateSong?: (updatedSong: Song) => void;
  onDeleteSong?: (id: string) => void;
}

type AudioWithPitchFlags = HTMLAudioElement & {
  preservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
};

const applyDeckPlaybackParams = (
  audio: HTMLAudioElement | null,
  vol: number,
  speed: number,
  preservePitch: boolean
) => {
  if (!audio) return;
  const targetElementVol = audioEffects.isDeckAttached(audio) ? 1 : vol;
  if (Math.abs(audio.volume - targetElementVol) > 1e-4) {
    audio.volume = targetElementVol;
  }
  const clampedRate = Math.max(0.5, Math.min(2, speed || 1));
  if (audio.playbackRate !== clampedRate) {
    audio.playbackRate = clampedRate;
  }
  const flagged = audio as AudioWithPitchFlags;
  flagged.preservesPitch = preservePitch;
  flagged.webkitPreservesPitch = preservePitch;
  flagged.mozPreservesPitch = preservePitch;
};

export const PlayerBar = ({
  currentSong,
  queue,
  currentQueueIndex,
  removeFromQueue,
  removeFromQueueIndices,
  onPlayNextInQueue,
  playNext,
  playPrev,
  reorderQueue,
  repeatMode,
  setRepeatMode,
  isShuffle,
  setIsShuffle,
  playToken,
  onSongPlayed,
  onSongStarted,
  onToggleFavorite,
  t,
  theme,
  onPlayStateChange,
  onPlayQueueSong,
  onClearQueue,
  onShuffleQueue,
  playlists = [],
  onAddSongToPlaylist,
  onAddSongsToPlaylist,
  onCreatePlaylist,
  onSelectTabIndex,
  onOpenSettings,
  sleepTimer,
  onClearSleepTimer,
  peekNext,
  soundSettings = DEFAULT_SOUND_SETTINGS,
  displaySettings = DEFAULT_DISPLAY_SETTINGS,
  playbackPrefs = DEFAULT_PLAYBACK_PREFERENCES,
  onUpdateSong,
  onDeleteSong,
}: PlayerBarProps) => {
  const audioRefA = useRef<HTMLAudioElement>(null);
  const audioRefB = useRef<HTMLAudioElement>(null);
  const activeDeckRef = useRef<'A' | 'B'>('A');
  const getActiveAudio = useCallback(
    () => (activeDeckRef.current === 'A' ? audioRefA.current : audioRefB.current),
    []
  );
  const getStandbyAudio = useCallback(
    () => (activeDeckRef.current === 'A' ? audioRefB.current : audioRefA.current),
    []
  );

  const [isPlaying, setIsPlaying] = useState(false);

  const handlePlayState = useCallback(
    (playing: boolean) => {
      setIsPlaying(playing);
      onPlayStateChange?.(playing);
    },
    [onPlayStateChange]
  );

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showQueue, setShowQueue] = useState(false);
  const [showFsQueue, setShowFsQueue] = useState(false);
  const [volume, setVolume] = usePersistentState<number>(
    STORAGE_KEYS.volume,
    1,
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
  );
  const lastNonZeroVolumeRef = useRef<number>(volume > 0 ? volume : 1);
  const [isHoveringVolume, setIsHoveringVolume] = useState(false);
  const [isDraggingVolume, setIsDraggingVolume] = useState(false);
  const volumeCloseTimerRef = useRef<number | null>(null);
  const barContainerRef = useRef<HTMLDivElement>(null);
  const volumeAnchorRef = useRef<HTMLDivElement>(null);
  const [volumeGateCoords, setVolumeGateCoords] = useState<{
    left: number;
    bottom: number;
    anchorCenterX: number;
    bridgeHeight: number;
  } | null>(null);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [isPopupOpen, setIsPopupOpen] = useState(false);
  const [isHeartPopping, setIsHeartPopping] = useState(false);
  const heartTimerRef = useRef<number | null>(null);

  const isVolumeGateOpen = isHoveringVolume || isDraggingVolume;
  const gateWidth = 174;
  const gateHeight = 34;

  const updateVolumeGateCoords = useCallback(() => {
    const btnEl = volumeAnchorRef.current;
    if (!btnEl || typeof window === 'undefined') return;
    const btnRect = btnEl.getBoundingClientRect();
    const barRect = barContainerRef.current?.getBoundingClientRect();
    const anchorCenterX = btnRect.left + btnRect.width / 2;
    const clampedLeft = Math.max(
      12,
      Math.min(window.innerWidth - gateWidth - 12, anchorCenterX - gateWidth / 2)
    );
    const barTop = barRect ? barRect.top : btnRect.top;
    const bottom = Math.max(16, window.innerHeight - barTop + 8);
    const gateBottomY = window.innerHeight - bottom;
    const bridgeHeight = Math.max(10, Math.round(btnRect.top - gateBottomY + 6));
    setVolumeGateCoords({
      left: Math.round(clampedLeft),
      bottom: Math.round(bottom),
      anchorCenterX: Math.round(anchorCenterX),
      bridgeHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isVolumeGateOpen) return;
    updateVolumeGateCoords();
    window.addEventListener('resize', updateVolumeGateCoords);
    return () => window.removeEventListener('resize', updateVolumeGateCoords);
  }, [isVolumeGateOpen, updateVolumeGateCoords]);

  const openVolumeGate = useCallback(() => {
    if (volumeCloseTimerRef.current) {
      window.clearTimeout(volumeCloseTimerRef.current);
      volumeCloseTimerRef.current = null;
    }
    updateVolumeGateCoords();
    setIsHoveringVolume(true);
  }, [updateVolumeGateCoords]);

  const scheduleCloseVolumeGate = useCallback(() => {
    if (volumeCloseTimerRef.current) {
      window.clearTimeout(volumeCloseTimerRef.current);
    }
    volumeCloseTimerRef.current = window.setTimeout(() => {
      volumeCloseTimerRef.current = null;
      setIsHoveringVolume(false);
    }, 140);
  }, []);

  useEffect(() => {
    if (!currentSong && isPopupOpen) {
      setIsPopupOpen(false);
    }
  }, [currentSong, isPopupOpen]);

  useEffect(() => {
    return () => {
      if (heartTimerRef.current) {
        window.clearTimeout(heartTimerRef.current);
      }
      if (volumeCloseTimerRef.current) {
        window.clearTimeout(volumeCloseTimerRef.current);
      }
    };
  }, []);

  const maxVolFactor = Math.max(0.2, Math.min(1, (soundSettings.maxVolumeLimit ?? 100) / 100));
  const effectiveVolume = Math.min(volume, maxVolFactor);

  /** برای هر پخش فقط یک بار playCount زیاد بشه */
  const countedRef = useRef(false);
  const retriedRecoveryRef = useRef<string | null>(null);
  const lastPosSyncRef = useRef(0);
  const lastPlaybackSaveRef = useRef(0);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const pauseFadeTimerRef = useRef<number | null>(null);
  const suppressNextPauseSyncRef = useRef(false);
  const crossfadingToIdRef = useRef<string | null>(null);
  const crossfadeCleanupTimerRef = useRef<number | null>(null);
  const preloadedRef = useRef<{ songId: string; url: string } | null>(null);
  const skipNextLoadRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const preloadingSongIdRef = useRef<string | null>(null);
  const desktopSourceCacheRef = useRef<DesktopAudioSourceCache | null>(null);
  const songUrl = currentSong?.fileUrl ?? null;

  const getDesktopSourceCache = useCallback((): DesktopAudioSourceCache => {
    if (!desktopSourceCacheRef.current) {
      desktopSourceCacheRef.current = new DesktopAudioSourceCache({ maxEntries: 4 });
    }
    return desktopSourceCacheRef.current;
  }, []);

  const getProtectedAudioUrls = useCallback((): Set<string> => {
    const protectedSet = new Set<string>();
    const aSrc = audioRefA.current?.getAttribute('src') || audioRefA.current?.src;
    const bSrc = audioRefB.current?.getAttribute('src') || audioRefB.current?.src;
    if (aSrc) protectedSet.add(aSrc);
    if (bSrc) protectedSet.add(bSrc);
    return protectedSet;
  }, []);

  const resolveSongPlaybackUrl = useCallback(
    async (song: Song, forceRefresh = false): Promise<string> => {
      const readBytes = typeof window !== 'undefined' ? window.desktopRuntime?.readFileBytes : undefined;
      if (!shouldResolveDesktopBlobSource(song, typeof readBytes === 'function')) {
        return song.fileUrl;
      }
      return getDesktopSourceCache().resolvePlayableUrl(song, readBytes, getProtectedAudioUrls(), {
        forceRefresh,
      });
    },
    [getDesktopSourceCache, getProtectedAudioUrls]
  );

  // رفرنس‌های پایدار برای جلوگیری از closure کهنه در MediaSession و کلیدهای میانبر
  const currentSongRef = useRef<Song | null>(currentSong);
  const playNextRef = useRef(playNext);
  const playPrevRef = useRef(playPrev);
  const peekNextRef = useRef(peekNext);
  const onToggleFavoriteRef = useRef(onToggleFavorite);
  const onSongStartedRef = useRef(onSongStarted);
  const songDurationRef = useRef<number>(currentSong?.duration || 0);

  useEffect(() => {
    currentSongRef.current = currentSong;
    playNextRef.current = playNext;
    playPrevRef.current = playPrev;
    peekNextRef.current = peekNext;
    onToggleFavoriteRef.current = onToggleFavorite;
    onSongStartedRef.current = onSongStarted;
    songDurationRef.current = currentSong?.duration || 0;
  });

  const getLivePlaybackTime = useCallback(() => {
    const audio = getActiveAudio();
    if (!audio) return null;
    const liveDur =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : songDurationRef.current > 0
        ? songDurationRef.current
        : 0;
    return {
      currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: liveDur,
    };
  }, [getActiveAudio]);

  // همگام‌سازی ولوم ایمن (با رمپ ضدخش Web Audio)، سرعت پخش و حفظ زیر و بمی روی هر دو دک صوتی
  useEffect(() => {
    audioEffects.setMasterVolume(effectiveVolume);
    applyDeckPlaybackParams(
      audioRefA.current,
      effectiveVolume,
      soundSettings.playbackSpeed,
      soundSettings.preservePitch
    );
    applyDeckPlaybackParams(
      audioRefB.current,
      effectiveVolume,
      soundSettings.playbackSpeed,
      soundSettings.preservePitch
    );
    if (volume > 0) {
      lastNonZeroVolumeRef.current = volume;
    }
  }, [volume, effectiveVolume, soundSettings.playbackSpeed, soundSettings.preservePitch]);

  // اتصال هر دو دک صوتی به موتور اکولایزر و افکت‌ها + فعال‌سازی AudioContext با اولین تعامل کاربر
  useEffect(() => {
    if (audioRefA.current) audioEffects.attach(audioRefA.current);
    if (audioRefB.current) audioEffects.attach(audioRefB.current);
    const cache = getDesktopSourceCache();

    const unlockAudioCtx = () => {
      void audioEffects.resumeContext();
    };
    window.addEventListener('pointerdown', unlockAudioCtx, { capture: true, passive: true });
    window.addEventListener('keydown', unlockAudioCtx, { capture: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', unlockAudioCtx, { capture: true });
      window.removeEventListener('keydown', unlockAudioCtx, { capture: true });
      if (pauseFadeTimerRef.current) window.clearTimeout(pauseFadeTimerRef.current);
      if (crossfadeCleanupTimerRef.current) window.clearTimeout(crossfadeCleanupTimerRef.current);
      cache?.revokeAll();
    };
  }, [getDesktopSourceCache]);

  // نمایش نام آهنگ در نوار عنوان پنجره و تسک‌بار ویندوز هنگام پخش
  useEffect(() => {
    if (currentSong && isPlaying) {
      syncDesktopWindowTitle(`▶ ${currentSong.name} - ${currentSong.artist} | Prism Music`);
    } else if (currentSong) {
      syncDesktopWindowTitle(`${currentSong.name} - ${currentSong.artist} | Prism Music`);
    } else {
      syncDesktopWindowTitle('Prism Music');
    }
  }, [currentSong, isPlaying]);

  // بازیابی زمان آخرین پخش (فقط اگر playToken == 0 و گزینه ذخیره موقعیت فعال باشد)
  useEffect(() => {
    if (!playbackPrefs.rememberPlaybackPosition) {
      pendingResumeTimeRef.current = null;
      try {
        localStorage.removeItem(STORAGE_KEYS.lastPlayback);
      } catch {
        // نادیده گرفتن خطا
      }
      return;
    }
    if (playToken !== 0 || !currentSong) return;
    const saved = readJSON<{ songId?: string; currentTime?: number } | null>(
      STORAGE_KEYS.lastPlayback,
      null
    );
    if (saved && saved.songId === currentSong.id && typeof saved.currentTime === 'number' && saved.currentTime > 0) {
      pendingResumeTimeRef.current = saved.currentTime;
    }
  }, [currentSong, playToken, playbackPrefs.rememberPlaybackPosition]);

  // بارگذاری و پخش آهنگ با پشتیبانی از Crossfade و Gapless و Fade
  useEffect(() => {
    if (currentSong && skipNextLoadRef.current === currentSong.id) {
      skipNextLoadRef.current = null;
      preloadedRef.current = null;
      countedRef.current = false;
      retriedRecoveryRef.current = null;
      const active = getActiveAudio();
      if (active) {
        setDuration(active.duration || songDurationRef.current || 0);
        setCurrentTime(active.currentTime || 0);
      }
      return;
    }

    if (crossfadeCleanupTimerRef.current) {
      window.clearTimeout(crossfadeCleanupTimerRef.current);
      crossfadeCleanupTimerRef.current = null;
    }
    if (pauseFadeTimerRef.current) {
      window.clearTimeout(pauseFadeTimerRef.current);
      pauseFadeTimerRef.current = null;
    }
    crossfadingToIdRef.current = null;
    preloadedRef.current = null;

    const standby = getStandbyAudio();
    if (standby) {
      audioEffects.cancelDeckFade(standby);
      standby.pause();
      standby.removeAttribute('src');
      standby.load();
      audioEffects.setDeckGain(standby, 1, 0);
    }

    const audio = getActiveAudio();
    if (!audio) return;
    countedRef.current = false;
    retriedRecoveryRef.current = null;
    audioEffects.attach(audio);
    audioEffects.cancelDeckFade(audio);
    applyDeckPlaybackParams(
      audio,
      effectiveVolume,
      soundSettings.playbackSpeed,
      soundSettings.preservePitch
    );

    let cancelled = false;
    let cleanupLoadedMeta: (() => void) | null = null;
    const myLoadSeq = ++loadSeqRef.current;
    const songSnapshot = currentSongRef.current;

    if (!songUrl || !songSnapshot) {
      setCurrentTime(0);
      setDuration(0);
      handlePlayState(false);
      if (!audio.paused) {
        audioEffects.setDeckGain(audio, 0, 0.024);
        pauseFadeTimerRef.current = window.setTimeout(() => {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
          pauseFadeTimerRef.current = null;
        }, 32);
      } else {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      return;
    }

    setDuration(songDurationRef.current || 0);
    if (playToken > 0) {
      void audioEffects.resumeContext();
    }

    const startWithUrl = (resolvedUrl: string) => {
      if (cancelled || loadSeqRef.current !== myLoadSeq) return;
      applyAudioCorsPolicy(audio, resolvedUrl);
      audio.src = resolvedUrl;

      if (playToken === 0) {
        audioEffects.setDeckGain(audio, 1, 0);
        const resumeAt = pendingResumeTimeRef.current ?? 0;
        setCurrentTime(resumeAt);
        const applyResumeTime = () => {
          if (pendingResumeTimeRef.current !== null && Number.isFinite(audio.duration)) {
            const clamped = Math.min(pendingResumeTimeRef.current, audio.duration || pendingResumeTimeRef.current);
            audio.currentTime = clamped;
            setCurrentTime(clamped);
            pendingResumeTimeRef.current = null;
          }
        };
        audio.addEventListener('loadedmetadata', applyResumeTime, { once: true });
        cleanupLoadedMeta = () => audio.removeEventListener('loadedmetadata', applyResumeTime);
        return;
      }

      setCurrentTime(0);
      pendingResumeTimeRef.current = null;
      suppressNextPauseSyncRef.current = false;
      void audioEffects.resumeContext();
      audioEffects.setDeckGain(audio, 0.001, 0);
      audio
        .play()
        .then(() => {
          if (cancelled || loadSeqRef.current !== myLoadSeq) return;
          audioEffects.setDeckGain(audio, 1, soundSettings.fadeOnPlayPause ? 0.2 : 0.022);
          handlePlayState(true);
        })
        .catch((err: unknown) => {
          audioEffects.setDeckGain(audio, 1, 0);
          if (err instanceof DOMException && err.name === 'AbortError') return;
          handlePlayState(false);
          console.error(err);
        });
    };

    const cachedUrl = getDesktopSourceCache().getCached(songSnapshot);
    if (cachedUrl) {
      startWithUrl(cachedUrl);
    } else if (
      shouldResolveDesktopBlobSource(
        songSnapshot,
        typeof window !== 'undefined' && typeof window.desktopRuntime?.readFileBytes === 'function'
      )
    ) {
      void resolveSongPlaybackUrl(songSnapshot).then(startWithUrl);
    } else {
      startWithUrl(songUrl);
    }

    return () => {
      cancelled = true;
      cleanupLoadedMeta?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songUrl, playToken, handlePlayState]);

  const currentTimeRef = useRef(currentTime);
  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  // ذخیره زمان فعلی پخش هنگام بستن پنجره ویندوز (بدون ثبت مجدد لیسنر در هر تیک پخش)
  useEffect(() => {
    const savePlaybackPosition = () => {
      if (!currentSong) return;
      const tPos = getActiveAudio()?.currentTime ?? currentTimeRef.current;
      writeJSON(STORAGE_KEYS.lastPlayback, { songId: currentSong.id, currentTime: tPos });
    };
    window.addEventListener('beforeunload', savePlaybackPosition);
    window.addEventListener('pagehide', savePlaybackPosition);
    return () => {
      window.removeEventListener('beforeunload', savePlaybackPosition);
      window.removeEventListener('pagehide', savePlaybackPosition);
    };
  }, [currentSong, getActiveAudio]);

  const handleTimeUpdate = (deck: 'A' | 'B') => {
    if (deck !== activeDeckRef.current) return;
    if (pauseFadeTimerRef.current) return;
    const audio = getActiveAudio();
    if (!audio || audio.paused) return;
    if (!isPlaying) {
      handlePlayState(true);
    }
    const nowTime = audio.currentTime;
    const totalDur =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : songDurationRef.current || 0;
    setCurrentTime(nowTime);
    setDuration(totalDur);

    const nowMs = Date.now();
    if (nowMs - lastPosSyncRef.current > 950) {
      lastPosSyncRef.current = nowMs;
      syncMediaSessionPosition(totalDur, nowTime, audio.playbackRate || 1);
    }
    if (playbackPrefs.rememberPlaybackPosition && currentSong && nowMs - lastPlaybackSaveRef.current > 4000) {
      lastPlaybackSaveRef.current = nowMs;
      writeJSON(STORAGE_KEYS.lastPlayback, { songId: currentSong.id, currentTime: nowTime });
    }

    if (currentSong && !countedRef.current) {
      const effectiveDur =
        Number.isFinite(totalDur) && totalDur > 0
          ? totalDur
          : songDurationRef.current > 0
          ? songDurationRef.current
          : Infinity;
      const threshold = Math.min(PLAY_COUNT_THRESHOLD_SECONDS, effectiveDur / 2);
      if (nowTime >= threshold) {
        countedRef.current = true;
        onSongPlayed(currentSong.id);
      }
    }

    // مدیریت Crossfade و پیش‌بارگذاری Gapless
    if (
      totalDur > 0 &&
      Number.isFinite(totalDur) &&
      repeatMode !== 'one' &&
      sleepTimer?.mode !== 'songEnd'
    ) {
      const remaining = totalDur - nowTime;
      const crossfadeSec = soundSettings.crossfadeSeconds || 0;

      if (
        crossfadeSec > 0 &&
        totalDur > crossfadeSec * 2 + 2 &&
        remaining <= crossfadeSec + 3.5 &&
        remaining > crossfadeSec &&
        !crossfadingToIdRef.current
      ) {
        const nextSong = peekNextRef.current?.() ?? null;
        const standby = getStandbyAudio();
        if (
          nextSong &&
          standby &&
          preloadedRef.current?.songId !== nextSong.id &&
          preloadingSongIdRef.current !== nextSong.id
        ) {
          preloadingSongIdRef.current = nextSong.id;
          void resolveSongPlaybackUrl(nextSong)
            .then((resolvedNextUrl) => {
              if (preloadingSongIdRef.current !== nextSong.id) return;
              preloadingSongIdRef.current = null;
              if (crossfadingToIdRef.current) return;
              preloadedRef.current = { songId: nextSong.id, url: resolvedNextUrl };
              applyAudioCorsPolicy(standby, resolvedNextUrl);
              standby.src = resolvedNextUrl;
              standby.preload = 'auto';
              standby.load();
            })
            .catch(() => {
              if (preloadingSongIdRef.current === nextSong.id) {
                preloadingSongIdRef.current = null;
              }
            });
        }
      } else if (
        crossfadeSec > 0 &&
        totalDur > crossfadeSec * 2 + 2 &&
        remaining <= crossfadeSec &&
        remaining > 0.25 &&
        !crossfadingToIdRef.current
      ) {
        const nextSong = peekNextRef.current?.() ?? null;
        const standby = getStandbyAudio();
        if (nextSong && standby) {
          crossfadingToIdRef.current = nextSong.id;
          const outgoing = audio;
          const nextDeck: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
          audioEffects.attach(standby);
          applyDeckPlaybackParams(
            standby,
            effectiveVolume,
            soundSettings.playbackSpeed,
            soundSettings.preservePitch
          );
          if (preloadedRef.current?.songId !== nextSong.id) {
            const nextUrl = getDesktopSourceCache().getCached(nextSong) || nextSong.fileUrl;
            applyAudioCorsPolicy(standby, nextUrl);
            standby.src = nextUrl;
            standby.currentTime = 0;
          }
          audioEffects.setDeckGain(standby, 0.001, 0);
          activeDeckRef.current = nextDeck;
          skipNextLoadRef.current = nextSong.id;

          const fadeDur = Math.max(0.4, Math.min(crossfadeSec, remaining));
          standby
            .play()
            .then(() => {
              audioEffects.setDeckGain(standby, 1, fadeDur);
              audioEffects.setDeckGain(outgoing, 0, fadeDur);
              crossfadeCleanupTimerRef.current = window.setTimeout(() => {
                outgoing.pause();
                outgoing.removeAttribute('src');
                outgoing.load();
                audioEffects.setDeckGain(outgoing, 1, 0);
                crossfadingToIdRef.current = null;
              }, fadeDur * 1000 + 80);
              playNextRef.current();
            })
            .catch(() => {
              activeDeckRef.current = nextDeck === 'A' ? 'B' : 'A';
              skipNextLoadRef.current = null;
              crossfadingToIdRef.current = null;
              audioEffects.setDeckGain(standby, 1, 0);
            });
        }
      } else if (
        crossfadeSec === 0 &&
        soundSettings.gaplessPlayback &&
        totalDur > 5 &&
        remaining <= 3.5 &&
        remaining > 0.2
      ) {
        const nextSong = peekNextRef.current?.() ?? null;
        const standby = getStandbyAudio();
        if (
          nextSong &&
          standby &&
          preloadedRef.current?.songId !== nextSong.id &&
          preloadingSongIdRef.current !== nextSong.id
        ) {
          preloadingSongIdRef.current = nextSong.id;
          void resolveSongPlaybackUrl(nextSong)
            .then((resolvedNextUrl) => {
              if (preloadingSongIdRef.current !== nextSong.id) return;
              preloadingSongIdRef.current = null;
              preloadedRef.current = { songId: nextSong.id, url: resolvedNextUrl };
              applyAudioCorsPolicy(standby, resolvedNextUrl);
              standby.src = resolvedNextUrl;
              standby.preload = 'auto';
              standby.load();
            })
            .catch(() => {
              if (preloadingSongIdRef.current === nextSong.id) {
                preloadingSongIdRef.current = null;
              }
            });
        }
      }
    }
  };

  const fadeOutAndPauseDeck = useCallback(
    (audio: HTMLAudioElement | null, onAfterPause?: () => void) => {
      if (!audio) {
        onAfterPause?.();
        return;
      }
      if (pauseFadeTimerRef.current) {
        window.clearTimeout(pauseFadeTimerRef.current);
        pauseFadeTimerRef.current = null;
      }
      if (audio.paused) {
        audioEffects.setDeckGain(audio, 0, 0);
        handlePlayState(false);
        onAfterPause?.();
        return;
      }
      const fadeSec = soundSettings.fadeOnPlayPause ? 0.06 : 0.018;
      const waitMs = soundSettings.fadeOnPlayPause ? 68 : 24;
      const snapTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      setCurrentTime(snapTime);
      audioEffects.setDeckGain(audio, 0, fadeSec);
      handlePlayState(false);
      pauseFadeTimerRef.current = window.setTimeout(() => {
        suppressNextPauseSyncRef.current = true;
        audio.pause();
        // گین را در 0 نگه می‌داریم و به 1 برنمی‌گردانیم تا هیچ تیک صوتی در لحظه توقف رخ ندهد
        audioEffects.setDeckGain(audio, 0, 0);
        pauseFadeTimerRef.current = null;
        onAfterPause?.();
      }, waitMs);
    },
    [handlePlayState, soundSettings.fadeOnPlayPause]
  );

  const togglePlay = useCallback(() => {
    const audio = getActiveAudio();
    if (!audio || !currentSong) return;
    audioEffects.resumeContext();

    // اگر کاربر وسط انیمیشن توقف دوباره Play زد، بلافاصله رمپ توقف لغو و صدا بازگردانده شود
    if (pauseFadeTimerRef.current) {
      window.clearTimeout(pauseFadeTimerRef.current);
      pauseFadeTimerRef.current = null;
      suppressNextPauseSyncRef.current = false;
      audioEffects.setDeckGain(audio, 1, soundSettings.fadeOnPlayPause ? 0.14 : 0.022);
      handlePlayState(true);
      return;
    }

    if (audio.paused) {
      suppressNextPauseSyncRef.current = false;
      audioEffects.setDeckGain(audio, 0.001, 0);
      audio
        .play()
        .then(() => {
          audioEffects.setDeckGain(audio, 1, soundSettings.fadeOnPlayPause ? 0.18 : 0.022);
          handlePlayState(true);
          if (playToken === 0) {
            onSongStartedRef.current?.(currentSong.id);
          }
        })
        .catch(console.error);
    } else {
      fadeOutAndPauseDeck(audio);
    }
  }, [currentSong, fadeOutAndPauseDeck, getActiveAudio, handlePlayState, playToken, soundSettings.fadeOnPlayPause]);

  useEffect(() => {
    const handleExternalToggle = () => {
      togglePlay();
    };
    window.addEventListener('app:toggle-play', handleExternalToggle);
    return () => window.removeEventListener('app:toggle-play', handleExternalToggle);
  }, [togglePlay]);

  useEffect(() => {
    const handleExternalOpenFullScreen = () => {
      if (currentSong) setIsNowPlayingOpen(true);
    };
    window.addEventListener('app:open-fullscreen', handleExternalOpenFullScreen);
    return () =>
      window.removeEventListener('app:open-fullscreen', handleExternalOpenFullScreen);
  }, [currentSong]);

  useEffect(() => {
    if (!sleepTimer || sleepTimer.mode !== 'until') return;
    const remainingMs = Math.max(0, sleepTimer.endsAt - Date.now());
    const timer = window.setTimeout(() => {
      const active = getActiveAudio();
      const standby = getStandbyAudio();
      if (standby && !standby.paused) {
        audioEffects.setDeckGain(standby, 0, 0.026);
        window.setTimeout(() => standby.pause(), 34);
      } else {
        standby?.pause();
      }
      fadeOutAndPauseDeck(active, () => {
        onClearSleepTimer?.();
      });
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [sleepTimer, fadeOutAndPauseDeck, getActiveAudio, getStandbyAudio, onClearSleepTimer]);

  const toggleRepeat = useCallback(() => {
    if (repeatMode === 'off') setRepeatMode('all');
    else if (repeatMode === 'all') setRepeatMode('one');
    else setRepeatMode('off');
  }, [repeatMode, setRepeatMode]);

  const handleSeek = useCallback(
    (newTime: number) => {
      const audio = getActiveAudio();
      if (!audio || !Number.isFinite(newTime)) return;
      const maxDur = audio.duration || duration || 0;
      const clamped = Math.max(0, maxDur ? Math.min(maxDur, newTime) : newTime);
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      syncMediaSessionPosition(maxDur, clamped, audio.playbackRate || 1);
    },
    [duration, getActiveAudio]
  );

  const handleSeekRef = useRef(handleSeek);
  useEffect(() => {
    handleSeekRef.current = handleSeek;
  }, [handleSeek]);

  const handleDirectVolumeChange = useCallback(
    (newVol: number) => {
      const clamped = Math.max(0, Math.min(maxVolFactor, Math.round(newVol * 100) / 100));
      setVolume(clamped);
      audioEffects.setMasterVolume(clamped);
      applyDeckPlaybackParams(
        audioRefA.current,
        clamped,
        soundSettings.playbackSpeed,
        soundSettings.preservePitch
      );
      applyDeckPlaybackParams(
        audioRefB.current,
        clamped,
        soundSettings.playbackSpeed,
        soundSettings.preservePitch
      );
    },
    [maxVolFactor, setVolume, soundSettings.playbackSpeed, soundSettings.preservePitch]
  );

  const handleToggleMute = useCallback(() => {
    if (volume > 0) {
      lastNonZeroVolumeRef.current = volume;
      handleDirectVolumeChange(0);
    } else {
      handleDirectVolumeChange(lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 1);
    }
  }, [volume, handleDirectVolumeChange]);

  // کلیدهای میانبر دسکتاپ ویندوز
  useKeyboardShortcuts({
    onTogglePlay: togglePlay,
    onNext: () => playNextRef.current(),
    onPrev: () => playPrevRef.current(),
    onSeekBy: (delta) => {
      const audio = getActiveAudio();
      if (!audio || !currentSong) return;
      handleSeekRef.current(audio.currentTime + delta);
    },
    onSeekPercent: (fraction) => {
      if (!currentSong) return;
      const live = getLivePlaybackTime();
      if (live && live.duration > 0) {
        handleSeekRef.current(live.duration * fraction);
      }
    },
    onVolumeBy: (delta) => handleDirectVolumeChange(volume + delta),
    onToggleMute: handleToggleMute,
    onToggleShuffle: () => setIsShuffle(!isShuffle),
    onCycleRepeat: toggleRepeat,
    onToggleFavoriteCurrent: () => {
      if (currentSong) onToggleFavoriteRef.current?.(currentSong.id);
    },
    onToggleQueue: () => {
      if (isNowPlayingOpen) {
        setShowFsQueue((prev) => !prev);
      } else {
        setShowQueue((prev) => !prev);
      }
    },
    onToggleFullScreen: () => {
      if (currentSong) {
        setIsNowPlayingOpen((prev) => {
          if (prev) setShowFsQueue(false);
          else setIsPopupOpen(false);
          return !prev;
        });
      }
    },
    onTogglePopupView: () => {
      if (!currentSong) return;
      setIsPopupOpen((prev) => {
        const next = !prev;
        if (next) {
          setIsNowPlayingOpen(false);
          setShowFsQueue(false);
        }
        return next;
      });
    },
    onOpenSearch: () => window.dispatchEvent(new CustomEvent('app:open-search')),
    onOpenSettings: () => onOpenSettings?.(),
    onSelectTabIndex: (idx) => onSelectTabIndex?.(idx),
  }, playbackPrefs.seekStepSeconds);

  useEffect(() => {
    syncMediaSession(currentSong, isPlaying, {
      onPlay: () => {
        const audio = getActiveAudio();
        if (!audio) return;
        audioEffects.resumeContext();
        audioEffects.setDeckGain(audio, 0.001, 0);
        audio
          .play()
          .then(() => {
            audioEffects.setDeckGain(audio, 1, soundSettings.fadeOnPlayPause ? 0.18 : 0.022);
            handlePlayState(true);
          })
          .catch(console.error);
      },
      onPause: () => {
        fadeOutAndPauseDeck(getActiveAudio());
      },
      onNext: () => {
        playNextRef.current();
      },
      onPrev: () => {
        playPrevRef.current();
      },
      onSeek: (time) => {
        handleSeekRef.current(time);
      },
    });
  }, [currentSong, isPlaying, fadeOutAndPauseDeck, getActiveAudio, handlePlayState, soundSettings.fadeOnPlayPause]);

  const handleDurationSync = (deck: 'A' | 'B') => {
    if (deck !== activeDeckRef.current) return;
    const audio = getActiveAudio();
    if (!audio) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setDuration(audio.duration);
    }
  };

  const handleSongEnd = (deck: 'A' | 'B') => {
    if (deck !== activeDeckRef.current) return;
    if (currentSong && !countedRef.current) {
      countedRef.current = true;
      onSongPlayed(currentSong.id);
    }
    if (sleepTimer?.mode === 'songEnd') {
      const active = getActiveAudio();
      const endDur =
        active && Number.isFinite(active.duration) && active.duration > 0
          ? active.duration
          : duration;
      if (endDur > 0) setCurrentTime(endDur);
      handlePlayState(false);
      onClearSleepTimer?.();
      return;
    }
    if (repeatMode === 'one') {
      const audio = getActiveAudio();
      if (audio) {
        countedRef.current = false;
        audio.currentTime = 0;
        setCurrentTime(0);
        if (currentSong) onSongStartedRef.current?.(currentSong.id);
        audio.play().catch(console.error);
      }
      return;
    }

    // پخش بدون وقفه (Gapless) در صورت آماده بودن دک دوم
    if (
      soundSettings.gaplessPlayback &&
      soundSettings.crossfadeSeconds === 0
    ) {
      const nextSong = peekNextRef.current?.() ?? null;
      const standby = getStandbyAudio();
      const outgoing = getActiveAudio();
      if (
        nextSong &&
        standby &&
        preloadedRef.current?.songId === nextSong.id &&
        standby.readyState >= 2
      ) {
        const nextDeck: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
        audioEffects.attach(standby);
        applyDeckPlaybackParams(
          standby,
          effectiveVolume,
          soundSettings.playbackSpeed,
          soundSettings.preservePitch
        );
        audioEffects.setDeckGain(standby, 1, 0);
        activeDeckRef.current = nextDeck;
        skipNextLoadRef.current = nextSong.id;
        standby
          .play()
          .then(() => {
            if (outgoing) {
              outgoing.pause();
              outgoing.removeAttribute('src');
              outgoing.load();
            }
            playNextRef.current();
          })
          .catch(() => {
            activeDeckRef.current = nextDeck === 'A' ? 'B' : 'A';
            skipNextLoadRef.current = null;
            if (!playNextRef.current()) handlePlayState(false);
          });
        return;
      }
    }

    if (!playNext()) {
      const active = getActiveAudio();
      const endDur =
        active && Number.isFinite(active.duration) && active.duration > 0
          ? active.duration
          : duration;
      if (endDur > 0) setCurrentTime(endDur);
      handlePlayState(false);
    }
  };

  // بازیابی خودکار از دیسک/IndexedDB، یا علامت‌گذاری فایل مفقود در صورت حذف واقعی روی هارد
  const handleAudioError = async (deck: 'A' | 'B') => {
    if (deck !== activeDeckRef.current) return;
    const audio = getActiveAudio();
    if (currentSong && currentSong.sourcePath) {
      if (
        audio &&
        retriedRecoveryRef.current !== currentSong.id &&
        typeof window !== 'undefined' &&
        typeof window.desktopRuntime?.readFileBytes === 'function'
      ) {
        retriedRecoveryRef.current = currentSong.id;
        const recoveredUrl = await resolveSongPlaybackUrl(currentSong, true);
        if (recoveredUrl && recoveredUrl.startsWith('blob:')) {
          applyAudioCorsPolicy(audio, recoveredUrl);
          audio.src = recoveredUrl;
          void audioEffects.resumeContext();
          audio.play().then(() => handlePlayState(true)).catch(() => handlePlayState(false));
          return;
        }
      }
      if (!currentSong.fileMissing) {
        onUpdateSong?.({ ...currentSong, fileMissing: true });
      }
      handlePlayState(false);
      return;
    }
    if (currentSong && audio && retriedRecoveryRef.current !== currentSong.id) {
      retriedRecoveryRef.current = currentSong.id;
      const blob = await getAudioBlob(currentSong.id);
      if (blob) {
        const freshUrl = URL.createObjectURL(blob);
        onUpdateSong?.({ ...currentSong, fileUrl: freshUrl });
        applyAudioCorsPolicy(audio, freshUrl);
        audio.src = freshUrl;
        audio.play().then(() => handlePlayState(true)).catch(() => handlePlayState(false));
        return;
      }
    }
    handlePlayState(false);
  };

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isNarrowMobile = viewport.width < 480;
  const isMobile = viewport.width < 768;
  const isWideMobile = isMobile && viewport.width >= 480;
  const isCompactDesktop = !isMobile && viewport.width < 960;
  const isShortWindow = !isMobile && viewport.height < 680;

  const volumePercent = effectiveVolume * 100;

  // # درخشش نوار پیشرفت (بر اساس پالت)
  const glowColor = `0 0 14px ${theme.colors.glow || theme.colors.primary}`;

  // # رنگ‌ها و متریال هماهنگ با پالت فعال (تم روشن/تاریک)
  const palette = getBarPalette(theme);
  const songTitleColor = palette.title;
  const artistColor = palette.secondary;
  const iconColor = palette.icon;
  const iconActiveColor = theme.colors.primary;
  const iconInactiveColor = palette.iconDim;

  const btnStyle = {
    background: 'none',
    border: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
    lineHeight: 0,
  };

  const isDocked = displaySettings.playerBarStyle === 'docked';

  return (
    <>
      <style>{BUTTON_CSS}</style>

      {/* # کامپوننت حرفه‌ای صف پخش (دسکتاپ و موبایل) */}
      <QueueDrawer
        isOpen={showQueue}
        onClose={() => setShowQueue(false)}
        queue={queue}
        currentSong={currentSong}
        currentQueueIndex={currentQueueIndex}
        isPlaying={isPlaying}
        onPlaySong={(idx: number) => onPlayQueueSong?.(idx)}
        onRemoveFromQueue={removeFromQueue}
        onRemoveSelectedFromQueue={removeFromQueueIndices}
        onPlayNextInQueue={onPlayNextInQueue}
        onReorderQueue={reorderQueue}
        onClearQueue={() => onClearQueue?.()}
        onShuffleQueue={() => onShuffleQueue?.()}
        playlists={playlists}
        onAddSongToPlaylist={onAddSongToPlaylist}
        onAddSongsToPlaylist={onAddSongsToPlaylist}
        onCreatePlaylist={onCreatePlaylist}
        theme={theme}
        t={t}
        isMobile={isMobile}
      />

      <div
        ref={barContainerRef}
        style={{
          boxSizing: 'border-box',
          height: isNarrowMobile ? '60px' : isMobile ? '66px' : isCompactDesktop || isShortWindow ? '80px' : '92px',
          width: isDocked ? '100%' : isMobile ? 'calc(100% - 20px)' : '92%',
          maxWidth: isDocked ? '100%' : isNarrowMobile ? '460px' : isMobile ? '640px' : '1040px',
          // # سطح شیشه‌ای نوار (پس‌زمینه، لبه، بلور و سایه) از تم می‌آید
          background: theme.glass.bar.background,
          backdropFilter: theme.glass.bar.backdropFilter || `blur(${theme.display?.playerBarBlur ?? theme.display?.glassBlur ?? 28}px) saturate(190%)`,
          WebkitBackdropFilter: theme.glass.bar.backdropFilter || `blur(${theme.display?.playerBarBlur ?? theme.display?.glassBlur ?? 28}px) saturate(190%)`,
          borderRadius: isDocked ? '0px' : isNarrowMobile ? '16px' : isMobile ? theme.radius.lg || '18px' : theme.radius.xl || '24px',
          margin: isDocked
            ? '0'
            : isNarrowMobile
            ? '0 auto 8px auto'
            : isMobile
            ? '0 auto 10px auto'
            : isShortWindow || isCompactDesktop
            ? '0 auto 10px auto'
            : '0 auto 16px auto',
          display: isMobile ? 'flex' : 'grid',
          gridTemplateColumns: isMobile
            ? undefined
            : isCompactDesktop
            ? 'minmax(0, 1fr) minmax(240px, min(420px, 44%)) minmax(0, 1fr)'
            : 'minmax(0, 1fr) minmax(260px, min(500px, 46%)) minmax(0, 1fr)',
          alignItems: 'center',
          justifyContent: isMobile ? 'space-between' : undefined,
          padding: isNarrowMobile ? '0 10px' : isMobile ? '0 14px' : isCompactDesktop ? '0 16px' : '0 24px',
          position: 'relative',
          color: songTitleColor,
          zIndex: 20,
          boxShadow: isDocked ? '0 -8px 28px rgba(0,0,0,0.22)' : theme.glass.bar.boxShadow,
          border: isDocked ? 'none' : theme.glass.bar.border,
          borderTop: isDocked ? theme.glass.bar.border : theme.glass.bar.border,
          gap: isNarrowMobile ? '8px' : isMobile ? '10px' : isCompactDesktop ? '10px' : '14px',
        }}
      >

      {/* # اطلاعات آهنگ (کلیک برای باز کردن تمام صفحه) */}
      <div
        onClick={() => currentSong && setIsNowPlayingOpen(true)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: isNarrowMobile ? '8px' : isMobile ? '10px' : '12px',
          width: isMobile ? 'auto' : '100%',
          maxWidth: isMobile ? undefined : '280px',
          flex: isMobile ? 1 : undefined,
          justifySelf: isMobile ? undefined : 'start',
          minWidth: 0,
          cursor: currentSong ? 'pointer' : 'default',
        }}
      >
        {currentSong ? (
          <>
            <CoverImage
              src={currentSong.cover}
              alt=""
              iconSize={isNarrowMobile ? 16 : isMobile ? 18 : 20}
              iconColor={palette.iconDim}
              fallbackBg={theme.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)'}
              style={{
                width: isNarrowMobile ? '36px' : isMobile ? '40px' : '48px',
                height: isNarrowMobile ? '36px' : isMobile ? '40px' : '48px',
                minWidth: isNarrowMobile ? '36px' : isMobile ? '40px' : '48px',
                borderRadius: theme.radius.sm,
                objectFit: 'cover',
                border: theme.isDark
                  ? '1px solid rgba(255, 255, 255, 0.16)'
                  : '1px solid rgba(0, 0, 0, 0.12)',
                boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
              }}
            />
            <div style={{ overflow: 'hidden', minWidth: 0, flex: 1 }}>
              <MarqueeText
                text={currentSong.name}
                speedPxPerSec={32}
                gapPx={36}
                style={{
                  fontWeight: '600',
                  fontSize: isNarrowMobile ? '0.75rem' : isMobile ? '0.8125rem' : '0.875rem',
                  color: songTitleColor,
                }}
              />
              <MarqueeText
                text={currentSong.artist}
                speedPxPerSec={30}
                gapPx={36}
                style={{
                  color: artistColor,
                  fontSize: isNarrowMobile ? '0.625rem' : isMobile ? '0.6875rem' : '0.75rem',
                  marginTop: isNarrowMobile ? '1px' : '2px',
                }}
              />
            </div>
          </>
        ) : (
          <div
            style={{
              color: artistColor,
              fontSize: isNarrowMobile ? '0.75rem' : isMobile ? '0.8125rem' : '0.875rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {t.noSongSelected || '---'}
          </div>
        )}
      </div>

      {/* # کنترل‌ها و نوار پیشرفت */}
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'row' : 'column',
          alignItems: 'center',
          justifyContent: 'center',
          width: isMobile ? 'auto' : '100%',
          maxWidth: isMobile ? 'none' : '100%',
          justifySelf: isMobile ? undefined : 'center',
          paddingBottom: isMobile ? '0' : '4px',
          flexShrink: 0,
        }}
      >
        {/* نوار پیشرفت فقط در دسکتاپ نمایش داده می‌شود */}
        {!isMobile && (
          <div style={{ width: '100%', marginTop: '0px', marginBottom: '4px' }}>
            <ProgressScrubber
              songKey={currentSong?.id || 'none'}
              currentTime={currentTime}
              duration={duration}
              onSeek={handleSeek}
              isPlaying={isPlaying}
              getLiveTime={getLivePlaybackTime}
              primaryColor={theme.colors.primary}
              trackBgColor={theme.isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.1)'}
              timeTextColor={artistColor}
              glowColor={glowColor}
              isDarkSurface={theme.isDark}
              tooltipTextColor={theme.colors.textPrimary}
              variant="bar"
              seekStepSeconds={playbackPrefs.seekStepSeconds}
            />
          </div>
        )}

        {/* دکمه‌های کنترل */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: isNarrowMobile ? '0px' : isMobile ? '2px' : isCompactDesktop ? '12px' : '18px',
          }}
        >
          {!isMobile && (
            <button
              className="pb-btn"
              onClick={() => setIsShuffle(!isShuffle)}
              title={`${isShuffle ? (t.shuffleOn || 'Shuffle On') : (t.shuffleOff || 'Shuffle Off')} (S)`}
              style={{
                ...btnStyle,
                width: isCompactDesktop ? '32px' : '36px',
                height: isCompactDesktop ? '32px' : '36px',
                position: 'relative',
                color: isShuffle ? iconActiveColor : iconInactiveColor,
              }}
            >
              <svg width="21" height="21" viewBox="0 0 16 16" fill="currentColor">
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
                    backgroundColor: iconActiveColor,
                    boxShadow: glowColor,
                  }}
                />
              )}
            </button>
          )}

          <button
            className="pb-btn"
            onClick={(e) => {
              e.stopPropagation();
              playPrev();
            }}
            title={t.previous || 'Previous'}
            style={{
              ...btnStyle,
              width: isNarrowMobile ? '34px' : isMobile ? '36px' : isCompactDesktop ? '36px' : '42px',
              height: isNarrowMobile ? '36px' : isMobile ? '38px' : isCompactDesktop ? '36px' : '42px',
              color: iconColor,
            }}
          >
            <svg width={isNarrowMobile ? '22' : isMobile ? '23' : isCompactDesktop ? '22' : '27'} height={isNarrowMobile ? '22' : isMobile ? '23' : isCompactDesktop ? '22' : '27'} viewBox="0 0 16 16" fill="currentColor">
              <path d="M8.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
              <path d="M.404 7.304a.802.802 0 0 0 0 1.392l6.363 3.692c.52.302 1.233-.043 1.233-.696V4.308c0-.653-.713-.998-1.233-.696z" />
            </svg>
          </button>

          <button
            className="pb-btn"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            title={isPlaying ? t.pause || 'Pause' : t.play || 'Play'}
            style={{
              ...btnStyle,
              width: isNarrowMobile ? '40px' : isMobile ? '42px' : isCompactDesktop ? '42px' : '48px',
              height: isNarrowMobile ? '40px' : isMobile ? '42px' : isCompactDesktop ? '42px' : '48px',
              color: iconColor,
              flexShrink: 0,
            }}
          >
            {isPlaying ? (
              <svg width={isNarrowMobile ? '30' : isMobile ? '31' : isCompactDesktop ? '32' : '38'} height={isNarrowMobile ? '30' : isMobile ? '31' : isCompactDesktop ? '32' : '38'} viewBox="0 0 16 16" fill="currentColor">
                <path d="M5.5 3.5A1.5 1.5 0 0 1 7 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5m5 0A1.5 1.5 0 0 1 12 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5" />
              </svg>
            ) : (
              <svg
                width={isNarrowMobile ? '30' : isMobile ? '31' : isCompactDesktop ? '32' : '38'}
                height={isNarrowMobile ? '30' : isMobile ? '31' : isCompactDesktop ? '32' : '38'}
                viewBox="0 0 16 16"
                fill="currentColor"
                style={{ transform: 'translateX(1.5px)' }}
              >
                <path d="M11.596 8.697l-6.363 3.692c-.54.313-1.233-.066-1.233-.697V4.308c0-.63.692-1.01 1.233-.696l6.363 3.692a.802.802 0 0 1 0 1.393z" />
              </svg>
            )}
          </button>

          <button
            className="pb-btn"
            onClick={(e) => {
              e.stopPropagation();
              playNext();
            }}
            title={t.next || 'Next'}
            style={{
              ...btnStyle,
              width: isNarrowMobile ? '34px' : isMobile ? '36px' : isCompactDesktop ? '36px' : '42px',
              height: isNarrowMobile ? '36px' : isMobile ? '38px' : isCompactDesktop ? '36px' : '42px',
              color: iconColor,
            }}
          >
            <svg width={isNarrowMobile ? '22' : isMobile ? '23' : isCompactDesktop ? '22' : '27'} height={isNarrowMobile ? '22' : isMobile ? '23' : isCompactDesktop ? '22' : '27'} viewBox="0 0 16 16" fill="currentColor">
              <path d="M7.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C.713 12.69 0 12.345 0 11.692V4.308c0-.653.713-.998 1.233-.696z" />
              <path d="M15.596 7.304a.802.802 0 0 1 0 1.392l-6.363 3.692C8.713 12.69 8 12.345 8 11.692V4.308c0-.653.713-.998 1.233-.696z" />
            </svg>
          </button>

          {!isMobile && (
            <button
              className="pb-btn"
              onClick={() => toggleRepeat()}
              title={`${
                repeatMode === 'one'
                  ? t.repeatOne || 'Repeat One'
                  : repeatMode === 'all'
                  ? t.repeatAll || 'Repeat All'
                  : t.repeatOff || 'Repeat Off'
              } (R)`}
              style={{
                ...btnStyle,
                width: isCompactDesktop ? '32px' : '36px',
                height: isCompactDesktop ? '32px' : '36px',
                position: 'relative',
                color: repeatMode !== 'off' ? iconActiveColor : iconInactiveColor,
              }}
            >
              {repeatMode === 'one' ? (
                <svg width="21" height="21" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M11 4v1.466a.25.25 0 0 0 .41.192l2.36-1.966a.25.25 0 0 0 0-.384l-2.36-1.966a.25.25 0 0 0-.41.192V3H5a5 5 0 0 0-4.48 7.223.5.5 0 0 0 .896-.446A4 4 0 0 1 5 4zm4.48 1.777a.5.5 0 0 0-.896.446A4 4 0 0 1 11 12H5.001v-1.466a.25.25 0 0 0-.41-.192l-2.36 1.966a.25.25 0 0 0 0 .384l2.36 1.966a.25.25 0 0 0 .41-.192V13h6a5 5 0 0 0 4.48-7.223Z" />
                  <path d="M9 5.5a.5.5 0 0 0-.854-.354l-1.75 1.75a.5.5 0 1 0 .708.708L8 6.707V10.5a.5.5 0 0 0 1 0z" />
                </svg>
              ) : (
                <svg width="21" height="21" viewBox="0 0 16 16" fill="currentColor">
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
                    backgroundColor: iconActiveColor,
                    boxShadow: glowColor,
                  }}
                />
              )}
            </button>
          )}
        </div>
      </div>

      {/* # دکمه‌های کمکی فشرده برای صفحه‌های ۳:۴ و موبایل عریض (۴۸۰ تا ۷۶۷ پیکسل) */}
      {isWideMobile && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '2px',
            flexShrink: 0,
          }}
        >
          {viewport.width >= 540 && currentSong && onToggleFavorite && (
            <button
              type="button"
              className="pb-btn"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(currentSong.id);
              }}
              title={
                currentSong.isFavorite
                  ? t.removeFromFavorites || 'Remove from Favourites'
                  : t.addToFavorites || 'Add to Favourites'
              }
              style={{
                ...btnStyle,
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                color: currentSong.isFavorite ? '#ff3b30' : iconInactiveColor,
                flexShrink: 0,
              }}
            >
              <Heart
                size={17}
                fill={currentSong.isFavorite ? '#ff3b30' : 'none'}
                color={currentSong.isFavorite ? '#ff3b30' : iconInactiveColor}
                strokeWidth={2}
              />
            </button>
          )}
          {viewport.width >= 580 && currentSong && (
            <button
              type="button"
              className="pb-btn"
              onClick={(e) => {
                e.stopPropagation();
                setIsNowPlayingOpen(false);
                setShowFsQueue(false);
                setIsPopupOpen((prev) => !prev);
              }}
              title={`${t.popupView || 'Pop-up View'} (Shift+P)`}
              style={{
                ...btnStyle,
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                color: isPopupOpen ? iconActiveColor : iconInactiveColor,
                flexShrink: 0,
              }}
            >
              <PictureInPicture2 size={16} strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            className="pb-btn"
            data-queue-toggle="true"
            onClick={(e) => {
              e.stopPropagation();
              setShowQueue(!showQueue);
            }}
            title={`${t.queue || 'Play Queue'} (Q)`}
            style={{
              ...btnStyle,
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              color: showQueue ? iconActiveColor : iconInactiveColor,
              flexShrink: 0,
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor">
              <path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" />
            </svg>
          </button>
        </div>
      )}

      {/* # کنترل صدا، علاقه‌مندی و صف فقط در دسکتاپ */}
      {!isMobile && (
        <div
          style={{
            minWidth: 0,
            width: '100%',
            justifySelf: 'end',
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          {/* کنترل افقی ولوم با بازشدن نرم و ساده روی هاور بالای نوار پخش */}
          <div
            ref={volumeAnchorRef}
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '32px',
              flexShrink: 0,
            }}
            onMouseEnter={openVolumeGate}
            onMouseLeave={scheduleCloseVolumeGate}
            onWheel={(e) => {
              e.preventDefault();
              openVolumeGate();
              const delta = e.deltaY < 0 ? 0.05 : -0.05;
              handleDirectVolumeChange(volume + delta);
            }}
          >
            <button
              type="button"
              className="pb-btn"
              onClick={handleToggleMute}
              title={`${volume === 0 ? (t.unmute || 'Unmute') : (t.mute || 'Mute')} (M)`}
              style={{
                ...btnStyle,
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                color: iconInactiveColor,
                flexShrink: 0,
              }}
            >
              <VolumeIcon volume={effectiveVolume} size={19} />
            </button>
          </div>

          {typeof document !== 'undefined' &&
            createPortal(
              <AnimatePresence>
                {isVolumeGateOpen && volumeGateCoords && (
                  <motion.div
                    key="playerbar-volume-gate"
                    initial={{ opacity: 0, y: 7, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 5, scale: 0.96 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    dir="ltr"
                    onMouseEnter={openVolumeGate}
                    onMouseLeave={scheduleCloseVolumeGate}
                    onWheel={(e) => {
                      e.preventDefault();
                      openVolumeGate();
                      const delta = e.deltaY < 0 ? 0.05 : -0.05;
                      handleDirectVolumeChange(volume + delta);
                    }}
                    style={{
                      position: 'fixed',
                      left: `${volumeGateCoords.left}px`,
                      bottom: `${volumeGateCoords.bottom}px`,
                      width: `${gateWidth}px`,
                      height: `${gateHeight}px`,
                      transformOrigin: 'center bottom',
                      willChange: 'transform, opacity',
                      zIndex: 90,
                    }}
                  >
                    {/* پل نامرئی باریک دقیقاً بالای دکمه صدا تا هنگام حرکت نشانگر بسته نشود */}
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '100%',
                        left: `${Math.max(
                          0,
                          Math.min(gateWidth - 44, volumeGateCoords.anchorCenterX - volumeGateCoords.left - 22)
                        )}px`,
                        width: '44px',
                        height: `${volumeGateCoords.bridgeHeight}px`,
                      }}
                    />

                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        boxSizing: 'border-box',
                        padding: '0 10px',
                        borderRadius: theme.radius.md || '12px',
                        background: theme.isDark
                          ? `linear-gradient(180deg, ${withAlpha(
                              mixHex(theme.colors.surfaceSolid, '#ffffff', 0.08),
                              Math.min(
                                0.97,
                                Math.max(
                                  0.76,
                                  Math.min(
                                    0.95,
                                    (displaySettings.playerBarOpacity ??
                                      theme.display?.playerBarOpacity ??
                                      0.56) + 0.22
                                  )
                                ) + 0.04
                              )
                            )} 0%, ${withAlpha(
                              theme.colors.surfaceSolid,
                              Math.max(
                                0.76,
                                Math.min(
                                  0.95,
                                  (displaySettings.playerBarOpacity ??
                                    theme.display?.playerBarOpacity ??
                                    0.56) + 0.22
                                )
                              )
                            )} 100%)`
                          : `linear-gradient(180deg, ${withAlpha(
                              mixHex('#ffffff', theme.colors.surfaceSolid, 0.36),
                              Math.min(
                                0.96,
                                Math.max(
                                  0.76,
                                  Math.min(
                                    0.95,
                                    (displaySettings.playerBarOpacity ??
                                      theme.display?.playerBarOpacity ??
                                      0.56) + 0.22
                                  )
                                ) + 0.06
                              )
                            )} 0%, ${withAlpha(
                              mixHex('#ffffff', theme.colors.surfaceSolid, 0.64),
                              Math.max(
                                0.76,
                                Math.min(
                                  0.95,
                                  (displaySettings.playerBarOpacity ??
                                    theme.display?.playerBarOpacity ??
                                    0.56) + 0.22
                                )
                              )
                            )} 100%)`,
                        backdropFilter:
                          theme.glass.bar.backdropFilter ||
                          `blur(${theme.display?.playerBarBlur ?? theme.display?.glassBlur ?? 28}px) saturate(190%)`,
                        WebkitBackdropFilter:
                          theme.glass.bar.backdropFilter ||
                          `blur(${theme.display?.playerBarBlur ?? theme.display?.glassBlur ?? 28}px) saturate(190%)`,
                        border: theme.glass.bar.border,
                        boxShadow: theme.glass.bar.boxShadow,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                      }}
                    >
                      <button
                        type="button"
                        className="pb-btn"
                        onClick={handleToggleMute}
                        title={volume === 0 ? (t.unmute || 'Unmute') : (t.mute || 'Mute')}
                        style={{
                          ...btnStyle,
                          width: '18px',
                          height: '18px',
                          color: iconInactiveColor,
                          flexShrink: 0,
                        }}
                      >
                        <VolumeIcon volume={effectiveVolume} size={15} />
                      </button>

                      <VolumeScrubber
                        volume={effectiveVolume}
                        maxVolume={maxVolFactor}
                        onChange={handleDirectVolumeChange}
                        onDragStateChange={setIsDraggingVolume}
                        primaryColor={theme.colors.primary}
                        trackBgColor={
                          theme.isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.14)'
                        }
                        glowColor={glowColor}
                        isDarkSurface={Boolean(theme.isDark)}
                        tooltipTextColor={songTitleColor}
                        height={18}
                        restScaleY={0.68}
                        showTooltip={false}
                        ariaLabel={t.volume || 'Volume'}
                      />

                      <span
                        style={{
                          fontSize: '0.6875rem',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          color: artistColor,
                          minWidth: '20px',
                          textAlign: 'right',
                          flexShrink: 0,
                        }}
                      >
                        {Math.round(volumePercent)}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>,
              document.body
            )}

          {currentSong && onToggleFavorite && (
            <button
              type="button"
              className="pb-btn"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(currentSong.id);
                if (heartTimerRef.current) {
                  window.clearTimeout(heartTimerRef.current);
                }
                setIsHeartPopping(true);
                heartTimerRef.current = window.setTimeout(() => {
                  setIsHeartPopping(false);
                  heartTimerRef.current = null;
                }, 170);
              }}
              title={
                currentSong.isFavorite
                  ? t.removeFromFavorites || 'Remove from Favourites'
                  : t.addToFavorites || 'Add to Favourites'
              }
              style={{
                ...btnStyle,
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                color: currentSong.isFavorite ? '#ff3b30' : iconInactiveColor,
                flexShrink: 0,
              }}
            >
              <motion.span
                initial={false}
                animate={{ scale: isHeartPopping ? 1.18 : 1 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  willChange: 'transform',
                }}
              >
                <Heart
                  size={17}
                  fill={currentSong.isFavorite ? '#ff3b30' : 'none'}
                  color={currentSong.isFavorite ? '#ff3b30' : iconInactiveColor}
                  strokeWidth={2}
                />
              </motion.span>
            </button>
          )}

          {currentSong && (
            <button
              type="button"
              className="pb-btn"
              onClick={() => {
                setIsNowPlayingOpen(false);
                setShowFsQueue(false);
                setIsPopupOpen((prev) => !prev);
              }}
              title={`${t.popupView || 'Pop-up View'} (Shift+P)`}
              style={{
                ...btnStyle,
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                color: isPopupOpen ? iconActiveColor : iconInactiveColor,
                flexShrink: 0,
              }}
            >
              <PictureInPicture2 size={17} strokeWidth={2} />
            </button>
          )}

          <button
            className="pb-btn"
            data-queue-toggle="true"
            onClick={() => setShowQueue(!showQueue)}
            title={`${t.queue || 'Play Queue'} (Q)`}
            style={{
              ...btnStyle,
              padding: viewport.width < 1024 ? '6px' : '6px 8px',
              borderRadius: '10px',
              color: showQueue ? iconActiveColor : iconInactiveColor,
              backgroundColor: 'transparent',
              gap: '5px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor">
              <path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" />
            </svg>
            {viewport.width >= 1024 && (
              <span style={{ fontSize: '0.8125rem', fontWeight: '600' }}>{t.queue}</span>
            )}
          </button>
        </div>
      )}
      </div>
      <audio
        ref={audioRefA}
        onLoadedMetadata={() => handleDurationSync('A')}
        onDurationChange={() => handleDurationSync('A')}
        onTimeUpdate={() => handleTimeUpdate('A')}
        onEnded={() => handleSongEnd('A')}
        onPlay={() => {
          if (activeDeckRef.current !== 'A') return;
          audioEffects.resumeContext();
          handlePlayState(true);
        }}
        onPlaying={() => {
          if (activeDeckRef.current === 'A') handlePlayState(true);
        }}
        onPause={() => {
          if (activeDeckRef.current !== 'A' || pauseFadeTimerRef.current) return;
          if (suppressNextPauseSyncRef.current) {
            suppressNextPauseSyncRef.current = false;
            handlePlayState(false);
            return;
          }
          if (audioRefA.current && isPlaying) {
            setCurrentTime(audioRefA.current.currentTime || 0);
          }
          handlePlayState(false);
        }}
        onError={() => handleAudioError('A')}
      />
      <audio
        ref={audioRefB}
        onLoadedMetadata={() => handleDurationSync('B')}
        onDurationChange={() => handleDurationSync('B')}
        onTimeUpdate={() => handleTimeUpdate('B')}
        onEnded={() => handleSongEnd('B')}
        onPlay={() => {
          if (activeDeckRef.current !== 'B') return;
          audioEffects.resumeContext();
          handlePlayState(true);
        }}
        onPlaying={() => {
          if (activeDeckRef.current === 'B') handlePlayState(true);
        }}
        onPause={() => {
          if (activeDeckRef.current !== 'B' || pauseFadeTimerRef.current) return;
          if (suppressNextPauseSyncRef.current) {
            suppressNextPauseSyncRef.current = false;
            handlePlayState(false);
            return;
          }
          if (audioRefB.current && isPlaying) {
            setCurrentTime(audioRefB.current.currentTime || 0);
          }
          handlePlayState(false);
        }}
        onError={() => handleAudioError('B')}
      />

      <FullScreenPlayer
        isOpen={isNowPlayingOpen}
        onClose={() => {
          setIsNowPlayingOpen(false);
          setShowFsQueue(false);
        }}
        currentSong={currentSong}
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        playNext={playNext}
        playPrev={playPrev}
        currentTime={currentTime}
        duration={duration}
        onSeek={handleSeek}
        getLiveTime={getLivePlaybackTime}
        volume={effectiveVolume}
        maxVolFactor={maxVolFactor}
        onVolumeChange={handleDirectVolumeChange}
        isShuffle={isShuffle}
        onToggleShuffle={() => setIsShuffle(!isShuffle)}
        repeatMode={repeatMode}
        onToggleRepeat={toggleRepeat}
        queue={queue}
        currentQueueIndex={currentQueueIndex}
        removeFromQueue={removeFromQueue}
        removeFromQueueIndices={removeFromQueueIndices}
        onPlayNextInQueue={onPlayNextInQueue}
        isQueueOpen={showFsQueue}
        onToggleQueue={() => setShowFsQueue((prev) => !prev)}
        onCloseQueue={() => setShowFsQueue(false)}
        reorderQueue={reorderQueue}
        onPlayQueueSong={onPlayQueueSong}
        onClearQueue={onClearQueue}
        onShuffleQueue={onShuffleQueue}
        playlists={playlists}
        onAddSongToPlaylist={onAddSongToPlaylist}
        onAddSongsToPlaylist={onAddSongsToPlaylist}
        onCreatePlaylist={onCreatePlaylist}
        onToggleFavorite={onToggleFavorite}
        onUpdateSong={onUpdateSong}
        onDeleteSong={onDeleteSong}
        onOpenSettings={onOpenSettings}
        onOpenPopupView={() => {
          setIsNowPlayingOpen(false);
          setShowFsQueue(false);
          setIsPopupOpen(true);
        }}
        confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
        liveVisualizer={soundSettings.liveVisualizer}
        artworkStyle={displaySettings.artworkStyle}
        visualizerStyle={displaySettings.visualizerStyle}
        t={t}
        theme={theme}
      />

      <PopupPlayerView
        isOpen={isPopupOpen}
        onClose={() => setIsPopupOpen(false)}
        onExpandFullScreen={() => {
          setIsPopupOpen(false);
          if (currentSong) setIsNowPlayingOpen(true);
        }}
        currentSong={currentSong}
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        playNext={playNext}
        playPrev={playPrev}
        currentTime={currentTime}
        duration={duration}
        onSeek={handleSeek}
        getLiveTime={getLivePlaybackTime}
        volume={effectiveVolume}
        maxVolFactor={maxVolFactor}
        onVolumeChange={handleDirectVolumeChange}
        onToggleMute={handleToggleMute}
        isShuffle={isShuffle}
        onToggleShuffle={() => setIsShuffle(!isShuffle)}
        repeatMode={repeatMode}
        onToggleRepeat={toggleRepeat}
        isQueueOpen={showQueue}
        onToggleQueue={() => setShowQueue((prev) => !prev)}
        onToggleFavorite={onToggleFavorite}
        t={t}
        theme={theme}
      />
    </>
  );
};