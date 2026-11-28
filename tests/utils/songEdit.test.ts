import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUpdatedSongFromForm } from '../../src/utils/songEdit.ts';
import type { Song } from '../../src/types/index.ts';

const baseSong: Song = {
  id: 'song-1',
  name: 'Original Title',
  artist: 'Original Artist',
  album: 'Original Album',
  folder: 'Pop',
  year: '2022',
  lyrics: 'Some lyrics',
  cover: 'data:image/jpeg;base64,OLD',
  fileUrl: 'media://local?path=song.mp3',
  playCount: 5,
  addedAt: 1700000000000,
};

test('buildUpdatedSongFromForm updates modified fields while preserving unrelated song properties', () => {
  const updated = buildUpdatedSongFromForm(baseSong, {
    name: '  New Title  ',
    artist: '  New Artist  ',
    album: 'New Album',
    folder: 'Rock / Live',
    year: '2025',
    lyrics: 'Updated lyrics',
    cover: 'data:image/jpeg;base64,NEW',
  });

  assert.equal(updated.name, 'New Title');
  assert.equal(updated.artist, 'New Artist');
  assert.equal(updated.album, 'New Album');
  assert.equal(updated.folder, 'Rock / Live');
  assert.equal(updated.year, '2025');
  assert.equal(updated.lyrics, 'Updated lyrics');
  assert.equal(updated.cover, 'data:image/jpeg;base64,NEW');
  assert.equal(updated.playCount, 5);
  assert.equal(updated.fileUrl, baseSong.fileUrl);
});

test('buildUpdatedSongFromForm allows clearing optional metadata fields and replacing empty cover with fallback', () => {
  const updated = buildUpdatedSongFromForm(
    baseSong,
    {
      name: 'Kept Title',
      artist: '   ',
      album: '',
      folder: '  ',
      year: '',
      lyrics: '',
      cover: '',
    },
    'data:image/svg+xml;utf8,FALLBACK'
  );

  assert.equal(updated.name, 'Kept Title');
  assert.equal(updated.artist, '');
  assert.equal(updated.album, undefined);
  assert.equal(updated.folder, undefined);
  assert.equal(updated.year, undefined);
  assert.equal(updated.lyrics, undefined);
  assert.equal(updated.cover, 'data:image/svg+xml;utf8,FALLBACK');
});

test('buildUpdatedSongFromForm keeps existing title if blank title is passed', () => {
  const updated = buildUpdatedSongFromForm(baseSong, {
    name: '   ',
  });
  assert.equal(updated.name, 'Original Title');
});
