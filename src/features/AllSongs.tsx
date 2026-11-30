import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MoreHorizontal,
  SkipForward,
  Trash2,
  CheckSquare,
  ArrowUpDown,
  Play,
  Info,
  FolderPlus,
  Check,
  Heart,
  ArrowLeft,
  ArrowRight,
  X,
  Plus,
} from 'lucide-react';
import type { Song, Playlist } from '../types';
import { EditSongModal } from '../components/EditSongModal';
import { SongInfoModal } from '../components/SongInfoModal';
import { CoverImage } from '../components/CoverImage';
import { MiniEqualizer } from '../components/MiniEqualizer';
import { ConfirmDialog } from '../components/SettingsPrimitives';
import { mixHex, withAlpha } from '../utils/color';
import {
  clampContextMenuPosition,
  computeAnchorMenuPosition,
  type ContextMenuPosition,
} from '../utils/contextMenu';

// ================= اینترفیس پراپ‌ها =================

interface AllSongsProps {
  songs: Song[];
  playlists: Playlist[];
  currentSong: Song | null;
  isPlaying?: boolean;
  onPlaySongFromList: (song: Song, list: Song[]) => void;
  onCreatePlaylist?: (name: string, selectedSongs: Song[]) => void;
  addToQueue?: (song: Song) => void;
  onPlayNext?: (songs: Song | Song[]) => void;
  onDeleteSong: (id: string) => void;
  onUpdateSong: (updatedSong: Song) => void;
  onAddSongToPlaylist: (playlistId: string, song: Song) => void;
  onAddSongsToPlaylist?: (playlistId: string, selectedSongs: Song[]) => void;
  onToggleFavorite?: (id: string) => void;
  t: any;
  searchTerm?: string;
  theme: any;
  title?: string;
  onBack?: () => void;
  backLabel?: string;
  emptyMessage?: string;
  glassCardCovers?: boolean;
  headerActions?: React.ReactNode;
  onBulkDeleteSongs?: (ids: string[]) => void;
  deleteActionLabel?: string;
  confirmBeforeDelete?: boolean;
  defaultSortBy?: 'default' | 'date' | 'name' | 'artist';
}

// ================= کامپوننت اصلی =================

export const AllSongs = ({
  songs,
  playlists,
  currentSong,
  isPlaying = false,
  onPlaySongFromList,
  onCreatePlaylist,
  addToQueue,
  onPlayNext,
  onDeleteSong,
  onUpdateSong,
  onAddSongToPlaylist,
  onAddSongsToPlaylist,
  onToggleFavorite,
  t,
  searchTerm = '',
  theme,
  title,
  onBack,
  backLabel,
  emptyMessage,
  glassCardCovers = true,
  headerActions,
  onBulkDeleteSongs,
  deleteActionLabel,
  confirmBeforeDelete = true,
  defaultSortBy = 'date',
}: AllSongsProps) => {
  // استیت‌های انتخاب
  const [selectedSongs, setSelectedSongs] = useState<string[]>([]);
  const [isSelectMode, setIsSelectMode] = useState(false);

  // استیت‌های منوها
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<ContextMenuPosition>({
    top: 16,
    left: 16,
    originY: 'top',
    originX: 'right',
  });
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'default' | 'date' | 'name' | 'artist'>(
    defaultSortBy
  );

  useEffect(() => {
    setSortBy(defaultSortBy);
  }, [defaultSortBy]);

  // استیت‌های UI
  const [hoveredSongId, setHoveredSongId] = useState<string | null>(
    null
  );
  const [hoveredMenuId, setHoveredMenuId] = useState<string | null>(
    null
  );
  const [hoveredDropdownItem, setHoveredDropdownItem] = useState<string | null>(null);

  // استیت‌های مودال
  const [editingSong, setEditingSong] = useState<Song | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [infoSong, setInfoSong] = useState<Song | null>(null);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [playlistTargetSongIds, setPlaylistTargetSongIds] = useState<string[]>([]);
  const [targetPlaylistId, setTargetPlaylistId] = useState<
    string | null
  >(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);

  // استیت ریسپانسیو موبایل و منوی سه‌نقطه عملیات گروهی
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [isBulkMenuOpen, setIsBulkMenuOpen] = useState(false);

  useEffect(() => {
    setHoveredDropdownItem(null);
  }, [activeMenuId, isSortMenuOpen, isBulkMenuOpen]);

  // رفرنس‌ها
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const bulkMenuRef = useRef<HTMLDivElement>(null);
  const lastAnchorSongIdRef = useRef<string | null>(null);
  const songMenuRefs = useRef<{
    [key: string]: HTMLDivElement | null;
  }>({});
  const activeSongDropdownRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  // ================= افکت‌ها =================

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!isSelectMode || selectedSongs.length === 0) {
      setIsBulkMenuOpen(false);
    }
  }, [isSelectMode, selectedSongs.length]);

  const validSongIds = useMemo(() => new Set(songs.map((s) => s.id)), [songs]);
  useEffect(() => {
    setSelectedSongs((prev) => {
      const pruned = prev.filter((id) => validSongIds.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [validSongIds]);

  /** بستن منوها هنگام کلیک در بیرون */
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        isSortMenuOpen &&
        sortMenuRef.current &&
        !sortMenuRef.current.contains(event.target as Node)
      ) {
        setIsSortMenuOpen(false);
      }
      if (
        isBulkMenuOpen &&
        bulkMenuRef.current &&
        !bulkMenuRef.current.contains(event.target as Node)
      ) {
        setIsBulkMenuOpen(false);
      }
      if (activeMenuId) {
        const menuRef = songMenuRefs.current[activeMenuId];
        const clickedTrigger = menuRef?.contains(event.target as Node);
        const clickedDropdown = activeSongDropdownRef.current?.contains(event.target as Node);
        if (!clickedTrigger && !clickedDropdown) {
          setActiveMenuId(null);
        }
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsBulkMenuOpen(false);
        setIsSortMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [activeMenuId, isSortMenuOpen, isBulkMenuOpen]);

  /** بستن منوی سه‌نقطه هنگام اسکرول، تغییر اندازه یا فشردن Escape */
  useEffect(() => {
    if (!activeMenuId) return;
    const handleClose = (e: Event) => {
      if (
        e.type === 'scroll' &&
        activeSongDropdownRef.current &&
        e.target instanceof Node &&
        activeSongDropdownRef.current.contains(e.target)
      ) {
        return;
      }
      setActiveMenuId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveMenuId(null);
    };
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeMenuId]);

  // ================= توابع کمکی =================

  /** تبدیل ثانیه به فرمت دقیقه:ثانیه */
  const formatTime = (time: number) => {
    if (isNaN(time)) return "0:00";
    const mins = Math.floor(time / 60);
    const secs = Math.floor(time % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  // ================= منطق داده‌ها =================

  /** فیلتر و مرتب‌سازی آهنگ‌ها (مموایز شده برای جلوگیری از پردازش مجدد هنگام هاور ماوس) */
  const filteredAndSortedSongs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = q
      ? songs.filter(
          (song) =>
            song.name.toLowerCase().includes(q) ||
            song.artist.toLowerCase().includes(q)
        )
      : [...songs];

    if (sortBy === 'default') {
      return list;
    }

    return list.sort((a, b) => {
      if (sortBy === 'date') return (b.addedAt || 0) - (a.addedAt || 0);
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist);
      return 0;
    });
  }, [songs, searchTerm, sortBy]);

  const selectedSongsSet = useMemo(() => new Set(selectedSongs), [selectedSongs]);

  // مجازی‌سازی هوشمند لیست آهنگ‌ها برای پشتیبانی روان از هزاران آهنگ بدون سنگین شدن DOM
  const listWrapperRef = useRef<HTMLDivElement>(null);
  const VIRTUAL_THRESHOLD = 80;
  const VIRTUAL_OVERSCAN = 8;
  const listDensity = theme.display?.listDensity || 'comfortable';
  const rowHeight = listDensity === 'compact' ? 60 : listDensity === 'spacious' ? 76 : 66;
  const rowGap = listDensity === 'compact' ? 5 : listDensity === 'spacious' ? 13 : 8;
  const rowStride = rowHeight + rowGap;
  const isVirtualized = filteredAndSortedSongs.length > VIRTUAL_THRESHOLD;
  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 30,
  });

  useEffect(() => {
    if (!isVirtualized) return;
    const listEl = listWrapperRef.current;
    if (!listEl || typeof window === 'undefined') return;

    const scrollTargets: HTMLElement[] = [];
    let cursor: HTMLElement | null = listEl.parentElement;
    while (cursor) {
      const style = window.getComputedStyle(cursor);
      const oy = style.overflowY;
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
        scrollTargets.push(cursor);
      }
      cursor = cursor.parentElement;
    }

    const totalCount = filteredAndSortedSongs.length;
    let rafId = 0;

    const updateRange = () => {
      rafId = 0;
      const currentListEl = listWrapperRef.current;
      if (!currentListEl) return;

      const listRect = currentListEl.getBoundingClientRect();
      const activeClipEl = scrollTargets.find(
        (el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2
      );
      const clipTop = activeClipEl ? activeClipEl.getBoundingClientRect().top : 0;
      const clipBottom = activeClipEl
        ? activeClipEl.getBoundingClientRect().bottom
        : window.innerHeight;

      const viewTopInList = Math.max(0, clipTop - listRect.top);
      const viewBottomInList = Math.max(viewTopInList, clipBottom - listRect.top);

      const rawStart = Math.floor(viewTopInList / rowStride) - VIRTUAL_OVERSCAN;
      const rawEnd = Math.ceil(viewBottomInList / rowStride) + VIRTUAL_OVERSCAN;
      const nextStart = Math.max(0, rawStart);
      const nextEnd = Math.min(totalCount - 1, Math.max(nextStart, rawEnd));

      setVisibleRange((prev) =>
        prev.start === nextStart && prev.end === nextEnd ? prev : { start: nextStart, end: nextEnd }
      );
    };

    const scheduleUpdate = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateRange);
      }
    };

    updateRange();
    scrollTargets.forEach((el) => el.addEventListener('scroll', scheduleUpdate, { passive: true }));
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleUpdate)
        : null;
    if (resizeObserver) {
      resizeObserver.observe(listEl);
      scrollTargets.forEach((el) => resizeObserver.observe(el));
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scrollTargets.forEach((el) => el.removeEventListener('scroll', scheduleUpdate));
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      resizeObserver?.disconnect();
    };
  }, [isVirtualized, filteredAndSortedSongs.length, rowStride]);

  // ================= توابع کنترلی =================

  /** انتخاب تکی، بازه‌ای (Shift+Click) یا سریع (Ctrl/Cmd+Click) آهنگ */
  const selectSongWithModifiers = (
    id: string,
    opts?: { shiftKey?: boolean; ctrlOrMeta?: boolean }
  ) => {
    if (opts?.shiftKey && lastAnchorSongIdRef.current) {
      const anchorIdx = filteredAndSortedSongs.findIndex((s) => s.id === lastAnchorSongIdRef.current);
      const targetIdx = filteredAndSortedSongs.findIndex((s) => s.id === id);
      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        const rangeIds = filteredAndSortedSongs.slice(start, end + 1).map((s) => s.id);
        setIsSelectMode(true);
        setSelectedSongs((prev) => Array.from(new Set([...prev, ...rangeIds])));
        lastAnchorSongIdRef.current = id;
        return;
      }
    }

    if (!isSelectMode && (opts?.ctrlOrMeta || opts?.shiftKey)) {
      setIsSelectMode(true);
      setIsSortMenuOpen(false);
      setActiveMenuId(null);
      setSelectedSongs([id]);
      lastAnchorSongIdRef.current = id;
      return;
    }

    if (!isSelectMode) return;
    lastAnchorSongIdRef.current = id;
    setSelectedSongs((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  /** انتخاب یا لغو انتخاب یک آهنگ */
  const toggleSelect = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    selectSongWithModifiers(id, {
      shiftKey: e.shiftKey,
      ctrlOrMeta: e.ctrlKey || e.metaKey,
    });
  };

  /** انتخاب همه یا لغو انتخاب همه */
  const handleSelectAll = () => {
    if (
      selectedSongs.length === filteredAndSortedSongs.length &&
      filteredAndSortedSongs.length > 0
    ) {
      exitSelectMode();
    } else {
      setSelectedSongs(filteredAndSortedSongs.map((s) => s.id));
      setIsSelectMode(true);
    }
  };

  /** ورود به حالت انتخاب از نوار بالا یا خروج از آن */
  const handleToggleSelectMode = () => {
    if (isSelectMode) {
      exitSelectMode();
    } else {
      setIsSelectMode(true);
      setSelectedSongs([]);
      lastAnchorSongIdRef.current = null;
      setIsSortMenuOpen(false);
      setActiveMenuId(null);
    }
  };

  /** خروج از حالت انتخاب */
  const exitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedSongs([]);
    lastAnchorSongIdRef.current = null;
  };

  /** پخش آهنگ‌های انتخاب‌شده */
  const handlePlaySelected = () => {
    const selectedSet = new Set(selectedSongs);
    const toPlay = filteredAndSortedSongs.filter((s) => selectedSet.has(s.id));
    if (toPlay.length === 0) return;
    onPlaySongFromList(toPlay[0], toPlay);
    exitSelectMode();
  };

  const executeDeleteIds = (ids: string[]) => {
    if (ids.length === 0) return;
    if (ids.length === 1 && !onBulkDeleteSongs) {
      onDeleteSong(ids[0]);
    } else if (onBulkDeleteSongs) {
      onBulkDeleteSongs(ids);
    } else {
      ids.forEach((id) => onDeleteSong(id));
    }
    setActiveMenuId(null);
    if (isSelectMode) exitSelectMode();
  };

  /** حذف یک آهنگ با دیالوگ تأییدیه */
  const handleDelete = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirmBeforeDelete) {
      executeDeleteIds([id]);
      return;
    }
    setActiveMenuId(null);
    setPendingDeleteIds([id]);
  };

  /** حذف گروهی آهنگ‌های انتخاب شده با دیالوگ تأییدیه */
  const handleBulkDelete = () => {
    if (selectedSongs.length === 0) return;
    if (!confirmBeforeDelete) {
      executeDeleteIds(selectedSongs);
      return;
    }
    setPendingDeleteIds([...selectedSongs]);
  };

  /** میانبرهای کیبورد لیست: Ctrl+A انتخاب همه، Delete/Backspace حذف انتخاب‌شده‌ها، Escape خروج */
  useEffect(() => {
    if (filteredAndSortedSongs.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditModalOpen || isInfoModalOpen || isPlaylistModalOpen || pendingDeleteIds !== null) {
        return;
      }
      if (document.querySelector('[role="dialog"], [data-modal-open="true"], [data-queue-drawer="true"]')) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA' && !e.altKey) {
        e.preventDefault();
        setIsSelectMode(true);
        setSelectedSongs(filteredAndSortedSongs.map((s) => s.id));
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && isSelectMode && selectedSongs.length > 0) {
        e.preventDefault();
        handleBulkDelete();
        return;
      }
      if (e.key === 'Escape' && isSelectMode) {
        exitSelectMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  /** پخش بعدی گروهی آهنگ‌های انتخاب شده */
  const handleBulkPlayNext = () => {
    const selectedSet = new Set(selectedSongs);
    const toQueue = filteredAndSortedSongs.filter((s) => selectedSet.has(s.id));
    if (toQueue.length === 0) return;
    if (onPlayNext) {
      onPlayNext(toQueue);
    } else if (addToQueue) {
      toQueue.forEach((s) => addToQueue(s));
    }
    exitSelectMode();
  };

  /** باز کردن مودال انتخاب پلی‌لیست */
  const handleOpenPlaylistModal = (songId?: string) => {
    const ids = songId ? [songId] : selectedSongs;
    if (ids.length === 0) return;
    setPlaylistTargetSongIds(ids);
    setTargetPlaylistId(null);
    setNewPlaylistName('');
    setIsPlaylistModalOpen(true);
    setActiveMenuId(null);
  };

  /** بستن مودال انتخاب پلی‌لیست */
  const closePlaylistModal = () => {
    setIsPlaylistModalOpen(false);
    setTargetPlaylistId(null);
    setNewPlaylistName('');
    setPlaylistTargetSongIds([]);
  };

  /** تایید نهایی افزودن به پلی‌لیست */
  const handleConfirmAddToPlaylist = () => {
    const targetIds = playlistTargetSongIds.length > 0 ? playlistTargetSongIds : selectedSongs;
    const idSet = new Set(targetIds);
    const orderedMatches = filteredAndSortedSongs.filter((s) => idSet.has(s.id));
    const orderedIds = new Set(orderedMatches.map((s) => s.id));
    const remainder = songs.filter((s) => idSet.has(s.id) && !orderedIds.has(s.id));
    const toAdd = [...orderedMatches, ...remainder];
    if (toAdd.length === 0) return;

    const trimmedNewName = newPlaylistName.trim();
    if (trimmedNewName && onCreatePlaylist) {
      onCreatePlaylist(trimmedNewName, toAdd);
    } else if (targetPlaylistId) {
      if (onAddSongsToPlaylist) {
        onAddSongsToPlaylist(targetPlaylistId, toAdd);
      } else {
        toAdd.forEach((s) => onAddSongToPlaylist(targetPlaylistId, s));
      }
    } else {
      return;
    }

    closePlaylistModal();
    if (isSelectMode) exitSelectMode();
  };

  /** محاسبه موقعیت منوی سه‌نقطه یا راست‌کلیک در ویوپورت */
  const computeSongMenuPosition = (
    triggerRect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> | null,
    pointer?: { x: number; y: number }
  ): ContextMenuPosition => {
    const isRtl = t.deleteSong === 'حذف آهنگ';
    const menuWidth = 205;
    const menuHeight = onToggleFavorite ? 268 : 228;
    if (pointer) {
      return clampContextMenuPosition({
        clientX: pointer.x,
        clientY: pointer.y,
        menuWidth,
        menuHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        bottomReserve: 112,
        isRTL: isRtl,
      });
    }
    return computeAnchorMenuPosition({
      rect: triggerRect!,
      menuWidth,
      menuHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      isRTL: isRtl,
      bottomReserve: 112,
    });
  };

  const handleOpenMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    songId: string
  ) => {
    e.stopPropagation();
    if (activeMenuId === songId) {
      setActiveMenuId(null);
      return;
    }
    setMenuPosition(computeSongMenuPosition(e.currentTarget.getBoundingClientRect()));
    setActiveMenuId(songId);
  };

  const handleSongContextMenu = (
    e: React.MouseEvent<HTMLDivElement>,
    songId: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuPosition(computeSongMenuPosition(null, { x: e.clientX, y: e.clientY }));
    setActiveMenuId(songId);
  };

  const activeMenuSong = useMemo(
    () =>
      activeMenuId
        ? filteredAndSortedSongs.find((s) => s.id === activeMenuId) ?? null
        : null,
    [activeMenuId, filteredAndSortedSongs]
  );

  const renderSelectToggleButton = () =>
    songs.length > 0 ? (
      <button
        type="button"
        onClick={handleToggleSelectMode}
        style={{
          ...styles.actionBtn(theme, isSelectMode),
          padding: isMobile ? '0 10px' : '0 12px',
          fontSize: isMobile ? '0.75rem' : '0.8125rem',
        }}
      >
        {isSelectMode ? <X size={14} /> : <CheckSquare size={14} />}
        <span>{isSelectMode ? t.cancel || 'لغو' : t.select || 'انتخاب'}</span>
      </button>
    ) : null;

  const renderSortDropdownControl = () =>
    songs.length > 0 && !(isMobile && isSelectMode) ? (
      <div style={{ position: 'relative' }} ref={sortMenuRef}>
        <button
          type="button"
          onClick={() => setIsSortMenuOpen(!isSortMenuOpen)}
          style={{
            ...styles.actionBtn(theme, isSortMenuOpen),
            padding: isMobile ? '0 10px' : '0 12px',
            fontSize: isMobile ? '0.75rem' : '0.8125rem',
          }}
        >
          <ArrowUpDown size={14} /> <span>{t.sortBy}</span>
        </button>
        {isSortMenuOpen && (
          <div style={styles.dropdown(theme, '165px')}>
            {(defaultSortBy === 'default'
              ? (['default', 'date', 'name', 'artist'] as const)
              : (['date', 'name', 'artist'] as const)
            ).map((type) => {
              const isActive = sortBy === type;
              const itemKey = `sort-${type}`;
              return (
                <button
                  type="button"
                  key={type}
                  onClick={() => {
                    setSortBy(type);
                    setIsSortMenuOpen(false);
                  }}
                  style={menuItemStyle(theme, isActive, hoveredDropdownItem === itemKey)}
                  onMouseEnter={() => setHoveredDropdownItem(itemKey)}
                  onMouseLeave={() => setHoveredDropdownItem(null)}
                >
                  {type === 'default'
                    ? t.sortDefault || 'ترتیب پیش‌فرض'
                    : type === 'date'
                    ? t.sortDate
                    : type === 'name'
                    ? t.sortName
                    : t.sortArtist}
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : null;

  // ================= رندر =================
  return (
    <div ref={pageRef} style={styles.container}>
      <div style={{ maxWidth: '1400px', margin: '0 auto', width: '100%' }}>
      {/* هدر دسته‌بندی (پلی‌لیست، پوشه، خواننده، آلبوم و...) با چیدمان یکدست تک‌ردیفه */}
      {title && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: isSelectMode ? '12px' : '18px',
            flexWrap: 'wrap',
            position: 'relative',
            zIndex: 25,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: withAlpha(theme.colors.primary, theme.isDark ? 0.12 : 0.08),
                  border: `1px solid ${withAlpha(theme.colors.primary, 0.22)}`,
                  borderRadius: theme.radius.md || '10px',
                  height: '32px',
                  padding: '0 10px',
                  color: theme.colors.primary,
                  cursor: 'pointer',
                  fontSize: '0.8438rem',
                  fontWeight: 600,
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                  transition: 'background-color 0.16s ease, border-color 0.16s ease',
                }}
              >
                {t.close !== 'Close' ? <ArrowRight size={16} /> : <ArrowLeft size={16} />}
                <span>{backLabel || t.back}</span>
              </button>
            )}
            <h1
              style={{
                fontSize: 'clamp(1.2rem, 2.3vw, 1.55rem)',
                fontWeight: 800,
                color: theme.colors.textPrimary,
                margin: 0,
                lineHeight: 1.25,
              }}
            >
              {title}
            </h1>
            <span
              style={{
                fontSize: '0.75rem',
                color: theme.colors.textSecondary,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                padding: '3px 9px',
                borderRadius: '999px',
                backgroundColor: withAlpha(theme.colors.textPrimary, theme.isDark ? 0.08 : 0.05),
                border: `1px solid ${theme.colors.border}`,
                whiteSpace: 'nowrap',
              }}
            >
              {filteredAndSortedSongs.length} {t.tracksCount || 'آهنگ'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            {!isSelectMode && headerActions}
            {!isSelectMode && renderSelectToggleButton()}
            {!isSelectMode && renderSortDropdownControl()}
            {filteredAndSortedSongs.length > 0 && !isSelectMode && (
              <button
                type="button"
                onClick={() =>
                  onPlaySongFromList(
                    filteredAndSortedSongs[0],
                    filteredAndSortedSongs
                  )
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  height: '34px',
                  padding: '0 14px',
                  borderRadius: theme.radius.md || '10px',
                  border: '1px solid transparent',
                  backgroundColor: theme.colors.primary,
                  color: theme.colors.onPrimary || '#fff',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.8125rem',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                  transition: 'opacity 0.2s',
                }}
              >
                <Play
                  size={14}
                  fill="currentColor"
                  style={{ marginLeft: '1px', display: 'block' }}
                />
                <span>{t.playAll || 'پخش همه'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* نوار ابزار جداگانه؛ در حالت انتخاب چندتایی به‌صورت Sticky بالای صفحه می‌ماند تا در اسکرول طولانی هم در دسترس باشد */}
      {(!title || isSelectMode) && (
      <div
        style={
          isSelectMode
            ? {
                ...styles.headerActions,
                position: 'sticky',
                top: 'clamp(8px, 1.4vw, 14px)',
                zIndex: 60,
                padding: isMobile ? '8px 10px' : '10px 14px',
                borderRadius: theme.radius?.lg || '16px',
                backgroundColor: withAlpha(
                  theme.colors.surfaceSolid || (theme.isDark ? '#18181c' : '#ffffff'),
                  theme.isDark ? 0.86 : 0.92
                ),
                backdropFilter: 'blur(22px) saturate(180%)',
                WebkitBackdropFilter: 'blur(22px) saturate(180%)',
                border: `1px solid ${withAlpha(theme.colors.primary, 0.3)}`,
                boxShadow: theme.isDark
                  ? '0 10px 28px rgba(0, 0, 0, 0.45)'
                  : '0 8px 24px rgba(15, 23, 42, 0.12)',
              }
            : styles.headerActions
        }
      >
        <div
          style={{
            marginInlineEnd: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: isMobile ? 'nowrap' : 'wrap',
            minWidth: 0,
          }}
        >
          {isSelectMode && (
            <>
              <button
                type="button"
                onClick={handleSelectAll}
                style={{
                  ...styles.actionBtn(theme, selectedSongs.length === filteredAndSortedSongs.length && filteredAndSortedSongs.length > 0),
                  padding: isMobile ? '5px 9px' : '5px 10px',
                  fontSize: isMobile ? '0.75rem' : '0.8125rem',
                }}
              >
                {selectedSongs.length === filteredAndSortedSongs.length &&
                filteredAndSortedSongs.length > 0
                  ? t.deselectAll || 'لغو انتخاب همه'
                  : t.selectAll || 'انتخاب همه'}
              </button>
              {selectedSongs.length > 0 && (
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: theme.colors.textSecondary,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {selectedSongs.length}{!isMobile ? ` ${t.selected || 'انتخاب شده'}` : ''}
                </span>
              )}
            </>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            flexWrap: isMobile ? 'nowrap' : 'wrap',
            justifyContent: 'flex-end',
            flexShrink: 0,
          }}
        >
          {isSelectMode && selectedSongs.length > 0 && !isMobile && (
            <>
              <button
                type="button"
                onClick={handlePlaySelected}
                style={styles.actionBtn(theme, true)}
              >
                <Play size={14} fill="currentColor" />
                <span>{t.play || 'پخش'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleOpenPlaylistModal()}
                style={styles.actionBtn(theme, false)}
              >
                <FolderPlus size={15} />
                <span>{t.addToPlaylist || 'افزودن به لیست'}</span>
              </button>

              <button
                type="button"
                onClick={handleBulkPlayNext}
                style={styles.actionBtn(theme, false)}
              >
                <SkipForward size={15} />
                <span>{t.playNext || 'پخش بعدی'}</span>
              </button>

              <button
                type="button"
                onClick={handleBulkDelete}
                style={{
                  ...styles.actionBtn(theme, false),
                  color: theme.colors.danger || '#ff453a',
                  borderColor: withAlpha(theme.colors.danger || '#ff453a', 0.35),
                  backgroundColor: withAlpha(theme.colors.danger || '#ff453a', 0.1),
                }}
              >
                <Trash2 size={15} />
                <span>{deleteActionLabel || t.deleteSong}</span>
              </button>
            </>
          )}

          {isSelectMode && selectedSongs.length > 0 && isMobile && (
            <>
              <button
                type="button"
                onClick={() => handleOpenPlaylistModal()}
                title={t.addToPlaylist || 'افزودن به لیست'}
                style={{
                  ...styles.actionBtn(theme, false),
                  padding: '5px 8px',
                  fontSize: '0.75rem',
                }}
              >
                <FolderPlus size={14} />
                <span>{t.addToPlaylist || 'افزودن به لیست'}</span>
              </button>

              <button
                type="button"
                onClick={handleBulkDelete}
                style={{
                  ...styles.actionBtn(theme, false),
                  padding: '5px 8px',
                  fontSize: '0.75rem',
                  color: theme.colors.danger || '#ff453a',
                  borderColor: withAlpha(theme.colors.danger || '#ff453a', 0.35),
                  backgroundColor: withAlpha(theme.colors.danger || '#ff453a', 0.12),
                }}
              >
                <Trash2 size={14} />
                <span>{deleteActionLabel || t.deleteSelectedShort || t.deleteShort || t.deleteSong}</span>
              </button>

              <div style={{ position: 'relative' }} ref={bulkMenuRef}>
                <button
                  type="button"
                  aria-label={t.moreActions || 'Actions'}
                  onClick={() => setIsBulkMenuOpen((prev) => !prev)}
                  style={{
                    ...styles.actionBtn(theme, isBulkMenuOpen),
                    padding: '5px 8px',
                  }}
                >
                  <MoreHorizontal size={16} />
                </button>
                {isBulkMenuOpen && (
                  <div style={styles.dropdown(theme, '185px')}>
                    <button
                      type="button"
                      onClick={() => {
                        setIsBulkMenuOpen(false);
                        handlePlaySelected();
                      }}
                      style={menuItemStyle(theme, false, hoveredDropdownItem === 'bulk-play')}
                      onMouseEnter={() => setHoveredDropdownItem('bulk-play')}
                      onMouseLeave={() => setHoveredDropdownItem(null)}
                    >
                      <Play size={15} />
                      <span>{t.play || 'پخش'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsBulkMenuOpen(false);
                        handleBulkPlayNext();
                      }}
                      style={menuItemStyle(theme, false, hoveredDropdownItem === 'bulk-next')}
                      onMouseEnter={() => setHoveredDropdownItem('bulk-next')}
                      onMouseLeave={() => setHoveredDropdownItem(null)}
                    >
                      <SkipForward size={15} />
                      <span>{t.playNext || 'پخش بعدی'}</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {renderSelectToggleButton()}
          {!title && renderSortDropdownControl()}
        </div>
      </div>
      )}

      {/* لیست آهنگ‌ها */}
      {filteredAndSortedSongs.length === 0 ? (
        <div
          style={{
            padding: '50px 20px',
            textAlign: 'center',
            color: theme.colors.textSecondary,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            border: `1px dashed ${theme.colors.border}`,
            margin: '20px 0',
          }}
        >
          <p style={{ margin: 0, fontSize: '0.9375rem', fontWeight: '500' }}>
            {emptyMessage || (songs.length === 0 ? t.noSongs : t.notFound)}
          </p>
        </div>
      ) : (
        <div
          ref={listWrapperRef}
          style={
            isVirtualized
              ? {
                  position: 'relative',
                  height: `${Math.max(0, filteredAndSortedSongs.length * rowStride - rowGap)}px`,
                }
              : {
                  ...styles.listContainer,
                  gap: `${rowGap}px`,
                }
          }
        >
          {(isVirtualized
            ? filteredAndSortedSongs.slice(
                Math.min(visibleRange.start, Math.max(0, filteredAndSortedSongs.length - 1)),
                Math.min(visibleRange.end + 1, filteredAndSortedSongs.length)
              )
            : filteredAndSortedSongs
          ).map((song, sliceIdx) => {
            const actualIndex = isVirtualized
              ? Math.min(visibleRange.start, Math.max(0, filteredAndSortedSongs.length - 1)) + sliceIdx
              : sliceIdx;
            const isHovered = hoveredSongId === song.id;
            const isSelected = selectedSongsSet.has(song.id);
            const isMenuHovered = hoveredMenuId === song.id;
            const isMenuOpen = activeMenuId === song.id;
            const isCurrentSong = currentSong?.id === song.id;
            const isTrackPlaying = isCurrentSong && isPlaying;
            const baseRowStyle = styles.songRow(
              theme,
              isSelected,
              isHovered,
              isMenuOpen,
              isCurrentSong,
              glassCardCovers
            );

            return (
              <div
                key={song.id}
                onMouseEnter={() => setHoveredSongId(song.id)}
                onMouseLeave={() => {
                  setHoveredSongId(null);
                  setHoveredMenuId(null);
                }}
                onContextMenu={(e) => handleSongContextMenu(e, song.id)}
                onClick={(e) =>
                  isSelectMode || e.ctrlKey || e.metaKey || e.shiftKey
                    ? toggleSelect(e, song.id)
                    : onPlaySongFromList(
                        song,
                        filteredAndSortedSongs
                      )
                }
                style={
                  isVirtualized
                    ? {
                        ...baseRowStyle,
                        position: 'absolute',
                        top: `${actualIndex * rowStride}px`,
                        left: 0,
                        right: 0,
                        height: `${rowHeight}px`,
                        boxSizing: 'border-box',
                      }
                    : baseRowStyle
                }
              >
                {/* پس‌زمینه کاور شیشه‌ای روی کارت آهنگ بدون شکست افقی رندر */}
                {glassCardCovers && song.cover && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: theme.radius?.lg || '16px',
                      overflow: 'hidden',
                      contain: 'strict',
                      transform: 'translateZ(0)',
                      zIndex: 0,
                      pointerEvents: 'none',
                    }}
                  >
                    <img
                      src={song.cover}
                      alt=""
                      style={{
                        position: 'absolute',
                        inset: '-30px',
                        width: 'calc(100% + 60px)',
                        height: 'calc(100% + 60px)',
                        objectFit: 'cover',
                        objectPosition: 'center',
                        filter: 'blur(26px) saturate(165%)',
                        opacity: theme.isDark ? 0.34 : 0.22,
                      }}
                    />
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        backgroundColor:
                          isSelected || isCurrentSong
                            ? withAlpha(
                                mixHex(
                                  theme.isDark ? theme.colors.surfaceSolid : mixHex('#ffffff', theme.colors.surfaceSolid, 0.72),
                                  theme.colors.primary,
                                  isSelected ? 0.2 : 0.14
                                ),
                                theme.isDark ? 0.44 : 0.56
                              )
                            : withAlpha(
                                theme.isDark ? theme.colors.surfaceSolid : mixHex('#ffffff', theme.colors.surfaceSolid, 0.72),
                                theme.isDark ? 0.36 : 0.46
                              ),
                      }}
                    />
                  </div>
                )}

                {isSelectMode && (
                  <div
                    onClick={(e) =>
                      toggleSelect(e, song.id)
                    }
                    style={{
                      ...styles.checkbox(
                        theme,
                        isSelected
                      ),
                      position: 'relative',
                      zIndex: 1,
                    }}
                  >
                    {isSelected && (
                      <Check size={14} color={theme.colors.onPrimary || '#fff'} />
                    )}
                  </div>
                )}

                <div
                  style={{
                    position: 'relative',
                    width: '46px',
                    height: '46px',
                    minWidth: '46px',
                    minHeight: '46px',
                    aspectRatio: '1 / 1',
                    borderRadius: '10px',
                    overflow: 'hidden',
                    flexShrink: 0,
                    zIndex: 1,
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    boxShadow: '0 3px 8px rgba(0, 0, 0, 0.25)',
                  }}
                >
                  <CoverImage
                    src={song.cover}
                    alt=""
                    iconSize={20}
                    style={{
                      display: 'block',
                      width: '100%',
                      height: '100%',
                      aspectRatio: '1 / 1',
                      objectFit: 'cover',
                      borderRadius: '10px',
                    }}
                  />

                  {isCurrentSong && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'none',
                        backgroundColor: 'rgba(0, 0, 0, 0.44)',
                        borderRadius: '10px',
                      }}
                    >
                      <MiniEqualizer active={isTrackPlaying} color="#ffffff" size="md" />
                    </div>
                  )}
                </div>

                <div
                  style={{ flex: 1, overflow: 'hidden', position: 'relative', zIndex: 1 }}
                >
                  <div
                    style={{
                      ...styles.songTitle(
                        theme,
                        isSelected
                      ),
                      color: isCurrentSong
                        ? theme.colors.primary
                        : isSelected
                        ? theme.colors.primary
                        : theme.colors.textPrimary,
                    }}
                  >
                    {song.name}
                  </div>
                  <div style={styles.songArtist(theme)}>
                    {song.artist}{' '}
                    {song.album
                      ? `• ${song.album}`
                      : ''}
                  </div>
                </div>

                <div style={{ ...styles.duration(theme), position: 'relative', zIndex: 1 }}>
                  {formatTime(song.duration || 0)}
                </div>

                {!isSelectMode && (
                  <div
                    ref={(el) => {
                      songMenuRefs.current[song.id] =
                        el;
                    }}
                    style={{
                      position: 'relative',
                      zIndex: isMenuOpen ? 999 : 1,
                    }}
                    onMouseEnter={() =>
                      setHoveredMenuId(song.id)
                    }
                    onMouseLeave={() =>
                      setHoveredMenuId(null)
                    }
                  >
                    <button
                      onClick={(e) =>
                        handleOpenMenu(e, song.id)
                      }
                      style={styles.moreBtn(
                        theme,
                        isMenuHovered
                      )}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      </div>

      {/* منوی سه‌نقطه / راست‌کلیک آهنگ به صورت Portal انیمیشن‌دار */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {activeMenuSong && (
              <motion.div
                key="allsongs-ctx-menu"
                ref={activeSongDropdownRef}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                style={{
                  ...styles.songMenu(theme),
                  left: menuPosition.left,
                  top: menuPosition.top,
                  transformOrigin: `${menuPosition.originY} ${menuPosition.originX}`,
                  willChange: 'transform, opacity',
                  direction: t.deleteSong === 'حذف آهنگ' ? 'rtl' : 'ltr',
                }}
              >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsSelectMode(true);
                setSelectedSongs((prev) =>
                  prev.includes(activeMenuSong.id) ? prev : [...prev, activeMenuSong.id]
                );
                setActiveMenuId(null);
              }}
              style={menuItemStyle(theme, false, hoveredDropdownItem === 'song-select')}
              onMouseEnter={() => setHoveredDropdownItem('song-select')}
              onMouseLeave={() => setHoveredDropdownItem(null)}
            >
              <CheckSquare size={16} />{' '}
              {t.select || 'انتخاب'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setInfoSong(activeMenuSong);
                setIsInfoModalOpen(true);
                setActiveMenuId(null);
              }}
              style={menuItemStyle(theme, false, hoveredDropdownItem === 'song-info')}
              onMouseEnter={() => setHoveredDropdownItem('song-info')}
              onMouseLeave={() => setHoveredDropdownItem(null)}
            >
              <Info size={16} />{' '}
              {t.songInfo || 'اطلاعات آهنگ'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenPlaylistModal(activeMenuSong.id);
              }}
              style={menuItemStyle(theme, false, hoveredDropdownItem === 'song-playlist')}
              onMouseEnter={() => setHoveredDropdownItem('song-playlist')}
              onMouseLeave={() => setHoveredDropdownItem(null)}
            >
              <FolderPlus size={16} />{' '}
              {t.addToPlaylist || 'Add to Playlist'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onPlayNext) {
                  onPlayNext(activeMenuSong);
                } else if (addToQueue) {
                  addToQueue(activeMenuSong);
                }
                setActiveMenuId(null);
              }}
              style={menuItemStyle(theme, false, hoveredDropdownItem === 'song-next')}
              onMouseEnter={() => setHoveredDropdownItem('song-next')}
              onMouseLeave={() => setHoveredDropdownItem(null)}
            >
              <SkipForward size={16} />{' '}
              {t.playNext || 'پخش بعدی'}
            </button>
            {onToggleFavorite && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(activeMenuSong.id);
                  setActiveMenuId(null);
                }}
                style={menuItemStyle(theme, false, hoveredDropdownItem === 'song-fav')}
                onMouseEnter={() => setHoveredDropdownItem('song-fav')}
                onMouseLeave={() => setHoveredDropdownItem(null)}
              >
                <Heart
                  size={16}
                  fill={activeMenuSong.isFavorite ? '#ff3b30' : 'none'}
                  color={
                    activeMenuSong.isFavorite
                      ? '#ff3b30'
                      : theme.colors.textPrimary
                  }
                />{' '}
                {activeMenuSong.isFavorite
                  ? t.removeFromFavorites || 'Remove from Favourites'
                  : t.addToFavorites || 'Add to Favourites'}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => handleDelete(e, activeMenuSong.id)}
              style={{
                ...menuItemStyle(theme, false, hoveredDropdownItem === 'song-delete', true),
                color: theme.colors.danger,
              }}
              onMouseEnter={() => setHoveredDropdownItem('song-delete')}
              onMouseLeave={() => setHoveredDropdownItem(null)}
            >
              <Trash2 size={16} />{' '}
              {deleteActionLabel || t.deleteSong}
            </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* مودال نمایش اطلاعات کامل آهنگ */}
      <SongInfoModal
        isOpen={isInfoModalOpen}
        onClose={() => setIsInfoModalOpen(false)}
        song={infoSong ? songs.find((s) => s.id === infoSong.id) || infoSong : null}
        onEdit={(songToEdit) => {
          setIsInfoModalOpen(false);
          setEditingSong(songToEdit);
          setIsEditModalOpen(true);
        }}
        theme={theme}
        t={t}
      />

      {/* مودال ویرایش */}
      <EditSongModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        song={editingSong ? songs.find((s) => s.id === editingSong.id) || editingSong : null}
        onSave={(updated) => onUpdateSong(updated)}
        theme={theme}
        t={t}
      />

      {/* مودال انتخاب پلی‌لیست */}
      {isPlaylistModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={closePlaylistModal}
            style={styles.modalOverlay}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              style={styles.modalBox(theme)}
            >
              <h3
                style={{
                  margin: '0 0 16px 0',
                  color: theme.colors.textPrimary,
                  textAlign: 'center',
                }}
              >
                {t.selectPlaylist || 'انتخاب پلی‌لیست'}
              </h3>
              <div style={styles.modalList}>
                {playlists.length === 0 ? (
                  <p
                    style={{
                      color: theme.colors.textSecondary,
                      margin: '4px 0',
                      fontSize: '0.8438rem',
                      textAlign: 'center',
                    }}
                  >
                    {t.noPlaylists || 'هیچ پلی‌لیستی وجود ندارد.'}
                  </p>
                ) : (
                  playlists.map((pl) => (
                    <button
                      type="button"
                      key={pl.id}
                      onClick={() => {
                        setTargetPlaylistId(pl.id);
                        setNewPlaylistName('');
                      }}
                      style={{
                        ...styles.modalItem(theme),
                        borderColor:
                          targetPlaylistId === pl.id && !newPlaylistName.trim()
                            ? theme.colors.primary
                            : theme.colors.border,
                        backgroundColor:
                          targetPlaylistId === pl.id && !newPlaylistName.trim()
                            ? `${theme.colors.primary}20`
                            : theme.colors.surface,
                      }}
                    >
                      <span>{pl.name}</span>
                      <span
                        style={{
                          fontSize: '0.75rem',
                          color: theme.colors.textSecondary,
                        }}
                      >
                        ({pl.songs.length} {t.songs || 'آهنگ'})
                      </span>
                    </button>
                  ))
                )}
              </div>

              {onCreatePlaylist && (
                <div
                  style={{
                    marginTop: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 12px',
                    borderRadius: theme.radius.md,
                    border: `1px solid ${newPlaylistName.trim() ? theme.colors.primary : theme.colors.border}`,
                    backgroundColor: theme.colors.surface,
                  }}
                >
                  <Plus size={15} color={theme.colors.primary} style={{ flexShrink: 0 }} />
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => {
                      setNewPlaylistName(e.target.value);
                      if (e.target.value.trim()) setTargetPlaylistId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newPlaylistName.trim()) {
                        handleConfirmAddToPlaylist();
                      }
                    }}
                    placeholder={t.newPlaylistPlaceholder || 'یا نام پلی‌لیست جدید بنویسید...'}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      outline: 'none',
                      backgroundColor: 'transparent',
                      color: theme.colors.textPrimary,
                      fontSize: '0.8438rem',
                      fontFamily: 'inherit',
                    }}
                  />
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  marginTop: '18px',
                }}
              >
                <button
                  type="button"
                  onClick={closePlaylistModal}
                  style={styles.modalBtn(theme, false)}
                >
                  {t.cancel || 'لغو'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmAddToPlaylist}
                  disabled={!targetPlaylistId && !(onCreatePlaylist && newPlaylistName.trim())}
                  style={styles.modalBtn(
                    theme,
                    true,
                    !targetPlaylistId && !(onCreatePlaylist && newPlaylistName.trim())
                  )}
                >
                  {t.add || 'افزودن'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      <ConfirmDialog
        isOpen={pendingDeleteIds !== null}
        title={deleteActionLabel || t.deleteSong || 'حذف آهنگ'}
        message={t.deleteConfirm}
        confirmLabel={deleteActionLabel || t.deleteSong || 'حذف'}
        cancelLabel={t.cancel || 'لغو'}
        destructive
        theme={theme}
        isRtl={t.cancel === 'لغو' || t.home === 'خانه'}
        onCancel={() => setPendingDeleteIds(null)}
        onConfirm={() => {
          const ids = pendingDeleteIds || [];
          setPendingDeleteIds(null);
          executeDeleteIds(ids);
        }}
      />
    </div>
  );
};

// ================= استایل‌های مجزا =================

/** استایل آیتم‌های منو */
const menuItemStyle = (
  theme: any,
  active: boolean = false,
  hovered: boolean = false,
  danger: boolean = false
) => ({
  width: '100%',
  padding: '9px 12px',
  borderRadius: '8px',
  textAlign: 'start' as const,
  border: 'none',
  outline: 'none',
  backgroundColor: active
    ? withAlpha(theme.colors.primary, 0.16)
    : hovered
    ? danger
      ? 'rgba(255, 69, 58, 0.15)'
      : theme.isDark
      ? 'rgba(255, 255, 255, 0.12)'
      : 'rgba(0, 0, 0, 0.07)'
    : 'transparent',
  color: active
    ? theme.colors.primary
    : theme.colors.textPrimary,
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  fontSize: '0.8125rem',
  fontWeight: active ? 600 : 500,
  transition: 'background-color 0.12s ease',
  cursor: 'pointer',
});

/** مجموعه استایل‌های داخلی */
const styles = {
  container: {
    flex: 1,
    width: '100%',
    boxSizing: 'border-box' as const,
    padding:
      'clamp(10px, 2vw, 24px) clamp(12px, 3vw, 36px) 124px',
    overflowX: 'clip' as const,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap' as const,
    gap: '8px',
    marginBottom: 'clamp(14px, 2.5vw, 20px)',
    minHeight: '32px',
    position: 'relative' as const,
    zIndex: 20,
  },
  listContainer: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '8px',
  },
  actionBtn: (theme: any, active: boolean) => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    padding: '0 12px',
    borderRadius: theme.radius.md || '10px',
    border: active
      ? '1px solid transparent'
      : `1px solid ${theme.colors.border}`,
    backgroundColor: active
      ? theme.colors.primary
      : theme.colors.surface,
    color: active ? (theme.colors.onPrimary || '#fff') : theme.colors.textPrimary,
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '0.8125rem',
    height: '34px',
    boxSizing: 'border-box' as const,
    whiteSpace: 'nowrap' as const,
    transition: 'background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease',
  }),
  dropdown: (
    theme: any,
    minWidth: string = '185px'
  ) => ({
    position: 'absolute' as const,
    top: 'calc(100% + 6px)',
    insetInlineEnd: 0,
    padding: '5px',
    backgroundColor: theme.colors.surfaceSolid || (theme.isDark ? '#18181c' : '#ffffff'),
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    boxShadow: '0 16px 36px rgba(0, 0, 0, 0.42)',
    zIndex: 50,
    minWidth,
    overflow: 'hidden',
    isolation: 'isolate' as const,
    transform: 'translate3d(0, 0, 0)',
    backfaceVisibility: 'hidden' as const,
    contain: 'layout paint' as const,
  }),
  songRow: (
    theme: any,
    isSelected: boolean,
    isHovered: boolean,
    isMenuOpen: boolean,
    isCurrentSong?: boolean,
    glassCardCovers?: boolean,
  ) => {
    const surfaceBase = theme.isDark
      ? theme.colors.surfaceSolid
      : mixHex('#ffffff', theme.colors.surfaceSolid, 0.72);
    const activeAlpha = theme.isDark ? 0.76 : 0.86;
    const baseOpacity = Math.max(0.32, Math.min(0.92, theme.display?.glassOpacity ?? 0.65));

    return {
      display: 'flex',
      alignItems: 'center',
      direction: 'ltr' as const,
      textAlign: 'left' as const,
      gap:
        theme.display?.listDensity === 'compact'
          ? '10px'
          : theme.display?.listDensity === 'spacious'
          ? '16px'
          : '14px',
      padding:
        theme.display?.listDensity === 'compact'
          ? '5px 12px'
          : theme.display?.listDensity === 'spacious'
          ? '12px 16px'
          : '8px 14px',
      borderRadius: theme.radius?.lg || '16px',
      cursor: 'pointer',
      position: 'relative' as const,
      transition: 'background-color 0.2s cubic-bezier(0.2, 0, 0, 1), border-color 0.2s cubic-bezier(0.2, 0, 0, 1), box-shadow 0.2s cubic-bezier(0.2, 0, 0, 1)',
      backdropFilter: `blur(${theme.display?.glassBlur ?? 24}px) saturate(180%)`,
      WebkitBackdropFilter: `blur(${theme.display?.glassBlur ?? 24}px) saturate(180%)`,
      backgroundColor: isSelected
        ? withAlpha(mixHex(surfaceBase, theme.colors.primary, theme.isDark ? 0.24 : 0.18), activeAlpha)
        : isCurrentSong
        ? withAlpha(mixHex(surfaceBase, theme.colors.primary, theme.isDark ? 0.18 : 0.14), activeAlpha)
        : isHovered
        ? (theme.colors.surfaceHover || withAlpha(mixHex(surfaceBase, theme.colors.primary, 0.08), Math.min(0.94, baseOpacity + 0.16)))
        : glassCardCovers
        ? withAlpha(surfaceBase, theme.isDark ? Math.max(0.48, baseOpacity * 0.85) : Math.max(0.68, baseOpacity * 0.95))
        : theme.colors.surface,
      border: `1px solid ${
        isSelected || isCurrentSong
          ? theme.colors.primary
          : isHovered
          ? (theme.isDark ? 'rgba(255, 255, 255, 0.26)' : withAlpha(theme.colors.primary, 0.35))
          : theme.colors.border
      }`,
      boxShadow: isCurrentSong
        ? `0 6px 20px ${withAlpha(theme.colors.primary, 0.28)}, inset 0 1px 0 ${theme.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.75)'}`
        : isHovered
        ? (theme.isDark
            ? '0 8px 24px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255,255,255,0.10)'
            : '0 6px 18px rgba(0, 0, 0, 0.09), inset 0 1px 0 rgba(255,255,255,0.8)')
        : (theme.isDark
            ? '0 2px 10px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255,255,255,0.06)'
            : '0 2px 10px rgba(0, 0, 0, 0.04), inset 0 1px 0 rgba(255,255,255,0.65)'),
      zIndex: isMenuOpen ? 100 : 1,
    };
  },
  checkbox: (theme: any, isSelected: boolean) => ({
    width: '20px',
    height: '20px',
    borderRadius: '6px',
    border: isSelected
      ? `2px solid ${theme.colors.primary}`
      : `2px solid ${theme.colors.textSecondary}`,
    backgroundColor: isSelected
      ? theme.colors.primary
      : 'transparent',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'background-color 0.16s ease, border-color 0.16s ease',
    cursor: 'pointer',
  }),
  coverImage: {
    width: '46px',
    height: '46px',
    minWidth: '46px',
    minHeight: '46px',
    aspectRatio: '1 / 1',
    display: 'block',
    borderRadius: '10px',
    objectFit: 'cover' as const,
    boxShadow: '0 3px 8px rgba(0, 0, 0, 0.25)',
    border: '1px solid rgba(255, 255, 255, 0.22)',
    filter: 'none',
  },
  playOverlay: {
    position: 'absolute' as const,
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: '10px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  songTitle: (theme: any, isSelected: boolean) => ({
    fontWeight: '600',
    fontSize: 'clamp(0.8125rem, 1.4vw, 0.9375rem)',
    whiteSpace: 'nowrap' as const,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    textAlign: 'left' as const,
    textShadow: theme.isDark ? '0 1px 4px rgba(0, 0, 0, 0.9)' : 'none',
    color: isSelected
      ? theme.colors.primary
      : theme.colors.textPrimary,
  }),
  songArtist: (theme: any) => ({
    fontSize: 'clamp(0.6875rem, 1.2vw, 0.8125rem)',
    color: theme.colors.textSecondary,
    marginTop: '2px',
    whiteSpace: 'nowrap' as const,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    textAlign: 'left' as const,
    textShadow: theme.isDark ? '0 1px 3px rgba(0, 0, 0, 0.8)' : 'none',
  }),
  duration: (theme: any) => ({
    fontSize: '0.75rem',
    color: theme.colors.textSecondary,
    marginInlineEnd: '-2px',
    flexShrink: 0,
    fontVariantNumeric: 'tabular-nums',
    lineHeight: '1',
  }),
  moreBtn: (theme: any, isHovered: boolean) => ({
    background: isHovered
      ? (theme.isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0,0,0,0.06)')
      : 'transparent',
    border: `1px solid ${isHovered ? theme.colors.border : 'transparent'}`,
    boxSizing: 'border-box' as const,
    color: theme.colors.textSecondary,
    cursor: 'pointer',
    width: '32px',
    height: '32px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    lineHeight: 0,
    transition: 'background-color 0.16s ease, border-color 0.16s ease',
  }),
  songMenu: (theme: any) => ({
    position: 'fixed' as const,
    padding: '5px',
    backgroundColor: theme.colors.surfaceSolid || (theme.isDark ? '#18181c' : '#ffffff'),
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    boxShadow: theme.shadows.hard,
    zIndex: 99999,
    minWidth: '188px',
    maxWidth: 'calc(100vw - 24px)',
    maxHeight: 'calc(100vh - 24px)',
    overflowY: 'auto' as const,
    overflowX: 'hidden' as const,
    fontFamily: theme.fonts?.main,
    isolation: 'isolate' as const,
    backfaceVisibility: 'hidden' as const,
    contain: 'layout paint' as const,
  }),
  modalOverlay: {
    position: 'fixed' as const,
    inset: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999999,
    padding: 20,
    boxSizing: 'border-box' as const,
  },
  modalBox: (theme: any) => ({
    backgroundColor: withAlpha(theme.colors.surfaceSolid, 0.95),
    backdropFilter: 'blur(28px) saturate(180%)',
    WebkitBackdropFilter: 'blur(28px) saturate(180%)',
    padding: 24,
    borderRadius: theme.radius.xl || '22px',
    width: '100%',
    maxWidth: 400,
    border: `1px solid ${theme.colors.border}`,
    boxShadow: '0 24px 48px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255,255,255,0.15)',
  }),
  modalList: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 8,
    maxHeight: '40vh',
    overflowY: 'auto' as const,
  },
  modalItem: (theme: any) => ({
    width: '100%',
    padding: '12px 16px',
    textAlign: 'start' as const,
    background: theme.colors.surface,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.md,
    cursor: 'pointer',
    color: theme.colors.textPrimary,
    transition: 'background-color 0.18s ease, border-color 0.18s ease',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  }),
  modalBtn: (
    theme: any,
    primary: boolean,
    disabled: boolean = false
  ) => ({
    flex: 1,
    padding: '10px',
    borderRadius: theme.radius.md,
    border: primary
      ? 'none'
      : `1px solid ${theme.colors.border}`,
    backgroundColor: primary
      ? disabled
        ? theme.colors.border
        : theme.colors.primary
      : 'transparent',
    color: primary
      ? disabled
        ? theme.colors.textSecondary
        : (theme.colors.onPrimary || '#fff')
      : theme.colors.textPrimary,
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: 600,
  }),
};