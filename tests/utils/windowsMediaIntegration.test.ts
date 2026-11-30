import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildMediaSessionArtwork } from '../../src/utils/mediaSession.ts';
import { extractOpenedAudioFiles, isMiniPlayerMode } from '../../src/utils/tauriBridge.ts';

describe('Windows media player integration helpers', () => {
  it('builds valid MediaMetadata artwork from raster covers and falls back for SVG placeholders', () => {
    const pngArt = buildMediaSessionArtwork('data:image/png;base64,iVBORw0KGgo=');
    assert.equal(pngArt.length, 5);
    assert.equal(pngArt[0]?.type, 'image/png');
    assert.equal(pngArt[0]?.src, 'data:image/png;base64,iVBORw0KGgo=');

    const jpgArt = buildMediaSessionArtwork('https://cdn.example.com/cover.jpg');
    assert.equal(jpgArt[0]?.type, 'image/jpeg');

    const svgFallback = buildMediaSessionArtwork('data:image/svg+xml;utf8,<svg></svg>');
    assert.deepEqual(
      svgFallback.map((item) => item.src),
      ['/app-icon.png', '/app-icon.png']
    );
    assert.equal(svgFallback[0]?.type, 'image/png');

    const emptyFallback = buildMediaSessionArtwork('');
    assert.equal(emptyFallback[0]?.src, '/app-icon.png');
  });

  it('filters Windows CLI/single-instance args to supported audio files only', () => {
    const parsed = extractOpenedAudioFiles([
      '--minimized',
      'C:\\Windows\\System32\\readme.txt',
      'D:\\Music\\Amir Tataloo - Shabe Tire.mp3',
      'E:\\Lossless\\track.FLAC',
      'D:\\Folder',
    ]);

    assert.deepEqual(parsed, [
      {
        path: 'D:\\Music\\Amir Tataloo - Shabe Tire.mp3',
        name: 'Amir Tataloo - Shabe Tire.mp3',
      },
      {
        path: 'E:\\Lossless\\track.FLAC',
        name: 'track.FLAC',
      },
    ]);
  });

  it('detects mini-player window mode from URL query string safely', () => {
    assert.equal(isMiniPlayerMode(), false);

    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: { location: { search: string } } }).window = {
        location: { search: '?mode=mini-player' },
      };
      assert.equal(isMiniPlayerMode(), true);

      (globalThis as { window?: { location: { search: string } } }).window = {
        location: { search: '?mode=main' },
      };
      assert.equal(isMiniPlayerMode(), false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
