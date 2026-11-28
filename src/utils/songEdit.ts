import type { Song } from '../types/index.ts';

/**
 * اعمال دقیق تغییرات فرم ویرایش روی آبجکت آهنگ،
 * با پشتیبانی از پاک کردن کامل فیلدهای اختیاری (آلبوم، سال، پوشه، متن ترانه و نام خواننده).
 */
export const buildUpdatedSongFromForm = (
  song: Song,
  formData: Partial<Song>,
  fallbackCover?: string
): Song => {
  const trimmedName = (formData.name ?? '').trim();
  const trimmedArtist = (formData.artist ?? '').trim();
  const trimmedAlbum = (formData.album ?? '').trim();
  const trimmedFolder = (formData.folder ?? '').trim();
  const trimmedYear = (formData.year ?? '').trim();
  const trimmedLyrics = (formData.lyrics ?? '').trim();

  let nextCover = song.cover;
  if (typeof formData.cover === 'string') {
    nextCover = formData.cover.trim() ? formData.cover : fallbackCover ?? '';
  }

  return {
    ...song,
    name: trimmedName || song.name,
    artist: trimmedArtist,
    album: trimmedAlbum || undefined,
    folder: trimmedFolder || undefined,
    year: trimmedYear || undefined,
    lyrics: trimmedLyrics || undefined,
    cover: nextCover,
  };
};
