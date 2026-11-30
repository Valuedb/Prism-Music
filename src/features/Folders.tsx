import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Folder,
  FolderPlus,
  FolderUp,
  Play,
  LayoutGrid,
  List,
  MoreHorizontal,
  Edit2,
  Trash2,
  Plus,
  Check,
  FolderOpen,
  SkipForward,
  ListPlus,
  Music,
  RefreshCw,
  Unlink,
  Sparkles,
  Search,
  X,
  ChevronDown,
  AlertCircle,
} from 'lucide-react';
import type { LibraryScanProgress, LinkedFolder, Song, Playlist } from '../types';
import { AllSongs } from './AllSongs';
import { CoverImage } from '../components/CoverImage';
import { MiniEqualizer } from '../components/MiniEqualizer';
import { extractSongsBatched, partitionDuplicateSongs } from '../utils/audioMetadata';
import { isDesktopRuntime, normalizeDiskPath, syncDesktopFolderResult } from '../utils/desktopBridge';
import { formatFolderBreadcrumb } from '../utils/smartLibraryScanner';
import { deleteAudioBlob } from '../storage/mediaStore';
import { withAlpha } from '../utils/color';
import {
  clampContextMenuPosition,
  computeAnchorMenuPosition,
  type ContextMenuPosition,
} from '../utils/contextMenu';
import { usePersistentState } from '../hooks/usePersistentState';
import { isTabViewMode, STORAGE_KEYS } from '../storage/keys';

interface FoldersProps {
  songs: Song[];
  setSongs: React.Dispatch<React.SetStateAction<Song[]>>;
  playlists: Playlist[];
  customFolders: string[];
  onCreateFolder: (name: string) => void;
  onRenameFolder: (oldName: string, newName: string) => void;
  onDeleteFolder: (name: string) => void;
  onAssignSongsToFolder: (songIds: string[], folderName: string) => void;
  currentSong: Song | null;
  isPlaying?: boolean;
  onPlaySongFromList: (song: Song, list: Song[]) => void;
  onCreatePlaylist: (name: string, selectedSongs: Song[]) => void;
  addToQueue: (song: Song) => void;
  onPlayNext?: (songs: Song | Song[]) => void;
  onDeleteSong: (id: string) => void;
  onUpdateSong: (updatedSong: Song) => void;
  onAddSongToPlaylist: (playlistId: string, song: Song) => void;
  onToggleFavorite: (id: string) => void;
  t: any;
  theme: any;
  language: 'fa' | 'en';
  glassCardCovers?: boolean;
  initialFolder?: { id: string; token: number } | null;
  skipDuplicatesOnImport?: boolean;
  onBulkDeleteSongs?: (ids: string[]) => void;
  confirmBeforeDelete?: boolean;
  onLinkDesktopFolder?: (folder: LinkedFolder) => void;
  linkedFolders?: LinkedFolder[];
  scanProgress?: LibraryScanProgress | null;
  folderSyncStatus?: Record<string, 'synced' | 'needs-permission' | 'missing'>;
  autoSyncFeedback?: { count: number; folderName?: string; token: number } | null;
  onDismissAutoSyncFeedback?: () => void;
  onAddFolderLocation?: (options?: {
    allowAutoPlay?: boolean;
    fallbackFolder?: string;
  }) => Promise<
    | { status: 'completed'; addedCount: number; folderName?: string }
    | { status: 'cancelled' }
    | { status: 'fallback-needed' }
  >;
  onLinkDefaultMusicFolder?: () => Promise<{ addedCount: number; folderName?: string }>;
  onSyncLinkedFolder?: (
    folder: LinkedFolder
  ) => Promise<{ addedCount: number; missing?: boolean; needsPermission?: boolean }>;
  onSyncAllLinkedFolders?: () => Promise<{ addedCount: number }>;
  onUnlinkLinkedFolder?: (folderPathOrId: string) => void;
  onImportBrowserDirectoryFiles?: (
    files: File[],
    fallbackFolder?: string,
    allowAutoPlay?: boolean
  ) => Promise<{ addedCount: number; folderName: string }>;
}

const UNCATEGORIZED_ID = '__uncategorized__';

interface FolderEntry {
  id: string;
  name: string;
  isUncategorized: boolean;
  songs: Song[];
}

type ViewMode = 'grid' | 'list';

const FolderModal: React.FC<{
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  theme: any;
  width?: number;
}> = ({ open, onClose, children, theme, width = 420 }) => {
  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.72)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999999,
            padding: 20,
            boxSizing: 'border-box',
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 300, damping: 25 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: theme.colors.background,
              padding: 24,
              borderRadius: theme.radius.lg,
              width: '100%',
              maxWidth: width,
              maxHeight: '88vh',
              overflowY: 'auto',
              border: `1px solid ${theme.colors.border}`,
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
              boxSizing: 'border-box',
            }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export const Folders: React.FC<FoldersProps> = ({
  songs,
  setSongs,
  playlists,
  customFolders,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onAssignSongsToFolder,
  currentSong,
  isPlaying = false,
  onPlaySongFromList,
  onCreatePlaylist,
  addToQueue,
  onPlayNext,
  onDeleteSong,
  onUpdateSong,
  onAddSongToPlaylist,
  onToggleFavorite,
  t,
  theme,
  language,
  glassCardCovers = true,
  initialFolder = null,
  skipDuplicatesOnImport = true,
  onBulkDeleteSongs,
  confirmBeforeDelete = true,
  onLinkDesktopFolder,
  linkedFolders = [],
  scanProgress = null,
  folderSyncStatus = {},
  autoSyncFeedback = null,
  onDismissAutoSyncFeedback,
  onAddFolderLocation,
  onLinkDefaultMusicFolder,
  onSyncLinkedFolder,
  onSyncAllLinkedFolders,
  onUnlinkLinkedFolder,
  onImportBrowserDirectoryFiles,
}) => {
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(() =>
    initialFolder ? initialFolder.id : null
  );
  const [viewMode, setViewMode] = usePersistentState<ViewMode>(
    STORAGE_KEYS.foldersViewMode,
    'grid',
    isTabViewMode
  );
  const [folderQuery, setFolderQuery] = useState('');
  const [locationsExpanded, setLocationsExpanded] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    folder: FolderEntry;
    position: ContextMenuPosition;
  } | null>(null);
  const activeMenuId = ctxMenu?.folder.id ?? null;
  const [isImporting, setIsImporting] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncingFolderId, setSyncingFolderId] = useState<string | null>(null);
  const [defaultMusicFolder, setDefaultMusicFolder] = useState<{ path: string; name: string } | null>(null);
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowTimestamp(Date.now());
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (initialFolder) {
      setSelectedFolderId(initialFolder.id);
    }
  }, [initialFolder]);

  useEffect(() => {
    if (isDesktopRuntime() && window.desktopRuntime?.getDefaultMusicFolder) {
      window.desktopRuntime
        .getDefaultMusicFolder()
        .then((info) => setDefaultMusicFolder(info))
        .catch(() => {});
    }
  }, []);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');

  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const [addSongsFolder, setAddSongsFolder] = useState<string | null>(null);
  const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);
  const [modalQuery, setModalQuery] = useState('');

  const folderInputRef = useRef<HTMLInputElement>(null);
  const menuRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const portalMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (portalMenuRef.current?.contains(targetNode)) return;
      const triggerRef = menuRefs.current[ctxMenu.folder.id];
      if (triggerRef?.contains(targetNode)) return;
      setCtxMenu(null);
    };
    const handleClose = (e: Event) => {
      if (e.type === 'scroll' && e.target instanceof Node && portalMenuRef.current?.contains(e.target)) {
        return;
      }
      setCtxMenu(null);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [ctxMenu]);

  const uncategorizedLabel = t.uncategorizedFolder || 'بدون فولدر';

  const folders = useMemo<FolderEntry[]>(() => {
    const folderSongsMap = new Map<string, Song[]>();
    customFolders.forEach((f) => {
      const trimmed = f.trim();
      if (trimmed && !folderSongsMap.has(trimmed)) {
        folderSongsMap.set(trimmed, []);
      }
    });

    const uncategorizedSongs: Song[] = [];
    songs.forEach((song) => {
      const folderName = song.folder?.trim();
      if (folderName) {
        const list = folderSongsMap.get(folderName);
        if (list) list.push(song);
        else folderSongsMap.set(folderName, [song]);
      } else {
        uncategorizedSongs.push(song);
      }
    });

    const entries: FolderEntry[] = Array.from(folderSongsMap.entries())
      .map(([name, list]) => ({
        id: name,
        name,
        isUncategorized: false,
        songs: list,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (uncategorizedSongs.length > 0) {
      entries.push({
        id: UNCATEGORIZED_ID,
        name: uncategorizedLabel,
        isUncategorized: true,
        songs: uncategorizedSongs,
      });
    }

    return entries;
  }, [songs, customFolders, uncategorizedLabel]);

  const filteredFolders = useMemo(() => {
    const q = folderQuery.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, folderQuery]);

  const activeFolder = useMemo(
    () => (selectedFolderId ? folders.find((f) => f.id === selectedFolderId) || null : null),
    [selectedFolderId, folders]
  );

  const isDesktopApp = isDesktopRuntime();
  const isScanning = isImporting || isSyncingAll || Boolean(scanProgress);
  const needsPermissionFolders = useMemo(
    () =>
      linkedFolders.filter((loc) => {
        const key = loc.id || loc.path;
        return folderSyncStatus[key] === 'needs-permission';
      }),
    [linkedFolders, folderSyncStatus]
  );
  const hasAutoWatchFolders = useMemo(
    () =>
      linkedFolders.some((loc) => {
        const isDesk =
          loc.sourceType === 'desktop' || (!loc.sourceType && !loc.path.startsWith('browser-'));
        return isDesk || loc.sourceType === 'browser-handle';
      }),
    [linkedFolders]
  );
  const hasLinkedDefaultMusic = useMemo(
    () =>
      Boolean(
        defaultMusicFolder &&
          linkedFolders.some(
            (f) => normalizeDiskPath(f.path) === normalizeDiskPath(defaultMusicFolder.path)
          )
      ),
    [defaultMusicFolder, linkedFolders]
  );

  const handleImportDirectory = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = input.files;
    if (!files || files.length === 0) return;

    setIsImporting(true);
    try {
      const fallbackName = activeFolder && !activeFolder.isUncategorized ? activeFolder.name : undefined;
      if (onImportBrowserDirectoryFiles) {
        await onImportBrowserDirectoryFiles(Array.from(files), fallbackName, true);
        return;
      }

      const imported = await extractSongsBatched(Array.from(files), fallbackName);
      if (imported.length > 0) {
        if (skipDuplicatesOnImport) {
          const { unique, duplicates } = partitionDuplicateSongs(imported, songs);
          duplicates.forEach((d) => {
            if (d.fileUrl?.startsWith('blob:')) URL.revokeObjectURL(d.fileUrl);
            deleteAudioBlob(d.id).catch(() => {});
          });
          if (unique.length > 0) {
            setSongs((prev) => [...prev, ...unique]);
          }
        } else {
          setSongs((prev) => [...prev, ...imported]);
        }
      }
    } finally {
      setIsImporting(false);
      input.value = '';
    }
  };

  const handleTriggerImportFolder = async () => {
    const fallbackName = activeFolder && !activeFolder.isUncategorized ? activeFolder.name : undefined;

    if (onAddFolderLocation) {
      setIsImporting(true);
      try {
        const result = await onAddFolderLocation({
          allowAutoPlay: true,
          fallbackFolder: fallbackName,
        });
        if (result.status === 'fallback-needed') {
          folderInputRef.current?.click();
        }
      } finally {
        setIsImporting(false);
      }
      return;
    }

    if (isDesktopApp && window.desktopRuntime?.pickMusicFolder) {
      setIsImporting(true);
      try {
        const scan = await window.desktopRuntime.pickMusicFolder();
        if (!scan) return;
        const { newSongs, linkedFolder } = await syncDesktopFolderResult(scan, songs, fallbackName);
        onLinkDesktopFolder?.(linkedFolder);
        if (newSongs.length > 0) {
          let toAdd = newSongs;
          if (skipDuplicatesOnImport) {
            const { unique } = partitionDuplicateSongs(newSongs, songs);
            toAdd = unique;
          }
          if (toAdd.length > 0) {
            setSongs((prev) => [...prev, ...toAdd]);
          }
        }
      } finally {
        setIsImporting(false);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleAddDefaultMusicFolder = async () => {
    if (!onLinkDefaultMusicFolder || isScanning) return;
    setIsImporting(true);
    try {
      await onLinkDefaultMusicFolder();
    } finally {
      setIsImporting(false);
    }
  };

  const handleSyncLocation = async (folder: LinkedFolder) => {
    if (!onSyncLinkedFolder || syncingFolderId || isSyncingAll) return;
    setSyncingFolderId(folder.id);
    try {
      await onSyncLinkedFolder(folder);
    } finally {
      setSyncingFolderId(null);
    }
  };

  const handleSyncAll = async () => {
    if (!onSyncAllLinkedFolders || isScanning || Boolean(syncingFolderId)) return;
    setIsSyncingAll(true);
    try {
      await onSyncAllLinkedFolders();
    } finally {
      setIsSyncingAll(false);
    }
  };

  const handleCreateSubmit = () => {
    const trimmed = createName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed);
    setCreateName('');
    setCreateOpen(false);
  };

  const handleRenameSubmit = () => {
    const trimmed = renameValue.trim();
    if (renameTarget && trimmed && trimmed !== renameTarget) {
      onRenameFolder(renameTarget, trimmed);
      if (selectedFolderId === renameTarget) {
        setSelectedFolderId(trimmed);
      }
    }
    setRenameTarget(null);
    setRenameValue('');
  };

  const handleDeleteConfirm = () => {
    if (deleteTarget) {
      onDeleteFolder(deleteTarget);
      if (selectedFolderId === deleteTarget) {
        setSelectedFolderId(null);
      }
    }
    setDeleteTarget(null);
  };

  const openAddSongsModal = (folderName: string) => {
    setAddSongsFolder(folderName);
    setSelectedSongIds([]);
    setModalQuery('');
    setCtxMenu(null);
  };

  const handleConfirmAddSongs = () => {
    if (!addSongsFolder || selectedSongIds.length === 0) return;
    onAssignSongsToFolder(selectedSongIds, addSongsFolder);
    setAddSongsFolder(null);
    setSelectedSongIds([]);
  };

  const filteredModalSongs = useMemo(() => {
    const q = modalQuery.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (s) => s.name.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q)
    );
  }, [songs, modalQuery]);

  const directoryInputProps = {
    webkitdirectory: '',
    directory: '',
  } as React.InputHTMLAttributes<HTMLInputElement>;

  const hiddenDirectoryInput = (
    <input
      ref={folderInputRef}
      type="file"
      multiple
      accept="audio/*"
      {...directoryInputProps}
      onChange={handleImportDirectory}
      style={{ display: 'none' }}
    />
  );

  const isRTL = language === 'fa';
  const hoverBg = theme.colors.surfaceHover || 'rgba(255, 255, 255, 0.08)';

  const openFolderMenu = (
    folder: FolderEntry,
    triggerRect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> | null,
    pointer?: { x: number; y: number }
  ) => {
    const itemCount =
      1 + (folder.songs.length > 0 ? 3 : 0) + (!folder.isUncategorized ? 3 : 0);
    const menuWidth = 196;
    const menuHeight = itemCount * 38 + 16;
    const position = pointer
      ? clampContextMenuPosition({
          clientX: pointer.x,
          clientY: pointer.y,
          menuWidth,
          menuHeight,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          bottomReserve: 112,
          isRTL,
        })
      : computeAnchorMenuPosition({
          rect: triggerRect!,
          menuWidth,
          menuHeight,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          isRTL,
          bottomReserve: 112,
        });
    setCtxMenu({ folder, position });
  };

  return (
    <div style={{ width: '100%', flex: 1, overflowX: 'clip' }}>
      {hiddenDirectoryInput}

      <AnimatePresence mode="wait" initial={false}>
        {selectedFolderId && activeFolder ? (
          <motion.div
            key={`folder-detail-${activeFolder.id}`}
            initial={{ opacity: 0, x: isRTL ? -24 : 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isRTL ? -20 : 20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ flex: 1, width: '100%', display: 'flex', flexDirection: 'column' }}
          >
            <AllSongs
              songs={activeFolder.songs}
              playlists={playlists}
              currentSong={currentSong}
              isPlaying={isPlaying}
              onPlaySongFromList={onPlaySongFromList}
              onCreatePlaylist={onCreatePlaylist}
              addToQueue={addToQueue}
              onPlayNext={onPlayNext}
              onDeleteSong={onDeleteSong}
              onUpdateSong={onUpdateSong}
              onAddSongToPlaylist={onAddSongToPlaylist}
              onToggleFavorite={onToggleFavorite}
              t={t}
              theme={theme}
              title={activeFolder.name}
              onBack={() => setSelectedFolderId(null)}
              backLabel={t.foldersTitle || t.folders || 'پوشه‌بندی'}
              emptyMessage={t.noSongs}
              glassCardCovers={glassCardCovers}
              onBulkDeleteSongs={onBulkDeleteSongs}
              confirmBeforeDelete={confirmBeforeDelete}
              headerActions={
                !activeFolder.isUncategorized ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openAddSongsModal(activeFolder.name)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        height: '34px',
                        padding: '0 12px',
                        borderRadius: theme.radius.md || '10px',
                        border: `1px solid ${theme.colors.border}`,
                        backgroundColor: theme.colors.surface,
                        color: theme.colors.textPrimary,
                        cursor: 'pointer',
                        fontSize: '0.8125rem',
                        fontWeight: 600,
                        boxSizing: 'border-box',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Plus size={15} />
                      <span>{t.addSong || 'افزودن آهنگ'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleTriggerImportFolder}
                      disabled={isScanning}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        height: '34px',
                        padding: '0 12px',
                        borderRadius: theme.radius.md || '10px',
                        border: `1px solid ${theme.colors.border}`,
                        backgroundColor: theme.colors.surface,
                        color: theme.colors.textPrimary,
                        cursor: isScanning ? 'not-allowed' : 'pointer',
                        fontSize: '0.8125rem',
                        fontWeight: 600,
                        boxSizing: 'border-box',
                        whiteSpace: 'nowrap',
                        opacity: isScanning ? 0.65 : 1,
                      }}
                    >
                      <FolderUp size={15} />
                      <span>
                        {isScanning
                          ? (t.smartAnalyzingTitle || t.loading || 'در حال آنالیز...')
                          : (t.addFolderLocation || t.importFolder || 'انتخاب محل فولدر')}
                      </span>
                    </button>
                  </>
                ) : undefined
              }
            />
          </motion.div>
        ) : (
          <motion.div
            key="folders-main"
            initial={{ opacity: 0, x: isRTL ? 20 : -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isRTL ? 20 : -20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{
              flex: 1,
              width: '100%',
              padding: 'clamp(10px, 2vw, 24px) clamp(12px, 3vw, 36px) 108px',
              overflowX: 'clip',
              direction: isRTL ? 'rtl' : 'ltr',
              boxSizing: 'border-box',
            }}
          >
      <div style={{ maxWidth: '1400px', margin: '0 auto', width: '100%' }}>

      {/* هدر فولدربندی‌ها */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px',
          marginBottom: '18px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1
              style={{
                fontSize: 'clamp(1.5rem, 3.5vw, 2rem)',
                fontWeight: '800',
                color: theme.colors.textPrimary,
                margin: 0,
                letterSpacing: '-0.4px',
              }}
            >
              {t.foldersTitle || t.folders || 'پوشه‌بندی'}
            </h1>
            {linkedFolders.length > 0 && hasAutoWatchFolders && (
              needsPermissionFolders.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleSyncLocation(needsPermissionFolders[0])}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '999px',
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    backgroundColor: 'rgba(245, 158, 11, 0.14)',
                    color: '#f59e0b',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <AlertCircle size={13} />
                  <span>{t.needsPermissionBadge || 'نیاز به تایید دسترسی'}</span>
                </button>
              ) : (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '999px',
                    backgroundColor: 'rgba(52, 199, 89, 0.14)',
                    color: '#34C759',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                  }}
                >
                  <span
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      backgroundColor: '#34C759',
                    }}
                  />
                  <span>{t.autoWatchStatusActive || 'پایش خودکار فعال'}</span>
                </span>
              )
            )}
          </div>
          <div
            style={{
              marginTop: '4px',
              fontSize: '0.8125rem',
              color: theme.colors.textSecondary,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {folders.length} {t.foldersCountLabel || 'پوشه'} · {songs.length} {t.tracksCount || 'آهنگ'}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {folders.length > 0 && (
            <div
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                minWidth: 0,
                width: 'min(100%, 195px)',
                flex: '1 1 155px',
              }}
            >
              <Search
                size={15}
                color={theme.colors.textSecondary}
                style={{
                  position: 'absolute',
                  insetInlineStart: '11px',
                  pointerEvents: 'none',
                }}
              />
              <input
                type="text"
                value={folderQuery}
                onChange={(e) => setFolderQuery(e.target.value)}
                placeholder={t.searchFolders || 'جستجوی پوشه...'}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '8px 30px 8px 32px',
                  paddingInlineStart: '32px',
                  paddingInlineEnd: folderQuery ? '28px' : '12px',
                  borderRadius: theme.radius.md,
                  border: `1px solid ${theme.colors.border}`,
                  backgroundColor: theme.colors.surface,
                  color: theme.colors.textPrimary,
                  fontSize: '0.8125rem',
                  outline: 'none',
                }}
              />
              {folderQuery && (
                <button
                  type="button"
                  onClick={() => setFolderQuery('')}
                  aria-label={t.clearSearch || 'Clear'}
                  style={{
                    position: 'absolute',
                    insetInlineEnd: '7px',
                    width: '20px',
                    height: '20px',
                    borderRadius: '50%',
                    border: 'none',
                    backgroundColor: 'transparent',
                    color: theme.colors.textSecondary,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 0,
                    lineHeight: 0,
                    cursor: 'pointer',
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {/* سوییچ گرید/لیست */}
          <div
            style={{
              display: 'flex',
              backgroundColor: theme.colors.surface,
              border: `1px solid ${theme.colors.border}`,
              borderRadius: theme.radius.md,
              padding: '3px',
            }}
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label={t.viewGrid || 'Grid'}
              style={{
                padding: '6px 10px',
                borderRadius: theme.radius.sm,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: viewMode === 'grid' ? theme.colors.primary + '22' : 'transparent',
                color: viewMode === 'grid' ? theme.colors.primary : theme.colors.textSecondary,
                display: 'flex',
              }}
            >
              <LayoutGrid size={16} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label={t.viewList || 'List'}
              style={{
                padding: '6px 10px',
                borderRadius: theme.radius.sm,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: viewMode === 'list' ? theme.colors.primary + '22' : 'transparent',
                color: viewMode === 'list' ? theme.colors.primary : theme.colors.textSecondary,
                display: 'flex',
              }}
            >
              <List size={16} />
            </button>
          </div>

          {linkedFolders.length > 0 && onSyncAllLinkedFolders && (
            <button
              type="button"
              onClick={() => void handleSyncAll()}
              disabled={isScanning || Boolean(syncingFolderId)}
              title={t.syncAllFolders || 'بررسی پوشه‌ها'}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 13px',
                borderRadius: theme.radius.md,
                border: `1px solid ${theme.colors.border}`,
                backgroundColor: theme.colors.surface,
                color: theme.colors.textPrimary,
                cursor: isScanning || Boolean(syncingFolderId) ? 'not-allowed' : 'pointer',
                fontSize: '0.8125rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                opacity: isScanning || Boolean(syncingFolderId) ? 0.65 : 1,
              }}
            >
              <RefreshCw
                size={15}
                color={theme.colors.primary}
                style={isSyncingAll ? { animation: 'spin 1s linear infinite' } : undefined}
              />
              <span>{t.syncAllFolders || 'بررسی پوشه‌ها'}</span>
            </button>
          )}

          {/* دکمه ساخت فولدر */}
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 13px',
              borderRadius: theme.radius.md,
              border: `1px solid ${theme.colors.border}`,
              backgroundColor: theme.colors.surface,
              color: theme.colors.textPrimary,
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            <FolderPlus size={15} color={theme.colors.primary} />
            <span>{t.createFolder || 'ساخت پوشه'}</span>
          </button>

          {/* افزودن سریع پوشه پیش‌فرض موسیقی در دسکتاپ */}
          {isDesktopApp && defaultMusicFolder && !hasLinkedDefaultMusic && onLinkDefaultMusicFolder && (
            <button
              type="button"
              onClick={handleAddDefaultMusicFolder}
              disabled={isScanning}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 13px',
                borderRadius: theme.radius.md,
                border: `1px solid ${theme.colors.border}`,
                backgroundColor: theme.colors.surface,
                color: theme.colors.primary,
                cursor: isScanning ? 'not-allowed' : 'pointer',
                fontSize: '0.8125rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                opacity: isScanning ? 0.65 : 1,
              }}
            >
              <Music size={15} />
              <span>{t.addSystemMusicLocation || 'افزودن پوشه Music سیستم'}</span>
            </button>
          )}

          {/* دکمه انتخاب محل فولدر برای آنالیز و پایش هوشمند */}
          <button
            type="button"
            onClick={handleTriggerImportFolder}
            disabled={isScanning}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '8px 15px',
              borderRadius: theme.radius.md,
              border: 'none',
              backgroundColor: theme.colors.primary,
              color: theme.colors.onPrimary || '#ffffff',
              cursor: isScanning ? 'not-allowed' : 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 700,
              whiteSpace: 'nowrap',
              boxShadow: `0 2px 10px ${theme.colors.primary}44`,
              opacity: isScanning ? 0.65 : 1,
            }}
          >
            <FolderUp size={15} />
            <span>
              {isScanning
                ? (t.smartAnalyzingTitle || t.loading || 'در حال آنالیز...')
                : (t.addFolderLocation || 'انتخاب محل فولدر')}
            </span>
          </button>
        </div>
      </div>

      {/* اعلان خودکار افزودن آهنگ‌های جدید */}
      <AnimatePresence>
        {autoSyncFeedback && autoSyncFeedback.count > 0 && (
          <motion.div
            key={`auto-sync-feedback-${autoSyncFeedback.token}`}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            style={{
              marginBottom: '14px',
              padding: '10px 14px',
              borderRadius: '14px',
              backgroundColor: 'rgba(52, 199, 89, 0.14)',
              border: '1px solid rgba(52, 199, 89, 0.38)',
              color: theme.colors.textPrimary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8438rem', fontWeight: 600 }}>
              <Sparkles size={15} color="#34C759" />
              <span>
                +{autoSyncFeedback.count}{' '}
                {t.autoAddedSongsBanner || 'آهنگ جدید به‌صورت خودکار شناسایی و اضافه شد'}
                {autoSyncFeedback.folderName ? ` (${autoSyncFeedback.folderName})` : ''}
              </span>
            </div>
            {onDismissAutoSyncFeedback && (
              <button
                type="button"
                onClick={onDismissAutoSyncFeedback}
                aria-label={t.close || 'Close'}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: theme.colors.textSecondary,
                  cursor: 'pointer',
                  display: 'flex',
                  padding: '2px',
                }}
              >
                <X size={15} />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* بنر زنده آنالیز هوشمند کتابخانه */}
      <AnimatePresence>
        {scanProgress && (
          <motion.div
            key="smart-analyzer-banner"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            style={{
              marginBottom: '18px',
              padding: '14px 18px',
              borderRadius: theme.radius.lg || '18px',
              backgroundColor: theme.colors.surface,
              backdropFilter: 'blur(24px) saturate(180%)',
              WebkitBackdropFilter: 'blur(24px) saturate(180%)',
              border: `1px solid ${withAlpha(theme.colors.primary, 0.45)}`,
              boxShadow: `0 12px 28px rgba(0,0,0,0.22), 0 0 18px ${withAlpha(theme.colors.primary, 0.14)}`,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    backgroundColor: withAlpha(theme.colors.primary, 0.16),
                    color: theme.colors.primary,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Sparkles size={17} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: '0.875rem', fontWeight: 700, color: theme.colors.textPrimary }}>
                    {scanProgress.phase === 'discovering'
                      ? (t.smartDiscoveringFiles || 'در حال یافتن فایل‌های صوتی در پوشه...')
                      : (t.smartAnalyzingTracks || 'در حال تحلیل هوشمند آهنگ‌ها و کاورها')}
                    {scanProgress.phase === 'analyzing' && scanProgress.discoveredFiles > 0 && (
                      <span style={{ marginInlineStart: '8px', color: theme.colors.primary, fontVariantNumeric: 'tabular-nums' }}>
                        {scanProgress.analyzedFiles}/{scanProgress.discoveredFiles}
                      </span>
                    )}
                    {scanProgress.phase === 'discovering' && scanProgress.discoveredFiles > 0 && (
                      <span style={{ marginInlineStart: '8px', color: theme.colors.primary, fontVariantNumeric: 'tabular-nums' }}>
                        ({scanProgress.discoveredFiles})
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: '0.7813rem',
                      color: theme.colors.textSecondary,
                      marginTop: '2px',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {scanProgress.folderName}
                    {scanProgress.currentFileName ? ` · ${scanProgress.currentFileName}` : ''}
                  </div>
                </div>
              </div>

              {scanProgress.addedCount > 0 && (
                <div
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    backgroundColor: withAlpha(theme.colors.primary, 0.16),
                    color: theme.colors.primary,
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                  }}
                >
                  +{scanProgress.addedCount} {t.analyzedNewTracks || 'آهنگ جدید اضافه شد'}
                </div>
              )}
            </div>

            <div
              style={{
                marginTop: '10px',
                height: '5px',
                borderRadius: '999px',
                backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  borderRadius: '999px',
                  backgroundColor: theme.colors.primary,
                  width:
                    scanProgress.phase === 'discovering'
                      ? '24%'
                      : `${Math.min(100, Math.max(8, Math.round((scanProgress.analyzedFiles / Math.max(1, scanProgress.discoveredFiles)) * 100)))}%`,
                  transition: 'width 0.22s ease',
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* نوار مسیرهای موسیقی متصل با وضعیت پایش خودکار */}
      {linkedFolders.length > 0 && (
        <div
          style={{
            marginBottom: '20px',
            padding: '12px 16px',
            borderRadius: theme.radius.lg || '18px',
            backgroundColor: theme.colors.surface,
            backdropFilter: 'blur(22px) saturate(170%)',
            WebkitBackdropFilter: 'blur(22px) saturate(170%)',
            border: `1px solid ${theme.colors.border}`,
          }}
        >
          <div
            onClick={() => setLocationsExpanded((prev) => !prev)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setLocationsExpanded((prev) => !prev);
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              marginBottom: locationsExpanded ? '12px' : 0,
              cursor: 'pointer',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Folder size={15} color={theme.colors.primary} />
              <span style={{ fontSize: '0.8438rem', fontWeight: 700, color: theme.colors.textPrimary }}>
                {t.libraryLocationsTitle || 'مسیرهای موسیقی متصل'}
              </span>
              <span
                style={{
                  fontSize: '0.75rem',
                  color: theme.colors.textSecondary,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                ({linkedFolders.length})
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.75rem', color: theme.colors.textSecondary }}>
                {t.autoSyncEnabledHint ||
                  'فایل‌های جدید اضافه شده به این پوشه‌ها به‌صورت خودکار بررسی و به برنامه اضافه می‌شوند.'}
              </span>
              <ChevronDown
                size={16}
                color={theme.colors.textSecondary}
                style={{
                  transform: locationsExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.2s ease',
                  flexShrink: 0,
                }}
              />
            </div>
          </div>

          {locationsExpanded && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 245px), 1fr))',
                gap: '10px',
              }}
            >
              {linkedFolders.map((loc) => {
                const locationKey = loc.id || loc.path;
                const isDesktopLoc =
                  loc.sourceType === 'desktop' || (!loc.sourceType && !loc.path.startsWith('browser-'));
                const isPersistentBrowserHandle = loc.sourceType === 'browser-handle';
                const status = folderSyncStatus[locationKey];
                const isSyncingThis = syncingFolderId === loc.id;
                const syncTimeText = loc.lastSyncedAt
                  ? nowTimestamp - loc.lastSyncedAt < 60000
                    ? t.justNowLabel || 'لحظاتی پیش'
                    : new Date(loc.lastSyncedAt).toLocaleTimeString(isRTL ? 'fa-IR' : 'en-US', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                  : null;

                return (
                  <div
                    key={locationKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '10px 12px',
                      borderRadius: '12px',
                      backgroundColor: theme.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
                      border:
                        status === 'needs-permission'
                          ? '1px solid rgba(245, 158, 11, 0.45)'
                          : status === 'missing'
                          ? '1px solid rgba(255, 69, 58, 0.4)'
                          : `1px solid ${theme.colors.border}`,
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '9px',
                        backgroundColor:
                          status === 'missing'
                            ? 'rgba(255, 69, 58, 0.14)'
                            : status === 'needs-permission'
                            ? 'rgba(245, 158, 11, 0.16)'
                            : withAlpha(theme.colors.primary, 0.14),
                        color:
                          status === 'missing'
                            ? '#ff453a'
                            : status === 'needs-permission'
                            ? '#f59e0b'
                            : theme.colors.primary,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Folder size={16} />
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.8125rem',
                            fontWeight: 700,
                            color: theme.colors.textPrimary,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {loc.name}
                        </span>
                        {status === 'missing' ? (
                          <span
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(255, 69, 58, 0.16)',
                              color: '#ff453a',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {t.folderMissingBadge || 'مسیر پیدا نشد'}
                          </span>
                        ) : status === 'needs-permission' ? (
                          <button
                            type="button"
                            onClick={() => void handleSyncLocation(loc)}
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 700,
                              padding: '1px 7px',
                              borderRadius: '999px',
                              border: 'none',
                              backgroundColor: 'rgba(245, 158, 11, 0.18)',
                              color: '#f59e0b',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {t.reauthorizeFolder || 'تایید دسترسی پوشه'}
                          </button>
                        ) : isDesktopLoc || isPersistentBrowserHandle ? (
                          <span
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(52, 199, 89, 0.16)',
                              color: '#34C759',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {t.liveSyncActiveBadge || 'پایش خودکار'}
                          </span>
                        ) : (
                          <span
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                              color: theme.colors.textSecondary,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {t.manualBrowserFolderBadge || 'اسکن دستی'}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: '0.72rem',
                          color: theme.colors.textSecondary,
                          marginTop: '2px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        title={isDesktopLoc ? loc.path : undefined}
                      >
                        {typeof loc.fileCount === 'number' ? `${loc.fileCount} ${t.tracksCount || 'آهنگ'}` : ''}
                        {syncTimeText
                          ? `${typeof loc.fileCount === 'number' ? ' · ' : ''}${t.lastCheckedLabel || 'آخرین بررسی'}: ${syncTimeText}`
                          : ''}
                        {isDesktopLoc && loc.path ? ` · ${loc.path}` : ''}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      {onSyncLinkedFolder && (
                        <button
                          type="button"
                          disabled={Boolean(syncingFolderId) || isScanning}
                          onClick={() => void handleSyncLocation(loc)}
                          title={t.reanalyzeFolder || 'به‌روزرسانی و آنالیز مجدد'}
                          aria-label={t.reanalyzeFolder || 'Rescan & Analyze'}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '8px',
                            border: `1px solid ${theme.colors.border}`,
                            backgroundColor: theme.colors.background,
                            color: status === 'needs-permission' ? '#f59e0b' : theme.colors.primary,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 0,
                            lineHeight: 0,
                            cursor: Boolean(syncingFolderId) || isScanning ? 'not-allowed' : 'pointer',
                            opacity: Boolean(syncingFolderId) || isScanning ? 0.6 : 1,
                          }}
                        >
                          <RefreshCw
                            size={13}
                            style={isSyncingThis ? { animation: 'spin 1s linear infinite' } : undefined}
                          />
                        </button>
                      )}
                      {isDesktopLoc && window.desktopRuntime?.openFolder && (
                        <button
                          type="button"
                          onClick={() => void window.desktopRuntime?.openFolder?.(loc.path)}
                          title={t.openFolderTooltip || 'باز کردن پوشه'}
                          aria-label={t.openFolderTooltip || 'Open Folder'}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '8px',
                            border: `1px solid ${theme.colors.border}`,
                            backgroundColor: theme.colors.background,
                            color: theme.colors.textSecondary,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 0,
                            lineHeight: 0,
                            cursor: 'pointer',
                          }}
                        >
                          <FolderOpen size={13} />
                        </button>
                      )}
                      {onUnlinkLinkedFolder && (
                        <button
                          type="button"
                          onClick={() => onUnlinkLinkedFolder(loc.path || loc.id)}
                          title={t.unlinkFolderBtn || 'قطع اتصال'}
                          aria-label={t.unlinkFolderBtn || 'Unlink'}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '8px',
                            border: `1px solid ${theme.colors.border}`,
                            backgroundColor: theme.colors.background,
                            color: '#ff453a',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 0,
                            lineHeight: 0,
                            cursor: 'pointer',
                          }}
                        >
                          <Unlink size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* لیست فولدرها */}
      {folders.length === 0 ? (
        <div
          style={{
            padding: '48px 24px',
            textAlign: 'center',
            color: theme.colors.textSecondary,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            border: `1px dashed ${theme.colors.border}`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <Folder size={40} style={{ opacity: 0.48, color: theme.colors.primary }} />
          <p style={{ margin: 0, fontSize: '0.9688rem', fontWeight: 700, color: theme.colors.textPrimary }}>
            {t.noFolders || 'هنوز پوشه‌ای ساخته یا وارد نشده است.'}
          </p>
          <p style={{ margin: 0, maxWidth: '480px', fontSize: '0.8438rem', lineHeight: 1.65 }}>
            {t.folderLocationEmptyHint ||
              'فقط کافی است محل پوشه موسیقی خود را مشخص کنید تا برنامه به‌صورت خودکار تمام آهنگ‌ها، کاورها، آلبوم‌ها و خواننده‌ها را آنالیز و دسته‌بندی کند.'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '6px' }}>
            <button
              type="button"
              onClick={handleTriggerImportFolder}
              disabled={isScanning}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '10px 18px',
                borderRadius: theme.radius.md,
                border: 'none',
                backgroundColor: theme.colors.primary,
                color: theme.colors.onPrimary || '#ffffff',
                cursor: isScanning ? 'not-allowed' : 'pointer',
                fontSize: '0.875rem',
                fontWeight: 700,
              }}
            >
              <FolderUp size={16} />
              <span>{t.addFolderLocation || 'انتخاب محل فولدر'}</span>
            </button>
            {isDesktopApp && defaultMusicFolder && !hasLinkedDefaultMusic && onLinkDefaultMusicFolder && (
              <button
                type="button"
                onClick={handleAddDefaultMusicFolder}
                disabled={isScanning}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '10px 16px',
                  borderRadius: theme.radius.md,
                  border: `1px solid ${theme.colors.border}`,
                  backgroundColor: theme.colors.background,
                  color: theme.colors.primary,
                  cursor: isScanning ? 'not-allowed' : 'pointer',
                  fontSize: '0.8438rem',
                  fontWeight: 600,
                }}
              >
                <Music size={15} />
                <span>{t.addSystemMusicLocation || 'افزودن پوشه Music سیستم'}</span>
              </button>
            )}
          </div>
        </div>
      ) : filteredFolders.length === 0 ? (
        <div
          style={{
            padding: '42px 24px',
            textAlign: 'center',
            color: theme.colors.textSecondary,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            border: `1px solid ${theme.colors.border}`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <Search size={32} style={{ opacity: 0.4 }} />
          <p style={{ margin: 0, fontSize: '0.9375rem', color: theme.colors.textPrimary, fontWeight: 600 }}>
            {t.noResults || 'نتیجه‌ای یافت نشد'}
          </p>
          <button
            type="button"
            onClick={() => setFolderQuery('')}
            style={{
              padding: '7px 14px',
              borderRadius: theme.radius.md,
              border: `1px solid ${theme.colors.border}`,
              backgroundColor: 'transparent',
              color: theme.colors.primary,
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            {t.clearSearch || 'پاک کردن جستجو'}
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, clamp(138px, 21vw, 192px)), 1fr))',
            gap: 'clamp(10px, 2vw, 16px)',
          }}
        >
          {filteredFolders.map((folder) => {
            const isHovered = hoveredId === folder.id;
            const isMenuOpen = activeMenuId === folder.id;
            const isActiveFolder = Boolean(currentSong && folder.songs.some((s) => s.id === currentSong.id));
            const covers = folder.songs.slice(0, 4);
            return (
              <div
                key={folder.id}
                style={{ position: 'relative', zIndex: isMenuOpen ? 50 : 1 }}
              >
                <div
                  onClick={() => setSelectedFolderId(folder.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openFolderMenu(folder, null, { x: e.clientX, y: e.clientY });
                  }}
                  onMouseEnter={() => setHoveredId(folder.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    backgroundColor: isHovered
                      ? (theme.colors.surfaceHover || theme.colors.surface)
                      : theme.colors.surface,
                    backdropFilter: 'blur(26px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(26px) saturate(180%)',
                    borderRadius: theme.radius.xl || '22px',
                    padding: 'clamp(10px, 2vw, 16px)',
                    cursor: 'pointer',
                    border: `1px solid ${
                      isActiveFolder
                        ? theme.colors.primary
                        : isHovered
                        ? (theme.colors.borderLight || theme.colors.primary + '88')
                        : theme.colors.border
                    }`,
                    boxShadow: isHovered
                      ? `0 16px 36px rgba(0, 0, 0, 0.32), 0 0 20px ${theme.colors.glow || theme.colors.primary}28`
                      : (theme.isDark ? '0 8px 24px rgba(0, 0, 0, 0.22)' : '0 4px 14px rgba(0, 0, 0, 0.05)'),
                    transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
                  }}
                >
                  <div
                    style={{
                      position: 'relative',
                      aspectRatio: '1 / 1',
                      borderRadius: theme.radius.md || '14px',
                      overflow: 'hidden',
                      backgroundColor: theme.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      display: covers.length > 0 ? 'grid' : 'flex',
                      gridTemplateColumns: '1fr 1fr',
                      gridTemplateRows: '1fr 1fr',
                      gap: '2px',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {covers.length === 0 ? (
                      <Folder size={44} color={theme.colors.primary} style={{ opacity: 0.7 }} />
                    ) : (
                      <>
                        {covers.map((s, idx) => (
                          <CoverImage
                            key={`${s.id}-${idx}`}
                            src={s.cover}
                            alt=""
                            iconSize={16}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        ))}
                        {Array.from({ length: 4 - covers.length }).map((_, idx) => (
                          <div
                            key={`e-${idx}`}
                            style={{ backgroundColor: theme.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }}
                          />
                        ))}
                      </>
                    )}

                    {isActiveFolder && (
                      <div
                        style={{
                          position: 'absolute',
                          bottom: '8px',
                          insetInlineStart: '8px',
                          width: '30px',
                          height: '30px',
                          borderRadius: '50%',
                          backgroundColor: 'rgba(0, 0, 0, 0.68)',
                          backdropFilter: 'blur(8px)',
                          WebkitBackdropFilter: 'blur(8px)',
                          border: '1px solid rgba(255, 255, 255, 0.22)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          pointerEvents: 'none',
                          boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
                          zIndex: 2,
                        }}
                      >
                        <MiniEqualizer active={isPlaying} color="#ffffff" size="sm" />
                      </div>
                    )}

                    {folder.songs.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlaySongFromList(folder.songs[0], folder.songs);
                        }}
                        title={t.playAll || 'پخش همه'}
                        style={{
                          position: 'absolute',
                          bottom: '8px',
                          insetInlineEnd: '8px',
                          width: '34px',
                          height: '34px',
                          borderRadius: '50%',
                          border: 'none',
                          backgroundColor: theme.colors.primary,
                          color: theme.colors.onPrimary || '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: 0,
                          lineHeight: 0,
                          cursor: 'pointer',
                          opacity: isHovered ? 1 : 0,
                          transform: isHovered ? 'scale(1)' : 'scale(0.85)',
                          transition: 'opacity 0.18s ease, transform 0.18s ease',
                          boxShadow: `0 4px 12px ${theme.colors.primary}66`,
                        }}
                      >
                        <Play
                          size={16}
                          fill={theme.colors.onPrimary || '#ffffff'}
                          style={{ marginLeft: '2px', display: 'block' }}
                        />
                      </button>
                    )}
                  </div>

                  {(() => {
                    const crumb = folder.isUncategorized
                      ? { displayName: folder.name, parentLabel: undefined }
                      : formatFolderBreadcrumb(folder.name);
                    return (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '10px' }} title={folder.name}>
                          <Folder size={15} color={theme.colors.primary} style={{ flexShrink: 0 }} />
                          <h3
                            style={{
                              margin: 0,
                              fontWeight: 700,
                              fontSize: '0.9375rem',
                              color: isActiveFolder ? theme.colors.primary : theme.colors.textPrimary,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {crumb.displayName}
                          </h3>
                        </div>
                        <p
                          style={{
                            color: theme.colors.textSecondary,
                            fontSize: '0.7813rem',
                            margin: '3px 0 0 0',
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {folder.songs.length} {t.tracksCount || 'آهنگ'}
                          {crumb.parentLabel ? ` · ${crumb.parentLabel}` : ''}
                        </p>
                      </>
                    );
                  })()}
                </div>

                  <div
                    ref={(el) => {
                      menuRefs.current[folder.id] = el;
                    }}
                    style={{ position: 'absolute', top: '12px', insetInlineEnd: '12px', zIndex: 10 }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isMenuOpen) {
                          setCtxMenu(null);
                        } else {
                          openFolderMenu(folder, e.currentTarget.getBoundingClientRect());
                        }
                      }}
                      aria-label={t.moreActions || 'Actions'}
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: '50%',
                        border: 'none',
                        backgroundColor: isMenuOpen ? theme.colors.surface : 'rgba(0,0,0,0.35)',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 0,
                        lineHeight: 0,
                        cursor: 'pointer',
                        opacity: isHovered || isMenuOpen ? 1 : 0.78,
                        transition: 'opacity 0.16s ease, background-color 0.16s ease',
                      }}
                    >
                      <MoreHorizontal size={17} />
                    </button>
                  </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {filteredFolders.map((folder) => {
            const isHovered = hoveredId === folder.id;
            const isMenuOpen = activeMenuId === folder.id;
            const isActiveFolder = Boolean(currentSong && folder.songs.some((s) => s.id === currentSong.id));
            return (
              <div
                key={folder.id}
                onClick={() => setSelectedFolderId(folder.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openFolderMenu(folder, null, { x: e.clientX, y: e.clientY });
                }}
                onMouseEnter={() => setHoveredId(folder.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '10px 14px',
                  backgroundColor: isHovered ? hoverBg : theme.colors.surface,
                  backdropFilter: 'blur(22px) saturate(170%)',
                  WebkitBackdropFilter: 'blur(22px) saturate(170%)',
                  border: `1px solid ${isActiveFolder ? theme.colors.primary : theme.colors.border}`,
                  borderRadius: '16px',
                  cursor: 'pointer',
                  position: 'relative',
                  zIndex: isMenuOpen ? 50 : 1,
                }}
              >
                <div
                  style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: '12px',
                    backgroundColor: theme.colors.primary + '1F',
                    color: theme.colors.primary,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {isActiveFolder ? (
                    <MiniEqualizer active={isPlaying} color={theme.colors.primary} size="sm" />
                  ) : (
                    <Folder size={22} />
                  )}
                </div>
                {(() => {
                  const crumb = folder.isUncategorized
                    ? { displayName: folder.name, parentLabel: undefined }
                    : formatFolderBreadcrumb(folder.name);
                  return (
                    <div style={{ flex: 1, minWidth: 0 }} title={folder.name}>
                      <div
                        style={{
                          fontSize: '0.9375rem',
                          fontWeight: 700,
                          color: isActiveFolder ? theme.colors.primary : theme.colors.textPrimary,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {crumb.displayName}
                      </div>
                      <div
                        style={{
                          fontSize: '0.7813rem',
                          color: theme.colors.textSecondary,
                          marginTop: '2px',
                          fontVariantNumeric: 'tabular-nums',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {folder.songs.length} {t.tracksCount || 'آهنگ'}
                        {crumb.parentLabel ? ` · ${crumb.parentLabel}` : ''}
                      </div>
                    </div>
                  );
                })()}
                <div
                  ref={(el) => {
                    if (viewMode === 'list') menuRefs.current[folder.id] = el;
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}
                >
                  {folder.songs.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlaySongFromList(folder.songs[0], folder.songs);
                      }}
                      title={t.playAll || 'پخش همه'}
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '50%',
                        border: 'none',
                        backgroundColor: theme.colors.primary,
                        color: theme.colors.onPrimary || '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 0,
                        lineHeight: 0,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      <Play
                        size={15}
                        fill={theme.colors.onPrimary || '#ffffff'}
                        style={{ marginLeft: '2px', display: 'block' }}
                      />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isMenuOpen) setCtxMenu(null);
                      else openFolderMenu(folder, e.currentTarget.getBoundingClientRect());
                    }}
                    aria-label={t.moreActions || 'Actions'}
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      border: 'none',
                      backgroundColor: isMenuOpen
                        ? withAlpha(theme.colors.primary, 0.16)
                        : 'transparent',
                      color: theme.colors.textSecondary,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 0,
                      lineHeight: 0,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <MoreHorizontal size={17} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* منوی شناور راست‌کلیک / سه‌نقطه پوشه‌ها */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {ctxMenu && (
              <motion.div
                key={`folder-ctx-${ctxMenu.folder.id}`}
                ref={portalMenuRef}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                style={{
                  position: 'fixed',
                  left: ctxMenu.position.left,
                  top: ctxMenu.position.top,
                  transformOrigin: `${ctxMenu.position.originY} ${ctxMenu.position.originX}`,
                  willChange: 'transform, opacity',
                  padding: '5px',
                  backgroundColor:
                    theme.colors.surfaceSolid || (theme.isDark ? '#18181c' : '#ffffff'),
                  borderRadius: theme.radius.md,
                  border: `1px solid ${theme.colors.border}`,
                  boxShadow: '0 16px 36px rgba(0, 0, 0, 0.42)',
                  zIndex: 99999,
                  minWidth: 192,
                  maxWidth: 'calc(100vw - 24px)',
                  direction: isRTL ? 'rtl' : 'ltr',
                  fontFamily: theme.fonts?.main,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFolderId(ctxMenu.folder.id);
                    setCtxMenu(null);
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = theme.isDark
                      ? 'rgba(255, 255, 255, 0.12)'
                      : 'rgba(0, 0, 0, 0.07)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'transparent';
                  }}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: theme.colors.textPrimary,
                    fontSize: '0.8438rem',
                    fontWeight: 500,
                    textAlign: 'start',
                  }}
                >
                  <FolderOpen size={15} /> <span>{t.open || (isRTL ? 'باز کردن' : 'Open')}</span>
                </button>
                {ctxMenu.folder.songs.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onPlaySongFromList(ctxMenu.folder.songs[0], ctxMenu.folder.songs);
                        setCtxMenu(null);
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = theme.isDark
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'rgba(0, 0, 0, 0.07)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: theme.colors.textPrimary,
                        fontSize: '0.8438rem',
                        fontWeight: 500,
                        textAlign: 'start',
                      }}
                    >
                      <Play size={15} /> <span>{t.playAll || 'پخش همه'}</span>
                    </button>
                    {onPlayNext && (
                      <button
                        type="button"
                        onClick={() => {
                          onPlayNext(ctxMenu.folder.songs);
                          setCtxMenu(null);
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = theme.isDark
                            ? 'rgba(255, 255, 255, 0.12)'
                            : 'rgba(0, 0, 0, 0.07)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = 'transparent';
                        }}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: '8px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          color: theme.colors.textPrimary,
                          fontSize: '0.8438rem',
                          fontWeight: 500,
                          textAlign: 'start',
                        }}
                      >
                        <SkipForward size={15} /> <span>{t.playNext || 'پخش بعدی'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        ctxMenu.folder.songs.forEach((s) => addToQueue(s));
                        setCtxMenu(null);
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = theme.isDark
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'rgba(0, 0, 0, 0.07)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: theme.colors.textPrimary,
                        fontSize: '0.8438rem',
                        fontWeight: 500,
                        textAlign: 'start',
                      }}
                    >
                      <ListPlus size={15} /> <span>{t.addToQueue || 'افزودن به صف'}</span>
                    </button>
                  </>
                )}
                {!ctxMenu.folder.isUncategorized && (
                  <>
                    <div
                      style={{
                        height: '1px',
                        backgroundColor: theme.colors.border,
                        margin: '4px 6px',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(ctxMenu.folder.name);
                        setRenameValue(ctxMenu.folder.name);
                        setCtxMenu(null);
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = withAlpha(
                          theme.colors.primary,
                          theme.isDark ? 0.16 : 0.1
                        );
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: theme.colors.textPrimary,
                        fontSize: '0.8438rem',
                        fontWeight: 500,
                        textAlign: 'start',
                      }}
                    >
                      <Edit2 size={15} /> <span>{t.renameFolder || 'تغییر نام'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openAddSongsModal(ctxMenu.folder.name)}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = theme.isDark
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'rgba(0, 0, 0, 0.07)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: theme.colors.textPrimary,
                        fontSize: '0.8438rem',
                        fontWeight: 500,
                        textAlign: 'start',
                      }}
                    >
                      <Plus size={15} /> <span>{t.addSong || 'افزودن آهنگ'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(ctxMenu.folder.name);
                        setCtxMenu(null);
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = 'rgba(255, 69, 58, 0.15)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: theme.colors.danger,
                        fontSize: '0.8438rem',
                        fontWeight: 500,
                        textAlign: 'start',
                      }}
                    >
                      <Trash2 size={15} /> <span>{t.deleteFolder || 'حذف فولدر'}</span>
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* مودال ساخت فولدر */}
      <FolderModal open={createOpen} onClose={() => setCreateOpen(false)} theme={theme}>
        <h2 style={{ margin: '0 0 16px 0', fontSize: '1.1875rem', color: theme.colors.textPrimary }}>
          {t.createFolder || 'ساخت فولدر'}
        </h2>
        <input
          type="text"
          value={createName}
          onChange={(e) => setCreateName(e.target.value)}
          placeholder={t.folderName || 'نام فولدر...'}
          autoFocus
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '12px 16px',
            borderRadius: theme.radius.md || '10px',
            border: `1.5px solid ${theme.colors.border}`,
            backgroundColor: theme.colors.surface,
            color: theme.colors.textPrimary,
            marginBottom: 20,
            fontSize: '0.9375rem',
            outline: 'none',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.border,
              color: theme.colors.textPrimary,
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={!createName.trim()}
            onClick={handleCreateSubmit}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.primary,
              color: '#fff',
              cursor: createName.trim() ? 'pointer' : 'not-allowed',
              opacity: createName.trim() ? 1 : 0.5,
              fontWeight: 600,
            }}
          >
            {t.create}
          </button>
        </div>
      </FolderModal>

      {/* مودال تغییر نام فولدر */}
      <FolderModal open={renameTarget !== null} onClose={() => setRenameTarget(null)} theme={theme}>
        <h2 style={{ margin: '0 0 16px 0', fontSize: '1.1875rem', color: theme.colors.textPrimary }}>
          {t.renameFolder || 'تغییر نام فولدر'}
        </h2>
        <input
          type="text"
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          autoFocus
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '12px 16px',
            borderRadius: theme.radius.md || '10px',
            border: `1.5px solid ${theme.colors.border}`,
            backgroundColor: theme.colors.surface,
            color: theme.colors.textPrimary,
            marginBottom: 20,
            fontSize: '0.9375rem',
            outline: 'none',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={() => setRenameTarget(null)}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.border,
              color: theme.colors.textPrimary,
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={!renameValue.trim()}
            onClick={handleRenameSubmit}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.primary,
              color: '#fff',
              cursor: renameValue.trim() ? 'pointer' : 'not-allowed',
              opacity: renameValue.trim() ? 1 : 0.5,
              fontWeight: 600,
            }}
          >
            {t.save}
          </button>
        </div>
      </FolderModal>

      {/* مودال حذف فولدر */}
      <FolderModal open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} theme={theme}>
        <h2 style={{ margin: '0 0 12px 0', fontSize: '1.1875rem', color: theme.colors.textPrimary }}>
          {t.deleteFolder || 'حذف فولدر'}
        </h2>
        <p style={{ margin: '0 0 20px 0', color: theme.colors.textSecondary, fontSize: '0.875rem' }}>
          {t.deleteFolderConfirm || 'آیا از حذف این فولدر مطمئن هستید؟ (آهنگ‌ها در کتابخانه باقی می‌مانند)'}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={() => setDeleteTarget(null)}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.border,
              color: theme.colors.textPrimary,
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={handleDeleteConfirm}
            style={{
              padding: '10px 18px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.danger || '#ef4444',
              color: '#fff',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            {t.deleteFolder || 'حذف فولدر'}
          </button>
        </div>
      </FolderModal>

      {/* مودال افزودن آهنگ از لیست اصلی به یک فولدر */}
      <FolderModal open={addSongsFolder !== null} onClose={() => setAddSongsFolder(null)} theme={theme} width={500}>
        <h2 style={{ margin: '0 0 14px 0', fontSize: '1.1875rem', color: theme.colors.textPrimary }}>
          {t.addSongsToFolder || 'افزودن آهنگ به فولدر'}
        </h2>
        <input
          type="text"
          value={modalQuery}
          onChange={(e) => setModalQuery(e.target.value)}
          placeholder={t.search}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '10px 14px',
            borderRadius: theme.radius.md,
            border: `1.5px solid ${theme.colors.border}`,
            backgroundColor: theme.colors.surface,
            color: theme.colors.textPrimary,
            marginBottom: 14,
            fontSize: '0.875rem',
            outline: 'none',
          }}
        />
        <div style={{ maxHeight: '48vh', overflowY: 'auto', marginBottom: 16 }}>
          {filteredModalSongs.map((song) => {
            const already = song.folder?.trim() === addSongsFolder;
            const isSelected = selectedSongIds.includes(song.id);
            return (
              <div
                key={song.id}
                onClick={() =>
                  !already &&
                  setSelectedSongIds((prev) =>
                    prev.includes(song.id) ? prev.filter((id) => id !== song.id) : [...prev, song.id]
                  )
                }
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: 8,
                  borderRadius: theme.radius.sm,
                  cursor: already ? 'not-allowed' : 'pointer',
                  opacity: already ? 0.45 : 1,
                  backgroundColor: isSelected ? theme.colors.surface : 'transparent',
                }}
              >
                <div
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 4,
                    border: isSelected ? `2px solid ${theme.colors.primary}` : `2px solid ${theme.colors.textSecondary}`,
                    backgroundColor: isSelected ? theme.colors.primary : 'transparent',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {isSelected && <Check size={14} color="#fff" />}
                </div>
                <CoverImage
                  src={song.cover}
                  alt=""
                  iconSize={15}
                  style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '0.875rem', color: theme.colors.textPrimary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {song.name}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: theme.colors.textSecondary }}>{song.artist}</div>
                </div>
                {already && (
                  <span style={{ fontSize: '0.75rem', color: theme.colors.textSecondary }}>
                    {t.alreadyAdded || 'قبلاً اضافه شده'}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={() => setAddSongsFolder(null)}
            style={{
              padding: '9px 16px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.border,
              color: theme.colors.textPrimary,
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={selectedSongIds.length === 0}
            onClick={handleConfirmAddSongs}
            style={{
              padding: '9px 16px',
              borderRadius: theme.radius.sm,
              border: 'none',
              backgroundColor: theme.colors.primary,
              color: '#fff',
              cursor: selectedSongIds.length === 0 ? 'not-allowed' : 'pointer',
              opacity: selectedSongIds.length === 0 ? 0.5 : 1,
              fontWeight: 600,
            }}
          >
            {t.add} ({selectedSongIds.length})
          </button>
        </div>
      </FolderModal>
    </div>
  );
};
