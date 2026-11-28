import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Camera, HardDrive, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import type { Song } from '../types';
import { CoverImage } from './CoverImage';
import { blobToCompactDataUrl, createFallbackCoverSvg } from '../utils/audioMetadata';
import { buildUpdatedSongFromForm } from '../utils/songEdit';
import {
  detectSongFileWriteTarget,
  persistSongMetadataToOriginalFile,
  type SongFileWriteTarget,
} from '../utils/songFileWriter';
import { withAlpha } from '../utils/color';

interface EditSongModalProps {
  isOpen: boolean;
  onClose: () => void;
  song: Song | null;
  onSave: (updatedSong: Song) => void;
  theme: any;
  t: any;
}

/**
 * مودال ویرایش تگ‌ها، پوشه، متن ترانه و کاور آهنگ
 * با پشتیبانی مستقیم از بازنویسی تگ‌ها درون خود فایل صوتی اصلی (MP3 / FLAC / WAV)
 */
export const EditSongModal: React.FC<EditSongModalProps> = ({
  isOpen,
  onClose,
  song,
  onSave,
  theme,
  t,
}) => {
  const [formData, setFormData] = useState<Partial<Song>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isCoverDragOver, setIsCoverDragOver] = useState(false);
  const [isWritingDisk, setIsWritingDisk] = useState(false);
  const [diskWriteError, setDiskWriteError] = useState<string | null>(null);
  const [writeToOriginalFile, setWriteToOriginalFile] = useState(true);
  const [writeCapability, setWriteCapability] = useState<{
    target: SongFileWriteTarget;
    writable: boolean;
    reasonKey?: string;
  }>({ target: 'none', writable: false });

  const fileInputRef = useRef<HTMLInputElement>(null);

  /** پر کردن مقادیر اولیه فرم فقط هنگام باز شدن مودال یا تغییر آهنگ انتخابی */
  useEffect(() => {
    if (!isOpen || !song) return;

    let cancelled = false;
    setFormError(null);
    setImageError(null);
    setIsCoverDragOver(false);
    setIsWritingDisk(false);
    setDiskWriteError(null);
    setWriteToOriginalFile(true);
    setFormData({
      name: song.name || '',
      artist: song.artist || '',
      album: song.album || '',
      folder: song.folder || '',
      year: song.year || '',
      lyrics: song.lyrics || '',
      cover: song.cover || '',
    });

    void detectSongFileWriteTarget(song).then((cap) => {
      if (!cancelled) {
        setWriteCapability(cap);
        setWriteToOriginalFile(cap.writable);
      }
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, song?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isWritingDisk) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isWritingDisk, onClose]);

  const applyCoverFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setImageError(t.imageFileError || 'لطفاً یک فایل تصویری معتبر انتخاب کنید.');
      return;
    }

    setImageError(null);
    const compactDataUrl = await blobToCompactDataUrl(file);
    if (compactDataUrl) {
      setFormData((prev) => ({ ...prev, cover: compactDataUrl }));
    } else {
      setImageError(t.imageProcessError || 'خواندن یا پردازش این تصویر ناموفق بود.');
    }
  };

  /** تغییر تصویر کاور با تبدیل استاندارد JPEG برای سازگاری کامل با تگ فایل صوتی */
  const handleCoverFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await applyCoverFile(file);
  };

  /** بازنشانی کاور به کاور قبلی آهنگ */
  const handleResetCover = () => {
    if (song) {
      setImageError(null);
      setFormData((prev) => ({ ...prev, cover: song.cover || '' }));
    }
  };

  /** حذف کاور سفارشی و جایگزینی با کاور پیش‌فرض برنامه */
  const handleRemoveCover = () => {
    if (!song) return;
    setImageError(null);
    const titleForCover = (formData.name || '').trim() || song.name;
    setFormData((prev) => ({ ...prev, cover: createFallbackCoverSvg(titleForCover) }));
  };

  const buildUpdatedSong = (): Song | null => {
    if (!song) return null;
    const fallbackSvg = createFallbackCoverSvg((formData.name || '').trim() || song.name);
    return buildUpdatedSongFromForm(song, formData, fallbackSvg);
  };

  /** ذخیره مستقیم در فایل اصلی (در صورت پشتیبانی) و همگام‌سازی فوری کتابخانه برنامه */
  const handleSave = async () => {
    if (!song || isWritingDisk) return;
    const trimmedTitle = (formData.name ?? '').trim();
    if (!trimmedTitle) {
      setFormError(t.songNameRequired || 'نام آهنگ نمی‌تواند خالی باشد.');
      return;
    }

    setFormError(null);
    setDiskWriteError(null);

    const updated = buildUpdatedSong();
    if (!updated) return;

    if (!writeCapability.writable || !writeToOriginalFile) {
      onSave(updated);
      onClose();
      return;
    }

    setIsWritingDisk(true);
    try {
      const result = await persistSongMetadataToOriginalFile(song, updated);
      if (!result.written) {
        setDiskWriteError(
          `${t.saveDiskWriteFailed || 'نوشتن روی فایل اصلی ناموفق بود:'} ${
            result.error || 'Unknown error'
          }`
        );
        setIsWritingDisk(false);
        return;
      }

      onSave(result.updatedSong);
      setIsWritingDisk(false);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected error';
      setDiskWriteError(`${t.saveDiskWriteFailed || 'نوشتن روی فایل اصلی ناموفق بود:'} ${message}`);
      setIsWritingDisk(false);
    }
  };

  const handleSaveAppOnlyFallback = () => {
    if (!song || isWritingDisk) return;
    const trimmedTitle = (formData.name ?? '').trim();
    if (!trimmedTitle) {
      setFormError(t.songNameRequired || 'نام آهنگ نمی‌تواند خالی باشد.');
      return;
    }
    const updated = buildUpdatedSong();
    if (updated) {
      onSave(updated);
    }
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSave();
    }
  };

  if (typeof document === 'undefined') return null;

  const primaryColor = theme.colors.primary || '#0a84ff';
  const hasCustomImageCover = Boolean(
    formData.cover && !formData.cover.startsWith('data:image/svg+xml')
  );

  const unavailableReasonText =
    !writeCapability.writable && writeCapability.reasonKey
      ? t[writeCapability.reasonKey] ||
        (writeCapability.reasonKey === 'saveDiskUnavailableFormat'
          ? 'نوشتن مستقیم تگ روی فایل اصلی فعلاً برای فایل‌های MP3، FLAC و WAV پشتیبانی می‌شود.'
          : writeCapability.reasonKey === 'saveDiskWritePermissionMissing'
          ? 'دسترسی نوشتن روی فایل در این محیط یا پوشه فعال نیست.'
          : writeCapability.reasonKey === 'saveDiskUnavailableNoPath'
          ? 'این آهنگ مسیر مستقیمی روی هارد ندارد.'
          : 'این آهنگ دسترسی مستقیم به فایل اصلی ندارد؛ تغییرات داخل برنامه ثبت می‌شوند.')
      : null;

  return createPortal(
    <AnimatePresence>
      {isOpen && song && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          onClick={() => {
            if (!isWritingDisk) onClose();
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999999,
            padding: '16px',
            boxSizing: 'border-box',
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: theme.colors.surfaceSolid || theme.colors.surface,
              padding: '24px 20px',
              borderRadius: theme.radius.lg,
              width: '100%',
              maxWidth: '450px',
              maxHeight: '90vh',
              overflowY: 'auto',
              border: `1px solid ${theme.colors.border}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
              boxSizing: 'border-box',
              position: 'relative',
            }}
          >
            {/* هدر مودال */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <button
                type="button"
                disabled={isWritingDisk}
                onClick={onClose}
                style={{
                  ...btnSecondaryStyle(theme),
                  opacity: isWritingDisk ? 0.5 : 1,
                  cursor: isWritingDisk ? 'not-allowed' : 'pointer',
                }}
              >
                {t.cancel}
              </button>

              <h2
                style={{
                  margin: 0,
                  fontSize: '1.0625rem',
                  color: theme.colors.textPrimary,
                  fontWeight: '700',
                  textAlign: 'center',
                }}
              >
                {t.editSong || 'ویرایش اطلاعات آهنگ'}
              </h2>

              <button
                type="button"
                disabled={isWritingDisk}
                onClick={() => {
                  void handleSave();
                }}
                style={{
                  ...btnPrimaryStyle(theme),
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  minWidth: '82px',
                  opacity: isWritingDisk ? 0.85 : 1,
                  cursor: isWritingDisk ? 'wait' : 'pointer',
                }}
              >
                {isWritingDisk && (
                  <motion.span
                    animate={{ rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Loader2 size={14} />
                  </motion.span>
                )}
                <span>{isWritingDisk ? t.saving || '...' : t.save || 'ذخیره'}</span>
              </button>
            </div>

            {/* بخش ویرایش و پیش‌نمایش کاور */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px',
                padding: '8px 0 4px 0',
              }}
            >
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsCoverDragOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsCoverDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsCoverDragOver(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) void applyCoverFile(dropped);
                }}
                title={t.changeCover || 'تغییر کاور'}
                style={{
                  position: 'relative',
                  width: '124px',
                  height: '124px',
                  borderRadius: '20px',
                  overflow: 'hidden',
                  cursor: 'pointer',
                  border: `2px solid ${isCoverDragOver ? primaryColor : theme.colors.border}`,
                  boxShadow: theme.shadows.medium,
                  backgroundColor: 'rgba(0,0,0,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'border-color 0.16s ease',
                }}
              >
                <CoverImage
                  src={formData.cover}
                  alt=""
                  iconSize={42}
                  iconColor={theme.colors.textSecondary}
                  fallbackBg="rgba(0,0,0,0.2)"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />

                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    backgroundColor: isCoverDragOver ? 'rgba(0, 0, 0, 0.58)' : 'rgba(0, 0, 0, 0.4)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    color: '#ffffff',
                    transition: 'background-color 0.18s ease',
                  }}
                >
                  <Camera size={24} />
                  <span style={{ fontSize: '0.6875rem', fontWeight: '600' }}>
                    {t.changeCover || 'تغییر کاور'}
                  </span>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  void handleCoverFileChange(e);
                }}
                style={{ display: 'none' }}
              />

              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                }}
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    ...btnSecondaryStyle(theme),
                    fontSize: '0.75rem',
                    padding: '6px 12px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Camera size={14} />
                  <span>{t.uploadFromDevice || 'انتخاب عکس'}</span>
                </button>

                {hasCustomImageCover && (
                  <button
                    type="button"
                    onClick={handleRemoveCover}
                    style={{
                      ...btnSecondaryStyle(theme),
                      fontSize: '0.75rem',
                      padding: '6px 12px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      color: theme.colors.danger || '#ff453a',
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{t.removeCover || 'حذف کاور'}</span>
                  </button>
                )}

                {formData.cover !== (song.cover || '') && (
                  <button
                    type="button"
                    onClick={handleResetCover}
                    style={{
                      ...btnSecondaryStyle(theme),
                      fontSize: '0.75rem',
                      padding: '6px 12px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      color: theme.colors.textSecondary,
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>{t.resetCover || 'بازنشانی'}</span>
                  </button>
                )}
              </div>

              {imageError && (
                <div
                  style={{
                    fontSize: '0.75rem',
                    color: theme.colors.danger || '#ff453a',
                    textAlign: 'center',
                  }}
                >
                  {imageError}
                </div>
              )}
            </div>

            {formError && (
              <div
                role="alert"
                style={{
                  padding: '9px 12px',
                  borderRadius: '10px',
                  backgroundColor: withAlpha(theme.colors.danger || '#ff453a', 0.14),
                  border: `1px solid ${withAlpha(theme.colors.danger || '#ff453a', 0.4)}`,
                  color: theme.colors.danger || '#ff453a',
                  fontSize: '0.7813rem',
                  fontWeight: 600,
                }}
              >
                {formError}
              </div>
            )}

            {/* وضعیت نوشتن مستقیم در فایل اصلی آهنگ */}
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '12px',
                backgroundColor: writeCapability.writable
                  ? withAlpha(primaryColor, theme.isDark ? 0.12 : 0.08)
                  : theme.isDark
                  ? 'rgba(255,255,255,0.04)'
                  : 'rgba(0,0,0,0.03)',
                border: `1px solid ${
                  writeCapability.writable
                    ? withAlpha(primaryColor, 0.35)
                    : theme.colors.border
                }`,
                display: 'flex',
                flexDirection: 'column',
                gap: '5px',
              }}
            >
              {writeCapability.writable ? (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '9px',
                    cursor: isWritingDisk ? 'not-allowed' : 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={writeToOriginalFile}
                    disabled={isWritingDisk}
                    onChange={(e) => {
                      setWriteToOriginalFile(e.target.checked);
                      setDiskWriteError(null);
                    }}
                    style={{
                      marginTop: '2px',
                      width: '15px',
                      height: '15px',
                      accentColor: primaryColor,
                      cursor: isWritingDisk ? 'not-allowed' : 'pointer',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: '0.8125rem',
                        fontWeight: 700,
                        color: theme.colors.textPrimary,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <HardDrive size={14} color={primaryColor} />
                      <span>{t.saveToOriginalFileToggle || 'ثبت دائمی در فایل اصلی آهنگ'}</span>
                    </span>
                    <span
                      style={{
                        fontSize: '0.7188rem',
                        lineHeight: 1.45,
                        color: theme.colors.textSecondary,
                      }}
                    >
                      {t.saveToOriginalFileDesc ||
                        'تگ‌ها و کاور مستقیماً درون خود فایل صوتی (MP3 / FLAC / WAV) بازنویسی می‌شوند.'}
                    </span>
                  </div>
                </label>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    fontSize: '0.75rem',
                    lineHeight: 1.5,
                    color: theme.colors.textSecondary,
                  }}
                >
                  <HardDrive
                    size={15}
                    color={theme.colors.textSecondary}
                    style={{ flexShrink: 0, marginTop: '2px' }}
                  />
                  <span>{unavailableReasonText}</span>
                </div>
              )}

              {song.sourcePath && (
                <div
                  dir="ltr"
                  title={song.sourcePath}
                  style={{
                    fontSize: '0.6875rem',
                    color: theme.colors.textSecondary,
                    fontFamily: 'var(--mono)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    opacity: 0.85,
                  }}
                >
                  {song.sourcePath}
                </div>
              )}
            </div>

            {diskWriteError && (
              <div
                role="alert"
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  backgroundColor: withAlpha(theme.colors.danger || '#ff453a', 0.14),
                  border: `1px solid ${withAlpha(theme.colors.danger || '#ff453a', 0.4)}`,
                  color: theme.colors.danger || '#ff453a',
                  fontSize: '0.7813rem',
                  lineHeight: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <span>{diskWriteError}</span>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={handleSaveAppOnlyFallback}
                    style={{
                      ...btnSecondaryStyle(theme),
                      fontSize: '0.75rem',
                      padding: '5px 10px',
                      color: theme.colors.textPrimary,
                      backgroundColor: theme.colors.surface,
                    }}
                  >
                    {t.saveOnlyInAppFallback || 'ذخیره فقط در برنامه'}
                  </button>
                </div>
              </div>
            )}

            {/* فرم فیلدهای متادیتا */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={labelStyle(theme)}>{t.songName || 'نام آهنگ'}</label>
                <input
                  type="text"
                  placeholder={t.songName || 'نام آهنگ'}
                  value={formData.name || ''}
                  onKeyDown={handleInputKeyDown}
                  onChange={(e) => {
                    setFormError(null);
                    setFormData({ ...formData, name: e.target.value });
                  }}
                  style={inputStyle(theme)}
                />
              </div>

              <div>
                <label style={labelStyle(theme)}>{t.artist || 'خواننده'}</label>
                <input
                  type="text"
                  placeholder={t.unknownArtist || t.artist || 'خواننده'}
                  value={formData.artist || ''}
                  onKeyDown={handleInputKeyDown}
                  onChange={(e) => setFormData({ ...formData, artist: e.target.value })}
                  style={inputStyle(theme)}
                />
              </div>

              <div>
                <label style={labelStyle(theme)}>{t.album || 'آلبوم'}</label>
                <input
                  type="text"
                  placeholder={t.unknownAlbum || t.album || 'آلبوم'}
                  value={formData.album || ''}
                  onKeyDown={handleInputKeyDown}
                  onChange={(e) => setFormData({ ...formData, album: e.target.value })}
                  style={inputStyle(theme)}
                />
              </div>

              <div>
                <label style={labelStyle(theme)}>{t.folder || 'پوشه'}</label>
                <input
                  type="text"
                  placeholder={t.folderPlaceholder || 'مثال: راک / منتخب'}
                  value={formData.folder || ''}
                  onKeyDown={handleInputKeyDown}
                  onChange={(e) => setFormData({ ...formData, folder: e.target.value })}
                  style={inputStyle(theme)}
                />
              </div>

              <div>
                <label style={labelStyle(theme)}>{t.year || 'سال انتشار'}</label>
                <input
                  type="text"
                  placeholder={t.year || 'سال انتشار'}
                  value={formData.year || ''}
                  onKeyDown={handleInputKeyDown}
                  onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                  style={inputStyle(theme)}
                />
              </div>

              <div>
                <label style={labelStyle(theme)}>{t.lyrics || 'متن ترانه'}</label>
                <textarea
                  rows={4}
                  placeholder={t.lyricsPlaceholder || 'متن ترانه...'}
                  value={formData.lyrics || ''}
                  onChange={(e) => setFormData({ ...formData, lyrics: e.target.value })}
                  style={{
                    ...inputStyle(theme),
                    resize: 'vertical',
                    minHeight: '88px',
                    lineHeight: 1.55,
                    fontFamily: theme.fonts?.main,
                  }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

const labelStyle = (theme: any) => ({
  display: 'block',
  fontSize: '0.75rem',
  fontWeight: '600',
  marginBottom: '4px',
  color: theme.colors.textSecondary,
});

const inputStyle = (theme: any) => ({
  width: '100%',
  boxSizing: 'border-box' as const,
  padding: '10px 14px',
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border}`,
  backgroundColor: theme.colors.background,
  color: theme.colors.textPrimary,
  fontSize: '0.875rem',
  outline: 'none',
  transition: 'border-color 0.2s',
});

const btnPrimaryStyle = (theme: any) => ({
  padding: '8px 18px',
  borderRadius: theme.radius.sm,
  border: 'none',
  backgroundColor: theme.colors.primary,
  color: theme.colors.onPrimary || '#ffffff',
  cursor: 'pointer',
  fontWeight: '600',
  fontSize: '0.875rem',
  transition: 'opacity 0.16s ease, background-color 0.16s ease',
});

const btnSecondaryStyle = (theme: any) => ({
  padding: '8px 14px',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border}`,
  backgroundColor: 'transparent',
  color: theme.colors.textPrimary,
  cursor: 'pointer',
  fontWeight: '500',
  fontSize: '0.875rem',
  transition: 'background-color 0.16s ease, opacity 0.16s ease',
});