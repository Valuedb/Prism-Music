import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBrowserFolderLocationId,
  buildBrowserSourceKey,
  computeBrowserFolderSyncPlan,
  formatFolderBreadcrumb,
  inferFolderLocationNameFromFiles,
  isIgnoredFolderName,
} from '../../src/utils/smartLibraryScanner.ts';

test('isIgnoredFolderName filters system, trash, and hidden metadata folders', () => {
  assert.equal(isIgnoredFolderName(''), true);
  assert.equal(isIgnoredFolderName('   '), true);
  assert.equal(isIgnoredFolderName('$RECYCLE.BIN'), true);
  assert.equal(isIgnoredFolderName('System Volume Information'), true);
  assert.equal(isIgnoredFolderName('__MACOSX'), true);
  assert.equal(isIgnoredFolderName('.Trash-1000'), true);
  assert.equal(isIgnoredFolderName('node_modules'), true);

  assert.equal(isIgnoredFolderName('Persian Rock'), false);
  assert.equal(isIgnoredFolderName('2025 Albums'), false);
});

test('formatFolderBreadcrumb separates nested folder leaf name from parent path', () => {
  assert.deepEqual(formatFolderBreadcrumb('Music'), {
    displayName: 'Music',
  });

  assert.deepEqual(formatFolderBreadcrumb('Music/Rock/Live 2024'), {
    displayName: 'Live 2024',
    parentLabel: 'Music / Rock',
  });

  assert.deepEqual(formatFolderBreadcrumb('D:\\Audio\\Archive\\Favorites'), {
    displayName: 'Favorites',
    parentLabel: 'D: / Audio / Archive',
  });
});

test('inferFolderLocationNameFromFiles extracts root directory from webkitRelativePath', () => {
  const f1 = { name: 'track.mp3', webkitRelativePath: 'My Music/Pop/track.mp3' } as unknown as File;
  const f2 = { name: 'other.mp3' } as unknown as File;

  assert.equal(inferFolderLocationNameFromFiles([f2, f1]), 'My Music');
  assert.equal(inferFolderLocationNameFromFiles([f2]), 'Music Folder');
});

test('buildBrowserFolderLocationId produces stable browser-folder identifiers', () => {
  assert.equal(buildBrowserFolderLocationId('My Music Library'), 'browser-folder://my-music-library');
  assert.equal(buildBrowserFolderLocationId('موزیک‌های جدید'), 'browser-folder://موزیکهای-جدید');
  assert.equal(buildBrowserFolderLocationId('   '), 'browser-folder://music');
});

test('computeBrowserFolderSyncPlan detects newly added files, keeps edited tracks untouched, and removes deleted tracks', () => {
  const locationId = 'browser-folder://my-music';
  const keepKey = buildBrowserSourceKey(locationId, '/My Music/keep.mp3', 'keep.mp3');
  const deletedKey = buildBrowserSourceKey(locationId, 'My Music/deleted.mp3', 'deleted.mp3');

  const existingSongs = [
    { id: 's-keep', sourcePath: keepKey, linkedFolderPath: locationId },
    { id: 's-deleted', sourcePath: deletedKey, linkedFolderPath: locationId },
    { id: 's-other', sourcePath: 'browser-folder://other/other.mp3', linkedFolderPath: 'browser-folder://other' },
  ];

  const incoming = [
    { file: { name: 'keep.mp3' }, relativePath: 'My Music/keep.mp3' },
    { file: { name: 'new-track.flac' }, relativePath: 'My Music/Rock/new-track.flac' },
  ];

  const plan = computeBrowserFolderSyncPlan(incoming, existingSongs, locationId);
  assert.equal(plan.unchangedCount, 1);
  assert.deepEqual(plan.removedIds, ['s-deleted']);
  assert.deepEqual(
    plan.newItems.map((i) => i.file.name),
    ['new-track.flac']
  );
});

