import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DesktopAudioSourceCache,
  applyAudioCorsPolicy,
  getAudioMimeType,
  shouldResolveDesktopBlobSource,
} from '../../src/utils/desktopAudioSource.ts';

describe('desktopAudioSource utilities', () => {
  it('maps audio extensions to proper MIME types', () => {
    assert.equal(getAudioMimeType('C:\\Music\\Track.mp3'), 'audio/mpeg');
    assert.equal(getAudioMimeType('/music/album/song.FLAC'), 'audio/flac');
    assert.equal(getAudioMimeType('/music/song.m4a?v=1'), 'audio/mp4');
    assert.equal(getAudioMimeType('/music/song.ogg'), 'audio/ogg');
    assert.equal(getAudioMimeType('/music/song.opus'), 'audio/opus');
    assert.equal(getAudioMimeType('/music/unknown.xyz'), 'audio/mpeg');
  });

  it('determines when desktop Blob resolution should occur', () => {
    assert.equal(
      shouldResolveDesktopBlobSource(
        { fileUrl: 'http://asset.localhost/C%3A%2FMusic%2Fa.mp3', sourcePath: 'C:\\Music\\a.mp3' },
        true
      ),
      true
    );
    assert.equal(
      shouldResolveDesktopBlobSource(
        { fileUrl: 'blob:http://localhost:3000/abc', sourcePath: 'C:\\Music\\a.mp3' },
        true
      ),
      false
    );
    assert.equal(
      shouldResolveDesktopBlobSource(
        { fileUrl: 'http://asset.localhost/C%3A%2FMusic%2Fa.mp3', sourcePath: undefined },
        true
      ),
      false
    );
    assert.equal(
      shouldResolveDesktopBlobSource(
        { fileUrl: 'http://asset.localhost/C%3A%2FMusic%2Fa.mp3', sourcePath: 'C:\\Music\\a.mp3' },
        false
      ),
      false
    );
  });

  it('sets or clears crossOrigin attribute safely by URL scheme', () => {
    const attrs = new Map<string, string>();
    const fakeAudio = {
      _crossOrigin: null as string | null,
      get crossOrigin() {
        return this._crossOrigin;
      },
      set crossOrigin(val: string | null) {
        this._crossOrigin = val;
        if (val === null) attrs.delete('crossorigin');
        else attrs.set('crossorigin', val);
      },
      removeAttribute(name: string) {
        attrs.delete(name.toLowerCase());
        if (name.toLowerCase() === 'crossorigin') this._crossOrigin = null;
      },
    } as unknown as HTMLAudioElement;

    applyAudioCorsPolicy(fakeAudio, 'http://asset.localhost/track.mp3');
    assert.equal(attrs.get('crossorigin'), 'anonymous');

    applyAudioCorsPolicy(fakeAudio, 'blob:http://localhost:3000/123');
    assert.equal(attrs.has('crossorigin'), false);
    assert.equal(fakeAudio.crossOrigin, null);
  });

  it('caches resolved Blob URLs, deduplicates inflight calls, and evicts unprotected LRU entries', async () => {
    let seq = 0;
    const revoked: string[] = [];
    const readCalls: string[] = [];
    const cache = new DesktopAudioSourceCache({
      maxEntries: 2,
      createUrl: () => `blob:test/${++seq}`,
      revokeUrl: (url) => revoked.push(url),
    });

    const reader = async (filePath: string) => {
      readCalls.push(filePath);
      return new Uint8Array([1, 2, 3]);
    };

    const s1 = { id: '1', fileUrl: 'http://asset.localhost/1.mp3', sourcePath: 'C:\\1.mp3' };
    const s2 = { id: '2', fileUrl: 'http://asset.localhost/2.mp3', sourcePath: 'C:\\2.mp3' };
    const s3 = { id: '3', fileUrl: 'http://asset.localhost/3.mp3', sourcePath: 'C:\\3.mp3' };

    // هم‌زمان هر دو یک فایل را بخوانند -> فقط یک بار دیسک خوانده شود
    const [u1a, u1b] = await Promise.all([
      cache.resolvePlayableUrl(s1, reader),
      cache.resolvePlayableUrl(s1, reader),
    ]);
    assert.equal(u1a, 'blob:test/1');
    assert.equal(u1b, 'blob:test/1');
    assert.deepEqual(readCalls, ['C:\\1.mp3']);

    const u2 = await cache.resolvePlayableUrl(s2, reader);
    assert.equal(u2, 'blob:test/2');

    // با محافظت از u1a هنگام افزودن s3، باید s2 (غیرایمن) حذف شود نه s1
    const u3 = await cache.resolvePlayableUrl(s3, reader, new Set([u1a]));
    assert.equal(u3, 'blob:test/3');
    assert.deepEqual(revoked, [u2]);

    cache.revokeAll();
    assert.equal(revoked.includes(u1a), true);
    assert.equal(revoked.includes(u3), true);
  });

  it('falls back to original fileUrl if readFileBytes fails or returns empty', async () => {
    const cache = new DesktopAudioSourceCache({
      createUrl: () => 'blob:test/unused',
      revokeUrl: () => {},
    });
    const s = { id: 'x', fileUrl: 'http://asset.localhost/missing.mp3', sourcePath: 'C:\\missing.mp3' };

    const emptyRes = await cache.resolvePlayableUrl(s, async () => new Uint8Array(0));
    assert.equal(emptyRes, s.fileUrl);

    const errRes = await cache.resolvePlayableUrl(s, async () => {
      throw new Error('disk unavailable');
    });
    assert.equal(errRes, s.fileUrl);
  });
});
