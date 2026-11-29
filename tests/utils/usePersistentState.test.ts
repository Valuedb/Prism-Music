import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePersistTransition } from '../../src/hooks/usePersistentState.ts';

describe('usePersistentState StrictMode & hydration transitions', () => {
  it('returns noop on StrictMode remount when initial value reference is unchanged', () => {
    const initialSongs: unknown[] = [];
    const unsetSentinel = Symbol('unset');

    // Pass 1 (initial mount)
    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: initialSongs },
        unsetSentinel,
        'musicLibrary',
        initialSongs
      ),
      'noop'
    );

    // Pass 2 (React StrictMode effect re-run before IndexedDB hydration completes)
    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: initialSongs },
        unsetSentinel,
        'musicLibrary',
        initialSongs
      ),
      'noop'
    );
  });

  it('returns adopted when async IndexedDB hydration delivers saved songs', () => {
    const initialSongs: unknown[] = [];
    const dbSongs = [{ id: '1', name: 'Track 1', fileUrl: 'media://local?path=a.mp3' }];

    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: initialSongs },
        dbSongs,
        'musicLibrary',
        dbSongs
      ),
      'adopted'
    );

    // Subsequent identical commit stays a noop
    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: dbSongs },
        Symbol('unset'),
        'musicLibrary',
        dbSongs
      ),
      'noop'
    );
  });

  it('returns dirty only when value changes to a real user/library update', () => {
    const dbSongs = [{ id: '1', name: 'Track 1', fileUrl: 'media://local?path=a.mp3' }];
    const nextSongs = [
      ...dbSongs,
      { id: '2', name: 'Track 2', fileUrl: 'media://local?path=b.mp3' },
    ];

    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: dbSongs },
        Symbol('unset'),
        'musicLibrary',
        nextSongs
      ),
      'dirty'
    );
  });

  it('distinguishes key transitions cleanly', () => {
    const empty: unknown[] = [];
    assert.equal(
      evaluatePersistTransition(
        { key: 'musicLibrary', value: empty },
        Symbol('unset'),
        'playlists',
        empty
      ),
      'key-changed'
    );
  });
});
