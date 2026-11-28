import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveItem } from '../../src/utils/array.ts';
import {
  insertPlayNext,
  moveSongAfterCurrentInQueue,
  peekPrioritySong,
  popPrioritySong,
  computeRemovalResumeAnchor,
  adjustAnchorAfterMove,
  resolveNextQueueStep,
  resolvePrevQueueStep,
  serializeQueueSnapshot,
  hydrateQueueSnapshot,
  isPersistedQueueSnapshot,
  shuffleQueuePreservingCurrent,
} from '../../src/player/queue.ts';
import type { Song } from '../../src/types/index.ts';

const makeSong = (id: string): Song => ({
  id,
  name: `Song ${id}`,
  artist: 'Artist',
  cover: '',
  fileUrl: `blob:${id}`,
  playCount: 0,
  addedAt: 0,
});

test('queue: جابه‌جایی آهنگ به جایگاه بعدی (Play Next)', () => {
  const songs = ['a', 'b', 'c', 'd'].map(makeSong);
  const reordered = moveItem(songs, 2, 0);
  assert.equal(reordered[0].id, 'c');
  assert.equal(reordered[1].id, 'a');
  assert.equal(reordered[2].id, 'b');
  assert.equal(reordered[3].id, 'd');
});

test('queue: جابه‌جایی تک‌پله‌ای به بالا و پایین', () => {
  const songs = ['a', 'b', 'c'].map(makeSong);
  const movedDown = moveItem(songs, 0, 1);
  assert.deepEqual(movedDown.map(s => s.id), ['b', 'a', 'c']);

  const movedUp = moveItem(songs, 2, 1);
  assert.deepEqual(movedUp.map(s => s.id), ['a', 'c', 'b']);
});

test('insertPlayNext: قرار دادن آهنگ بلافاصله بعد از آهنگ جاری در صف بدون حذف نسخه قبلی', () => {
  const [a, b, c, d, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map(makeSong);
  // آهنگ e جدید است و باید بلافاصله بعد از b (اندیس 1) قرار گیرد
  const res = insertPlayNext([a, b, c, d], b, [e], 1);
  assert.deepEqual(res.queue.map(s => s.id), ['a', 'b', 'e', 'c', 'd']);
  assert.equal(res.startSong, null);
  assert.deepEqual(res.insertedIds, ['e']);
  assert.equal(res.insertIndex, 2);
  assert.equal(res.currentIndex, 1);

  // سناریوی کاربر: در صف [a, b, c, d, e, f] وقتی a در حال پخش است و e انتخاب می‌شود:
  // e به خانه 2 (اندیس 1) اضافه می‌شود و نسخه قبلی e به خانه 6 (اندیس 5) منتقل می‌گردد
  const resKeepOriginal = insertPlayNext([a, b, c, d, e, f], a, [e], 0);
  assert.deepEqual(resKeepOriginal.queue.map(s => s.id), ['a', 'e', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(resKeepOriginal.insertIndex, 1);
  assert.equal(resKeepOriginal.currentIndex, 0);
});

test('insertPlayNext: صف خالی با آهنگ جاری یا بدون آهنگ جاری', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(makeSong);
  const withCurrent = insertPlayNext([], a, [b, c]);
  assert.deepEqual(withCurrent.queue.map(s => s.id), ['a', 'b', 'c']);
  assert.equal(withCurrent.startSong, null);
  assert.equal(withCurrent.insertIndex, 1);
  assert.equal(withCurrent.currentIndex, 0);

  const withoutCurrent = insertPlayNext([], null, [b, c]);
  assert.deepEqual(withoutCurrent.queue.map(s => s.id), ['b', 'c']);
  assert.equal(withoutCurrent.startSong?.id, 'b');
  assert.equal(withoutCurrent.insertIndex, 0);
  assert.equal(withoutCurrent.currentIndex, 0);
});

test('insertPlayNext: رعایت fallbackInsertIndex با وجود نسخه تکراری از آهنگ جاری در صف', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(makeSong);
  // آهنگ فعلی b از صف حذف شده و resumeAnchor روی 2 است، ولی نسخه دیگری از b در انتهای صف وجود دارد
  const res = insertPlayNext([a, c, d, b], b, [makeSong('x')], -1, 2);
  assert.deepEqual(res.queue.map(s => s.id), ['a', 'c', 'x', 'd', 'b']);
  assert.equal(res.insertIndex, 2);
  assert.equal(res.currentIndex, -1);
});

test('priorityNext: اولویت پخش بعدی حتی با وجود آیتم ناموجود در صف', () => {
  const songs = ['a', 'b', 'c'].map(makeSong);
  assert.equal(peekPrioritySong(['missing', 'c', 'b'], songs)?.id, 'c');

  const popped = popPrioritySong(['missing', 'c', 'b'], songs);
  assert.equal(popped.song?.id, 'c');
  assert.deepEqual(popped.remainingIds, ['b']);
});

test('moveSongAfterCurrentInQueue: انتقال آهنگ از قبل یا بعد به بلافاصله پس از آهنگ جاری', () => {
  const songs = ['a', 'b', 'c', 'd', 'e'].map(makeSong);

  // انتقال آیتم بعد از آهنگ جاری (e -> بلافاصله بعد از b)
  const fromAfter = moveSongAfterCurrentInQueue(songs, 4, 'b');
  assert.deepEqual(fromAfter.queue.map(s => s.id), ['a', 'b', 'e', 'c', 'd']);
  assert.equal(fromAfter.movedId, 'e');

  // انتقال آیتم قبل از آهنگ جاری (a -> بلافاصله بعد از c)
  const fromBefore = moveSongAfterCurrentInQueue(songs, 0, 'c');
  assert.deepEqual(fromBefore.queue.map(s => s.id), ['b', 'c', 'a', 'd', 'e']);
  assert.equal(fromBefore.movedId, 'a');

  // نبودن آهنگ جاری -> انتقال به ابتدای صف
  const noCurrent = moveSongAfterCurrentInQueue(songs, 3, 'missing');
  assert.deepEqual(noCurrent.queue.map(s => s.id), ['d', 'a', 'b', 'c', 'e']);
  assert.equal(noCurrent.movedId, 'd');

  // استفاده از fallbackInsertIndex وقتی نسخه تکراری در صف هست اما قطعه فعلی حذف شده
  const dupQueue = ['a', 'c', 'd', 'b'].map(makeSong);
  const withAnchor = moveSongAfterCurrentInQueue(dupQueue, 2, 'b', -1, 1);
  assert.deepEqual(withAnchor.queue.map(s => s.id), ['a', 'd', 'c', 'b']);
  assert.equal(withAnchor.targetIndex, 1);

  // اندیس نامعتبر -> بدون تغییر
  const invalid = moveSongAfterCurrentInQueue(songs, -1, 'b');
  assert.deepEqual(invalid.queue.map(s => s.id), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(invalid.movedId, null);
});

test('computeRemovalResumeAnchor و adjustAnchorAfterMove: حفظ نقطه ادامه هنگام حذف یا جابه‌جایی', () => {
  // حذف آهنگ جاری در وسط صف [0, 1, 2, 3, 4] (حذف 2) -> anchor = 2
  assert.equal(computeRemovalResumeAnchor(5, 2, [2]), 2);

  // حذف آهنگ غیرجاری -> anchor = null
  assert.equal(computeRemovalResumeAnchor(5, 2, [0, 4]), null);

  // حذف گروهی شامل آهنگ جاری و یک آیتم قبل از آن ([1, 2] از طول 5) -> anchor = 1
  assert.equal(computeRemovalResumeAnchor(5, 2, [1, 2]), 1);

  // حذف آخرین آیتم جاری -> anchor برابر طول جدید می‌شود تا در پایان متوقف شود
  assert.equal(computeRemovalResumeAnchor(3, 2, [2]), 2);

  // حذف مجدد وقتی از قبل resumeAnchor=2 و currentIndex=-1 داریم (حذف آیتم 0) -> anchor به 1 کاهش می‌یابد
  assert.equal(computeRemovalResumeAnchor(4, -1, [0], 2), 1);

  // خالی شدن کامل صف -> anchor = null
  assert.equal(computeRemovalResumeAnchor(2, 0, [0, 1]), null);

  // جابه‌جایی دستی آیتم‌ها با وجود anchor
  assert.equal(adjustAnchorAfterMove(2, 0, 3), 1);
  assert.equal(adjustAnchorAfterMove(2, 3, 1), 3);
  assert.equal(adjustAnchorAfterMove(null, 0, 2), null);
});

test('resolveNextQueueStep و resolvePrevQueueStep: ناوبری دقیق با تکراری‌ها و resumeAnchor', () => {
  // صف دارای دو نسخه از b است؛ آهنگ جاری قبلاً حذف شده (currentIndex=-1) و anchor=2 است
  const queue = ['b', 'a', 'c', 'd'].map(makeSong);

  const nextFromAnchor = resolveNextQueueStep(queue, -1, 'b', false, 2);
  assert.equal(nextFromAnchor.song?.id, 'c');
  assert.equal(nextFromAnchor.index, 2);

  const prevFromAnchor = resolvePrevQueueStep(queue, -1, 'b', false, 2);
  assert.equal(prevFromAnchor.song?.id, 'a');
  assert.equal(prevFromAnchor.index, 1);

  // در انتهای صف بدون loop با anchor برابر طول صف -> توقف
  const atEndNoLoop = resolveNextQueueStep(queue, -1, 'b', false, 4);
  assert.equal(atEndNoLoop.song, null);
  assert.equal(atEndNoLoop.index, -1);

  // در انتهای صف با loop -> بازگشت به ابتدا
  const atEndLoop = resolveNextQueueStep(queue, -1, 'b', true, 4);
  assert.equal(atEndLoop.song?.id, 'b');
  assert.equal(atEndLoop.index, 0);

  // قطعه فعلی معتبر روی دومین نسخه 'b' (اندیس 3)
  const dupQueue = ['b', 'a', 'b', 'c'].map(makeSong);
  const nextAfterSecondB = resolveNextQueueStep(dupQueue, 2, 'b', false);
  assert.equal(nextAfterSecondB.song?.id, 'c');
  assert.equal(nextAfterSecondB.index, 3);
});

test('shuffleQueuePreservingCurrent: حفظ آهنگ فعلی و تغییر واقعی ترتیب باقی‌مانده', () => {
  const queue = ['a', 'b', 'c', 'd', 'e'].map(makeSong);

  // قطعه فعلی در خانه 1 ('b') -> ['a', 'b'] ثابت و ['c', 'd', 'e'] بر زده می‌شود
  const mid = shuffleQueuePreservingCurrent(queue, 1, 'b', () => 0);
  assert.deepEqual(mid.queue.slice(0, 2).map(s => s.id), ['a', 'b']);
  assert.equal(mid.currentIndex, 1);
  assert.notDeepEqual(mid.queue.slice(2).map(s => s.id), ['c', 'd', 'e']);

  // قطعه فعلی در انتهای صف ('e', اندیس 4) -> به خانه 0 می‌رود و بقیه شافل می‌شوند
  const tail = shuffleQueuePreservingCurrent(queue, 4, 'e', () => 0);
  assert.equal(tail.queue[0].id, 'e');
  assert.equal(tail.currentIndex, 0);
  assert.equal(tail.queue.length, 5);
  assert.notDeepEqual(tail.queue.slice(1).map(s => s.id), ['a', 'b', 'c', 'd']);

  // بدون قطعه فعلی در صف -> شافل کل صف و تغییر ترتیب
  const detached = shuffleQueuePreservingCurrent(queue, -1, 'missing', () => 0);
  assert.equal(detached.currentIndex, -1);
  assert.equal(detached.queue.length, 5);
  assert.notDeepEqual(detached.queue.map(s => s.id), ['a', 'b', 'c', 'd', 'e']);
});

test('serializeQueueSnapshot & hydrateQueueSnapshot: بازیابی کامل صف و اندیس آهنگ جاری پس از بسته‌شدن برنامه', () => {
  const library = ['a', 'b', 'c', 'd'].map((id) => ({
    ...makeSong(id),
    fileUrl: `fresh://${id}`,
  }));
  const snapshot = serializeQueueSnapshot(
    ['a', 'b', 'c', 'd'].map(makeSong),
    1,
    null,
    [2, 99]
  );

  assert.equal(isPersistedQueueSnapshot(snapshot), true);
  assert.deepEqual(snapshot, {
    songIds: ['a', 'b', 'c', 'd'],
    currentIndex: 1,
    pendingResumeAnchor: null,
    priorityIndices: [2],
  });

  const hydrated = hydrateQueueSnapshot(snapshot, library, 'b');
  assert.deepEqual(hydrated.queue.map((s) => s.id), ['a', 'b', 'c', 'd']);
  assert.equal(hydrated.queue[1].fileUrl, 'fresh://b');
  assert.equal(hydrated.currentIndex, 1);
  assert.equal(hydrated.pendingResumeAnchor, null);
  assert.deepEqual(hydrated.priorityIndices, [2]);
});

test('hydrateQueueSnapshot: حفظ ترتیب و اصلاح اندیس هنگام حذف بخشی از کتابخانه یا نداشتن آهنگ جاری', () => {
  const snapshot = serializeQueueSnapshot(
    ['a', 'b', 'c', 'd'].map(makeSong),
    2,
    null,
    [3]
  );

  // آهنگ 'a' حذف شده است: 'c' باید به اندیس 1 و اولویت 'd' به اندیس 2 منتقل شود
  const partialLib = ['b', 'c', 'd'].map(makeSong);
  const partialHydrated = hydrateQueueSnapshot(snapshot, partialLib, 'c');
  assert.deepEqual(partialHydrated.queue.map((s) => s.id), ['b', 'c', 'd']);
  assert.equal(partialHydrated.currentIndex, 1);
  assert.deepEqual(partialHydrated.priorityIndices, [2]);

  // آهنگ جاری حذف شده یا بازیابی موقعیت خاموش است -> صف خالی نمی‌شود و جایگاه ادامه حفظ می‌گردد
  const noCurrentHydrated = hydrateQueueSnapshot(snapshot, partialLib, null);
  assert.deepEqual(noCurrentHydrated.queue.map((s) => s.id), ['b', 'c', 'd']);
  assert.equal(noCurrentHydrated.currentIndex, -1);
  assert.equal(noCurrentHydrated.pendingResumeAnchor, 1);

  // اسنپ‌شات نامعتبر رد می‌شود
  assert.equal(isPersistedQueueSnapshot({ songIds: [123], currentIndex: 0 }), false);
  assert.equal(isPersistedQueueSnapshot(null), false);
});
