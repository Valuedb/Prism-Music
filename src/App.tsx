import { useState, useEffect, useCallback, lazy, Suspense, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { Upload, Sparkles } from 'lucide-react';
import { PlayerBar } from './components/PlayerBar';
import { DesktopTitleBar } from './components/DesktopTitleBar';
import { TopBar } from './components/TopBar';
import { SideBar } from './components/SideBar';
import { TabLoadingView } from './components/TabLoadingView';
import type { SearchNavigateTarget } from './components/SearchBar';
import { Home } from './features/Home';
import { usePersistentState } from './hooks/usePersistentState';
import { usePlayer } from './hooks/usePlayer';
import { STORAGE_KEYS } from './storage/keys';
import { readJSON } from './storage/safeStorage';
import {
  isDisplaySettings,
  isEqualizerSettings,
  isLinkedFolderList,
  isPlaybackPreferences,
  isPlaylistList,
  isSongList,
  isSoundSettings,
} from './types/guards';
import type {
  DesktopFolderScanResult,
  DesktopPickedFile,
  DisplaySettings,
  EqualizerSettings,
  LibraryScanProgress,
  LinkedFolder,
  PlaybackPreferences,
  Playlist,
  SleepTimerState,
  Song,
  SoundSettings,
} from './types';
import { DEFAULT_EQ_SETTINGS, DEFAULT_SOUND_SETTINGS, audioEffects } from './player/audioEffects';
import { DEFAULT_PLAYBACK_PREFERENCES } from './player/constants';
import {
  hydrateQueueSnapshot,
  isPersistedQueueSnapshot,
  type PersistedQueueSnapshot,
} from './player/queue';
import { translations, type Language } from './locales';
import { DEFAULT_DISPLAY_SETTINGS, getTheme, type PaletteType, type ThemeMode } from './theme';
import { dbReadValue } from './storage/kvDatabase';
import { getAudioBlobsBatch, deleteAudioBlob } from './storage/mediaStore';
import {
  collectAudioFilesFromDirectoryHandle,
  deleteDirectoryHandle,
  ensureDirectoryHandlePermission,
  getDirectoryHandle,
  pickBrowserDirectoryHandle,
  queryDirectoryHandlePermission,
  saveDirectoryHandle,
} from './storage/folderHandlesStore';
import {
  extractDroppedAudioFiles,
  extractSongsBatched,
  extractSongsStreaming,
  partitionDuplicateSongs,
  type AudioFileWithFolder,
} from './utils/audioMetadata';
import {
  buildDesktopMediaUrl,
  extractDiskSongsBatched,
  getDroppedFileDiskPath,
  isDesktopRuntime,
  normalizeDiskPath,
  syncDesktopFolderResult,
} from './utils/desktopBridge';
import {
  buildBrowserFolderLocationId,
  computeBrowserFolderSyncPlan,
  inferFolderLocationNameFromFiles,
} from './utils/smartLibraryScanner';
import { extractDominantHex } from './utils/artworkColor';
import {
  applyDesktopWebViewHardening,
  initTauriDesktopBridge,
} from './utils/tauriBridge';
import {
  CONTENT_WHEEL_COMMIT_THRESHOLD,
  clampTabIndex,
  dampSwipeOffset,
  evaluateSwipeAxisLock,
  extractFirmContentWheelDelta,
  resolveContentSwipeStep,
  type SwipeLockState,
} from './utils/tabScroll';

const isLegacyDemoTrack = (song: Song) =>
  (song.id === 'demo-1' || song.id === 'demo-2' || song.id === 'demo-3') &&
  song.fileUrl.startsWith('data:audio/wav;base64,');

// بارگذاری تنبل صفحات غیر اول برای سرعت بالای راه‌اندازی روی ویندوز
const AllSongs = lazy(() => import('./features/AllSongs').then((m) => ({ default: m.AllSongs })));
const Playlists = lazy(() => import('./features/Playlists').then((m) => ({ default: m.Playlists })));
const Artists = lazy(() => import('./features/Artists').then((m) => ({ default: m.Artists })));
const Albums = lazy(() => import('./features/Albums').then((m) => ({ default: m.Albums })));
const Folders = lazy(() => import('./features/Folders').then((m) => ({ default: m.Folders })));
const Settings = lazy(() => import('./features/Settings').then((m) => ({ default: m.Settings })));

const tabs = ['home', 'allSongs', 'playlists', 'artists', 'albums', 'folders'] as const;

function App() {
  const [currentTabIndex, setCurrentTabIndex] = useState(() => {
    const savedPrefs = readJSON<PlaybackPreferences>(
      STORAGE_KEYS.playbackPrefs,
      DEFAULT_PLAYBACK_PREFERENCES,
      isPlaybackPreferences
    );
    const idx = tabs.indexOf(savedPrefs.defaultTab ?? 'home');
    return idx >= 0 ? idx : 0;
  });
  const currentTab = tabs[currentTabIndex];
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsSubPage, setSettingsSubPage] = useState<{
    page: 'main' | 'sound' | 'display' | 'library' | 'shortcuts';
    token: number;
  } | null>(null);

  const [language, setLanguage] = usePersistentState<Language>(
    'appLanguage',
    'fa',
    (v): v is Language => v === 'fa' || v === 'en'
  );
  const [navTarget, setNavTarget] = useState<(SearchNavigateTarget & { token: number }) | null>(
    null
  );
  const [themeMode, setThemeMode] = usePersistentState<ThemeMode>(
    'appThemeMode',
    'system',
    (v): v is ThemeMode => v === 'system' || v === 'light' || v === 'dark'
  );
  const [colorPalette, setColorPalette] = usePersistentState<PaletteType>(
    STORAGE_KEYS.palette,
    'classic-blue',
    (v): v is PaletteType => typeof v === 'string'
  );
  const [customBackground, setCustomBackground] = usePersistentState<string | null>(
    STORAGE_KEYS.customBg,
    null,
    (v): v is string | null => v === null || typeof v === 'string'
  );
  const [customBgBlur, setCustomBgBlur] = usePersistentState<number>(
    STORAGE_KEYS.customBgBlur,
    10,
    (v): v is number => typeof v === 'number'
  );
  const [customBgDim, setCustomBgDim] = usePersistentState<number>(
    STORAGE_KEYS.customBgDim,
    45,
    (v): v is number => typeof v === 'number'
  );
  const [glassCardCovers, setGlassCardCovers] = usePersistentState<boolean>(
    STORAGE_KEYS.glassCardCovers,
    true,
    (v): v is boolean => typeof v === 'boolean'
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentState<boolean>(
    STORAGE_KEYS.sidebarCollapsed,
    false,
    (v): v is boolean => typeof v === 'boolean'
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState>({ mode: 'off' });
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);

  // تشخیص حالت تیره/روشن سیستم و ابعاد پنجره برای تطبیق نوار کناری و نوار پخش
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);

  // بهینه‌سازی محیط Tauri و دسکتاپ ویندوز + اتصال پل Tauri در صورت وجود پلاگین‌ها
  useEffect(() => {
    initTauriDesktopBridge();
    return applyDesktopWebViewHardening();
  }, []);

  // فعال‌سازی واکنش لمسی فوری (Active state) در مرورگرهای لمسی
  useEffect(() => {
    const handleTouchStart = () => {};
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    return () => window.removeEventListener('touchstart', handleTouchStart);
  }, []);

  const contentViewportRef = useRef<HTMLDivElement>(null);
  const [contentSwipeX, setContentSwipeX] = useState(0);
  const tabIndexRef = useRef(currentTabIndex);
  const isSettingsOpenRef = useRef(isSettingsOpen);
  const isRTLStateRef = useRef(language === 'fa');

  useEffect(() => {
    tabIndexRef.current = currentTabIndex;
    isSettingsOpenRef.current = isSettingsOpen;
    isRTLStateRef.current = language === 'fa';
  }, [currentTabIndex, isSettingsOpen, language]);

  const [songs, setSongs, isSongsHydrated] = usePersistentState<Song[]>(STORAGE_KEYS.library, [], isSongList);

  useEffect(() => {
    if (songs.some(isLegacyDemoTrack)) {
      setSongs((prev) => prev.filter((song) => !isLegacyDemoTrack(song)));
    }
  }, [songs, setSongs]);
  const [playlists, setPlaylists, isPlaylistsHydrated] = usePersistentState<Playlist[]>(STORAGE_KEYS.playlists, [], isPlaylistList);
  const [customFolders, setCustomFolders] = usePersistentState<string[]>(
    STORAGE_KEYS.folders,
    [],
    (v): v is string[] => Array.isArray(v) && v.every((item) => typeof item === 'string')
  );
  const [equalizerSettings, setEqualizerSettings] = usePersistentState<EqualizerSettings>(
    STORAGE_KEYS.equalizer,
    DEFAULT_EQ_SETTINGS,
    isEqualizerSettings
  );
  const [soundSettings, setSoundSettings] = usePersistentState<SoundSettings>(
    STORAGE_KEYS.soundSettings,
    DEFAULT_SOUND_SETTINGS,
    isSoundSettings
  );
  const [displaySettings, setDisplaySettings] = usePersistentState<DisplaySettings>(
    STORAGE_KEYS.displaySettings,
    DEFAULT_DISPLAY_SETTINGS,
    isDisplaySettings
  );
  const [playbackPrefs, setPlaybackPrefs] = usePersistentState<PlaybackPreferences>(
    STORAGE_KEYS.playbackPrefs,
    DEFAULT_PLAYBACK_PREFERENCES,
    isPlaybackPreferences
  );
  const [linkedFolders, setLinkedFolders, isLinkedFoldersHydrated] = usePersistentState<LinkedFolder[]>(
    STORAGE_KEYS.linkedFolders,
    [],
    isLinkedFolderList
  );
  const [skippedFolderPaths, setSkippedFolderPaths, isSkippedFolderPathsHydrated] =
    usePersistentState<string[]>(
      STORAGE_KEYS.skippedFolderPaths,
      [],
      (v): v is string[] => Array.isArray(v) && v.every((item) => typeof item === 'string')
    );
  const [libraryScanProgress, setLibraryScanProgress] = useState<LibraryScanProgress | null>(null);
  const [folderSyncStatus, setFolderSyncStatus] = useState<
    Record<string, 'synced' | 'needs-permission' | 'missing'>
  >({});
  const [autoSyncFeedback, setAutoSyncFeedback] = useState<{
    count: number;
    folderName?: string;
    token: number;
  } | null>(null);
  const [adaptivePrimaryHex, setAdaptivePrimaryHex] = useState<string | null>(null);
  const player = usePlayer(songs);

  const songsRef = useRef(songs);
  const playerRef = useRef(player);
  const playbackPrefsRef = useRef(playbackPrefs);
  const linkedFoldersRef = useRef(linkedFolders);
  const skippedFolderPathsRef = useRef(skippedFolderPaths);
  const sessionRestoredRef = useRef(false);
  const rehydratedBlobIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    songsRef.current = songs;
  }, [songs]);

  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  useEffect(() => {
    playbackPrefsRef.current = playbackPrefs;
  }, [playbackPrefs]);

  useEffect(() => {
    linkedFoldersRef.current = linkedFolders;
  }, [linkedFolders]);

  useEffect(() => {
    skippedFolderPathsRef.current = skippedFolderPaths;
  }, [skippedFolderPaths]);

  useEffect(() => {
    if (!autoSyncFeedback) return;
    const timer = window.setTimeout(() => {
      setAutoSyncFeedback((prev) =>
        prev && prev.token === autoSyncFeedback.token ? null : prev
      );
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [autoSyncFeedback]);

  const desktopSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const folderRetryTimersRef = useRef<Map<string, number>>(new Map());
  const lastFocusSyncRef = useRef(0);
  const isAutoSyncingRef = useRef(false);
  const applyDesktopFolderScanRef = useRef<
    ((
      scan: DesktopFolderScanResult,
      options?: { allowAutoPlay?: boolean; scheduleRetry?: boolean }
    ) => Promise<{ addedCount: number; removedCount: number; firstAdded?: Song }>) | null
  >(null);

  const enqueueDesktopTask = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = desktopSyncQueueRef.current.then(task, task);
    desktopSyncQueueRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }, []);

  const upsertLinkedFolder = useCallback(
    (folder: LinkedFolder) => {
      const targetKey = normalizeDiskPath(folder.path);
      setLinkedFolders((prev) => {
        const existing = prev.find(
          (item) => normalizeDiskPath(item.path) === targetKey || item.id === folder.id
        );
        const merged: LinkedFolder = {
          ...existing,
          ...folder,
          addedAt: existing?.addedAt ?? folder.addedAt ?? Date.now(),
        };
        return [
          ...prev.filter((item) => normalizeDiskPath(item.path) !== targetKey && item.id !== folder.id),
          merged,
        ];
      });
    },
    [setLinkedFolders]
  );

  const applyDesktopFolderScan = useCallback(
    (
      scan: DesktopFolderScanResult,
      options?: { allowAutoPlay?: boolean; scheduleRetry?: boolean }
    ): Promise<{ addedCount: number; removedCount: number; firstAdded?: Song }> =>
      enqueueDesktopTask(async () => {
        const linkedItem = linkedFoldersRef.current.find(
          (item) => normalizeDiskPath(item.path) === normalizeDiskPath(scan.folderPath)
        );
        const locationName = linkedItem?.name || scan.folderName;
        let streamedAddedCount = 0;
        let firstAddedSong: Song | undefined;

        const newlySkippedPaths = new Set<string>();
        const ignoredPaths = playbackPrefsRef.current.skipDuplicatesOnImport
          ? new Set(skippedFolderPathsRef.current)
          : undefined;

        let result: Awaited<ReturnType<typeof syncDesktopFolderResult>>;
        try {
          result = await syncDesktopFolderResult(scan, songsRef.current, locationName, {
            ignoredPaths,
            onProgress: ({ processed, total, currentFile }) => {
              setLibraryScanProgress({
                phase: 'analyzing',
                folderName: locationName,
                folderPath: scan.folderPath,
                discoveredFiles: total,
                analyzedFiles: processed,
                addedCount: streamedAddedCount,
                currentFileName: currentFile,
              });
            },
            onBatch: (chunk) => {
              setSongs((prev) => {
                const partitioned = playbackPrefsRef.current.skipDuplicatesOnImport
                  ? partitionDuplicateSongs(chunk, prev)
                  : { unique: chunk, duplicates: [] as Song[] };
                if (partitioned.duplicates.length > 0) {
                  for (const dup of partitioned.duplicates) {
                    if (dup.sourcePath) {
                      newlySkippedPaths.add(normalizeDiskPath(dup.sourcePath));
                    }
                  }
                }
                const filteredChunk = partitioned.unique;
                if (filteredChunk.length === 0) return prev;
                streamedAddedCount += filteredChunk.length;
                if (!firstAddedSong) firstAddedSong = filteredChunk[0];
                const next = [...prev, ...filteredChunk];
                songsRef.current = next;
                return next;
              });
            },
          });
        } finally {
          setLibraryScanProgress(null);
        }

        const removedSet = new Set(result.removedIds);
        const missingSet = new Set(result.missingIds);
        const hasMetadataUpdates =
          removedSet.size > 0 || result.restoredUpdates.size > 0 || missingSet.size > 0;

        if (hasMetadataUpdates) {
          let snapshotAfterDelta = songsRef.current;
          setSongs((prev) => {
            let changed = false;
            const filtered = removedSet.size > 0 ? prev.filter((s) => !removedSet.has(s.id)) : prev;
            if (filtered.length !== prev.length) changed = true;
            const mapped = filtered.map((s) => {
              const restore = result.restoredUpdates.get(s.id);
              if (restore) {
                changed = true;
                return {
                  ...s,
                  fileMissing: false,
                  fileUrl: restore.fileUrl,
                  linkedFolderPath: restore.linkedFolderPath,
                  folder: s.folder || restore.folder,
                };
              }
              if (missingSet.has(s.id) && !s.fileMissing) {
                changed = true;
                return { ...s, fileMissing: true };
              }
              return s;
            });
            if (changed) {
              songsRef.current = mapped;
              snapshotAfterDelta = mapped;
              return mapped;
            }
            return prev;
          });

          setPlaylists((prev) =>
            prev.map((pl) => ({
              ...pl,
              songs: pl.songs
                .filter((s) => !removedSet.has(s.id))
                .map((s) => {
                  const restore = result.restoredUpdates.get(s.id);
                  if (restore) {
                    return {
                      ...s,
                      fileMissing: false,
                      fileUrl: restore.fileUrl,
                      linkedFolderPath: restore.linkedFolderPath,
                      folder: s.folder || restore.folder,
                    };
                  }
                  if (missingSet.has(s.id) && !s.fileMissing) {
                    return { ...s, fileMissing: true };
                  }
                  return s;
                }),
            }))
          );

          for (const removedId of removedSet) {
            player.removeSong(removedId);
          }
          for (const [id, restore] of result.restoredUpdates.entries()) {
            const updatedTarget = snapshotAfterDelta.find((s) => s.id === id);
            if (updatedTarget) {
              player.syncSong({
                ...updatedTarget,
                fileMissing: false,
                fileUrl: restore.fileUrl,
                linkedFolderPath: restore.linkedFolderPath,
                folder: updatedTarget.folder || restore.folder,
              });
            }
          }
          for (const missingId of missingSet) {
            const updatedTarget = snapshotAfterDelta.find((s) => s.id === missingId);
            if (updatedTarget) {
              player.syncSong({ ...updatedTarget, fileMissing: true });
            }
          }
        }

        const now = Date.now();
        const rootKey = normalizeDiskPath(scan.folderPath);
        const statusKey = linkedItem?.id || scan.folderPath;

        if (newlySkippedPaths.size > 0 || (!scan.missing && skippedFolderPathsRef.current.length > 0)) {
          const scannedKeys = scan.missing
            ? null
            : new Set(scan.files.map((f) => normalizeDiskPath(f.path)));
          const existingLibraryKeys = new Set(
            songsRef.current
              .map((s) => (s.sourcePath ? normalizeDiskPath(s.sourcePath) : ''))
              .filter(Boolean)
          );
          setSkippedFolderPaths((prevSkipped) => {
            const nextSet = new Set<string>();
            for (const p of prevSkipped) {
              if (existingLibraryKeys.has(p)) continue;
              const inCurrentFolder = p === rootKey || p.startsWith(`${rootKey}/`);
              if (scannedKeys && inCurrentFolder && !scannedKeys.has(p)) continue;
              nextSet.add(p);
            }
            for (const p of newlySkippedPaths) {
              if (p && !existingLibraryKeys.has(p)) {
                nextSet.add(p);
              }
            }
            const nextArr = Array.from(nextSet);
            if (
              nextArr.length === prevSkipped.length &&
              nextArr.every((item, idx) => item === prevSkipped[idx])
            ) {
              return prevSkipped;
            }
            skippedFolderPathsRef.current = nextArr;
            return nextArr;
          });
        }

        const expectedStatus = scan.missing ? 'missing' : 'synced';
        setFolderSyncStatus((prev) =>
          prev[statusKey] === expectedStatus ? prev : { ...prev, [statusKey]: expectedStatus }
        );
        const nextFileCount = scan.missing ? linkedItem?.fileCount : scan.files.length;
        const shouldPersistFolderState =
          !linkedItem ||
          streamedAddedCount > 0 ||
          hasMetadataUpdates ||
          linkedItem.fileCount !== nextFileCount ||
          !linkedItem.lastSyncedAt;
        if (shouldPersistFolderState) {
          setLinkedFolders((prev) =>
            prev.map((item) =>
              normalizeDiskPath(item.path) === rootKey
                ? {
                    ...item,
                    lastSyncedAt: now,
                    fileCount: scan.missing ? item.fileCount : scan.files.length,
                  }
                : item
            )
          );
        }

        if (
          options?.scheduleRetry !== false &&
          result.failedCount > 0 &&
          !scan.missing &&
          window.desktopRuntime?.scanFolder
        ) {
          const prevTimer = folderRetryTimersRef.current.get(rootKey);
          if (prevTimer) window.clearTimeout(prevTimer);
          const timerId = window.setTimeout(() => {
            folderRetryTimersRef.current.delete(rootKey);
            void window.desktopRuntime?.scanFolder?.(scan.folderPath).then((retryScan) => {
              if (retryScan) {
                void applyDesktopFolderScanRef.current?.(retryScan, { scheduleRetry: false });
              }
            });
          }, 1500);
          folderRetryTimersRef.current.set(rootKey, timerId);
        }

        if (options?.allowAutoPlay && firstAddedSong) {
          if (playbackPrefsRef.current.autoPlayOnImport || !player.currentSong) {
            player.playSongFromList(firstAddedSong, songsRef.current);
          }
        }

        return {
          addedCount: streamedAddedCount,
          removedCount: removedSet.size,
          firstAdded: firstAddedSong,
        };
      }),
    [enqueueDesktopTask, player, setLinkedFolders, setPlaylists, setSkippedFolderPaths, setSongs]
  );

  useEffect(() => {
    applyDesktopFolderScanRef.current = applyDesktopFolderScan;
  }, [applyDesktopFolderScan]);

  const analyzeBrowserItemsIntoLocation = useCallback(
    (params: {
      files: AudioFileWithFolder[];
      locationId: string;
      locationName: string;
      sourceType: 'browser-handle' | 'browser-folder';
      fallbackFolder?: string;
      allowAutoPlay?: boolean;
    }): Promise<{ addedCount: number; firstAdded?: Song }> =>
      enqueueDesktopTask(async () => {
        const { files, locationId, locationName, sourceType, fallbackFolder, allowAutoPlay } = params;
        const folderRecord: LinkedFolder = {
          id: locationId,
          path: locationId,
          name: locationName,
          addedAt: Date.now(),
          lastSyncedAt: Date.now(),
          fileCount: files.length,
          sourceType,
        };
        upsertLinkedFolder(folderRecord);

        if (files.length === 0) {
          setLibraryScanProgress(null);
          return { addedCount: 0 };
        }

        // اگر از handle پایدار مرورگر همگام‌سازی می‌شود، فقط فایل‌های جدید را آنالیز و فایل‌های حذف‌شده را پاک کن
        let itemsToExtract = files;
        if (sourceType === 'browser-handle') {
          const plan = computeBrowserFolderSyncPlan(files, songsRef.current, locationId);
          itemsToExtract = plan.newItems;

          if (plan.removedIds.length > 0) {
            const removedSet = new Set(plan.removedIds);
            setSongs((prev) => {
              const next = prev.filter((s) => !removedSet.has(s.id));
              songsRef.current = next;
              return next;
            });
            setPlaylists((prev) =>
              prev.map((pl) => ({
                ...pl,
                songs: pl.songs.filter((s) => !removedSet.has(s.id)),
              }))
            );
            plan.removedIds.forEach((id) => {
              player.removeSong(id);
              void deleteAudioBlob(id);
            });
          }
          setFolderSyncStatus((prev) => ({ ...prev, [locationId]: 'synced' }));
        }

        if (itemsToExtract.length === 0) {
          setLibraryScanProgress(null);
          return { addedCount: 0 };
        }

        let streamedAdded = 0;
        let firstAdded: Song | undefined;
        setLibraryScanProgress({
          phase: 'analyzing',
          folderName: locationName,
          folderPath: locationId,
          discoveredFiles: itemsToExtract.length,
          analyzedFiles: 0,
          addedCount: 0,
        });

        try {
          await extractSongsStreaming(itemsToExtract, {
            fallbackFolder: fallbackFolder || locationName,
            linkedFolderPath: locationId,
            onProgress: ({ processed, total, currentFile }) => {
              setLibraryScanProgress({
                phase: 'analyzing',
                folderName: locationName,
                folderPath: locationId,
                discoveredFiles: total,
                analyzedFiles: processed,
                addedCount: streamedAdded,
                currentFileName: currentFile,
              });
            },
            onBatch: (chunk) => {
              setSongs((prev) => {
                const { unique, duplicates } = playbackPrefsRef.current.skipDuplicatesOnImport
                  ? partitionDuplicateSongs(chunk, prev)
                  : { unique: chunk, duplicates: [] as Song[] };
                duplicates.forEach((dup) => {
                  if (dup.fileUrl.startsWith('blob:')) URL.revokeObjectURL(dup.fileUrl);
                  void deleteAudioBlob(dup.id);
                });
                if (unique.length === 0) return prev;
                streamedAdded += unique.length;
                if (!firstAdded) firstAdded = unique[0];
                const next = [...prev, ...unique];
                songsRef.current = next;
                return next;
              });
            },
          });
        } finally {
          setLibraryScanProgress(null);
        }

        upsertLinkedFolder({
          ...folderRecord,
          lastSyncedAt: Date.now(),
          fileCount: files.length,
        });

        if (allowAutoPlay && firstAdded) {
          if (playbackPrefsRef.current.autoPlayOnImport || !player.currentSong) {
            player.playSongFromList(firstAdded, songsRef.current);
          }
        }

        return { addedCount: streamedAdded, firstAdded };
      }),
    [enqueueDesktopTask, player, setPlaylists, setSongs, upsertLinkedFolder]
  );

  const handleAddFolderLocation = useCallback(
    async (options?: { allowAutoPlay?: boolean; fallbackFolder?: string }): Promise<
      | { status: 'completed'; addedCount: number; folderName?: string }
      | { status: 'cancelled' }
      | { status: 'fallback-needed' }
    > => {
      const api = typeof window !== 'undefined' ? window.desktopRuntime : undefined;
      const allowAutoPlay = options?.allowAutoPlay ?? true;

      if (api?.isDesktop) {
        if (api.pickFolderPath && api.scanFolder) {
          const picked = await api.pickFolderPath();
          if (!picked) return { status: 'cancelled' };

          upsertLinkedFolder({
            id: picked.path,
            path: picked.path,
            name: picked.name,
            addedAt: Date.now(),
            lastSyncedAt: Date.now(),
            sourceType: 'desktop',
          });
          setLibraryScanProgress({
            phase: 'discovering',
            folderName: picked.name,
            folderPath: picked.path,
            discoveredFiles: 0,
            analyzedFiles: 0,
            addedCount: 0,
          });
          try {
            const scan = await api.scanFolder(picked.path);
            if (!scan) {
              setLibraryScanProgress(null);
              return { status: 'completed', addedCount: 0, folderName: picked.name };
            }
            const outcome = await applyDesktopFolderScan(scan, { allowAutoPlay });
            return { status: 'completed', addedCount: outcome.addedCount, folderName: picked.name };
          } catch {
            setLibraryScanProgress(null);
            return { status: 'completed', addedCount: 0, folderName: picked.name };
          }
        }

        if (api.pickMusicFolder) {
          const scan = await api.pickMusicFolder();
          if (!scan) return { status: 'cancelled' };
          upsertLinkedFolder({
            id: scan.folderPath,
            path: scan.folderPath,
            name: scan.folderName,
            addedAt: Date.now(),
            lastSyncedAt: Date.now(),
            fileCount: scan.files.length,
            sourceType: 'desktop',
          });
          const outcome = await applyDesktopFolderScan(scan, { allowAutoPlay });
          return {
            status: 'completed',
            addedCount: outcome.addedCount,
            folderName: scan.folderName,
          };
        }
      }

      const picked = await pickBrowserDirectoryHandle();
      if (picked.status === 'cancelled') return { status: 'cancelled' };
      if (picked.status === 'unsupported') return { status: 'fallback-needed' };

      const handle = picked.handle;
      const locationId = buildBrowserFolderLocationId(handle.name);
      await saveDirectoryHandle(locationId, handle);
      upsertLinkedFolder({
        id: locationId,
        path: locationId,
        name: handle.name,
        addedAt: Date.now(),
        lastSyncedAt: Date.now(),
        sourceType: 'browser-handle',
      });
      setLibraryScanProgress({
        phase: 'discovering',
        folderName: handle.name,
        folderPath: locationId,
        discoveredFiles: 0,
        analyzedFiles: 0,
        addedCount: 0,
      });

      const collected = await collectAudioFilesFromDirectoryHandle(handle, (count) => {
        setLibraryScanProgress((prev) =>
          prev ? { ...prev, discoveredFiles: count } : prev
        );
      });

      const outcome = await analyzeBrowserItemsIntoLocation({
        files: collected,
        locationId,
        locationName: handle.name,
        sourceType: 'browser-handle',
        fallbackFolder: options?.fallbackFolder,
        allowAutoPlay,
      });
      return {
        status: 'completed',
        addedCount: outcome.addedCount,
        folderName: handle.name,
      };
    },
    [analyzeBrowserItemsIntoLocation, applyDesktopFolderScan, upsertLinkedFolder]
  );

  const handleLinkDefaultMusicFolder = useCallback(async (): Promise<{
    addedCount: number;
    folderName?: string;
  }> => {
    const api = typeof window !== 'undefined' ? window.desktopRuntime : undefined;
    if (!api?.isDesktop || !api.getDefaultMusicFolder || !api.scanFolder) {
      return { addedCount: 0 };
    }
    const defaultFolder = await api.getDefaultMusicFolder();
    if (!defaultFolder) return { addedCount: 0 };

    upsertLinkedFolder({
      id: defaultFolder.path,
      path: defaultFolder.path,
      name: defaultFolder.name,
      addedAt: Date.now(),
      lastSyncedAt: Date.now(),
      sourceType: 'desktop',
    });
    setLibraryScanProgress({
      phase: 'discovering',
      folderName: defaultFolder.name,
      folderPath: defaultFolder.path,
      discoveredFiles: 0,
      analyzedFiles: 0,
      addedCount: 0,
    });
    try {
      const scan = await api.scanFolder(defaultFolder.path);
      if (!scan) {
        setLibraryScanProgress(null);
        return { addedCount: 0, folderName: defaultFolder.name };
      }
      const outcome = await applyDesktopFolderScan(scan, { allowAutoPlay: true });
      return { addedCount: outcome.addedCount, folderName: defaultFolder.name };
    } catch {
      setLibraryScanProgress(null);
      return { addedCount: 0, folderName: defaultFolder.name };
    }
  }, [applyDesktopFolderScan, upsertLinkedFolder]);

  const handleImportBrowserDirectoryFiles = useCallback(
    async (
      files: File[],
      fallbackFolder?: string,
      allowAutoPlay = true
    ): Promise<{ addedCount: number; folderName: string }> => {
      const folderName = inferFolderLocationNameFromFiles(files) || fallbackFolder || 'Music Folder';
      const locationId = buildBrowserFolderLocationId(folderName);
      const items: AudioFileWithFolder[] = files.map((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        return {
          file,
          folder: fallbackFolder,
          relativePath: rel || `${folderName}/${file.name}`,
        };
      });
      const outcome = await analyzeBrowserItemsIntoLocation({
        files: items,
        locationId,
        locationName: folderName,
        sourceType: 'browser-folder',
        fallbackFolder,
        allowAutoPlay,
      });
      return { addedCount: outcome.addedCount, folderName };
    },
    [analyzeBrowserItemsIntoLocation]
  );

  const handleSyncLinkedFolder = useCallback(
    async (
      folder: LinkedFolder,
      options?: { silent?: boolean }
    ): Promise<{ addedCount: number; missing?: boolean; needsPermission?: boolean }> => {
      const silent = Boolean(options?.silent);
      const isDesktopFolder =
        folder.sourceType === 'desktop' ||
        (isDesktopRuntime() &&
          Boolean(window.desktopRuntime?.scanFolder) &&
          !folder.path.startsWith('browser-'));

      if (isDesktopFolder && window.desktopRuntime?.scanFolder) {
        if (!silent) {
          setLibraryScanProgress({
            phase: 'discovering',
            folderName: folder.name,
            folderPath: folder.path,
            discoveredFiles: 0,
            analyzedFiles: 0,
            addedCount: 0,
          });
        }
        const scan = await window.desktopRuntime.scanFolder(folder.path);
        if (!scan || scan.missing) {
          setFolderSyncStatus((prev) => ({
            ...prev,
            [folder.id || folder.path]: 'missing',
          }));
          await applyDesktopFolderScan({
            folderPath: folder.path,
            folderName: folder.name,
            files: [],
            missing: true,
          });
          return { addedCount: 0, missing: true };
        }
        const outcome = await applyDesktopFolderScan(scan, { allowAutoPlay: false });
        setFolderSyncStatus((prev) => ({
          ...prev,
          [folder.id || folder.path]: 'synced',
        }));
        return { addedCount: outcome.addedCount };
      }

      const locationKey = folder.id || folder.path;
      const handle = await getDirectoryHandle(locationKey);
      if (handle) {
        const hasPermission = silent
          ? (await queryDirectoryHandlePermission(handle)) === 'granted'
          : await ensureDirectoryHandlePermission(handle);

        if (!hasPermission) {
          setFolderSyncStatus((prev) => ({ ...prev, [locationKey]: 'needs-permission' }));
          return { addedCount: 0, needsPermission: true };
        }

        if (!silent) {
          setLibraryScanProgress({
            phase: 'discovering',
            folderName: folder.name,
            folderPath: folder.path,
            discoveredFiles: 0,
            analyzedFiles: 0,
            addedCount: 0,
          });
        }
        const collected = await collectAudioFilesFromDirectoryHandle(
          handle,
          silent
            ? undefined
            : (count) => {
                setLibraryScanProgress((prev) =>
                  prev ? { ...prev, discoveredFiles: count } : prev
                );
              }
        );
        const outcome = await analyzeBrowserItemsIntoLocation({
          files: collected,
          locationId: locationKey,
          locationName: folder.name,
          sourceType: 'browser-handle',
          allowAutoPlay: false,
        });
        setFolderSyncStatus((prev) => ({ ...prev, [locationKey]: 'synced' }));
        return { addedCount: outcome.addedCount };
      }

      if (silent) {
        if (folder.sourceType === 'browser-handle') {
          setFolderSyncStatus((prev) => ({ ...prev, [locationKey]: 'needs-permission' }));
        }
        return { addedCount: 0, needsPermission: folder.sourceType === 'browser-handle' };
      }

      const res = await handleAddFolderLocation({ allowAutoPlay: false });
      return { addedCount: res.status === 'completed' ? res.addedCount : 0 };
    },
    [analyzeBrowserItemsIntoLocation, applyDesktopFolderScan, handleAddFolderLocation]
  );

  const handleSyncAllLinkedFolders = useCallback(
    async (options?: { silent?: boolean }): Promise<{ addedCount: number }> => {
      const silent = Boolean(options?.silent);
      const targets = linkedFoldersRef.current;
      if (targets.length === 0) return { addedCount: 0 };
      if (isAutoSyncingRef.current) return { addedCount: 0 };

      isAutoSyncingRef.current = true;
      let totalAdded = 0;
      let lastAddedFolderName: string | undefined;

      try {
        for (const folder of targets) {
          const outcome = await handleSyncLinkedFolder(folder, { silent });
          if (outcome.addedCount > 0) {
            totalAdded += outcome.addedCount;
            lastAddedFolderName = folder.name;
          }
        }
        if (totalAdded > 0) {
          setAutoSyncFeedback({
            count: totalAdded,
            folderName: lastAddedFolderName,
            token: Date.now(),
          });
        }
      } finally {
        isAutoSyncingRef.current = false;
      }

      return { addedCount: totalAdded };
    },
    [handleSyncLinkedFolder]
  );

  const handleSyncAllRef = useRef(handleSyncAllLinkedFolders);
  useEffect(() => {
    handleSyncAllRef.current = handleSyncAllLinkedFolders;
  }, [handleSyncAllLinkedFolders]);

  const handleUnlinkLinkedFolder = useCallback(
    (folderPathOrId: string) => {
      const key = normalizeDiskPath(folderPathOrId);
      setLinkedFolders((prev) =>
        prev.filter((item) => normalizeDiskPath(item.path) !== key && item.id !== folderPathOrId)
      );
      setSkippedFolderPaths((prev) => {
        const next = prev.filter((p) => p !== key && !p.startsWith(`${key}/`));
        if (next.length === prev.length) return prev;
        skippedFolderPathsRef.current = next;
        return next;
      });
      setFolderSyncStatus((prev) => {
        const next = { ...prev };
        delete next[folderPathOrId];
        return next;
      });
      void deleteDirectoryHandle(folderPathOrId);
    },
    [setLinkedFolders, setSkippedFolderPaths]
  );

  const handleOpenExternalFiles = useCallback(
    (pickedFiles: DesktopPickedFile[]) =>
      enqueueDesktopTask(async () => {
        if (!pickedFiles || pickedFiles.length === 0) return;

        const existingByPath = new Map<string, Song>();
        for (const s of songsRef.current) {
          if (s.sourcePath) {
            existingByPath.set(normalizeDiskPath(s.sourcePath), s);
          }
        }

        const alreadyPresent: Song[] = [];
        const toImport: DesktopPickedFile[] = [];

        for (const item of pickedFiles) {
          const matched = existingByPath.get(normalizeDiskPath(item.path));
          if (matched) {
            alreadyPresent.push(matched);
          } else {
            toImport.push(item);
          }
        }

        let runningSongs = [...songsRef.current];
        const imported =
          toImport.length > 0 ? await extractDiskSongsBatched(toImport) : [];

        if (imported.length > 0) {
          runningSongs = [...runningSongs, ...imported];
          songsRef.current = runningSongs;
          setSongs(runningSongs);
        }

        const targetSong = imported[0] || alreadyPresent[0];
        if (targetSong) {
          const cleanTarget = targetSong.fileMissing
            ? {
                ...targetSong,
                fileMissing: false,
                fileUrl: buildDesktopMediaUrl(targetSong.sourcePath || targetSong.fileUrl),
              }
            : targetSong;
          if (targetSong.fileMissing) {
            runningSongs = runningSongs.map((s) => (s.id === cleanTarget.id ? cleanTarget : s));
            songsRef.current = runningSongs;
            setSongs(runningSongs);
          }
          player.playSongFromList(cleanTarget, runningSongs);
        }
      }),
    [enqueueDesktopTask, player, setSongs]
  );

  const handleOpenExternalFilesRef = useRef(handleOpenExternalFiles);
  useEffect(() => {
    handleOpenExternalFilesRef.current = handleOpenExternalFiles;
  }, [handleOpenExternalFiles]);

  // همگام‌سازی خودکار وضعیت پایش لحظه‌ای پوشه‌های متصل روی دیسک در پس‌زمینه (فقط پس از بارگذاری کتابخانه)
  useEffect(() => {
    if (!isSongsHydrated || !isLinkedFoldersHydrated) return;
    if (!isDesktopRuntime() || !window.desktopRuntime?.watchFolders) return;
    const diskFolderPaths = linkedFolders
      .filter((f) => (!f.sourceType || f.sourceType === 'desktop') && !f.path.startsWith('browser-'))
      .map((f) => f.path);
    void window.desktopRuntime.watchFolders(diskFolderPaths);
  }, [linkedFolders, isSongsHydrated, isLinkedFoldersHydrated]);

  // اعمال یکپارچه‌ی تمام تنظیمات صدا و اکولایزر روی موتور DSP خروجی صوتی
  useEffect(() => {
    audioEffects.applySettings(equalizerSettings);
  }, [equalizerSettings]);

  useEffect(() => {
    audioEffects.applySoundSettings(soundSettings);
  }, [soundSettings]);

  // بازیابی لینک‌های فایل‌های صوتی IndexedDB + بازیابی آخرین آهنگ و صف پخش نشست قبلی
  useEffect(() => {
    let cancelled = false;

    const rehydrateAndRestore = async () => {
      const pendingBlobSongs = songs.filter(
        (s) => s.fileUrl.startsWith('blob:') && !rehydratedBlobIdsRef.current.has(s.id)
      );

      let workingList = songs;
      if (pendingBlobSongs.length > 0) {
        const idsToFetch = pendingBlobSongs.map((s) => s.id);
        const blobs = await getAudioBlobsBatch(idsToFetch);
        if (cancelled) return;

        idsToFetch.forEach((id) => rehydratedBlobIdsRef.current.add(id));

        if (blobs.size > 0) {
          const blobUrlMap = new Map<string, string>();
          blobs.forEach((blob, id) => {
            blobUrlMap.set(id, URL.createObjectURL(blob));
          });

          workingList = songs.map((s) => {
            const freshUrl = blobUrlMap.get(s.id);
            return freshUrl ? { ...s, fileUrl: freshUrl } : s;
          });

          setSongs((prev) =>
            prev.map((s) => {
              const freshUrl = blobUrlMap.get(s.id);
              return freshUrl ? { ...s, fileUrl: freshUrl } : s;
            })
          );

          setPlaylists((prev) =>
            prev.map((p) => ({
              ...p,
              songs: p.songs.map((s) => {
                const freshUrl = blobUrlMap.get(s.id);
                return freshUrl ? { ...s, fileUrl: freshUrl } : s;
              }),
            }))
          );

          workingList.forEach((s) => {
            if (blobUrlMap.has(s.id)) {
              playerRef.current.syncSong(s);
            }
          });
        }
      }

      if (sessionRestoredRef.current || !isSongsHydrated || !isPlaylistsHydrated) return;
      sessionRestoredRef.current = true;

      if (workingList.length === 0) return;

      let lastSong: Song | null = null;
      if (playbackPrefsRef.current.rememberPlaybackPosition) {
        const savedPlayback = readJSON<{ songId?: string; currentTime?: number } | null>(
          STORAGE_KEYS.lastPlayback,
          null
        );
        if (savedPlayback?.songId) {
          lastSong = workingList.find((s) => s.id === savedPlayback.songId) ?? null;
        }
      }

      let savedQueue = readJSON<PersistedQueueSnapshot | null>(
        STORAGE_KEYS.playQueue,
        null,
        isPersistedQueueSnapshot
      );
      if (!savedQueue) {
        const dbQueue = await dbReadValue<unknown>(STORAGE_KEYS.playQueue);
        if (cancelled) return;
        if (isPersistedQueueSnapshot(dbQueue)) {
          savedQueue = dbQueue;
        }
      }

      if (savedQueue) {
        const hydrated = hydrateQueueSnapshot(savedQueue, workingList, lastSong?.id ?? null);
        playerRef.current.restoreSession(lastSong, hydrated);
      } else if (lastSong) {
        playerRef.current.restoreSession(lastSong, {
          queue: [lastSong],
          currentIndex: 0,
          pendingResumeAnchor: null,
          priorityIndices: [],
        });
      }
    };

    void rehydrateAndRestore();
    return () => {
      cancelled = true;
    };
  }, [songs, isSongsHydrated, isPlaylistsHydrated, setSongs, setPlaylists]);

  // پایش زنده پوشه‌ها و همگام‌سازی فایل‌های دسکتاپ فقط پس از بازیابی کامل کتابخانه از IndexedDB
  useEffect(() => {
    if (!isSongsHydrated || !isLinkedFoldersHydrated || !isSkippedFolderPathsHydrated) return;

    let cancelled = false;
    const retryTimers = folderRetryTimersRef.current;

    const syncLinkedFolders = async () => {
      if (linkedFoldersRef.current.length === 0 || cancelled) return;
      await handleSyncAllRef.current({ silent: true });
    };

    // بررسی وجود فایل‌های متصل مستقیم به هارد و همگام‌سازی خودکار پوشه‌های متصل (دسکتاپ و مرورگر) هنگام شروع
    const syncDesktopLibraryOnLaunch = async () => {
      const api = typeof window !== 'undefined' ? window.desktopRuntime : undefined;

      if (isDesktopRuntime() && api) {
        const diskPaths = songsRef.current
          .map((s) => s.sourcePath)
          .filter((p): p is string => Boolean(p));

        if (diskPaths.length > 0 && api.checkPathsExist) {
          const statusMap = await api.checkPathsExist(diskPaths);
          if (cancelled) return;
          const changedSongs: Song[] = [];
          setSongs((prev) => {
            let changed = false;
            const next = prev.map((s) => {
              if (!s.sourcePath) return s;
              const exists = statusMap[s.sourcePath] !== false;
              const expectedUrl = buildDesktopMediaUrl(s.sourcePath);
              if (Boolean(s.fileMissing) !== !exists || s.fileUrl !== expectedUrl) {
                changed = true;
                const updated = { ...s, fileMissing: !exists, fileUrl: expectedUrl };
                changedSongs.push(updated);
                return updated;
              }
              return s;
            });
            if (changed) songsRef.current = next;
            return changed ? next : prev;
          });
          changedSongs.forEach((updated) => playerRef.current.syncSong(updated));
        }
      }

      await syncLinkedFolders();

      if (isDesktopRuntime() && api?.consumePendingOpenFiles) {
        const pendingFiles = await api.consumePendingOpenFiles();
        if (!cancelled && pendingFiles.length > 0) {
          await handleOpenExternalFilesRef.current(pendingFiles);
        }
      }
    };

    void syncDesktopLibraryOnLaunch();

    const unsubFolderWatch = window.desktopRuntime?.onFolderChanged?.((scan) => {
      if (!cancelled) {
        void applyDesktopFolderScanRef.current?.(scan).then((res) => {
          if (res && res.addedCount > 0) {
            setAutoSyncFeedback({
              count: res.addedCount,
              folderName: scan.folderName,
              token: Date.now(),
            });
          }
        });
      }
    });

    const unsubOpenFiles = window.desktopRuntime?.onOpenFiles?.((files) => {
      if (!cancelled && files.length > 0) {
        void handleOpenExternalFilesRef.current(files);
      }
    });

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden') return;
      if (linkedFoldersRef.current.length === 0) return;
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 1500) return;
      lastFocusSyncRef.current = now;
      void syncLinkedFolders();
    };

    const backgroundPollId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (linkedFoldersRef.current.length === 0) return;
      void syncLinkedFolders();
    }, 8000);

    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      cancelled = true;
      unsubFolderWatch?.();
      unsubOpenFiles?.();
      window.clearInterval(backgroundPollId);
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      for (const id of retryTimers.values()) {
        window.clearTimeout(id);
      }
      retryTimers.clear();
    };
  }, [isSongsHydrated, isLinkedFoldersHydrated, isSkippedFolderPathsHydrated, setSongs]);

  // بررسی خودکار پوشه‌های متصل بلافاصله پس از ورود کاربر به تب پوشه‌بندی
  useEffect(() => {
    if (!isSongsHydrated || !isLinkedFoldersHydrated || !isSkippedFolderPathsHydrated) return;
    if (!isSettingsOpen && currentTab === 'folders' && linkedFoldersRef.current.length > 0) {
      void handleSyncAllRef.current({ silent: true });
    }
  }, [
    currentTab,
    isSettingsOpen,
    isSongsHydrated,
    isLinkedFoldersHydrated,
    isSkippedFolderPathsHydrated,
  ]);

  const t = translations[language];
  const resolvedMode: 'light' | 'dark' =
    themeMode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : themeMode;

  useEffect(() => {
    let cancelled = false;
    const coverUrl = player.currentSong?.cover;
    if (!displaySettings.adaptiveArtworkAccent || !coverUrl) {
      setAdaptivePrimaryHex(null);
      return;
    }
    extractDominantHex(coverUrl, resolvedMode === 'light').then((hex) => {
      if (!cancelled) setAdaptivePrimaryHex(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [displaySettings.adaptiveArtworkAccent, player.currentSong?.cover, resolvedMode]);

  const activeBackdrop =
    displaySettings.adaptiveArtworkWallpaper && player.currentSong?.cover
      ? player.currentSong.cover
      : customBackground;

  const theme = getTheme(resolvedMode, colorPalette, {
    display: displaySettings,
    overridePrimaryHex: adaptivePrimaryHex,
    hasWallpaper: Boolean(activeBackdrop),
  });

  // همگام‌سازی کلاس dark، فونت، مقیاس و کاهش انیمیشن
  useEffect(() => {
    const root = document.documentElement;
    if (resolvedMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const scale = displaySettings.fontScale || 1;
    root.style.setProperty('--app-font', theme.fonts.main);
    root.style.setProperty('--ui-scale', String(scale));
    root.style.fontSize = `${(16 * scale).toFixed(2)}px`;
    root.setAttribute('data-density', displaySettings.listDensity);
    root.setAttribute('data-reduce-motion', displaySettings.reduceMotion ? 'true' : 'false');
    document.body.style.backgroundColor = theme.colors.background;
    document.body.style.color = theme.colors.textPrimary;
  }, [
    resolvedMode,
    theme.fonts.main,
    theme.colors.background,
    theme.colors.textPrimary,
    displaySettings.fontScale,
    displaySettings.listDensity,
    displaySettings.reduceMotion,
  ]);

  // عنوان پنجره دسکتاپ/ویندوز در PlayerBar همراه با وضعیت پخش همگام‌سازی می‌شود

  // اسکرول و سوایپ افقی سفت و سخت روی محتوای اصلی برای جابه‌جایی بین تب‌ها بدون تداخل با اسکرول عمودی
  useEffect(() => {
    const viewport = contentViewportRef.current;
    if (!viewport) return;

    const isBlockedTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.closest('[role="dialog"], [data-modal-open="true"], [data-no-tab-swipe="true"]')) {
        return true;
      }
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
        return true;
      }
      return Boolean(target.closest('[role="slider"]'));
    };

    const hasInnerHorizontalScroll = (target: EventTarget | null): boolean => {
      let cursor = target instanceof HTMLElement ? target : null;
      while (cursor && cursor !== viewport) {
        if (cursor.scrollWidth > cursor.clientWidth + 4) {
          const ox = window.getComputedStyle(cursor).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
        cursor = cursor.parentElement;
      }
      return false;
    };

    let wheelAccum = 0;
    let lastWheelAt = 0;
    let wheelCooldownUntil = 0;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || isSettingsOpenRef.current) return;
      if (document.querySelector('[role="dialog"], [data-modal-open="true"]')) return;
      if (isSwipeBlockedTargetCheck(e.target) || hasInnerHorizontalScroll(e.target)) return;

      const delta = extractFirmContentWheelDelta({
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        shiftKey: e.shiftKey,
        isRTL: isRTLStateRef.current,
      });

      if (delta === 0) return;

      e.preventDefault();
      const now = Date.now();
      if (now < wheelCooldownUntil) return;
      if (now - lastWheelAt > 200) {
        wheelAccum = 0;
      }
      lastWheelAt = now;
      wheelAccum += delta;

      if (Math.abs(wheelAccum) < CONTENT_WHEEL_COMMIT_THRESHOLD) return;

      const step = wheelAccum > 0 ? 1 : -1;
      wheelAccum = 0;
      wheelCooldownUntil = now + 460;

      const nextIdx = clampTabIndex(tabIndexRef.current + step, tabs.length);
      if (nextIdx !== tabIndexRef.current) {
        setNavTarget(null);
        setCurrentTabIndex(nextIdx);
      }
    };

    function isSwipeBlockedTargetCheck(target: EventTarget | null): boolean {
      return isBlockedTarget(target);
    }

    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let startAt = 0;
    let lastDx = 0;
    let lock: SwipeLockState = 'pending';

    const detachSwipe = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };

    const resetSwipe = (commit: boolean) => {
      detachSwipe();
      const lockedHorizontal = lock === 'horizontal';
      const finalDx = lastDx;
      const elapsed = Date.now() - startAt;
      pointerId = null;
      lock = 'pending';
      lastDx = 0;
      setContentSwipeX(0);

      if (!commit || !lockedHorizontal) return;
      const step = resolveContentSwipeStep({
        dx: finalDx,
        elapsedMs: elapsed,
        isRTL: isRTLStateRef.current,
      });
      if (step !== 0) {
        const nextIdx = clampTabIndex(tabIndexRef.current + step, tabs.length);
        if (nextIdx !== tabIndexRef.current) {
          setNavTarget(null);
          setCurrentTabIndex(nextIdx);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerId === null || e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (lock === 'pending') {
        const nextLock = evaluateSwipeAxisLock(dx, dy);
        if (nextLock === 'pending') return;
        lock = nextLock;
        if (lock === 'vertical') {
          resetSwipe(false);
          return;
        }
      }

      if (lock === 'horizontal') {
        lastDx = dx;
        setContentSwipeX(dampSwipeOffset(dx));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (pointerId === null || e.pointerId !== pointerId) return;
      resetSwipe(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (pointerId === null || e.pointerId !== pointerId) return;
      resetSwipe(false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || isSettingsOpenRef.current) return;
      if (document.querySelector('[role="dialog"], [data-modal-open="true"]')) return;
      if (isBlockedTarget(e.target) || hasInnerHorizontalScroll(e.target)) return;

      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startAt = Date.now();
      lastDx = 0;
      lock = 'pending';

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    viewport.addEventListener('pointerdown', onPointerDown);

    return () => {
      viewport.removeEventListener('wheel', handleWheel);
      viewport.removeEventListener('pointerdown', onPointerDown);
      detachSwipe();
    };
  }, []);

  const markSongStarted = useCallback(
    (id: string) => {
      const now = Date.now();
      const target = songsRef.current.find((s) => s.id === id);
      setSongs((prev) =>
        prev.map((s) => (s.id === id ? { ...s, lastPlayedAt: now } : s))
      );
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (s.id === id ? { ...s, lastPlayedAt: now } : s)),
        }))
      );
      if (target && player.currentSong?.id === id) {
        player.syncSong({ ...target, lastPlayedAt: now });
      }
    },
    [player, setPlaylists, setSongs]
  );

  /** ثبت خودکار زمان آخرین پخش برای تغییر ترک از طریق صف، کراس‌فید، گپ‌لس یا میانبرها */
  useEffect(() => {
    const currentId = player.currentSong?.id;
    if (player.playToken <= 0 || !currentId) return;
    markSongStarted(currentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.playToken, player.currentSong?.id]);

  /** وقتی یک پخش «واقعی» حساب شد، شمارنده‌ی پخش زیاد می‌شه و تاریخ پخش ثبت می‌شه */
  const handleSongPlayed = useCallback(
    (id: string) => {
      const now = Date.now();
      const existing = songsRef.current.find((s) => s.id === id);
      setSongs((prev) =>
        prev.map((s) =>
          s.id === id ? { ...s, playCount: (s.playCount || 0) + 1, lastPlayedAt: now } : s
        )
      );
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) =>
            s.id === id ? { ...s, playCount: (s.playCount || 0) + 1, lastPlayedAt: now } : s
          ),
        }))
      );
      if (existing && player.currentSong?.id === id) {
        player.syncSong({
          ...existing,
          playCount: (existing.playCount || 0) + 1,
          lastPlayedAt: now,
        });
      }
    },
    [player, setPlaylists, setSongs]
  );

  /** تغییر وضعیت آهنگ محبوب (Favorite) */
  const toggleFavoriteSong = useCallback(
    (id: string) => {
      if (player.currentSong && player.currentSong.id === id) {
        player.syncSong({
          ...player.currentSong,
          isFavorite: !player.currentSong.isFavorite,
        });
      } else {
        const active = songs.find((s) => s.id === id);
        if (active) {
          player.syncSong({
            ...active,
            isFavorite: !active.isFavorite,
          });
        }
      }

      setSongs((prev) =>
        prev.map((s) => (s.id === id ? { ...s, isFavorite: !s.isFavorite } : s))
      );

      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (s.id === id ? { ...s, isFavorite: !s.isFavorite } : s)),
        }))
      );
    },
    [player, setPlaylists, setSongs, songs]
  );

  /** پخش یک آهنگ از لیست و به‌روزرسانی تاریخچه پخش */
  const handlePlaySongFromList = useCallback(
    (song: Song, list: Song[]) => {
      player.playSongFromList(song, list);
    },
    [player]
  );

  const handleShuffleAll = useCallback(() => {
    if (songs.length === 0) return;
    player.setShuffle(true);
    const randomSong = songs[Math.floor(Math.random() * songs.length)];
    handlePlaySongFromList(randomSong, songs);
  }, [songs, player, handlePlaySongFromList]);

  const handleClearSleepTimer = useCallback(() => {
    setSleepTimer({ mode: 'off' });
  }, []);

  const handleCreatePlaylist = useCallback(
    (name: string, selectedSongs: Song[]) => {
      const newPlaylist: Playlist = {
        id: crypto.randomUUID(),
        name: name,
        songs: selectedSongs,
      };
      setPlaylists((prev) => [...prev, newPlaylist]);
    },
    [setPlaylists]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      setPlaylists((prev) => prev.filter((p) => p.id !== id));
    },
    [setPlaylists]
  );

  const renamePlaylist = useCallback(
    (id: string, newName: string) => {
      setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name: newName } : p)));
    },
    [setPlaylists]
  );

  const updatePlaylistSongs = useCallback(
    (id: string, newSongs: Song[]) => {
      setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, songs: newSongs } : p)));
    },
    [setPlaylists]
  );

  const updateSong = useCallback(
    (updatedSong: Song) => {
      setSongs((prev) => {
        const next = prev.map((s) => (s.id === updatedSong.id ? updatedSong : s));
        songsRef.current = next;
        return next;
      });
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (s.id === updatedSong.id ? updatedSong : s)),
        }))
      );
      player.syncSong(updatedSong);
    },
    [player, setPlaylists, setSongs]
  );

  const addSongToPlaylist = useCallback(
    (playlistId: string, song: Song) => {
      setPlaylists((prev) =>
        prev.map((p) => {
          if (p.id === playlistId && !p.songs.some((s) => s.id === song.id)) {
            return { ...p, songs: [...p.songs, song] };
          }
          return p;
        })
      );
    },
    [setPlaylists]
  );

  const handleAddSongsToPlaylist = useCallback(
    (playlistId: string, selectedSongs: Song[]) => {
      if (selectedSongs.length === 0) return;
      setPlaylists((prev) =>
        prev.map((p) => {
          if (p.id !== playlistId) return p;
          const existingIds = new Set(p.songs.map((s) => s.id));
          const uniqueToAdd = selectedSongs.filter((s) => !existingIds.has(s.id));
          if (uniqueToAdd.length === 0) return p;
          return { ...p, songs: [...p.songs, ...uniqueToAdd] };
        })
      );
    },
    [setPlaylists]
  );

  const deleteSong = useCallback(
    (id: string) => {
      setSongs((prev) => {
        const target = prev.find((s) => s.id === id);
        if (target?.fileUrl.startsWith('blob:')) {
          URL.revokeObjectURL(target.fileUrl);
        }
        return prev.filter((s) => s.id !== id);
      });
      setPlaylists((prev) =>
        prev.map((p) => ({ ...p, songs: p.songs.filter((s) => s.id !== id) }))
      );
      player.removeSong(id);
      void deleteAudioBlob(id);
    },
    [player, setPlaylists, setSongs]
  );

  const handleBulkDeleteSongs = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setSongs((prev) => {
        prev.forEach((s) => {
          if (idSet.has(s.id) && s.fileUrl.startsWith('blob:')) {
            URL.revokeObjectURL(s.fileUrl);
          }
        });
        return prev.filter((s) => !idSet.has(s.id));
      });
      setPlaylists((prev) =>
        prev.map((p) => ({ ...p, songs: p.songs.filter((s) => !idSet.has(s.id)) }))
      );
      ids.forEach((id) => {
        player.removeSong(id);
        void deleteAudioBlob(id);
      });
    },
    [player, setPlaylists, setSongs]
  );

  const handleCreateFolder = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      setCustomFolders((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    },
    [setCustomFolders]
  );

  const handleRenameFolder = useCallback(
    (oldName: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed || trimmed === oldName) return;
      setCustomFolders((prev) => {
        const filtered = prev.filter((f) => f !== oldName && f !== trimmed);
        return [...filtered, trimmed];
      });
      setSongs((prev) =>
        prev.map((s) => (s.folder?.trim() === oldName ? { ...s, folder: trimmed } : s))
      );
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (s.folder?.trim() === oldName ? { ...s, folder: trimmed } : s)),
        }))
      );
      if (player.currentSong?.folder?.trim() === oldName) {
        player.syncSong({ ...player.currentSong, folder: trimmed });
      }
    },
    [player, setCustomFolders, setPlaylists, setSongs]
  );

  const handleDeleteFolder = useCallback(
    (name: string) => {
      setCustomFolders((prev) => prev.filter((f) => f !== name));
      setSongs((prev) =>
        prev.map((s) => (s.folder?.trim() === name ? { ...s, folder: undefined } : s))
      );
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (s.folder?.trim() === name ? { ...s, folder: undefined } : s)),
        }))
      );
      if (player.currentSong?.folder?.trim() === name) {
        player.syncSong({ ...player.currentSong, folder: undefined });
      }
    },
    [player, setCustomFolders, setPlaylists, setSongs]
  );

  const handleAssignSongsToFolder = useCallback(
    (songIds: string[], folderName: string) => {
      const trimmed = folderName.trim();
      if (!trimmed) return;
      setCustomFolders((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
      const idSet = new Set(songIds);
      setSongs((prev) => prev.map((s) => (idSet.has(s.id) ? { ...s, folder: trimmed } : s)));
      setPlaylists((prev) =>
        prev.map((p) => ({
          ...p,
          songs: p.songs.map((s) => (idSet.has(s.id) ? { ...s, folder: trimmed } : s)),
        }))
      );
      if (player.currentSong && idSet.has(player.currentSong.id)) {
        player.syncSong({ ...player.currentSong, folder: trimmed });
      }
    },
    [player, setCustomFolders, setPlaylists, setSongs]
  );

  const setTab = useCallback(
    (tab: string) => {
      if (tab === 'settings') {
        setSettingsSubPage((prev) =>
          isSettingsOpen ? prev : { page: 'main', token: Date.now() }
        );
        setIsSettingsOpen((prev) => !prev);
        return;
      }
      const index = tabs.findIndex((name) => name === tab);
      if (index === -1) return;
      setNavTarget(null);
      if (index !== currentTabIndex) {
        setCurrentTabIndex(index);
      }
      setIsSettingsOpen(false);
    },
    [currentTabIndex, isSettingsOpen]
  );

  const handleNavigateFromSearch = useCallback(
    (target: SearchNavigateTarget) => {
      const index = tabs.findIndex((name) => name === target.tab);
      if (index === -1) return;
      setNavTarget({ ...target, token: Date.now() });
      if (index !== currentTabIndex) {
        setCurrentTabIndex(index);
      }
      setIsSettingsOpen(false);
    },
    [currentTabIndex]
  );

  // رها کردن فایل‌ها یا پوشه‌های صوتی از Windows Explorer در هر نقطه از پنجره برنامه
  const hasDraggedFiles = (dt: DataTransfer | null): boolean =>
    Boolean(dt && Array.from(dt.types || []).includes('Files'));

  const handleWindowDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleWindowDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWindowDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);

    // در اجرای مستقل دسکتاپ: پوشه‌های رهاشده متصل و پایش می‌شوند و فایل‌ها بدون کپی به دیتابیس لینک می‌گردند
    if (isDesktopRuntime() && window.desktopRuntime?.inspectPaths && e.dataTransfer.files?.length) {
      const api = window.desktopRuntime;
      const droppedPaths = Array.from(e.dataTransfer.files)
        .map(getDroppedFileDiskPath)
        .filter(Boolean);

      if (droppedPaths.length > 0) {
        const inspected = await api.inspectPaths!(droppedPaths);
        let firstImportedSong: Song | undefined;

        for (const dirPath of inspected.dirs) {
          const scan = await api.scanFolder?.(dirPath);
          if (!scan) continue;
          const folderRecord: LinkedFolder = {
            id: scan.folderPath,
            path: scan.folderPath,
            name: scan.folderName,
            addedAt: Date.now(),
            lastSyncedAt: Date.now(),
            fileCount: scan.files.length,
          };
          setLinkedFolders((prev) => [
            ...prev.filter((item) => normalizeDiskPath(item.path) !== normalizeDiskPath(scan.folderPath)),
            folderRecord,
          ]);
          const outcome = await applyDesktopFolderScan(scan, { allowAutoPlay: false });
          if (!firstImportedSong && outcome.firstAdded) {
            firstImportedSong = outcome.firstAdded;
          }
        }

        if (inspected.files.length > 0) {
          const existingPaths = new Set(
            songsRef.current
              .map((s) => (s.sourcePath ? normalizeDiskPath(s.sourcePath) : ''))
              .filter(Boolean)
          );
          const freshFiles = inspected.files.filter(
            (f) => !existingPaths.has(normalizeDiskPath(f.path))
          );
          if (freshFiles.length > 0) {
            const diskSongs = await extractDiskSongsBatched(freshFiles);
            const prefs = playbackPrefsRef.current;
            const { unique } = prefs.skipDuplicatesOnImport
              ? partitionDuplicateSongs(diskSongs, songsRef.current)
              : { unique: diskSongs };
            if (unique.length > 0) {
              const updated = [...songsRef.current, ...unique];
              songsRef.current = updated;
              setSongs(updated);
              if (!firstImportedSong) firstImportedSong = unique[0];
            }
          }
        }

        if (firstImportedSong && (playbackPrefsRef.current.autoPlayOnImport || !player.currentSong)) {
          player.playSongFromList(firstImportedSong, songsRef.current);
        }
        return;
      }
    }

    const extractedItems = await extractDroppedAudioFiles(e.dataTransfer);
    if (extractedItems.length === 0) return;

    const newSongs = await extractSongsBatched(extractedItems);
    if (newSongs.length === 0) return;

    const prefs = playbackPrefsRef.current;
    const existing = songsRef.current;
    const { unique, duplicates } = prefs.skipDuplicatesOnImport
      ? partitionDuplicateSongs(newSongs, existing)
      : { unique: newSongs, duplicates: [] as Song[] };

    if (duplicates.length > 0) {
      duplicates.forEach((dup) => {
        if (dup.fileUrl.startsWith('blob:')) URL.revokeObjectURL(dup.fileUrl);
        void deleteAudioBlob(dup.id);
      });
    }

    if (unique.length === 0) return;

    const updated = [...existing, ...unique];
    setSongs(updated);
    if (prefs.autoPlayOnImport || !player.currentSong) {
      player.playSongFromList(unique[0], updated);
    }
  };

  const renderContent = () => {
    if (isSettingsOpen) {
      return (
        <Settings
          songs={songs}
          setSongs={setSongs}
          playlists={playlists}
          setPlaylists={setPlaylists}
          customFolders={customFolders}
          setCustomFolders={setCustomFolders}
          linkedFolders={linkedFolders}
          setLinkedFolders={setLinkedFolders}
          t={t}
          language={language}
          setLanguage={setLanguage}
          themeMode={themeMode}
          setThemeMode={setThemeMode}
          colorPalette={colorPalette}
          setColorPalette={setColorPalette}
          equalizerSettings={equalizerSettings}
          setEqualizerSettings={setEqualizerSettings}
          soundSettings={soundSettings}
          setSoundSettings={setSoundSettings}
          displaySettings={displaySettings}
          setDisplaySettings={setDisplaySettings}
          playbackPrefs={playbackPrefs}
          setPlaybackPrefs={setPlaybackPrefs}
          theme={theme}
          customBackground={customBackground}
          setCustomBackground={setCustomBackground}
          customBgBlur={customBgBlur}
          setCustomBgBlur={setCustomBgBlur}
          customBgDim={customBgDim}
          setCustomBgDim={setCustomBgDim}
          glassCardCovers={glassCardCovers}
          setGlassCardCovers={setGlassCardCovers}
          sleepTimer={sleepTimer}
          onSetSleepTimer={setSleepTimer}
          onPlayImported={handlePlaySongFromList}
          onDeleteSongsBatch={handleBulkDeleteSongs}
          onSyncDesktopFolderScan={applyDesktopFolderScan}
          scanProgress={libraryScanProgress}
          onAddFolderLocation={() => handleAddFolderLocation({ allowAutoPlay: true })}
          onLinkDefaultMusicFolder={handleLinkDefaultMusicFolder}
          onSyncLinkedFolder={handleSyncLinkedFolder}
          onUnlinkLinkedFolder={handleUnlinkLinkedFolder}
          onImportBrowserDirectoryFiles={handleImportBrowserDirectoryFiles}
          onCloseSettings={() => setIsSettingsOpen(false)}
          initialSubPage={settingsSubPage}
        />
      );
    }

    switch (currentTab) {
      case 'home':
        return (
          <Home
            songs={songs}
            playlists={playlists}
            customFolders={customFolders}
            currentSong={player.currentSong}
            onPlaySongFromList={handlePlaySongFromList}
            onShuffleAll={handleShuffleAll}
            onPlayNext={player.playNextSongs}
            addToQueue={player.addToQueue}
            onToggleFavorite={toggleFavoriteSong}
            onNavigateToItem={handleNavigateFromSearch}
            onSelectTab={setTab}
            sleepTimer={sleepTimer}
            onSetSleepTimer={setSleepTimer}
            t={t}
            theme={theme}
            language={language}
            isPlaying={isPlaying}
            glassCardCovers={glassCardCovers}
            homeLayout={displaySettings.homeLayout ?? 'widget'}
            reduceMotion={displaySettings.reduceMotion}
          />
        );
      case 'allSongs':
        return (
          <AllSongs
            songs={songs}
            playlists={playlists}
            currentSong={player.currentSong}
            isPlaying={isPlaying}
            onPlaySongFromList={handlePlaySongFromList}
            onCreatePlaylist={handleCreatePlaylist}
            addToQueue={player.addToQueue}
            onPlayNext={player.playNextSongs}
            onDeleteSong={deleteSong}
            onBulkDeleteSongs={handleBulkDeleteSongs}
            confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
            onUpdateSong={updateSong}
            onAddSongToPlaylist={addSongToPlaylist}
            onAddSongsToPlaylist={handleAddSongsToPlaylist}
            onToggleFavorite={toggleFavoriteSong}
            t={t}
            theme={theme}
            glassCardCovers={glassCardCovers}
          />
        );
      case 'playlists':
        return (
          <Playlists
            playlists={playlists}
            allSongs={songs}
            currentSong={player.currentSong}
            isPlaying={isPlaying}
            onPlaySongFromList={handlePlaySongFromList}
            addToQueue={player.addToQueue}
            onPlayNext={player.playNextSongs}
            onDeleteSong={deleteSong}
            onBulkDeleteSongs={handleBulkDeleteSongs}
            confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
            onUpdateSong={updateSong}
            onAddSongToPlaylist={addSongToPlaylist}
            onToggleFavorite={toggleFavoriteSong}
            t={t}
            onCreatePlaylist={handleCreatePlaylist}
            onDeletePlaylist={deletePlaylist}
            onRenamePlaylist={renamePlaylist}
            onUpdatePlaylistSongs={updatePlaylistSongs}
            theme={theme}
            language={language}
            glassCardCovers={glassCardCovers}
            initialPlaylist={
              navTarget?.tab === 'playlists' ? { id: navTarget.key, token: navTarget.token } : null
            }
          />
        );
      case 'artists':
        return (
          <Artists
            songs={songs}
            playlists={playlists}
            currentSong={player.currentSong}
            isPlaying={isPlaying}
            onPlaySongFromList={handlePlaySongFromList}
            onCreatePlaylist={handleCreatePlaylist}
            addToQueue={player.addToQueue}
            onPlayNext={player.playNextSongs}
            onDeleteSong={deleteSong}
            onBulkDeleteSongs={handleBulkDeleteSongs}
            confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
            onUpdateSong={updateSong}
            onAddSongToPlaylist={addSongToPlaylist}
            onToggleFavorite={toggleFavoriteSong}
            t={t}
            theme={theme}
            language={language}
            glassCardCovers={glassCardCovers}
            initialArtist={
              navTarget?.tab === 'artists' ? { name: navTarget.key, token: navTarget.token } : null
            }
          />
        );
      case 'albums':
        return (
          <Albums
            songs={songs}
            playlists={playlists}
            currentSong={player.currentSong}
            isPlaying={isPlaying}
            onPlaySongFromList={handlePlaySongFromList}
            onCreatePlaylist={handleCreatePlaylist}
            addToQueue={player.addToQueue}
            onPlayNext={player.playNextSongs}
            onDeleteSong={deleteSong}
            onBulkDeleteSongs={handleBulkDeleteSongs}
            confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
            onUpdateSong={updateSong}
            onAddSongToPlaylist={addSongToPlaylist}
            onToggleFavorite={toggleFavoriteSong}
            t={t}
            theme={theme}
            language={language}
            glassCardCovers={glassCardCovers}
            initialAlbum={
              navTarget?.tab === 'albums' ? { key: navTarget.key, token: navTarget.token } : null
            }
          />
        );
      case 'folders':
        return (
          <Folders
            songs={songs}
            setSongs={setSongs}
            playlists={playlists}
            customFolders={customFolders}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onAssignSongsToFolder={handleAssignSongsToFolder}
            currentSong={player.currentSong}
            isPlaying={isPlaying}
            onPlaySongFromList={handlePlaySongFromList}
            onCreatePlaylist={handleCreatePlaylist}
            addToQueue={player.addToQueue}
            onPlayNext={player.playNextSongs}
            onDeleteSong={deleteSong}
            onBulkDeleteSongs={handleBulkDeleteSongs}
            confirmBeforeDelete={playbackPrefs.confirmBeforeDelete}
            skipDuplicatesOnImport={playbackPrefs.skipDuplicatesOnImport}
            onUpdateSong={updateSong}
            onAddSongToPlaylist={addSongToPlaylist}
            onToggleFavorite={toggleFavoriteSong}
            t={t}
            theme={theme}
            language={language}
            glassCardCovers={glassCardCovers}
            initialFolder={
              navTarget?.tab === 'folders' ? { id: navTarget.key, token: navTarget.token } : null
            }
            linkedFolders={linkedFolders}
            scanProgress={libraryScanProgress}
            folderSyncStatus={folderSyncStatus}
            autoSyncFeedback={autoSyncFeedback}
            onDismissAutoSyncFeedback={() => setAutoSyncFeedback(null)}
            onAddFolderLocation={handleAddFolderLocation}
            onLinkDefaultMusicFolder={handleLinkDefaultMusicFolder}
            onSyncLinkedFolder={(folder) => handleSyncLinkedFolder(folder, { silent: false })}
            onSyncAllLinkedFolders={() => handleSyncAllLinkedFolders({ silent: false })}
            onUnlinkLinkedFolder={handleUnlinkLinkedFolder}
            onImportBrowserDirectoryFiles={handleImportBrowserDirectoryFiles}
            onLinkDesktopFolder={(folder) =>
              upsertLinkedFolder(folder)
            }
          />
        );
      default:
        return null;
    }
  };

  return (
    <MotionConfig reducedMotion={displaySettings.reduceMotion ? 'always' : 'user'}>
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100dvh',
        backgroundColor: theme.colors.background,
        color: theme.colors.textPrimary,
        fontFamily: theme.fonts.main,
        overflow: 'hidden',
        direction: language === 'fa' ? 'rtl' : 'ltr',
        position: 'relative',
      }}
    >
      {/* پس‌زمینه انتخابی کاربر یا کاور پویا (Custom / Adaptive Wallpaper) */}
      {activeBackdrop && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            overflow: 'hidden',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        >
          <img
            src={activeBackdrop}
            alt=""
            style={{
              position: 'absolute',
              inset: '-28px',
              width: 'calc(100% + 56px)',
              height: 'calc(100% + 56px)',
              objectFit: 'cover',
              objectPosition: 'center',
              display: 'block',
              filter: `blur(${
                displaySettings.adaptiveArtworkWallpaper && player.currentSong?.cover
                  ? Math.max(24, customBgBlur)
                  : customBgBlur
              }px)`,
              transform: 'scale(1.06)',
              transition: displaySettings.reduceMotion ? 'none' : 'filter 0.3s ease, opacity 0.35s ease',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              backgroundColor: theme.isDark
                ? `rgba(0, 0, 0, ${((customBgDim * 0.85) / 100).toFixed(3)})`
                : `rgba(255, 255, 255, ${((customBgDim * 0.45) / 100).toFixed(3)})`,
              transition: displaySettings.reduceMotion ? 'none' : 'background-color 0.25s ease',
            }}
          />
        </div>
      )}

      {/* هاله نور پس‌زمینه زنده و سیال */}
      {displaySettings.ambientGlow && (
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 0,
          overflow: 'hidden',
          opacity: activeBackdrop ? 0.22 : 1,
          transition: 'opacity 0.4s ease',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '-10%',
            left: '12%',
            width: '45vw',
            height: '45vw',
            minWidth: '320px',
            minHeight: '320px',
            borderRadius: '50%',
            background: theme.isDark
              ? `radial-gradient(circle, ${theme.colors.primary}38 0%, ${theme.colors.glow || theme.colors.primary}18 50%, transparent 70%)`
              : `radial-gradient(circle, ${theme.colors.primary}3d 0%, ${theme.colors.glow || theme.colors.primary}1f 52%, transparent 72%)`,
            filter: 'blur(75px)',
            opacity: theme.isDark ? 0.75 : 0.72,
            transform: 'translate3d(0,0,0)',
            transition: 'background 0.4s ease',
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: '12%',
            right: '-8%',
            width: '50vw',
            height: '50vw',
            minWidth: '360px',
            minHeight: '360px',
            borderRadius: '50%',
            background: theme.isDark
              ? `radial-gradient(circle, ${theme.colors.accent || theme.colors.primary}30 0%, ${theme.colors.secondary || theme.colors.primary}16 50%, transparent 70%)`
              : `radial-gradient(circle, ${theme.colors.accent || theme.colors.primary}34 0%, ${theme.colors.secondary || theme.colors.primary}1c 52%, transparent 72%)`,
            filter: 'blur(90px)',
            opacity: theme.isDark ? 0.65 : 0.65,
            transform: 'translate3d(0,0,0)',
            transition: 'background 0.4s ease',
          }}
        />
        <div
          style={{
            position: 'absolute',
            top: '45%',
            left: '30%',
            width: '38vw',
            height: '38vw',
            minWidth: '260px',
            minHeight: '260px',
            borderRadius: '50%',
            background: theme.isDark
              ? `radial-gradient(circle, ${theme.colors.secondary || theme.colors.primary}24 0%, transparent 70%)`
              : `radial-gradient(circle, ${theme.colors.glow || theme.colors.primary}2b 0%, transparent 72%)`,
            filter: 'blur(80px)',
            opacity: theme.isDark ? 0.55 : 0.58,
            transform: 'translate3d(0,0,0)',
            transition: 'background 0.4s ease',
          }}
        />
      </div>
      )}

      {(() => {
        const navLayout = displaySettings.navigationLayout ?? 'top';
        const isDesktopViewport = viewportWidth >= 768;
        const expandedSidebarWidth =
          viewportWidth >= 1440 ? 220 : viewportWidth >= 1024 ? 204 : 184;
        const sidebarWidth = sidebarCollapsed ? 64 : expandedSidebarWidth;
        const showDesktopSidebar = navLayout === 'sidebar' && isDesktopViewport;
        const isDockedPlayer = (displaySettings.playerBarStyle ?? 'floating') === 'docked';
        const dockedPlayerHeight =
          viewportWidth < 480
            ? 60
            : viewportWidth < 768
            ? 66
            : viewportWidth < 960 || viewportHeight < 680
            ? 80
            : 92;

        return (
          <>
            <DesktopTitleBar
              theme={theme}
              currentSong={player.currentSong}
              isPlaying={isPlaying}
            />
            <div
              dir={navLayout === 'sidebar' ? 'ltr' : language === 'fa' ? 'rtl' : 'ltr'}
              style={{
                display: 'flex',
                flexDirection: showDesktopSidebar ? 'row' : 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
                position: 'relative',
                zIndex: 1,
              }}
            >
              {navLayout === 'sidebar' ? (
                <SideBar
                  currentTab={isSettingsOpen ? 'settings' : currentTab}
                  setCurrentTab={setTab}
                  t={t}
                  theme={theme}
                  songs={songs}
                  playlists={playlists}
                  customFolders={customFolders}
                  onPlaySong={handlePlaySongFromList}
                  onPlayNext={player.playNextSongs}
                  onAddToQueue={player.addToQueue}
                  onAddSongsToPlaylist={handleAddSongsToPlaylist}
                  onCreatePlaylist={handleCreatePlaylist}
                  onSearchNavigate={handleNavigateFromSearch}
                  isDesktopViewport={isDesktopViewport}
                  sidebarWidth={sidebarWidth}
                  isCollapsed={sidebarCollapsed}
                  onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
                  isDockedPlayer={isDockedPlayer}
                  reduceMotion={displaySettings.reduceMotion}
                  isRTL={language === 'fa'}
                />
              ) : (
                <TopBar
                  currentTab={isSettingsOpen ? 'settings' : currentTab}
                  setCurrentTab={setTab}
                  t={t}
                  theme={theme}
                  songs={songs}
                  playlists={playlists}
                  customFolders={customFolders}
                  onPlaySong={handlePlaySongFromList}
                  onPlayNext={player.playNextSongs}
                  onAddToQueue={player.addToQueue}
                  onAddSongsToPlaylist={handleAddSongsToPlaylist}
                  onCreatePlaylist={handleCreatePlaylist}
                  onSearchNavigate={handleNavigateFromSearch}
                  isRTL={language === 'fa'}
                  reduceMotion={displaySettings.reduceMotion}
                />
              )}

              <div
                ref={contentViewportRef}
                dir={language === 'fa' ? 'rtl' : 'ltr'}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  position: 'relative',
                  overflow: 'hidden',
                  touchAction: 'pan-y',
                  zIndex: 1,
                }}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={isSettingsOpen ? 'settings' : currentTab}
                    initial={displaySettings.reduceMotion ? false : { opacity: 0 }}
                    animate={{
                      opacity: 1,
                      x: displaySettings.reduceMotion ? 0 : contentSwipeX,
                    }}
                    exit={displaySettings.reduceMotion ? { opacity: 1 } : { opacity: 0 }}
                    transition={
                      contentSwipeX !== 0
                        ? { x: { duration: 0 }, opacity: { duration: 0.1 } }
                        : {
                            duration: displaySettings.reduceMotion ? 0 : 0.13,
                            ease: 'easeOut',
                          }
                    }
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: isDockedPlayer ? `${dockedPlayerHeight}px` : 0,
                      overflowY: 'auto',
                      overscrollBehavior: 'contain',
                      scrollbarGutter: 'stable',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <Suspense
                      fallback={
                        <TabLoadingView
                          theme={theme}
                          subtitle={t.loadingTab || 'در حال بارگذاری...'}
                          reduceMotion={displaySettings.reduceMotion}
                          isRTL={language === 'fa'}
                        />
                      }
                    >
                      {renderContent()}
                    </Suspense>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <div
              dir="ltr"
              style={{
                position: 'fixed',
                bottom: 0,
                left: 0,
                right: 0,
                zIndex: 120,
                direction: 'ltr',
                pointerEvents: 'none',
              }}
            >
        <PlayerBar
          currentSong={player.currentSong}
          queue={player.queue}
          currentQueueIndex={player.currentQueueIndex}
          removeFromQueue={player.removeFromQueueAt}
          removeFromQueueIndices={player.removeFromQueueIndices}
          onPlayNextInQueue={player.playNextInQueue}
          onPlayNextQueueIndices={player.playNextQueueIndices}
          playNext={player.playNext}
          playPrev={player.playPrev}
          reorderQueue={player.reorderQueue}
          repeatMode={player.repeatMode}
          setRepeatMode={player.setRepeatMode}
          isShuffle={player.isShuffle}
          setIsShuffle={player.setShuffle}
          playToken={player.playToken}
          onSongPlayed={handleSongPlayed}
          onSongStarted={markSongStarted}
          onToggleFavorite={toggleFavoriteSong}
          onUpdateSong={updateSong}
          t={t}
          theme={theme}
          onPlayStateChange={setIsPlaying}
          onPlayQueueSong={player.playQueueSongAt}
          onClearQueue={player.clearQueue}
          onShuffleQueue={player.shuffleQueue}
          playlists={playlists}
          onAddSongToPlaylist={addSongToPlaylist}
          onAddSongsToPlaylist={handleAddSongsToPlaylist}
          onCreatePlaylist={handleCreatePlaylist}
          onDeleteSong={deleteSong}
          onSelectTabIndex={(idx) => {
            if (tabs[idx]) setTab(tabs[idx]);
          }}
          onOpenSettings={() => setTab('settings')}
          sleepTimer={sleepTimer}
          onClearSleepTimer={handleClearSleepTimer}
          peekNext={player.peekNext}
          soundSettings={soundSettings}
          displaySettings={displaySettings}
          playbackPrefs={playbackPrefs}
        />
      </div>
          </>
        );
      })()}

      {/* نشانگر شناور پیشرفت آنالیز هوشمند وقتی کاربر به تب دیگری جابه‌جا می‌شود */}
      <AnimatePresence>
        {libraryScanProgress && (currentTab !== 'folders' || isSettingsOpen) && (
          <motion.div
            key="smart-scan-floating-pill"
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            onClick={() => {
              setIsSettingsOpen(false);
              setTab('folders');
            }}
            style={{
              position: 'fixed',
              bottom: '110px',
              insetInlineEnd: '20px',
              zIndex: 118,
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '9px 14px',
              borderRadius: '14px',
              backgroundColor: theme.colors.surfaceSolid || (theme.isDark ? '#18181c' : '#ffffff'),
              border: `1px solid ${theme.colors.primary}55`,
              boxShadow: '0 12px 28px rgba(0, 0, 0, 0.35)',
              cursor: 'pointer',
              maxWidth: '300px',
              direction: language === 'fa' ? 'rtl' : 'ltr',
            }}
          >
            <Sparkles size={16} color={theme.colors.primary} style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: '0.7813rem',
                  fontWeight: 700,
                  color: theme.colors.textPrimary,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {libraryScanProgress.phase === 'discovering'
                  ? t.smartDiscoveringFiles || 'در حال یافتن فایل‌ها...'
                  : `${t.smartAnalyzingTracks || 'آنالیز هوشمند'} (${libraryScanProgress.analyzedFiles}/${libraryScanProgress.discoveredFiles})`}
              </div>
              <div
                style={{
                  fontSize: '0.6875rem',
                  color: theme.colors.textSecondary,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {libraryScanProgress.currentFileName || libraryScanProgress.folderName}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* راهنمای رها کردن فایل/پوشه فقط هنگام کشیدن فایل روی پنجره ویندوز */}
      {isDraggingFiles && (
        <div
          style={{
            position: 'fixed',
            inset: 16,
            zIndex: 999999,
            borderRadius: '24px',
            border: `2px dashed ${theme.colors.primary}`,
            backgroundColor: theme.colors.surfaceHover || theme.colors.surface,
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            pointerEvents: 'none',
          }}
        >
          <Upload size={44} color={theme.colors.primary} />
          <div style={{ fontSize: '1.25rem', fontWeight: 700, color: theme.colors.textPrimary }}>
            {t.dropAudioTitle || 'فایل یا پوشه موسیقی را اینجا رها کنید'}
          </div>
          <div style={{ fontSize: '0.875rem', color: theme.colors.textSecondary }}>
            {t.dropAudioHint || 'برای افزودن فوری به کتابخانه رها کنید'}
          </div>
        </div>
      )}
    </div>
    </MotionConfig>
  );
}

export default App;