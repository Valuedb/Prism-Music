import type { Song } from '../types';
import { getAudioBlob, saveAudioBlob } from '../storage/mediaStore';
import { resolveFileHandleFromLinkedDirectory } from '../storage/folderHandlesStore';
import { isTagWritableFilePath, rewriteAudioFileTags } from './audioTagWriter';
import { isDesktopRuntime } from './desktopBridge';

export type SongFileWriteTarget = 'desktop-disk' | 'browser-handle' | 'indexeddb-blob' | 'none';

export interface SongFilePersistResult {
  written: boolean;
  target: SongFileWriteTarget;
  updatedSong: Song;
  error?: string;
}

const inferFileNameForBlob = (song: Song, blob: Blob): string => {
  if (song.sourcePath && /\.[a-z0-9]+$/i.test(song.sourcePath)) {
    return song.sourcePath;
  }
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('flac')) return `${song.name || 'track'}.flac`;
  if (mime.includes('wav')) return `${song.name || 'track'}.wav`;
  if (mime.includes('mpeg') || mime.includes('mp3')) return `${song.name || 'track'}.mp3`;
  if (mime.includes('mp4') || mime.includes('m4a')) return `${song.name || 'track'}.m4a`;
  if (mime.includes('ogg')) return `${song.name || 'track'}.ogg`;
  return `${song.name || 'track'}.mp3`;
};

export const detectSongFileWriteTarget = async (
  song: Song | null
): Promise<{ target: SongFileWriteTarget; writable: boolean; reasonKey?: string }> => {
  if (!song) return { target: 'none', writable: false };

  const diskPath = song.sourcePath?.trim();
  const isBrowserHandle = Boolean(
    song.linkedFolderPath?.startsWith('browser-handle://') &&
      diskPath?.startsWith('browser-handle://')
  );

  if (isDesktopRuntime()) {
    if (!diskPath) {
      const blob = await getAudioBlob(song.id);
      if (blob) {
        const inferred = inferFileNameForBlob(song, blob);
        if (isTagWritableFilePath(inferred)) {
          return { target: 'indexeddb-blob', writable: true };
        }
        return { target: 'indexeddb-blob', writable: false, reasonKey: 'saveDiskUnavailableFormat' };
      }
      return { target: 'none', writable: false, reasonKey: 'saveDiskUnavailableNoPath' };
    }
    if (!isTagWritableFilePath(diskPath)) {
      return { target: 'desktop-disk', writable: false, reasonKey: 'saveDiskUnavailableFormat' };
    }
    if (!window.desktopRuntime?.writeSongTags) {
      return { target: 'desktop-disk', writable: false, reasonKey: 'saveDiskWritePermissionMissing' };
    }
    return { target: 'desktop-disk', writable: true };
  }

  if (isBrowserHandle && diskPath) {
    if (!isTagWritableFilePath(diskPath)) {
      return { target: 'browser-handle', writable: false, reasonKey: 'saveDiskUnavailableFormat' };
    }
    return { target: 'browser-handle', writable: true };
  }

  const blob = await getAudioBlob(song.id);
  if (blob) {
    const inferred = inferFileNameForBlob(song, blob);
    if (!isTagWritableFilePath(inferred)) {
      return { target: 'indexeddb-blob', writable: false, reasonKey: 'saveDiskUnavailableFormat' };
    }
    return { target: 'indexeddb-blob', writable: true };
  }

  return { target: 'none', writable: false, reasonKey: 'saveDiskUnavailableWeb' };
};

export const persistSongMetadataToOriginalFile = async (
  originalSong: Song,
  updatedSong: Song
): Promise<SongFilePersistResult> => {
  const coverCandidate =
    updatedSong.cover && !updatedSong.cover.startsWith('data:image/svg+xml')
      ? updatedSong.cover
      : undefined;

  const fields = {
    title: updatedSong.name,
    artist: updatedSong.artist,
    album: updatedSong.album,
    year: updatedSong.year,
    lyrics: updatedSong.lyrics,
    coverDataUrl: coverCandidate,
  };

  // ۱) ذخیره مستقیم روی فایل اصلی در محیط دسکتاپ (Tauri)
  if (isDesktopRuntime() && originalSong.sourcePath?.trim()) {
    const filePath = originalSong.sourcePath.trim();
    if (!isTagWritableFilePath(filePath)) {
      return {
        written: false,
        target: 'desktop-disk',
        updatedSong,
        error: 'فرمت این فایل (خارج از MP3 / FLAC / WAV) از نوشتن مستقیم تگ پشتیبانی نمی‌کند.',
      };
    }
    if (!window.desktopRuntime?.writeSongTags) {
      return {
        written: false,
        target: 'desktop-disk',
        updatedSong,
        error: 'دسترسی نوشتن فایل در نسخه دسکتاپ فعال نیست.',
      };
    }

    const res = await window.desktopRuntime.writeSongTags({
      filePath,
      ...fields,
    });

    if (!res?.ok) {
      return {
        written: false,
        target: 'desktop-disk',
        updatedSong,
        error: res?.error || 'نوشتن روی فایل هارد ناموفق بود.',
      };
    }

    return {
      written: true,
      target: 'desktop-disk',
      updatedSong,
    };
  }

  // ۲) ذخیره مستقیم روی فایل اصلی در پوشه متصل مرورگر (File System Access API)
  if (
    originalSong.linkedFolderPath?.startsWith('browser-handle://') &&
    originalSong.sourcePath?.startsWith('browser-handle://')
  ) {
    try {
      const fileHandle = await resolveFileHandleFromLinkedDirectory(
        originalSong.linkedFolderPath,
        originalSong.sourcePath
      );
      if (!fileHandle) {
        return {
          written: false,
          target: 'browser-handle',
          updatedSong,
          error: 'فایل اصلی در پوشه متصل پیدا نشد.',
        };
      }
      if (typeof fileHandle.createWritable !== 'function') {
        return {
          written: false,
          target: 'browser-handle',
          updatedSong,
          error: 'مرورگر فعلی امکان نوشتن مستقیم روی فایل‌های پوشه را نمی‌دهد.',
        };
      }

      const file = await fileHandle.getFile();
      if (!isTagWritableFilePath(file.name)) {
        return {
          written: false,
          target: 'browser-handle',
          updatedSong,
          error: 'نوشتن مستقیم تگ فعلاً برای فایل‌های MP3، FLAC و WAV پشتیبانی می‌شود.',
        };
      }

      const existingBytes = new Uint8Array(await file.arrayBuffer());
      const updatedBytes = rewriteAudioFileTags(existingBytes, file.name, fields);
      const writable = await fileHandle.createWritable();
      await writable.write(updatedBytes);
      await writable.close();

      // همگام‌سازی کپی حافظه مرورگر در صورت وجود
      const existingBlob = await getAudioBlob(originalSong.id);
      if (existingBlob) {
        const nextBlob = new Blob([new Uint8Array(updatedBytes)], {
          type: file.type || existingBlob.type || 'audio/mpeg',
        });
        await saveAudioBlob(originalSong.id, nextBlob);
      }

      return {
        written: true,
        target: 'browser-handle',
        updatedSong,
      };
    } catch (err) {
      return {
        written: false,
        target: 'browser-handle',
        updatedSong,
        error: err instanceof Error ? err.message : 'نوشتن روی فایل پوشه متصل ناموفق بود.',
      };
    }
  }

  // ۳) بازنویسی بایت‌های فایل ذخیره‌شده در حافظه مرورگر (IndexedDB)
  const storedBlob = await getAudioBlob(originalSong.id);
  if (storedBlob) {
    const fileName = inferFileNameForBlob(originalSong, storedBlob);
    if (!isTagWritableFilePath(fileName)) {
      return {
        written: false,
        target: 'indexeddb-blob',
        updatedSong,
        error: 'نوشتن مستقیم تگ فعلاً برای فایل‌های MP3، FLAC و WAV پشتیبانی می‌شود.',
      };
    }
    try {
      const existingBytes = new Uint8Array(await storedBlob.arrayBuffer());
      const updatedBytes = rewriteAudioFileTags(existingBytes, fileName, fields);
      const nextBlob = new Blob([new Uint8Array(updatedBytes)], {
        type: storedBlob.type || 'audio/mpeg',
      });
      await saveAudioBlob(originalSong.id, nextBlob);
      return {
        written: true,
        target: 'indexeddb-blob',
        updatedSong,
      };
    } catch (err) {
      return {
        written: false,
        target: 'indexeddb-blob',
        updatedSong,
        error: err instanceof Error ? err.message : 'خطا در نوشتن تگ فایل صوتی.',
      };
    }
  }

  return {
    written: false,
    target: 'none',
    updatedSong,
    error: 'این آهنگ دسترسی مستقیم به فایل اصلی ندارد.',
  };
};
