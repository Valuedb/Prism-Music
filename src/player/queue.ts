import type { Song } from '../types/index';

export interface PlayNextInsertResult {
  queue: Song[];
  /** اگر هیچ آهنگی در حال پخش نباشد، اولین آهنگ برای شروع آماده می‌شود */
  startSong: Song | null;
  insertedIds: string[];
  /** اندیس شروع درج آهنگ‌های جدید در صف */
  insertIndex: number;
  /** اندیس آهنگ در حال پخش در صف جدید */
  currentIndex: number;
}

const resolveExactCurrentIndex = (
  queue: readonly Song[],
  currentSongId: string | null,
  currentIndex: number,
  allowIdFallback = true
): number => {
  if (
    Number.isInteger(currentIndex) &&
    currentIndex >= 0 &&
    currentIndex < queue.length &&
    (!currentSongId || queue[currentIndex].id === currentSongId)
  ) {
    return currentIndex;
  }
  if (!allowIdFallback || !currentSongId) return -1;
  return queue.findIndex((s) => s.id === currentSongId);
};

/**
 * افزودن یک یا چند آهنگ به عنوان «پخش بعدی» بلافاصله بعد از آهنگ جاری،
 * بدون حذف یا جابه‌جا کردن نسخه قبلی همان آهنگ‌ها در ادامه یا ابتدای صف.
 * مثال: در صف [1, 2, 3, 4, 5, 6] وقتی آهنگ 1 در حال پخش است و 5 برای Play Next انتخاب شود،
 * صف تبدیل به [1, 5, 2, 3, 4, 5, 6] می‌شود (آهنگ 5 در خانه 2 اضافه و نسخه قبلی‌اش به خانه 6 منتقل می‌شود).
 */
export const insertPlayNext = (
  currentQueue: readonly Song[],
  currentSong: Song | null,
  incoming: readonly Song[],
  currentIndex = -1,
  fallbackInsertIndex = -1
): PlayNextInsertResult => {
  if (incoming.length === 0) {
    return {
      queue: [...currentQueue],
      startSong: null,
      insertedIds: [],
      insertIndex: -1,
      currentIndex,
    };
  }

  // حذف تکراری‌های درون خود ورودی با حفظ ترتیب
  const uniqueIncoming: Song[] = [];
  const incomingIdSet = new Set<string>();
  for (const s of incoming) {
    if (!incomingIdSet.has(s.id)) {
      incomingIdSet.add(s.id);
      uniqueIncoming.push(s);
    }
  }
  const insertedIds = uniqueIncoming.map((s) => s.id);

  if (currentQueue.length === 0) {
    if (!currentSong) {
      return {
        queue: [...uniqueIncoming],
        startSong: uniqueIncoming[0],
        insertedIds,
        insertIndex: 0,
        currentIndex: 0,
      };
    }
    return {
      queue: [currentSong, ...uniqueIncoming],
      startSong: null,
      insertedIds,
      insertIndex: 1,
      currentIndex: 0,
    };
  }

  const hasValidCurrentIndex =
    Number.isInteger(currentIndex) &&
    currentIndex >= 0 &&
    currentIndex < currentQueue.length &&
    (!currentSong || currentQueue[currentIndex].id === currentSong.id);

  const resolvedCurrentIdx = hasValidCurrentIndex
    ? currentIndex
    : currentSong && fallbackInsertIndex < 0
    ? currentQueue.findIndex((s) => s.id === currentSong.id)
    : -1;

  if (resolvedCurrentIdx === -1) {
    const safeInsertAt =
      Number.isInteger(fallbackInsertIndex) &&
      fallbackInsertIndex >= 0 &&
      fallbackInsertIndex <= currentQueue.length
        ? fallbackInsertIndex
        : 0;
    const before = currentQueue.slice(0, safeInsertAt);
    const after = currentQueue.slice(safeInsertAt);
    return {
      queue: [...before, ...uniqueIncoming, ...after],
      startSong: null,
      insertedIds,
      insertIndex: safeInsertAt,
      currentIndex: -1,
    };
  }

  const head = currentQueue.slice(0, resolvedCurrentIdx + 1);
  const tail = currentQueue.slice(resolvedCurrentIdx + 1);

  return {
    queue: [...head, ...uniqueIncoming, ...tail],
    startSong: null,
    insertedIds,
    insertIndex: resolvedCurrentIdx + 1,
    currentIndex: resolvedCurrentIdx,
  };
};

/**
 * انتخاب اولین آهنگ معتبر از صف اولویت‌دار «پخش بعدی» که در لیست پخش موجود است
 */
export const peekPrioritySong = (
  priorityIds: readonly string[],
  baseList: readonly Song[]
): Song | null => {
  for (const id of priorityIds) {
    const found = baseList.find((s) => s.id === id);
    if (found) return found;
  }
  return null;
};

/**
 * مصرف اولین آهنگ معتبر از صف اولویت‌دار «پخش بعدی» و بازگرداندن لیست باقیمانده
 */
export const popPrioritySong = (
  priorityIds: readonly string[],
  baseList: readonly Song[]
): { song: Song | null; remainingIds: string[] } => {
  for (let i = 0; i < priorityIds.length; i++) {
    const id = priorityIds[i];
    const found = baseList.find((s) => s.id === id);
    if (found) {
      return {
        song: found,
        remainingIds: priorityIds.slice(i + 1),
      };
    }
  }
  return { song: null, remainingIds: [] };
};

/**
 * انتقال یک آهنگ در صف دقیقاً به خانه بلافاصله بعد از آهنگ در حال پخش (Play Next واقعی در صف)
 */
export const moveSongAfterCurrentInQueue = (
  queue: readonly Song[],
  fromIndex: number,
  currentSongId: string | null,
  currentIndex = -1,
  fallbackInsertIndex = -1
): { queue: Song[]; movedId: string | null; targetIndex: number } => {
  if (
    !Number.isInteger(fromIndex) ||
    fromIndex < 0 ||
    fromIndex >= queue.length
  ) {
    return { queue: [...queue], movedId: null, targetIndex: -1 };
  }

  const moved = queue[fromIndex];
  const currentIdx = resolveExactCurrentIndex(
    queue,
    currentSongId,
    currentIndex,
    fallbackInsertIndex < 0
  );

  if (currentIdx === fromIndex) {
    return { queue: [...queue], movedId: null, targetIndex: fromIndex };
  }

  let targetIndex =
    currentIdx !== -1
      ? currentIdx + 1
      : Number.isInteger(fallbackInsertIndex) &&
        fallbackInsertIndex >= 0 &&
        fallbackInsertIndex <= queue.length
      ? fallbackInsertIndex
      : 0;

  if (fromIndex < targetIndex) {
    targetIndex -= 1;
  }

  if (fromIndex === targetIndex) {
    return { queue: [...queue], movedId: moved.id, targetIndex };
  }

  const next = [...queue];
  next.splice(fromIndex, 1);
  next.splice(targetIndex, 0, moved);
  return { queue: next, movedId: moved.id, targetIndex };
};

export interface MoveSongsAfterCurrentResult {
  queue: Song[];
  movedIds: string[];
  targetStartIndex: number;
  targetIndices: number[];
  currentIndex: number;
  oldToNewIndex: Map<number, number>;
}

/**
 * انتقال هم‌زمان چند آهنگ انتخاب‌شده در صف به جایگاه بلافاصله بعد از آهنگ در حال پخش (با حفظ ترتیب نسبی آن‌ها)
 */
export const moveSongsAfterCurrentInQueue = (
  queue: readonly Song[],
  fromIndices: readonly number[],
  currentSongId: string | null,
  currentIndex = -1,
  fallbackInsertIndex = -1
): MoveSongsAfterCurrentResult => {
  const currentIdx = resolveExactCurrentIndex(
    queue,
    currentSongId,
    currentIndex,
    fallbackInsertIndex < 0
  );

  const uniqueSorted = Array.from(
    new Set(
      fromIndices.filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < queue.length && idx !== currentIdx
      )
    )
  ).sort((a, b) => a - b);

  const identityMap = new Map<number, number>();
  for (let i = 0; i < queue.length; i++) {
    identityMap.set(i, i);
  }

  if (uniqueSorted.length === 0) {
    return {
      queue: [...queue],
      movedIds: [],
      targetStartIndex: -1,
      targetIndices: [],
      currentIndex: currentIdx,
      oldToNewIndex: identityMap,
    };
  }

  const moveSet = new Set(uniqueSorted);
  const rawInsertSlot =
    currentIdx !== -1
      ? currentIdx + 1
      : Number.isInteger(fallbackInsertIndex) &&
        fallbackInsertIndex >= 0 &&
        fallbackInsertIndex <= queue.length
      ? fallbackInsertIndex
      : 0;

  let removedBeforeSlot = 0;
  for (const idx of uniqueSorted) {
    if (idx < rawInsertSlot) removedBeforeSlot += 1;
  }

  const remainingEntries: { song: Song; oldIdx: number }[] = [];
  const movedEntries: { song: Song; oldIdx: number }[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (moveSet.has(i)) {
      movedEntries.push({ song: queue[i], oldIdx: i });
    } else {
      remainingEntries.push({ song: queue[i], oldIdx: i });
    }
  }

  const targetStartIndex = Math.max(0, Math.min(remainingEntries.length, rawInsertSlot - removedBeforeSlot));
  const combinedEntries = [
    ...remainingEntries.slice(0, targetStartIndex),
    ...movedEntries,
    ...remainingEntries.slice(targetStartIndex),
  ];

  const oldToNewIndex = new Map<number, number>();
  const nextQueue: Song[] = [];
  combinedEntries.forEach((entry, newIdx) => {
    oldToNewIndex.set(entry.oldIdx, newIdx);
    nextQueue.push(entry.song);
  });

  const targetIndices = movedEntries.map((_, offset) => targetStartIndex + offset);
  const nextCurrent = currentIdx !== -1 ? oldToNewIndex.get(currentIdx) ?? -1 : -1;

  return {
    queue: nextQueue,
    movedIds: movedEntries.map((e) => e.song.id),
    targetStartIndex,
    targetIndices,
    currentIndex: nextCurrent,
    oldToNewIndex,
  };
};

/**
 * محاسبه‌ی مکان رزرو ادامه‌ی پخش (Resume Anchor) هنگام حذف آهنگ در حال پخش از صف.
 * باعث می‌شود پس از پایان آهنگ فعلی یا زدن دکمه «بعدی»، صف از ادامه همان نقطه پخش شود نه از خانه اول!
 */
export const computeRemovalResumeAnchor = (
  queueLength: number,
  currentIndex: number,
  removedIndices: readonly number[],
  currentAnchor: number | null = null
): number | null => {
  if (queueLength <= 0) return null;
  const removeSet = new Set(
    removedIndices.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < queueLength)
  );
  const nextLength = queueLength - removeSet.size;
  if (nextLength <= 0) return null;

  if (currentIndex >= 0 && currentIndex < queueLength) {
    if (!removeSet.has(currentIndex)) {
      return null;
    }
    let survivedBefore = 0;
    for (let i = 0; i < currentIndex; i++) {
      if (!removeSet.has(i)) survivedBefore++;
    }
    return survivedBefore;
  }

  if (currentIndex === -1 && currentAnchor !== null) {
    const bound = Math.max(0, Math.min(queueLength, currentAnchor));
    let survivedBefore = 0;
    for (let i = 0; i < bound; i++) {
      if (!removeSet.has(i)) survivedBefore++;
    }
    return survivedBefore;
  }

  return null;
};

/**
 * به‌روزرسانی مکان رزرو ادامه‌ی پخش پس از جابه‌جایی دستی آیتم‌های صف
 */
export const adjustAnchorAfterMove = (
  anchor: number | null,
  fromIndex: number,
  toIndex: number
): number | null => {
  if (anchor === null) return null;
  if (fromIndex < anchor && toIndex >= anchor) return anchor - 1;
  if (fromIndex >= anchor && toIndex < anchor) return anchor + 1;
  return anchor;
};

export interface QueueStepResolution {
  song: Song | null;
  index: number;
}

/**
 * انتخاب دقیق قطعه بعدی در صف خطی (بدون افتادن اشتباه به اولین نسخه تکراری هنگام currentIndex=-1)
 */
export const resolveNextQueueStep = (
  queue: readonly Song[],
  currentIndex: number,
  currentSongId: string | null,
  loop: boolean,
  resumeAnchor: number | null = null
): QueueStepResolution => {
  if (queue.length === 0) return { song: null, index: -1 };

  const validCurrent = resolveExactCurrentIndex(queue, currentSongId, currentIndex, false);
  if (validCurrent !== -1) {
    if (validCurrent < queue.length - 1) {
      const nextIdx = validCurrent + 1;
      return { song: queue[nextIdx], index: nextIdx };
    }
    return loop ? { song: queue[0], index: 0 } : { song: null, index: -1 };
  }

  if (resumeAnchor !== null) {
    if (resumeAnchor >= 0 && resumeAnchor < queue.length) {
      return { song: queue[resumeAnchor], index: resumeAnchor };
    }
    return loop ? { song: queue[0], index: 0 } : { song: null, index: -1 };
  }

  // وقتی قطعه فعلی خارج از صف است (مثلاً صف تازه ساخته یا پاک شده)، از خانه اول صف شروع کن
  return { song: queue[0], index: 0 };
};

/**
 * انتخاب دقیق قطعه قبلی در صف خطی
 */
export const resolvePrevQueueStep = (
  queue: readonly Song[],
  currentIndex: number,
  currentSongId: string | null,
  loop: boolean,
  resumeAnchor: number | null = null
): QueueStepResolution => {
  if (queue.length === 0) return { song: null, index: -1 };

  const validCurrent = resolveExactCurrentIndex(queue, currentSongId, currentIndex, false);
  if (validCurrent !== -1) {
    if (validCurrent > 0) {
      const prevIdx = validCurrent - 1;
      return { song: queue[prevIdx], index: prevIdx };
    }
    if (loop) {
      const lastIdx = queue.length - 1;
      return { song: queue[lastIdx], index: lastIdx };
    }
    return { song: null, index: -1 };
  }

  if (resumeAnchor !== null) {
    if (resumeAnchor > 0 && resumeAnchor - 1 < queue.length) {
      const prevIdx = resumeAnchor - 1;
      return { song: queue[prevIdx], index: prevIdx };
    }
    if (loop) {
      const lastIdx = queue.length - 1;
      return { song: queue[lastIdx], index: lastIdx };
    }
    return { song: null, index: -1 };
  }

  if (loop) {
    const lastIdx = queue.length - 1;
    return { song: queue[lastIdx], index: lastIdx };
  }
  return { song: null, index: -1 };
};

const shuffleArrayChangingOrder = (
  items: readonly Song[],
  random: () => number
): Song[] => {
  const copy = [...items];
  if (copy.length <= 1) return copy;

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }

  const unchanged = copy.every((song, idx) => song.id === items[idx].id);
  const hasDistinct = new Set(items.map((s) => s.id)).size > 1;
  if (unchanged && hasDistinct) {
    const swapIdx = copy.findIndex((s) => s.id !== copy[0].id);
    if (swapIdx > 0) {
      [copy[0], copy[swapIdx]] = [copy[swapIdx], copy[0]];
    }
  }
  return copy;
};

/**
 * بر زدن هوشمند صف پخش با حفظ کامل موقعیت آهنگ در حال پخش:
 * - اگر بیش از ۱ آهنگ پس از قطعه جاری باقی مانده باشد، فقط «در ادامه» شافل می‌شود.
 * - اگر قطعه جاری در انتهای صف باشد، قطعه جاری در ابتدای صف تثبیت و بقیه قطعات پس از آن شافل می‌شوند.
 * - اگر قطعه جاری در صف نباشد، کل صف به‌طور تصادفی مرتب می‌شود.
 */
export const shuffleQueuePreservingCurrent = (
  queue: readonly Song[],
  currentIndex: number,
  currentSongId: string | null,
  random: () => number = Math.random
): { queue: Song[]; currentIndex: number } => {
  if (queue.length <= 1) {
    return { queue: [...queue], currentIndex };
  }

  const resolvedIdx = resolveExactCurrentIndex(queue, currentSongId, currentIndex, false);
  if (resolvedIdx === -1) {
    return {
      queue: shuffleArrayChangingOrder(queue, random),
      currentIndex: -1,
    };
  }

  if (resolvedIdx <= queue.length - 3) {
    const head = queue.slice(0, resolvedIdx + 1);
    const tail = queue.slice(resolvedIdx + 1);
    return {
      queue: [...head, ...shuffleArrayChangingOrder(tail, random)],
      currentIndex: resolvedIdx,
    };
  }

  // قطعه جاری در انتهای صف است: تثبیت در خانه اول و شافل تمام قطعات دیگر در ادامه
  const current = queue[resolvedIdx];
  const others = queue.filter((_, idx) => idx !== resolvedIdx);
  return {
    queue: [current, ...shuffleArrayChangingOrder(others, random)],
    currentIndex: 0,
  };
};

export interface PersistedQueueSnapshot {
  songIds: string[];
  currentIndex: number;
  pendingResumeAnchor: number | null;
  priorityIndices: number[];
}

export interface HydratedQueueState {
  queue: Song[];
  currentIndex: number;
  pendingResumeAnchor: number | null;
  priorityIndices: number[];
}

export const isPersistedQueueSnapshot = (value: unknown): value is PersistedQueueSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.songIds) || !v.songIds.every((id) => typeof id === 'string')) return false;
  if (typeof v.currentIndex !== 'number' || !Number.isInteger(v.currentIndex) || v.currentIndex < -1) {
    return false;
  }
  if (
    v.pendingResumeAnchor !== null &&
    (typeof v.pendingResumeAnchor !== 'number' ||
      !Number.isInteger(v.pendingResumeAnchor) ||
      v.pendingResumeAnchor < 0)
  ) {
    return false;
  }
  if (
    !Array.isArray(v.priorityIndices) ||
    !v.priorityIndices.every((idx) => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0)
  ) {
    return false;
  }
  return true;
};

export const serializeQueueSnapshot = (
  queue: readonly Song[],
  currentIndex: number,
  pendingResumeAnchor: number | null,
  priorityIndices: readonly number[]
): PersistedQueueSnapshot => ({
  songIds: queue.map((s) => s.id),
  currentIndex:
    Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < queue.length
      ? currentIndex
      : -1,
  pendingResumeAnchor:
    pendingResumeAnchor !== null &&
    Number.isInteger(pendingResumeAnchor) &&
    pendingResumeAnchor >= 0 &&
    pendingResumeAnchor <= queue.length
      ? pendingResumeAnchor
      : null,
  priorityIndices: priorityIndices.filter(
    (idx) => Number.isInteger(idx) && idx >= 0 && idx < queue.length
  ),
});

export const hydrateQueueSnapshot = (
  snapshot: PersistedQueueSnapshot,
  library: readonly Song[],
  restoredCurrentSongId: string | null = null
): HydratedQueueState => {
  const byId = new Map<string, Song>();
  for (const song of library) {
    byId.set(song.id, song);
  }

  const queue: Song[] = [];
  const indexMap = new Map<number, number>();
  const removedIndices: number[] = [];

  snapshot.songIds.forEach((id, oldIdx) => {
    const matched = byId.get(id);
    if (matched) {
      indexMap.set(oldIdx, queue.length);
      queue.push(matched);
    } else {
      removedIndices.push(oldIdx);
    }
  });

  if (queue.length === 0) {
    return {
      queue: [],
      currentIndex: -1,
      pendingResumeAnchor: null,
      priorityIndices: [],
    };
  }

  let nextCurrent =
    snapshot.currentIndex >= 0 ? indexMap.get(snapshot.currentIndex) ?? -1 : -1;

  if (restoredCurrentSongId === null) {
    nextCurrent = -1;
  } else if (nextCurrent >= 0 && queue[nextCurrent]?.id !== restoredCurrentSongId) {
    nextCurrent = queue.findIndex((s) => s.id === restoredCurrentSongId);
  }

  const priorityIndices = snapshot.priorityIndices
    .map((idx) => indexMap.get(idx))
    .filter((idx): idx is number => idx !== undefined && idx >= 0 && idx < queue.length);

  const mappedCurrent =
    snapshot.currentIndex >= 0 ? indexMap.get(snapshot.currentIndex) : undefined;
  let pendingResumeAnchor = snapshot.pendingResumeAnchor;
  if (nextCurrent >= 0) {
    pendingResumeAnchor = null;
  } else if (mappedCurrent !== undefined) {
    pendingResumeAnchor = mappedCurrent;
  } else if (removedIndices.length > 0 || snapshot.currentIndex >= 0) {
    pendingResumeAnchor = computeRemovalResumeAnchor(
      snapshot.songIds.length,
      snapshot.currentIndex,
      removedIndices,
      snapshot.pendingResumeAnchor
    );
  } else if (pendingResumeAnchor !== null) {
    pendingResumeAnchor = Math.max(0, Math.min(queue.length, pendingResumeAnchor));
  }

  return {
    queue,
    currentIndex: nextCurrent,
    pendingResumeAnchor,
    priorityIndices,
  };
};
