import type { Song } from '../types/index.ts';

const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  aac: 'audio/aac',
  opus: 'audio/opus',
  weba: 'audio/webm',
  webm: 'audio/webm',
  wma: 'audio/x-ms-wma',
};

export const getAudioMimeType = (filePath: string): string => {
  const clean = filePath.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXTENSION[ext] || 'audio/mpeg';
};

export const isSameOriginInlineAudioUrl = (url: string): boolean =>
  /^(blob:|data:)/i.test(url.trim());

export const isDesktopAssetAudioUrl = (url: string): boolean =>
  /^(media:|asset:)|asset\.localhost/i.test(url.trim());

/**
 * تشخیص نیاز به ساخت Blob محلی هم‌مبدأ (Same-Origin) در دسکتاپ:
 * در WebView2 / Tauri، اتصال <audio src="http://asset.localhost/..."> به Web Audio API
 * بدون هدرهای کامل CORS باعث خروجی صفر (بی‌صدا شدن کامل) در MediaElementAudioSourceNode می‌شود.
 * با خواندن بایت‌های فایل از طریق desktopRuntime و ساخت blob: URL هم‌مبدأ، اکولایزر و آنالایزر بدون افت کار می‌کنند.
 */
export const shouldResolveDesktopBlobSource = (
  song: Pick<Song, 'fileUrl' | 'sourcePath'>,
  hasReadFileBytes: boolean
): boolean => {
  if (!hasReadFileBytes || !song.sourcePath) return false;
  if (!song.fileUrl) return true;
  if (isSameOriginInlineAudioUrl(song.fileUrl)) return false;
  return true;
};

/**
 * تنظیم امن ویژگی crossOrigin روی المان صوتی قبل از مقداردهی src:
 * - برای blob: و data: حذف می‌شود تا WebView خطای غیرضروری CORS ندهد
 * - برای آدرس‌های http(s) و asset روی anonymous تنظیم می‌شود
 */
export const applyAudioCorsPolicy = (audio: HTMLAudioElement | null, url: string): void => {
  if (!audio) return;
  if (!url || isSameOriginInlineAudioUrl(url)) {
    audio.removeAttribute('crossorigin');
    return;
  }
  if (/^(https?:|asset:)/i.test(url.trim())) {
    audio.crossOrigin = 'anonymous';
  }
};

export type ReadDiskFileBytes = (filePath: string) => Promise<Uint8Array | null>;

interface CachedBlobEntry {
  key: string;
  blobUrl: string;
  sourcePath: string;
}

const buildCacheKey = (song: Pick<Song, 'id' | 'sourcePath'>): string =>
  `${song.id}::${song.sourcePath || ''}`;

export class DesktopAudioSourceCache {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CachedBlobEntry>();
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly createUrl: (blob: Blob) => string;
  private readonly revokeUrl: (url: string) => void;

  constructor(options?: {
    maxEntries?: number;
    createUrl?: (blob: Blob) => string;
    revokeUrl?: (url: string) => void;
  }) {
    this.maxEntries = Math.max(2, options?.maxEntries ?? 4);
    this.createUrl = options?.createUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
    this.revokeUrl = options?.revokeUrl ?? ((url: string) => URL.revokeObjectURL(url));
  }

  public getCached(song: Pick<Song, 'id' | 'sourcePath'>): string | null {
    const key = buildCacheKey(song);
    const hit = this.entries.get(key);
    if (!hit) return null;
    // بروزرسانی ترتیب LRU
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.blobUrl;
  }

  public async resolvePlayableUrl(
    song: Pick<Song, 'id' | 'fileUrl' | 'sourcePath'>,
    readFileBytes?: ReadDiskFileBytes,
    protectedUrls?: ReadonlySet<string>,
    options?: { forceRefresh?: boolean }
  ): Promise<string> {
    const hasReader = typeof readFileBytes === 'function';
    if (!shouldResolveDesktopBlobSource(song, hasReader) || !readFileBytes || !song.sourcePath) {
      return song.fileUrl;
    }

    const key = buildCacheKey(song);
    if (options?.forceRefresh) {
      const existing = this.entries.get(key);
      if (existing) {
        this.entries.delete(key);
        if (!protectedUrls?.has(existing.blobUrl)) {
          try {
            this.revokeUrl(existing.blobUrl);
          } catch {
            // ignore revoke failure
          }
        }
      }
    } else {
      const cached = this.getCached(song);
      if (cached) return cached;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = (async () => {
      try {
        const bytes = await readFileBytes(song.sourcePath!);
        if (!bytes || bytes.byteLength === 0) {
          return song.fileUrl;
        }
        const blob = new Blob([bytes as BlobPart], {
          type: getAudioMimeType(song.sourcePath!),
        });
        const blobUrl = this.createUrl(blob);
        this.entries.set(key, {
          key,
          blobUrl,
          sourcePath: song.sourcePath!,
        });
        this.evictOverflow(protectedUrls);
        return blobUrl;
      } catch {
        return song.fileUrl;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, task);
    return task;
  }

  private evictOverflow(protectedUrls?: ReadonlySet<string>): void {
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (this.entries.size <= this.maxEntries) break;
      if (protectedUrls?.has(entry.blobUrl)) continue;
      this.entries.delete(key);
      try {
        this.revokeUrl(entry.blobUrl);
      } catch {
        // ignore revoke failure
      }
    }
  }

  public revokeAll(): void {
    for (const entry of this.entries.values()) {
      try {
        this.revokeUrl(entry.blobUrl);
      } catch {
        // ignore revoke failure
      }
    }
    this.entries.clear();
    this.inflight.clear();
  }
}
