import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import type { Playlist, Song } from '../types';
import {
  Play,
  Music,
  MoreHorizontal,
  Trash2,
  Edit2,
  Plus,
  Check,
  LayoutGrid,
  List,
  Clock,
  Flame,
  History,
  Heart,
  ChevronRight,
  ChevronLeft,
  FolderOpen,
  SkipForward,
  ListPlus,
} from 'lucide-react';
import { CoverImage } from '../components/CoverImage';
import { AllSongs } from './AllSongs';
import {
  getMostPlayedSongs,
  getRecentlyAddedSongs,
  getRecentlyPlayedSongs,
} from '../utils/smartPlaylists';
import {
  clampContextMenuPosition,
  computeAnchorMenuPosition,
  type ContextMenuPosition,
} from '../utils/contextMenu';
import { usePersistentState } from '../hooks/usePersistentState';
import { isTabViewMode, STORAGE_KEYS } from '../storage/keys';

interface PlaylistsProps {
  playlists: Playlist[];
  allSongs: Song[];
  currentSong?: Song | null;
  isPlaying?: boolean;
  onPlaySongFromList: (song: Song, list: Song[]) => void;
  addToQueue: (song: Song) => void;
  onPlayNext?: (songs: Song | Song[]) => void;
  onDeleteSong?: (id: string) => void;
  onUpdateSong?: (updatedSong: Song) => void;
  onAddSongToPlaylist?: (playlistId: string, song: Song) => void;
  onToggleFavorite?: (id: string) => void;
  t: any;
  onCreatePlaylist: (name: string, selectedSongs: Song[]) => void;
  onDeletePlaylist: (id: string) => void;
  onRenamePlaylist: (id: string, newName: string) => void;
  onUpdatePlaylistSongs: (id: string, newSongs: Song[]) => void;
  theme: any;
  language: 'fa' | 'en';
  glassCardCovers?: boolean;
  initialPlaylist?: { id: string; token: number } | null;
  onBulkDeleteSongs?: (ids: string[]) => void;
  confirmBeforeDelete?: boolean;
}

type ViewMode = 'grid' | 'list';
type SmartPlaylistKey = 'recentlyAdded' | 'mostPlayed' | 'recentlyPlayed' | 'favorites';

// ============================================================
// کامپوننت‌های کمکی
// ============================================================

/** کاور ترکیبی پلی‌لیست: ۴ کاور آهنگ اول در گرید ۲×۲، یا آیکون موسیقی اگر خالی باشد */
const PlaylistCover = ({ songs, theme }: { songs: Song[]; theme: any }) => {
  const covers = songs.slice(0, 4);

  if (covers.length === 0) {
    return (
      <div
        style={{
          aspectRatio: '1 / 1',
          backgroundColor: theme.colors.border,
          borderRadius: theme.radius.md,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Music size={40} color={theme.colors.textSecondary} />
      </div>
    );
  }

  return (
    <div
      style={{
        aspectRatio: '1 / 1',
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gridTemplateRows: '1fr 1fr',
        gap: '2px',
        borderRadius: theme.radius.md,
        overflow: 'hidden',
      }}
    >
      {covers.map((song, i) => (
        <CoverImage
          key={`${song.id}-${i}`}
          src={song.cover}
          alt=""
          iconSize={16}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ))}
      {Array.from({ length: 4 - covers.length }).map((_, i) => (
        <div key={`empty-${i}`} style={{ backgroundColor: theme.colors.border }} />
      ))}
    </div>
  );
};

/** دکمه‌ی همبرگری سه‌نقطه با موقعیت‌دهی RTL/LTR */
const PlaylistMenuButton = ({
  isOpen,
  onClick,
  theme,
  position,
  offset,
  ariaLabel,
}: {
  isOpen: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  theme: any;
  position: 'top' | 'inline';
  offset?: number;
  ariaLabel?: string;
}) => {
  const hoverBg = theme.colors.surfaceHover || 'rgba(255, 255, 255, 0.08)';
  const defaultBg = isOpen ? theme.colors.surface : 'transparent';
  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel || 'Actions'}
      style={{
        position: position === 'top' ? 'absolute' : 'relative',
        ...(position === 'top' ? { top: offset ?? 10, insetInlineEnd: offset ?? 10 } : {}),
        width: 32,
        height: 32,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        lineHeight: 0,
        backgroundColor: defaultBg,
        border: 'none',
        color: theme.colors.textSecondary,
        cursor: 'pointer',
        borderRadius: '50%',
        transition: 'background-color 0.15s ease, color 0.15s ease',
        zIndex: 2,
        outline: 'none',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.backgroundColor = hoverBg;
        e.currentTarget.style.color = theme.colors.textPrimary;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.backgroundColor = defaultBg;
        e.currentTarget.style.color = theme.colors.textSecondary;
      }}
    >
      <MoreHorizontal size={18} />
    </button>
  );
};

/** یک آیتم داخل منوی کشویی */
const MenuItem = ({
  icon,
  label,
  onClick,
  color,
  theme,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  color?: string;
  theme: any;
}) => {
  const hoverBg = color
    ? 'rgba(255, 69, 58, 0.15)'
    : theme.isDark
    ? 'rgba(255, 255, 255, 0.12)'
    : 'rgba(0, 0, 0, 0.07)';
  return (
    <button
      onClick={onClick}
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
        textAlign: 'start',
        color: color ?? theme.colors.textPrimary,
        transition: 'background-color 0.12s ease',
        outline: 'none',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.backgroundColor = hoverBg;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.backgroundColor = 'transparent';
      }}
    >
      {icon} <span style={{ fontSize: '0.8438rem', fontWeight: 500 }}>{label}</span>
    </button>
  );
};


/** کارت پلی‌لیست در حالت grid با شیشه بلوری */
const PlaylistCard = ({
  playlist,
  onOpen,
  menuOpen,
  onToggleMenu,
  onContextMenu,
  theme,
  t,
  menuRef,
  isActive = false,
}: {
  playlist: Playlist;
  onOpen: () => void;
  menuOpen: boolean;
  onToggleMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => void;
  theme: any;
  t: any;
  menuRef: (el: HTMLDivElement | null) => void;
  isActive?: boolean;
}) => {
  const [hovered, setHovered] = useState(false);

  return (
    <div style={{ position: 'relative', zIndex: menuOpen ? 50 : 1 }}>
      <div
        onClick={onOpen}
        onContextMenu={onContextMenu}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          backgroundColor: hovered
            ? (theme.colors.surfaceHover || theme.colors.surface)
            : theme.colors.surface,
          backdropFilter: 'blur(26px) saturate(180%)',
          WebkitBackdropFilter: 'blur(26px) saturate(180%)',
          borderRadius: theme.radius.xl || '22px',
          padding: 'clamp(10px, 2vw, 16px)',
          cursor: 'pointer',
          border: `1px solid ${
            isActive
              ? theme.colors.primary
              : hovered
              ? (theme.colors.borderLight || theme.colors.primary + '88')
              : theme.colors.border
          }`,
          boxShadow: hovered
            ? `0 16px 36px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.15), 0 0 20px ${theme.colors.glow || theme.colors.primary}33`
            : (theme.isDark
                ? '0 8px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.06)'
                : '0 4px 14px rgba(0, 0, 0, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.7)'),
          transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
        }}
      >
        <div style={{ position: 'relative' }}>
          <PlaylistCover songs={playlist.songs} theme={theme} />
        </div>
        <h3
          style={{
            fontWeight: '700',
            fontSize: '0.9375rem',
            color: isActive ? theme.colors.primary : theme.colors.textPrimary,
            marginTop: 10,
            marginBottom: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {playlist.name}
        </h3>
        <p style={{ color: theme.colors.textSecondary, fontSize: '0.7813rem', marginTop: 3, marginBottom: 0 }}>
          {playlist.songs.length} {t.allSongs}
        </p>
      </div>

      <div ref={menuRef} style={{ position: 'absolute', top: 12, insetInlineEnd: 12, zIndex: 10 }}>
        <PlaylistMenuButton
          isOpen={menuOpen}
          onClick={onToggleMenu}
          theme={theme}
          position="top"
          offset={0}
          ariaLabel={t.moreActions}
        />
      </div>
    </div>
  );
};

/** ردیف پلی‌لیست در حالت list با شیشه بلوری */
const PlaylistRow = ({
  playlist,
  onOpen,
  menuOpen,
  onToggleMenu,
  onContextMenu,
  theme,
  t,
  menuRef,
  isActive = false,
}: {
  playlist: Playlist;
  onOpen: () => void;
  menuOpen: boolean;
  onToggleMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => void;
  theme: any;
  t: any;
  menuRef: (el: HTMLDivElement | null) => void;
  isActive?: boolean;
}) => {
  const [hovered, setHovered] = useState(false);

  return (
    <div
      onClick={onOpen}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '10px 14px',
        backgroundColor: hovered
          ? (theme.colors.surfaceHover || theme.colors.surface)
          : theme.colors.surface,
        backdropFilter: 'blur(22px) saturate(170%)',
        WebkitBackdropFilter: 'blur(22px) saturate(170%)',
        border: `1px solid ${
          isActive
            ? theme.colors.primary
            : hovered
            ? (theme.colors.borderLight || theme.colors.primary + '88')
            : theme.colors.border
        }`,
        borderRadius: '16px',
        cursor: 'pointer',
        boxShadow: hovered
          ? '0 10px 28px rgba(0,0,0,0.28)'
          : (theme.isDark ? '0 4px 14px rgba(0,0,0,0.18)' : '0 2px 8px rgba(0,0,0,0.04)'),
        transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
        position: 'relative',
        zIndex: menuOpen ? 50 : 1,
      }}
    >
      <div style={{ position: 'relative', width: 'clamp(46px, 8vw, 54px)', height: 'clamp(46px, 8vw, 54px)', flexShrink: 0 }}>
        <PlaylistCover songs={playlist.songs} theme={theme} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontWeight: 600,
            fontSize: '0.9375rem',
            color: isActive ? theme.colors.primary : theme.colors.textPrimary,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {playlist.name}
        </div>
        <div style={{ fontSize: '0.8125rem', color: theme.colors.textSecondary, marginTop: 2 }}>
          {playlist.songs.length} {t.allSongs}
        </div>
      </div>

      <div ref={menuRef} style={{ position: 'relative', zIndex: 10 }}>
        <PlaylistMenuButton
          isOpen={menuOpen}
          onClick={onToggleMenu}
          theme={theme}
          position="inline"
          ariaLabel={t.moreActions}
        />
      </div>
    </div>
  );
};

/** پوسته‌ی مودال با انیمیشن ورود/خروج با استفاده از framer-motion و createPortal */
const Modal = ({
  open,
  onClose,
  children,
  theme,
  width = 420,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  theme: any;
  width?: number;
}) => {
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

/** دکمه‌ی استاندارد مودال */
const ModalButton = ({
  children,
  onClick,
  primary,
  disabled,
  theme,
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  theme: any;
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    style={{
      padding: '10px 18px',
      borderRadius: theme.radius.sm,
      border: 'none',
      backgroundColor: primary ? theme.colors.primary : theme.colors.border,
      color: primary ? '#fff' : theme.colors.textPrimary,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      fontWeight: 600,
      transition: 'filter 0.15s ease, opacity 0.15s ease, scale 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
    }}
    onMouseEnter={(e) => {
      if (!disabled) {
        e.currentTarget.style.filter = primary ? 'brightness(1.12)' : 'brightness(1.2)';
      }
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.filter = 'none';
    }}
  >
    {children}
  </button>
);

/** مودال افزودن آهنگ به پلی‌لیست */
const AddSongModal = ({
  open,
  onClose,
  allSongs,
  existingIds,
  onConfirm,
  theme,
  t,
}: {
  open: boolean;
  onClose: () => void;
  allSongs: Song[];
  existingIds: string[];
  onConfirm: (selectedIds: string[]) => void;
  theme: any;
  t: any;
}) => {
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) {
      setSelected([]);
      setQuery('');
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allSongs;
    return allSongs.filter(
      (s) => s.name.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q)
    );
  }, [allSongs, query]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Modal open={open} onClose={onClose} theme={theme} width={520}>
      <h2 style={{ marginBottom: 16, fontSize: '1.25rem', color: theme.colors.textPrimary }}>
        {t.addSongsToPlaylist}
      </h2>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t.search}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          padding: '12px 16px',
          borderRadius: theme.radius.md || '10px',
          border: `1.5px solid ${theme.colors.border}`,
          backgroundColor: theme.colors.surface,
          color: theme.colors.textPrimary,
          marginBottom: 16,
          fontSize: '0.875rem',
          outline: 'none',
          display: 'block',
          transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
        }}
        onFocus={(e) => {
          e.currentTarget.style.borderColor = theme.colors.primary;
          e.currentTarget.style.boxShadow = `0 0 0 3px ${theme.colors.primary}33`;
        }}
        onBlur={(e) => {
          e.currentTarget.style.borderColor = theme.colors.border;
          e.currentTarget.style.boxShadow = 'none';
        }}
      />
      <div style={{ maxHeight: '50vh', overflowY: 'auto', marginBottom: 16 }}>
        {filtered.length === 0 ? (
          <p style={{ color: theme.colors.textSecondary, textAlign: 'center', padding: 20 }}>
            {allSongs.length === 0 ? t.noSongs : t.notFound}
          </p>
        ) : (
          filtered.map((song) => {
            const already = existingIds.includes(song.id);
            const isSelected = selected.includes(song.id);
            return (
              <div
                key={song.id}
                onClick={() => !already && toggle(song.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: 8,
                  borderRadius: theme.radius.sm,
                  cursor: already ? 'not-allowed' : 'pointer',
                  opacity: already ? 0.45 : 1,
                  backgroundColor: isSelected ? theme.colors.surface : 'transparent',
                  transition: 'background 0.15s',
                }}
              >
                <div
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 4,
                    border: isSelected
                      ? `2px solid ${theme.colors.primary}`
                      : `2px solid ${theme.colors.textSecondary}`,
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
                  style={{ width: 32, height: 32, borderRadius: 4, objectFit: 'cover', flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '0.875rem',
                      color: theme.colors.textPrimary,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {song.name}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: theme.colors.textSecondary }}>
                    {song.artist}
                  </div>
                </div>
                {already && (
                  <span style={{ fontSize: '0.75rem', color: theme.colors.textSecondary }}>
                    {t.alreadyAdded}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        <ModalButton onClick={onClose} theme={theme}>
          {t.cancel}
        </ModalButton>
        <ModalButton
          primary
          disabled={selected.length === 0}
          onClick={() => onConfirm(selected)}
          theme={theme}
        >
          {t.addSong} ({selected.length})
        </ModalButton>
      </div>
    </Modal>
  );
};

/** مودال نام‌گذاری/تغییر نام */
const NameModal = ({
  open,
  title,
  value,
  onChange,
  onClose,
  onConfirm,
  placeholder,
  confirmLabel,
  theme,
  t,
}: {
  open: boolean;
  title: string;
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  placeholder?: string;
  confirmLabel: string;
  theme: any;
  t: any;
}) => (
  <Modal open={open} onClose={onClose} theme={theme}>
    <h2 style={{ marginBottom: 16, fontSize: '1.25rem', color: theme.colors.textPrimary }}>{title}</h2>
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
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
        display: 'block',
        transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
      }}
      onFocus={(e) => {
        e.currentTarget.style.borderColor = theme.colors.primary;
        e.currentTarget.style.boxShadow = `0 0 0 3px ${theme.colors.primary}33`;
      }}
      onBlur={(e) => {
        e.currentTarget.style.borderColor = theme.colors.border;
        e.currentTarget.style.boxShadow = 'none';
      }}
    />
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
      <ModalButton onClick={onClose} theme={theme}>
        {t.cancel}
      </ModalButton>
      <ModalButton primary disabled={!value.trim()} onClick={onConfirm} theme={theme}>
        {confirmLabel}
      </ModalButton>
    </div>
  </Modal>
);

/** دکمه‌ی سوییچ حالت نمایش */
const ViewToggle = ({
  active,
  onClick,
  icon,
  theme,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  theme: any;
}) => {
  const hoverBg = theme.colors.surfaceHover || 'rgba(255, 255, 255, 0.08)';
  return (
    <button
      onClick={onClick}
      style={{
        padding: '7px 11px',
        borderRadius: theme.radius.sm,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: active ? theme.colors.surface : 'transparent',
        color: active ? theme.colors.primary : theme.colors.textSecondary,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transition: 'background-color 0.15s ease, color 0.15s ease, scale 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
        outline: 'none',
      }}
      onMouseEnter={(e) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = hoverBg;
          e.currentTarget.style.color = theme.colors.textPrimary;
        }
      }}
      onMouseLeave={(e) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = 'transparent';
          e.currentTarget.style.color = theme.colors.textSecondary;
        }
      }}
    >
      {icon}
    </button>
  );
};

/** کارت پلی‌لیست هوشمند (اخیراً اضافه شده، پرتکرارترین‌ها، اخیراً پخش شده، محبوب‌ها) */
const SmartPlaylistCard = ({
  title,
  count,
  icon,
  iconBg,
  iconColor,
  songs,
  emptyText,
  onClick,
  onQuickPlay,
  onContextMenu,
  theme,
  t,
  language,
  isActive = false,
}: {
  title: string;
  count: number;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  songs: Song[];
  emptyText: string;
  onClick: () => void;
  onQuickPlay: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  theme: any;
  t: any;
  language: 'fa' | 'en';
  isActive?: boolean;
}) => {
  const [hovered, setHovered] = useState(false);
  const [playHovered, setPlayHovered] = useState(false);

  const previewSongs = songs.slice(0, 4);
  const hasSongs = songs.length > 0;

  return (
    <div
      onClick={onClick}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        backgroundColor: hovered
          ? (theme.colors.surfaceHover || theme.colors.surface)
          : theme.colors.surface,
        backdropFilter: 'blur(26px) saturate(180%)',
        WebkitBackdropFilter: 'blur(26px) saturate(180%)',
        borderRadius: theme.radius.xl || '20px',
        border: `1px solid ${
          isActive ? theme.colors.primary : hovered ? theme.colors.primary + '88' : theme.colors.border
        }`,
        padding: 'clamp(12px, 2vw, 16px) clamp(14px, 2.2vw, 18px)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        cursor: 'pointer',
        transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
        boxShadow: hovered
          ? `0 14px 32px rgba(0, 0, 0, 0.28), inset 0 1px 0 ${
              theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.9)'
            }, 0 0 18px ${theme.colors.glow || theme.colors.primary}2a`
          : theme.isDark
          ? '0 6px 20px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.06)'
          : '0 4px 14px rgba(0, 0, 0, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.7)',
        boxSizing: 'border-box',
        minHeight: '124px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              backgroundColor: iconBg,
              color: iconColor,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {icon}
          </div>
          <div style={{ minWidth: 0 }}>
            <h3
              style={{
                margin: 0,
                fontSize: '0.9063rem',
                fontWeight: 700,
                color: isActive ? theme.colors.primary : theme.colors.textPrimary,
                lineHeight: 1.25,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {title}
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginTop: '2px' }}>
              <span
                style={{
                  fontSize: '0.75rem',
                  color: theme.colors.textSecondary,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {count} {t.tracksCount || 'آهنگ'}
              </span>
            </div>
          </div>
        </div>

        {hasSongs ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onQuickPlay();
            }}
            onMouseEnter={() => setPlayHovered(true)}
            onMouseLeave={() => setPlayHovered(false)}
            title={t.playAll || 'پخش'}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              backgroundColor: theme.colors.primary,
              border: 'none',
              color: theme.colors.onPrimary || '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
              lineHeight: 0,
              cursor: 'pointer',
              boxShadow: playHovered
                ? `0 0 12px ${theme.colors.primary}`
                : '0 2px 8px rgba(0,0,0,0.2)',
              opacity: playHovered ? 0.92 : 1,
              transition: 'box-shadow 0.18s ease, opacity 0.18s ease, background-color 0.18s ease',
              flexShrink: 0,
            }}
          >
            <Play
              size={14}
              fill={theme.colors.onPrimary || '#ffffff'}
              style={{ marginLeft: '1.5px', display: 'block' }}
            />
          </button>
        ) : (
          <div style={{ color: theme.colors.textSecondary, opacity: 0.55 }}>
            {language === 'fa' ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
          </div>
        )}
      </div>

      <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
        {hasSongs ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              width: '100%',
              overflow: 'hidden',
            }}
          >
            {previewSongs.map((song, idx) => (
              <div
                key={song.id + idx}
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  flexShrink: 0,
                  border: `1px solid ${theme.colors.border}`,
                  backgroundColor: 'rgba(0,0,0,0.18)',
                }}
              >
                <CoverImage
                  src={song.cover}
                  alt=""
                  iconSize={15}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
            ))}
            {count > previewSongs.length && (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: theme.colors.textSecondary,
                  fontVariantNumeric: 'tabular-nums',
                  paddingInlineStart: '2px',
                  flexShrink: 0,
                }}
              >
                +{count - previewSongs.length}
              </span>
            )}
          </div>
        ) : (
          <p
            style={{
              margin: 0,
              fontSize: '0.75rem',
              color: theme.colors.textSecondary,
              lineHeight: 1.4,
              opacity: 0.85,
            }}
          >
            {emptyText}
          </p>
        )}
      </div>
    </div>
  );
};

// ============================================================
// کامپوننت اصلی
// ============================================================

export const Playlists = ({
  playlists,
  allSongs,
  currentSong = null,
  isPlaying = false,
  onPlaySongFromList,
  addToQueue,
  onPlayNext,
  onDeleteSong,
  onUpdateSong,
  onAddSongToPlaylist,
  onToggleFavorite,
  t,
  onCreatePlaylist,
  onDeletePlaylist,
  onRenamePlaylist,
  onUpdatePlaylistSongs,
  theme,
  language,
  glassCardCovers = true,
  initialPlaylist = null,
  onBulkDeleteSongs,
  confirmBeforeDelete = true,
}: PlaylistsProps) => {
  // شناسه پلی‌لیست عادی یا هوشمند که باز شده
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(() =>
    initialPlaylist ? initialPlaylist.id : null
  );
  const [activeSmartList, setActiveSmartList] = useState<SmartPlaylistKey | null>(null);
  const activePlaylist = playlists.find((p) => p.id === activePlaylistId) ?? null;

  useEffect(() => {
    if (initialPlaylist) {
      setActiveSmartList(null);
      setActivePlaylistId(initialPlaylist.id);
    }
  }, [initialPlaylist]);

  const recentlyAdded = useMemo(() => getRecentlyAddedSongs(allSongs), [allSongs]);
  const mostPlayed = useMemo(() => getMostPlayedSongs(allSongs), [allSongs]);
  const recentlyPlayed = useMemo(() => getRecentlyPlayedSongs(allSongs), [allSongs]);
  const favouriteSongs = useMemo(
    () => allSongs.filter((s) => s.isFavorite === true),
    [allSongs]
  );

  const [viewMode, setViewMode] = usePersistentState<ViewMode>(
    STORAGE_KEYS.playlistsViewMode,
    'grid',
    isTabViewMode
  );
  type PlaylistContextTarget =
    | { kind: 'user'; playlist: Playlist }
    | { kind: 'smart'; key: SmartPlaylistKey; title: string; songs: Song[] };
  const [ctxMenu, setCtxMenu] = useState<{
    id: string;
    target: PlaylistContextTarget;
    position: ContextMenuPosition;
  } | null>(null);
  const activeMenuId = ctxMenu?.id ?? null;

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTargetId, setRenameTargetId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createValue, setCreateValue] = useState('');

  const [addSongOpen, setAddSongOpen] = useState(false);
  const [addSongTargetId, setAddSongTargetId] = useState<string | null>(null);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const pageRef = useRef<HTMLDivElement>(null);
  const menuRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const portalMenuRef = useRef<HTMLDivElement>(null);

  // بستن منوی پورتال هنگام کلیک بیرون، اسکرول، تغییر اندازه یا Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (portalMenuRef.current?.contains(targetNode)) return;
      const triggerRef = menuRefs.current[ctxMenu.id];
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

  // ذخیره نام جدید پس از تغییر نام
  const handleSaveRename = () => {
    if (renameTargetId && renameValue.trim()) {
      onRenamePlaylist(renameTargetId, renameValue.trim());
    }
    setRenameOpen(false);
    setRenameTargetId(null);
    setRenameValue('');
  };

  // ساخت پلی‌لیست جدید
  const handleCreate = () => {
    if (!createValue.trim()) return;
    onCreatePlaylist(createValue.trim(), []);
    setCreateValue('');
    setCreateOpen(false);
  };

  // افزودن آهنگ‌های انتخاب‌شده به پلی‌لیست هدف
  const handleAddSongsConfirm = (selectedIds: string[]) => {
    if (!addSongTargetId) return;
    const target = playlists.find((p) => p.id === addSongTargetId);
    if (!target) return;
    const toAdd = allSongs.filter(
      (s) => selectedIds.includes(s.id) && !target.songs.some((ts) => ts.id === s.id)
    );
    onUpdatePlaylistSongs(addSongTargetId, [...target.songs, ...toAdd]);
    setAddSongOpen(false);
    setAddSongTargetId(null);
  };

  // تأیید و اجرای حذف پلی‌لیست
  const handleConfirmDelete = () => {
    if (deleteTargetId) {
      onDeletePlaylist(deleteTargetId);
      if (activePlaylistId === deleteTargetId) setActivePlaylistId(null);
    }
    setDeleteTargetId(null);
  };

  // پلی‌لیست هدف برای مودال افزودن آهنگ
  const addSongTarget = playlists.find((p) => p.id === addSongTargetId);
  const isRTL = language === 'fa';

  const openPlaylistMenu = (
    id: string,
    target: PlaylistContextTarget,
    triggerRect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> | null,
    pointer?: { x: number; y: number }
  ) => {
    const itemCount =
      target.kind === 'user'
        ? 4 + (target.playlist.songs.length > 0 ? 3 : 0)
        : 1 + (target.songs.length > 0 ? 3 : 0);
    const menuWidth = 200;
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
    setCtxMenu({ id, target, position });
  };

  const smartConfig = activeSmartList
    ? {
        recentlyAdded: {
          title: t.recentlyAdded || 'اخیراً اضافه شده',
          list: recentlyAdded,
          empty: t.noSongs || 'هیچ آهنگی وجود ندارد.',
        },
        mostPlayed: {
          title: t.mostPlayed || 'پرتکرارترین‌ها',
          list: mostPlayed,
          empty: t.noMostPlayed || 'هنوز هیچ آهنگی پخش نشده است.',
        },
        recentlyPlayed: {
          title: t.recentlyPlayed || 'اخیراً پخش شده',
          list: recentlyPlayed,
          empty: t.noRecentlyPlayed || 'هنوز هیچ آهنگی پخش نشده است.',
        },
        favorites: {
          title: t.favouriteSongs || 'آهنگ‌های محبوب',
          list: favouriteSongs,
          empty: t.noFavorites || 'هنوز آهنگی به عنوان محبوب علامت‌گذاری نشده است.',
        },
      }[activeSmartList]
    : null;

  return (
    <div style={{ width: '100%', flex: 1, overflowX: 'clip' }}>
      <AnimatePresence mode="wait" initial={false}>
        {activeSmartList && smartConfig ? (
          <motion.div
            key={`playlist-smart-${activeSmartList}`}
            initial={{ opacity: 0, x: isRTL ? -24 : 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isRTL ? -20 : 20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ width: '100%', display: 'flex', flexDirection: 'column' }}
          >
            <AllSongs
              songs={smartConfig.list}
              playlists={playlists}
              currentSong={currentSong}
              isPlaying={isPlaying}
              onPlaySongFromList={onPlaySongFromList}
              onCreatePlaylist={onCreatePlaylist}
              addToQueue={addToQueue}
              onPlayNext={onPlayNext}
              onDeleteSong={onDeleteSong ?? (() => {})}
              onUpdateSong={onUpdateSong ?? (() => {})}
              onAddSongToPlaylist={onAddSongToPlaylist ?? (() => {})}
              onToggleFavorite={onToggleFavorite}
              t={t}
              theme={theme}
              title={smartConfig.title}
              onBack={() => setActiveSmartList(null)}
              backLabel={t.playlists || 'پلی‌لیست‌ها'}
              emptyMessage={smartConfig.empty}
              glassCardCovers={glassCardCovers}
              onBulkDeleteSongs={onBulkDeleteSongs}
              confirmBeforeDelete={confirmBeforeDelete}
              defaultSortBy="default"
            />
          </motion.div>
        ) : activePlaylist ? (
          <motion.div
            key={`playlist-detail-${activePlaylist.id}`}
            initial={{ opacity: 0, x: isRTL ? -24 : 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isRTL ? -20 : 20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ width: '100%', display: 'flex', flexDirection: 'column' }}
          >
            <AllSongs
              songs={activePlaylist.songs}
              playlists={playlists}
              currentSong={currentSong}
              isPlaying={isPlaying}
              onPlaySongFromList={onPlaySongFromList}
              onCreatePlaylist={onCreatePlaylist}
              addToQueue={addToQueue}
              onPlayNext={onPlayNext}
              onDeleteSong={(songId) =>
                onUpdatePlaylistSongs(
                  activePlaylist.id,
                  activePlaylist.songs.filter((s) => s.id !== songId)
                )
              }
              onBulkDeleteSongs={(ids) => {
                const idSet = new Set(ids);
                onUpdatePlaylistSongs(
                  activePlaylist.id,
                  activePlaylist.songs.filter((s) => !idSet.has(s.id))
                );
              }}
              deleteActionLabel={t.removeFromPlaylist || 'حذف از پلی‌لیست'}
              onUpdateSong={onUpdateSong ?? (() => {})}
              onAddSongToPlaylist={onAddSongToPlaylist ?? (() => {})}
              onToggleFavorite={onToggleFavorite}
              t={t}
              theme={theme}
              title={activePlaylist.name}
              onBack={() => setActivePlaylistId(null)}
              backLabel={t.playlists || 'پلی‌لیست‌ها'}
              emptyMessage={t.noSongs || '—'}
              glassCardCovers={glassCardCovers}
              confirmBeforeDelete={confirmBeforeDelete}
              defaultSortBy="default"
              headerActions={
                <button
                  type="button"
                  onClick={() => {
                    setAddSongTargetId(activePlaylist.id);
                    setAddSongOpen(true);
                  }}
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
                    fontWeight: 600,
                    fontSize: '0.8125rem',
                    boxSizing: 'border-box',
                    whiteSpace: 'nowrap',
                    transition: 'background-color 0.15s ease, border-color 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor =
                      theme.colors.surfaceHover || 'rgba(255, 255, 255, 0.08)';
                    e.currentTarget.style.borderColor = theme.colors.primary;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = theme.colors.surface;
                    e.currentTarget.style.borderColor = theme.colors.border;
                  }}
                >
                  <Plus size={15} />
                  <span>{t.addSong}</span>
                </button>
              }
            />
          </motion.div>
        ) : (
          <motion.div
            key="playlists-main"
            ref={pageRef}
            initial={{ opacity: 0, x: isRTL ? 20 : -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isRTL ? 20 : -20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{
              flex: 1,
              width: '100%',
              padding: 'clamp(10px, 2vw, 20px) clamp(12px, 3vw, 36px) 108px',
              overflowX: 'clip',
              boxSizing: 'border-box',
              direction: isRTL ? 'rtl' : 'ltr',
            }}
          >
            <div style={{ maxWidth: '1400px', margin: '0 auto', width: '100%' }}>
      {/* بخش ۱: پلی‌لیست‌های هوشمند */}
      <div style={{ marginBottom: 24 }}>
        <h2
          style={{
            fontSize: '0.9375rem',
            fontWeight: 700,
            color: theme.colors.textSecondary,
            margin: '0 0 12px 0',
          }}
        >
          {t.smartPlaylists || 'پلی‌لیست‌های هوشمند'}
        </h2>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
            gap: 14,
          }}
        >
          <SmartPlaylistCard
            title={t.recentlyAdded || 'اخیراً اضافه شده'}
            count={recentlyAdded.length}
            icon={<Clock size={18} />}
            iconBg="rgba(10, 132, 255, 0.15)"
            iconColor="#0a84ff"
            songs={recentlyAdded}
            emptyText={t.noSongs || 'آهنگی موجود نیست'}
            onClick={() => setActiveSmartList('recentlyAdded')}
            onQuickPlay={() =>
              recentlyAdded.length > 0 && onPlaySongFromList(recentlyAdded[0], recentlyAdded)
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openPlaylistMenu(
                'smart:recentlyAdded',
                {
                  kind: 'smart',
                  key: 'recentlyAdded',
                  title: t.recentlyAdded || 'اخیراً اضافه شده',
                  songs: recentlyAdded,
                },
                null,
                { x: e.clientX, y: e.clientY }
              );
            }}
            theme={theme}
            t={t}
            language={language}
            isActive={Boolean(currentSong && recentlyAdded.some((s) => s.id === currentSong.id))}
          />
          <SmartPlaylistCard
            title={t.mostPlayed || 'پرتکرارترین‌ها'}
            count={mostPlayed.length}
            icon={<Flame size={18} />}
            iconBg="rgba(255, 149, 0, 0.15)"
            iconColor="#ff9500"
            songs={mostPlayed}
            emptyText={t.noMostPlayed || 'هنوز هیچ آهنگی پخش نشده است.'}
            onClick={() => setActiveSmartList('mostPlayed')}
            onQuickPlay={() =>
              mostPlayed.length > 0 && onPlaySongFromList(mostPlayed[0], mostPlayed)
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openPlaylistMenu(
                'smart:mostPlayed',
                {
                  kind: 'smart',
                  key: 'mostPlayed',
                  title: t.mostPlayed || 'پرتکرارترین‌ها',
                  songs: mostPlayed,
                },
                null,
                { x: e.clientX, y: e.clientY }
              );
            }}
            theme={theme}
            t={t}
            language={language}
            isActive={Boolean(currentSong && mostPlayed.some((s) => s.id === currentSong.id))}
          />
          <SmartPlaylistCard
            title={t.recentlyPlayed || 'اخیراً پخش شده'}
            count={recentlyPlayed.length}
            icon={<History size={18} />}
            iconBg="rgba(94, 92, 230, 0.15)"
            iconColor="#5e5ce6"
            songs={recentlyPlayed}
            emptyText={t.noRecentlyPlayed || 'با پخش آهنگ‌ها، تاریخچه در اینجا ثبت می‌شود'}
            onClick={() => setActiveSmartList('recentlyPlayed')}
            onQuickPlay={() =>
              recentlyPlayed.length > 0 &&
              onPlaySongFromList(recentlyPlayed[0], recentlyPlayed)
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openPlaylistMenu(
                'smart:recentlyPlayed',
                {
                  kind: 'smart',
                  key: 'recentlyPlayed',
                  title: t.recentlyPlayed || 'اخیراً پخش شده',
                  songs: recentlyPlayed,
                },
                null,
                { x: e.clientX, y: e.clientY }
              );
            }}
            theme={theme}
            t={t}
            language={language}
            isActive={Boolean(currentSong && recentlyPlayed.some((s) => s.id === currentSong.id))}
          />
          <SmartPlaylistCard
            title={t.favouriteSongs || 'آهنگ‌های محبوب'}
            count={favouriteSongs.length}
            icon={<Heart size={18} fill="#ff3b30" />}
            iconBg="rgba(255, 59, 48, 0.15)"
            iconColor="#ff3b30"
            songs={favouriteSongs}
            emptyText={t.noFavorites || 'برای افزودن آهنگ به اینجا، روی آیکون قلب کلیک کنید'}
            onClick={() => setActiveSmartList('favorites')}
            onQuickPlay={() =>
              favouriteSongs.length > 0 &&
              onPlaySongFromList(favouriteSongs[0], favouriteSongs)
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openPlaylistMenu(
                'smart:favorites',
                {
                  kind: 'smart',
                  key: 'favorites',
                  title: t.favouriteSongs || 'آهنگ‌های محبوب',
                  songs: favouriteSongs,
                },
                null,
                { x: e.clientX, y: e.clientY }
              );
            }}
            theme={theme}
            t={t}
            language={language}
            isActive={Boolean(currentSong && favouriteSongs.some((s) => s.id === currentSong.id))}
          />
        </div>
      </div>

      {/* بخش ۲: پلی‌لیست‌های شخصی کاربر */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <h2
          style={{
            fontSize: '0.9375rem',
            fontWeight: 700,
            color: theme.colors.textSecondary,
            margin: 0,
          }}
        >
          {t.myPlaylists || 'پلی‌لیست‌های من'}
        </h2>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'flex',
              backgroundColor: theme.colors.background,
              border: `1px solid ${theme.colors.border}`,
              borderRadius: theme.radius.md,
              padding: 3,
            }}
          >
            <ViewToggle
              active={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
              icon={<LayoutGrid size={16} />}
              theme={theme}
            />
            <ViewToggle
              active={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              icon={<List size={16} />}
              theme={theme}
            />
          </div>

          <button
            onClick={() => setCreateOpen(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: theme.colors.primary,
              color: '#fff',
              border: 'none',
              padding: '9px 16px',
              borderRadius: theme.radius.md,
              cursor: 'pointer',
              fontWeight: 'bold',
              fontSize: '0.8438rem',
              boxShadow: `0 2px 10px ${theme.colors.primary}44`,
              transition: 'filter 0.15s ease, opacity 0.15s ease, scale 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
              whiteSpace: 'nowrap',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.filter = 'brightness(1.12)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.filter = 'none';
            }}
          >
            <Plus size={17} /> {t.createPlaylist}
          </button>
        </div>
      </div>

      {playlists.length === 0 ? (
        <p style={{ color: theme.colors.textSecondary }}>{t.noPlaylists || '—'}</p>
      ) : viewMode === 'grid' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, clamp(138px, 21vw, 195px)), 1fr))',
            gap: 'clamp(10px, 2vw, 16px)',
          }}
        >
          {playlists.map((playlist) => (
            <PlaylistCard
              key={playlist.id}
              playlist={playlist}
              isActive={Boolean(currentSong && playlist.songs.some((s) => s.id === currentSong.id))}
              onOpen={() => setActivePlaylistId(playlist.id)}
              menuOpen={activeMenuId === playlist.id}
              onToggleMenu={(e) => {
                e.stopPropagation();
                if (activeMenuId === playlist.id) {
                  setCtxMenu(null);
                  return;
                }
                openPlaylistMenu(
                  playlist.id,
                  { kind: 'user', playlist },
                  e.currentTarget.getBoundingClientRect()
                );
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openPlaylistMenu(playlist.id, { kind: 'user', playlist }, null, {
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
              theme={theme}
              t={t}
              menuRef={(el) => (menuRefs.current[playlist.id] = el)}
            />
          ))}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {playlists.map((playlist) => (
            <PlaylistRow
              key={playlist.id}
              playlist={playlist}
              isActive={Boolean(currentSong && playlist.songs.some((s) => s.id === currentSong.id))}
              onOpen={() => setActivePlaylistId(playlist.id)}
              menuOpen={activeMenuId === playlist.id}
              onToggleMenu={(e) => {
                e.stopPropagation();
                if (activeMenuId === playlist.id) {
                  setCtxMenu(null);
                  return;
                }
                openPlaylistMenu(
                  playlist.id,
                  { kind: 'user', playlist },
                  e.currentTarget.getBoundingClientRect()
                );
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openPlaylistMenu(playlist.id, { kind: 'user', playlist }, null, {
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
              theme={theme}
              t={t}
              menuRef={(el) => (menuRefs.current[playlist.id] = el)}
            />
          ))}
        </div>
      )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* منوی شناور راست‌کلیک / سه‌نقطه پلی‌لیست‌ها */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {ctxMenu && (
              <motion.div
                key={`pl-ctx-${ctxMenu.id}`}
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
                  minWidth: 196,
                  maxWidth: 'calc(100vw - 24px)',
                  direction: isRTL ? 'rtl' : 'ltr',
                  fontFamily: theme.fonts?.main,
                }}
              >
                <MenuItem
                  icon={<FolderOpen size={15} />}
                  label={t.open || (isRTL ? 'باز کردن' : 'Open')}
                  onClick={() => {
                    if (ctxMenu.target.kind === 'user') {
                      setActiveSmartList(null);
                      setActivePlaylistId(ctxMenu.target.playlist.id);
                    } else {
                      setActivePlaylistId(null);
                      setActiveSmartList(ctxMenu.target.key);
                    }
                    setCtxMenu(null);
                  }}
                  theme={theme}
                />
                {(() => {
                  const targetSongs =
                    ctxMenu.target.kind === 'user'
                      ? ctxMenu.target.playlist.songs
                      : ctxMenu.target.songs;
                  if (targetSongs.length === 0) return null;
                  return (
                    <>
                      <MenuItem
                        icon={<Play size={15} />}
                        label={t.playAll || 'پخش همه'}
                        onClick={() => {
                          onPlaySongFromList(targetSongs[0], targetSongs);
                          setCtxMenu(null);
                        }}
                        theme={theme}
                      />
                      {onPlayNext && (
                        <MenuItem
                          icon={<SkipForward size={15} />}
                          label={t.playNext || 'پخش بعدی'}
                          onClick={() => {
                            onPlayNext(targetSongs);
                            setCtxMenu(null);
                          }}
                          theme={theme}
                        />
                      )}
                      <MenuItem
                        icon={<ListPlus size={15} />}
                        label={t.addToQueue || 'افزودن به صف'}
                        onClick={() => {
                          targetSongs.forEach((s) => addToQueue(s));
                          setCtxMenu(null);
                        }}
                        theme={theme}
                      />
                    </>
                  );
                })()}
                {ctxMenu.target.kind === 'user' && (
                  <>
                    <div
                      style={{
                        height: '1px',
                        backgroundColor: theme.colors.border,
                        margin: '4px 6px',
                      }}
                    />
                    <MenuItem
                      icon={<Edit2 size={15} />}
                      label={t.renamePlaylist}
                      onClick={() => {
                        if (ctxMenu.target.kind !== 'user') return;
                        setRenameTargetId(ctxMenu.target.playlist.id);
                        setRenameValue(ctxMenu.target.playlist.name);
                        setRenameOpen(true);
                        setCtxMenu(null);
                      }}
                      theme={theme}
                    />
                    <MenuItem
                      icon={<Plus size={15} />}
                      label={t.addSong}
                      onClick={() => {
                        if (ctxMenu.target.kind !== 'user') return;
                        setAddSongTargetId(ctxMenu.target.playlist.id);
                        setAddSongOpen(true);
                        setCtxMenu(null);
                      }}
                      theme={theme}
                    />
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      label={t.deletePlaylist}
                      onClick={() => {
                        if (ctxMenu.target.kind !== 'user') return;
                        setDeleteTargetId(ctxMenu.target.playlist.id);
                        setCtxMenu(null);
                      }}
                      color={theme.colors.danger}
                      theme={theme}
                    />
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <NameModal
        open={renameOpen}
        title={t.renamePlaylist}
        value={renameValue}
        onChange={setRenameValue}
        onClose={() => {
          setRenameOpen(false);
          setRenameTargetId(null);
        }}
        onConfirm={handleSaveRename}
        confirmLabel={t.save}
        theme={theme}
        t={t}
      />

      <NameModal
        open={createOpen}
        title={t.createPlaylist}
        value={createValue}
        onChange={setCreateValue}
        onClose={() => {
          setCreateOpen(false);
          setCreateValue('');
        }}
        onConfirm={handleCreate}
        placeholder={t.playlistName}
        confirmLabel={t.create}
        theme={theme}
        t={t}
      />

      <AddSongModal
        open={addSongOpen}
        onClose={() => {
          setAddSongOpen(false);
          setAddSongTargetId(null);
        }}
        allSongs={allSongs}
        existingIds={addSongTarget?.songs.map((s) => s.id) ?? []}
        onConfirm={handleAddSongsConfirm}
        theme={theme}
        t={t}
      />

      <Modal
        open={deleteTargetId !== null}
        onClose={() => setDeleteTargetId(null)}
        theme={theme}
      >
        <h2 style={{ marginBottom: 12, fontSize: '1.25rem', color: theme.colors.textPrimary }}>
          {t.deletePlaylist}
        </h2>
        <p style={{ marginBottom: 20, color: theme.colors.textSecondary }}>
          {t.deletePlaylistConfirm}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <ModalButton onClick={() => setDeleteTargetId(null)} theme={theme}>
            {t.cancel}
          </ModalButton>
          <ModalButton primary onClick={handleConfirmDelete} theme={theme}>
            {t.deletePlaylist}
          </ModalButton>
        </div>
      </Modal>
    </div>
  );
};