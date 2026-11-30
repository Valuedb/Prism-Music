import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_HISTORY } from '../player/constants';
import {
  nextInOrderWithIndex,
  pickNextShuffled,
  prevInOrderWithIndex,
} from '../player/navigation';
import {
  adjustAnchorAfterMove,
  computeRemovalResumeAnchor,
  insertPlayNext,
  moveSongAfterCurrentInQueue,
  moveSongsAfterCurrentInQueue,
  resolveNextQueueStep,
  resolvePrevQueueStep,
  serializeQueueSnapshot,
  shuffleQueuePreservingCurrent,
  type HydratedQueueState,
} from '../player/queue';
import type { RepeatMode, Song } from '../types/index';
import { moveItem } from '../utils/array';
import { removeIndicesFromQueue } from '../utils/queueDrag';
import { usePersistentState } from './usePersistentState';
import { STORAGE_KEYS } from '../storage/keys';
import { writeJSON } from '../storage/safeStorage';
import { dbWriteValue } from '../storage/kvDatabase';

interface HistoryEntry {
  id: string;
  queueIndex: number;
}

const adjustIndexAfterMove = (idx: number, fromIndex: number, toIndex: number): number => {
  if (idx < 0) return -1;
  if (idx === fromIndex) return toIndex;
  if (fromIndex < toIndex && idx > fromIndex && idx <= toIndex) return idx - 1;
  if (fromIndex > toIndex && idx >= toIndex && idx < fromIndex) return idx + 1;
  return idx;
};

/**
 * حالت و منطق پخش: آهنگ فعلی، صف، اندیس دقیق آهنگ جاری در صف، شافل، تکرار و جابه‌جایی بعدی/قبلی.
 * خود عنصر <audio> در PlayerBar می‌مونه؛ این هوک فقط تصمیم می‌گیره «چی پخش بشه».
 *
 * @param songs کل کتابخانه (وقتی صف خالیه، از اینجا پخش می‌شه)
 */
export const usePlayer = (songs: readonly Song[]) => {
  const [currentSong, setCurrentSongState] = useState<Song | null>(null);
  const [queue, setQueueState] = useState<Song[]>([]);
  const [currentQueueIndex, setCurrentQueueIndexState] = useState<number>(-1);

  const [repeatMode, setRepeatMode] = usePersistentState<RepeatMode>(
    STORAGE_KEYS.repeatMode,
    'off',
    (v): v is RepeatMode => v === 'off' || v === 'all' || v === 'one'
  );
  const [isShuffle, setIsShuffleState] = usePersistentState<boolean>(
    STORAGE_KEYS.shuffle,
    false,
    (v): v is boolean => typeof v === 'boolean'
  );
  /** با هر شروع پخش یکی زیاد می‌شه تا حتی پخش مجدد همون آهنگ هم از اول شروع بشه */
  const [playToken, setPlayToken] = useState(0);

  /** رفرنس‌های همگام با state برای جلوگیری از تداخل در فراخوانی‌های پیاپی */
  const currentSongRef = useRef<Song | null>(null);
  const queueRef = useRef<Song[]>([]);
  const currentIndexRef = useRef<number>(-1);

  /** آهنگ‌های پخش‌شده در دور فعلی شافل */
  const playedIds = useRef<Set<string>>(new Set());
  /** تاریخچه‌ی پخش برای دکمه‌ی «قبلی» در حالت شافل */
  const history = useRef<HistoryEntry[]>([]);
  /** اندیس‌های اولویت‌دار «پخش بعدی» در صف تا حتی با شافل روشن هم دقیقاً آهنگ بعدی پخش شود */
  const priorityIndicesRef = useRef<number[]>([]);
  /** جایگاه رزرو ادامه‌ی پخش وقتی قطعه جاری یا نسخه‌های قبلی از صف حذف می‌شوند */
  const pendingResumeAnchorRef = useRef<number | null>(null);
  /** کش پیش‌بینی آهنگ بعدی در حالت شافل تا peekNext و playNext هم‌خوان باشند */
  const prepickedNextRef = useRef<{
    forId: string | null;
    song: Song | null;
    nextPlayed: Set<string>;
  } | null>(null);

  /** آیا کاربر یا پخش جدیدی صف را تغییر داده (جلوگیری از بازنویسی صف ذخیره‌شده پیش از بازیابی) */
  const queueTouchedRef = useRef(false);

  const persistQueueNow = useCallback(() => {
    const snapshot = serializeQueueSnapshot(
      queueRef.current,
      currentIndexRef.current,
      pendingResumeAnchorRef.current,
      priorityIndicesRef.current
    );
    const localOk = writeJSON(STORAGE_KEYS.playQueue, snapshot);
    if (!localOk) {
      try {
        localStorage.removeItem(STORAGE_KEYS.playQueue);
      } catch {
        // نادیده گرفتن خطا
      }
    }
    void dbWriteValue(STORAGE_KEYS.playQueue, snapshot);
  }, []);

  useEffect(() => {
    const flushOnHide = () => {
      if (queueTouchedRef.current) {
        persistQueueNow();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnHide();
    };
    window.addEventListener('beforeunload', flushOnHide);
    window.addEventListener('pagehide', flushOnHide);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushOnHide);
      window.removeEventListener('pagehide', flushOnHide);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushOnHide();
    };
  }, [persistQueueNow]);

  const setCurrentIndex = useCallback(
    (idx: number) => {
      queueTouchedRef.current = true;
      currentIndexRef.current = idx;
      setCurrentQueueIndexState(idx);
      persistQueueNow();
    },
    [persistQueueNow]
  );

  const commitQueue = useCallback(
    (nextQueue: Song[], nextIndex: number, persist = true) => {
      queueRef.current = nextQueue;
      currentIndexRef.current = nextIndex;
      setQueueState(nextQueue);
      setCurrentQueueIndexState(nextIndex);
      if (persist) {
        queueTouchedRef.current = true;
        persistQueueNow();
      }
    },
    [persistQueueNow]
  );

  const setCurrentSong = useCallback((song: Song | null) => {
    currentSongRef.current = song;
    setCurrentSongState(song);
  }, []);

  const remember = useCallback((nextId: string, nextQueueIndex: number) => {
    const cur = currentSongRef.current;
    if (!cur) return;
    if (cur.id === nextId && currentIndexRef.current === nextQueueIndex) return;
    history.current.push({ id: cur.id, queueIndex: currentIndexRef.current });
    if (history.current.length > MAX_HISTORY) history.current.shift();
  }, []);

  const start = useCallback(
    (song: Song) => {
      prepickedNextRef.current = null;
      setCurrentSong(song);
      setPlayToken((token) => token + 1);
    },
    [setCurrentSong]
  );

  /** بازیابی آخرین آهنگ پخش‌شده هنگام باز کردن مجدد برنامه بدون پخش خودکار */
  const restoreSong = useCallback((song: Song) => {
    if (!currentSongRef.current) {
      currentSongRef.current = song;
      setCurrentSongState(song);
    }
  }, []);

  /** بازیابی همزمان آخرین آهنگ و صف پخش نشست قبلی بدون پخش خودکار */
  const restoreSession = useCallback(
    (song: Song | null, restoredQueue?: HydratedQueueState | null) => {
      if (song && !currentSongRef.current) {
        currentSongRef.current = song;
        setCurrentSongState(song);
        playedIds.current = new Set([song.id]);
      }
      if (restoredQueue && !queueTouchedRef.current && queueRef.current.length === 0) {
        pendingResumeAnchorRef.current = restoredQueue.pendingResumeAnchor;
        priorityIndicesRef.current = [...restoredQueue.priorityIndices];
        queueRef.current = restoredQueue.queue;
        currentIndexRef.current = restoredQueue.currentIndex;
        setQueueState(restoredQueue.queue);
        setCurrentQueueIndexState(restoredQueue.currentIndex);
      }
    },
    []
  );

  /** پخش یک آهنگ از یک لیست (لیست می‌شه صف پخش) */
  const playSongFromList = useCallback(
    (song: Song, list: Song[], startIndex?: number) => {
      const resolvedIdx =
        typeof startIndex === 'number' &&
        startIndex >= 0 &&
        startIndex < list.length &&
        list[startIndex].id === song.id
          ? startIndex
          : list.findIndex((s) => s.id === song.id);
      remember(song.id, resolvedIdx);
      priorityIndicesRef.current = [];
      pendingResumeAnchorRef.current = null;
      commitQueue(list, resolvedIdx);
      playedIds.current = new Set([song.id]);
      start(song);
    },
    [commitQueue, remember, start]
  );

  /** پیش‌نمایش بدون تغییر وضعیت برای آماده‌سازی Crossfade / Gapless */
  const peekNext = useCallback((): Song | null => {
    const curQueue = queueRef.current;
    const activeList: readonly Song[] = curQueue.length > 0 ? curQueue : songs;
    const isUsingQueue = curQueue.length > 0;
    const currentId = currentSongRef.current?.id ?? null;
    const loop = repeatMode === 'all';

    if (!isShuffle) {
      if (isUsingQueue) {
        return resolveNextQueueStep(
          curQueue,
          currentIndexRef.current,
          currentId,
          loop,
          pendingResumeAnchorRef.current
        ).song;
      }
      return nextInOrderWithIndex(activeList, currentId, loop, -1).song;
    }

    if (isUsingQueue) {
      for (const pIdx of priorityIndicesRef.current) {
        if (pIdx >= 0 && pIdx < curQueue.length) {
          return curQueue[pIdx];
        }
      }
    }

    const cached = prepickedNextRef.current;
    if (
      cached &&
      cached.forId === currentId &&
      (!cached.song || activeList.some((s) => s.id === cached.song!.id))
    ) {
      return cached.song;
    }
    const pick = pickNextShuffled(activeList, currentId, playedIds.current, loop);
    prepickedNextRef.current = {
      forId: currentId,
      song: pick.song,
      nextPlayed: pick.played,
    };
    return pick.song;
  }, [isShuffle, repeatMode, songs]);

  /** رفتن به آهنگ بعدی. اگه آهنگ بعدی‌ای نباشه false برمی‌گردونه */
  const playNext = useCallback((): boolean => {
    const curQueue = queueRef.current;
    const activeList: readonly Song[] = curQueue.length > 0 ? curQueue : songs;
    const isUsingQueue = curQueue.length > 0;
    const currentId = currentSongRef.current?.id ?? null;
    const loop = repeatMode === 'all';

    if (isShuffle) {
      if (isUsingQueue) {
        while (priorityIndicesRef.current.length > 0) {
          const nextPriorityIdx = priorityIndicesRef.current.shift()!;
          if (nextPriorityIdx >= 0 && nextPriorityIdx < curQueue.length) {
            const prioritySong = curQueue[nextPriorityIdx];
            pendingResumeAnchorRef.current = null;
            playedIds.current.add(prioritySong.id);
            remember(prioritySong.id, nextPriorityIdx);
            setCurrentIndex(nextPriorityIdx);
            start(prioritySong);
            return true;
          }
        }
      }

      const cached = prepickedNextRef.current;
      let target: Song | null;
      if (
        cached &&
        cached.forId === currentId &&
        (!cached.song || activeList.some((s) => s.id === cached.song!.id))
      ) {
        playedIds.current = cached.nextPlayed;
        target = cached.song;
      } else {
        const pick = pickNextShuffled(activeList, currentId, playedIds.current, loop);
        playedIds.current = pick.played;
        target = pick.song;
      }
      prepickedNextRef.current = null;
      if (!target) return false;

      let targetIdx = -1;
      if (isUsingQueue) {
        const nonCurrentIdx = curQueue.findIndex(
          (s, idx) => s.id === target!.id && idx !== currentIndexRef.current
        );
        targetIdx =
          nonCurrentIdx !== -1
            ? nonCurrentIdx
            : curQueue.findIndex((s) => s.id === target!.id);
      }
      pendingResumeAnchorRef.current = null;
      remember(target.id, targetIdx);
      if (isUsingQueue) setCurrentIndex(targetIdx);
      start(target);
      return true;
    }

    const pick = isUsingQueue
      ? resolveNextQueueStep(
          curQueue,
          currentIndexRef.current,
          currentId,
          loop,
          pendingResumeAnchorRef.current
        )
      : nextInOrderWithIndex(activeList, currentId, loop, -1);

    if (!pick.song) return false;
    pendingResumeAnchorRef.current = null;
    remember(pick.song.id, pick.index);
    if (isUsingQueue) {
      priorityIndicesRef.current = priorityIndicesRef.current.filter((idx) => idx !== pick.index);
      setCurrentIndex(pick.index);
    }
    start(pick.song);
    return true;
  }, [isShuffle, remember, repeatMode, setCurrentIndex, songs, start]);

  /** رفتن به آهنگ قبلی (در شافل: آخرین آهنگی که واقعاً گوش داده شده). اگه نباشه false */
  const playPrev = useCallback((): boolean => {
    const curQueue = queueRef.current;
    const activeList: readonly Song[] = curQueue.length > 0 ? curQueue : songs;
    const isUsingQueue = curQueue.length > 0;

    if (isShuffle) {
      let target: Song | null = null;
      let targetIdx = -1;

      while (history.current.length > 0 && !target) {
        const prevEntry = history.current.pop()!;
        if (
          isUsingQueue &&
          prevEntry.queueIndex >= 0 &&
          prevEntry.queueIndex < curQueue.length &&
          curQueue[prevEntry.queueIndex].id === prevEntry.id
        ) {
          target = curQueue[prevEntry.queueIndex];
          targetIdx = prevEntry.queueIndex;
        } else {
          const foundIdx = activeList.findIndex((song) => song.id === prevEntry.id);
          if (foundIdx !== -1 && activeList[foundIdx].id !== currentSongRef.current?.id) {
            target = activeList[foundIdx];
            targetIdx = isUsingQueue ? foundIdx : -1;
          }
        }
      }

      if (!target) return false;
      pendingResumeAnchorRef.current = null;
      if (isUsingQueue) setCurrentIndex(targetIdx);
      start(target);
      return true;
    }

    const pick = isUsingQueue
      ? resolvePrevQueueStep(
          curQueue,
          currentIndexRef.current,
          currentSongRef.current?.id ?? null,
          repeatMode === 'all',
          pendingResumeAnchorRef.current
        )
      : prevInOrderWithIndex(
          activeList,
          currentSongRef.current?.id ?? null,
          repeatMode === 'all',
          -1
        );
    if (!pick.song) return false;
    pendingResumeAnchorRef.current = null;
    if (isUsingQueue) setCurrentIndex(pick.index);
    start(pick.song);
    return true;
  }, [isShuffle, repeatMode, setCurrentIndex, songs, start]);

  const setShuffle = useCallback(
    (value: boolean) => {
      prepickedNextRef.current = null;
      setIsShuffleState(value);
      playedIds.current = new Set(currentSongRef.current ? [currentSongRef.current.id] : []);
    },
    [setIsShuffleState]
  );

  const addToQueue = useCallback(
    (song: Song) => {
      prepickedNextRef.current = null;
      const nextQueue = [...queueRef.current, song];
      commitQueue(nextQueue, currentIndexRef.current);
    },
    [commitQueue]
  );

  /**
   * قراردادن یک یا چند آهنگ به عنوان «پخش بعدی» بلافاصله پس از آهنگ جاری
   * بدون حذف نسخه‌ی قبلی همان آهنگ‌ها از صف
   */
  const playNextSongs = useCallback(
    (incoming: Song | Song[]) => {
      const list = Array.isArray(incoming) ? incoming : [incoming];
      if (list.length === 0) return;

      prepickedNextRef.current = null;
      const curQueue = queueRef.current;
      const curSong = currentSongRef.current;
      const res = insertPlayNext(
        curQueue,
        curSong,
        list,
        currentIndexRef.current,
        pendingResumeAnchorRef.current ?? -1
      );

      const addedCount = res.insertedIds.length;
      const shiftedExisting = priorityIndicesRef.current.map((idx) =>
        res.insertIndex >= 0 && idx >= res.insertIndex ? idx + addedCount : idx
      );
      const insertedIndices =
        res.insertIndex >= 0
          ? Array.from({ length: addedCount }, (_, offset) => res.insertIndex + offset)
          : [];

      if (res.startSong) {
        pendingResumeAnchorRef.current = null;
      } else if (res.currentIndex === -1 && res.insertIndex >= 0 && pendingResumeAnchorRef.current === null) {
        pendingResumeAnchorRef.current = res.insertIndex;
      }

      commitQueue(res.queue, res.currentIndex);

      if (res.startSong) {
        priorityIndicesRef.current = insertedIndices.slice(1);
        playedIds.current = new Set([res.startSong.id]);
        start(res.startSong);
      } else if (insertedIndices.length > 0) {
        priorityIndicesRef.current = [...insertedIndices, ...shiftedExisting];
      }
    },
    [commitQueue, start]
  );

  /** حذف با اندیس (نه id) تا اگه یه آهنگ دو بار توی صف بود، فقط همون یکی حذف بشه */
  const removeFromQueueAt = useCallback(
    (index: number) => {
      const prev = queueRef.current;
      if (index < 0 || index >= prev.length) return;

      prepickedNextRef.current = null;
      pendingResumeAnchorRef.current = computeRemovalResumeAnchor(
        prev.length,
        currentIndexRef.current,
        [index],
        pendingResumeAnchorRef.current
      );

      const nextQueue = prev.filter((_, i) => i !== index);
      let nextCurrent = currentIndexRef.current;
      if (nextCurrent === index) {
        nextCurrent = -1;
      } else if (nextCurrent > index) {
        nextCurrent -= 1;
      }

      priorityIndicesRef.current = priorityIndicesRef.current
        .filter((idx) => idx !== index)
        .map((idx) => (idx > index ? idx - 1 : idx));

      commitQueue(nextQueue, nextCurrent);
    },
    [commitQueue]
  );

  const reorderQueue = useCallback(
    (fromIndex: number, toIndex: number) => {
      const prev = queueRef.current;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length
      ) {
        return;
      }
      prepickedNextRef.current = null;
      const nextQueue = moveItem(prev, fromIndex, toIndex);
      const nextCurrent = adjustIndexAfterMove(currentIndexRef.current, fromIndex, toIndex);
      pendingResumeAnchorRef.current = adjustAnchorAfterMove(
        pendingResumeAnchorRef.current,
        fromIndex,
        toIndex
      );
      priorityIndicesRef.current = priorityIndicesRef.current
        .filter((idx) => idx !== fromIndex)
        .map((idx) => adjustIndexAfterMove(idx, fromIndex, toIndex))
        .filter((idx) => idx >= 0);
      commitQueue(nextQueue, nextCurrent);
    },
    [commitQueue]
  );

  /** پخش مستقیم یکی از آهنگ‌های داخل صف بر اساس اندیس دقیق */
  const playQueueSongAt = useCallback(
    (index: number) => {
      const curQueue = queueRef.current;
      const target = curQueue[index];
      if (!target) return;
      pendingResumeAnchorRef.current = null;
      priorityIndicesRef.current = priorityIndicesRef.current.filter((idx) => idx > index);
      remember(target.id, index);
      setCurrentIndex(index);
      playedIds.current.add(target.id);
      start(target);
    },
    [remember, setCurrentIndex, start]
  );

  /** پاک کردن کل صف پخش */
  const clearQueue = useCallback(() => {
    priorityIndicesRef.current = [];
    pendingResumeAnchorRef.current = null;
    prepickedNextRef.current = null;
    commitQueue([], -1);
  }, [commitQueue]);

  /** بر زدن تصادفی آهنگ‌های صف پخش (با حفظ موقعیت دقیق آهنگ در حال پخش) */
  const shuffleQueue = useCallback(() => {
    priorityIndicesRef.current = [];
    prepickedNextRef.current = null;
    const prev = queueRef.current;
    if (prev.length <= 1) return;

    const res = shuffleQueuePreservingCurrent(
      prev,
      currentIndexRef.current,
      currentSongRef.current?.id ?? null
    );
    pendingResumeAnchorRef.current =
      res.currentIndex === -1 && res.queue.length > 0 ? 0 : null;
    commitQueue(res.queue, res.currentIndex);
  }, [commitQueue]);

  /** جابه‌جایی آهنگ داخل صف به جایگاه بلافاصله پس از آهنگ جاری */
  const playNextInQueue = useCallback(
    (index: number) => {
      prepickedNextRef.current = null;
      const prev = queueRef.current;
      const target = prev[index];
      const curIdx = currentIndexRef.current;
      if (!target || index === curIdx) return;

      const anchor = pendingResumeAnchorRef.current;
      const { queue: nextQueue, movedId, targetIndex } = moveSongAfterCurrentInQueue(
        prev,
        index,
        currentSongRef.current?.id ?? null,
        curIdx,
        anchor ?? -1
      );
      if (!movedId || targetIndex < 0) return;

      const nextCurrent = adjustIndexAfterMove(curIdx, index, targetIndex);
      if (nextCurrent === -1 && anchor !== null) {
        pendingResumeAnchorRef.current = targetIndex;
      } else {
        pendingResumeAnchorRef.current = null;
      }

      const updatedPriority = priorityIndicesRef.current
        .filter((i) => i !== index)
        .map((i) => adjustIndexAfterMove(i, index, targetIndex))
        .filter((i) => i >= 0);
      priorityIndicesRef.current = [targetIndex, ...updatedPriority];
      commitQueue(nextQueue, nextCurrent);
    },
    [commitQueue]
  );

  /** جابه‌جایی هم‌زمان چند آهنگ انتخاب‌شده در صف به جایگاه بلافاصله پس از آهنگ جاری */
  const playNextQueueIndices = useCallback(
    (indices: number[]) => {
      if (indices.length === 0) return;
      prepickedNextRef.current = null;
      const prev = queueRef.current;
      const curIdx = currentIndexRef.current;
      const anchor = pendingResumeAnchorRef.current;
      const res = moveSongsAfterCurrentInQueue(
        prev,
        indices,
        currentSongRef.current?.id ?? null,
        curIdx,
        anchor ?? -1
      );
      if (res.movedIds.length === 0 || res.targetStartIndex < 0) return;

      const movedSet = new Set(indices);
      const updatedPriority = priorityIndicesRef.current
        .filter((i) => !movedSet.has(i))
        .map((i) => res.oldToNewIndex.get(i) ?? -1)
        .filter((i) => i >= 0);

      if (res.currentIndex === -1 && anchor !== null) {
        pendingResumeAnchorRef.current = res.targetStartIndex;
      } else {
        pendingResumeAnchorRef.current = null;
      }

      priorityIndicesRef.current = [...res.targetIndices, ...updatedPriority];
      commitQueue(res.queue, res.currentIndex);
    },
    [commitQueue]
  );

  /** جابه‌جایی یک آهنگ یک پله به بالا یا پایین */
  const moveQueueItem = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (toIndex < 0 || toIndex >= queueRef.current.length) return;
      reorderQueue(fromIndex, toIndex);
    },
    [reorderQueue]
  );

  /** وقتی اطلاعات یه آهنگ ویرایش شد، نسخه‌ی داخل صف و پلیر رو هم به‌روز کن */
  const syncSong = useCallback(
    (updated: Song) => {
      const nextQueue = queueRef.current.map((song) =>
        song.id === updated.id ? updated : song
      );
      commitQueue(nextQueue, currentIndexRef.current, false);
      if (currentSongRef.current?.id === updated.id) {
        setCurrentSong(updated);
      }
    },
    [commitQueue, setCurrentSong]
  );

  /** وقتی آهنگی از کتابخانه حذف شد: از صف در بیار و اگه در حال پخش بود، پلیر رو خالی کن */
  const removeSong = useCallback(
    (id: string) => {
      prepickedNextRef.current = null;
      const prev = queueRef.current;
      const removedIndices: number[] = [];
      const indexMap = new Map<number, number>();
      const nextQueue: Song[] = [];
      prev.forEach((song, oldIdx) => {
        if (song.id !== id) {
          indexMap.set(oldIdx, nextQueue.length);
          nextQueue.push(song);
        } else {
          removedIndices.push(oldIdx);
        }
      });

      const isCurrentDeleted = currentSongRef.current?.id === id;
      pendingResumeAnchorRef.current = isCurrentDeleted
        ? null
        : computeRemovalResumeAnchor(
            prev.length,
            currentIndexRef.current,
            removedIndices,
            pendingResumeAnchorRef.current
          );

      const nextCurrent = indexMap.get(currentIndexRef.current) ?? -1;
      priorityIndicesRef.current = priorityIndicesRef.current
        .map((idx) => indexMap.get(idx))
        .filter((idx): idx is number => idx !== undefined);

      commitQueue(nextQueue, nextCurrent);
      if (isCurrentDeleted) {
        setCurrentSong(null);
      }
    },
    [commitQueue, setCurrentSong]
  );

  /** حذف همزمان چند آهنگ انتخاب‌شده از صف پخش */
  const removeFromQueueIndices = useCallback(
    (indices: number[]) => {
      prepickedNextRef.current = null;
      const prev = queueRef.current;
      const result = removeIndicesFromQueue(
        prev,
        indices,
        currentIndexRef.current,
        priorityIndicesRef.current
      );
      if (result.queue.length === prev.length) return;
      pendingResumeAnchorRef.current = computeRemovalResumeAnchor(
        prev.length,
        currentIndexRef.current,
        indices,
        pendingResumeAnchorRef.current
      );
      priorityIndicesRef.current = result.priorityIndices;
      commitQueue(result.queue, result.currentIndex);
    },
    [commitQueue]
  );

  return {
    currentSong,
    queue,
    currentQueueIndex,
    repeatMode,
    isShuffle,
    playToken,
    setRepeatMode,
    setShuffle,
    restoreSong,
    restoreSession,
    playSongFromList,
    peekNext,
    playNext,
    playPrev,
    addToQueue,
    playNextSongs,
    removeFromQueueAt,
    removeFromQueueIndices,
    reorderQueue,
    playQueueSongAt,
    clearQueue,
    shuffleQueue,
    playNextInQueue,
    playNextQueueIndices,
    moveQueueItem,
    syncSong,
    removeSong,
  };
};
