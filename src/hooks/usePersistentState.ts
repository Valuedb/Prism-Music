import { useEffect, useRef, useState } from 'react';
import { readJSON, writeJSON } from '../storage/safeStorage.ts';
import { dbReadValue, dbWriteValue } from '../storage/kvDatabase.ts';

const LOCAL_STORAGE_MAX_ARRAY_ITEMS = 200;

const persistEverywhere = (key: string, value: unknown) => {
  // در کتابخانه‌های بزرگ (مثل چند هزار آهنگ) سریالایز هم‌زمان برای localStorage ترد اصلی را مسدود می‌کند؛
  // در این حالت مستقیم و غیرمسدودکننده فقط در IndexedDB ذخیره می‌کنیم.
  const bypassLocalStorage = Array.isArray(value) && value.length > LOCAL_STORAGE_MAX_ARRAY_ITEMS;

  if (bypassLocalStorage) {
    try {
      localStorage.removeItem(key);
      localStorage.setItem(`${key}.idbOnly`, '1');
    } catch {
      // نادیده گرفتن محدودیت localStorage؛ IndexedDB منبع اصلی است
    }
    void dbWriteValue(key, value);
    return;
  }

  const localOk = writeJSON(key, value);
  try {
    if (localOk) {
      localStorage.removeItem(`${key}.idbOnly`);
    } else {
      localStorage.removeItem(key);
      localStorage.setItem(`${key}.idbOnly`, '1');
    }
  } catch {
    // نادیده گرفتن محدودیت localStorage؛ دیتابیس IndexedDB داده را نگه می‌دارد
  }
  void dbWriteValue(key, value);
};

const needsAsyncIdbHydration = (key: string): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return (
      localStorage.getItem(`${key}.idbOnly`) === '1' ||
      localStorage.getItem(key) === null
    );
  } catch {
    return false;
  }
};

const UNSET_DB_VALUE = Symbol('unset-db-value');

export type PersistTransitionAction = 'noop' | 'adopted' | 'key-changed' | 'dirty';

export const evaluatePersistTransition = <T>(
  lastObserved: { key: string; value: T },
  adoptedDbValue: unknown,
  nextKey: string,
  nextValue: T
): PersistTransitionAction => {
  if (lastObserved.key !== nextKey) {
    return 'key-changed';
  }
  if (Object.is(lastObserved.value, nextValue)) {
    return 'noop';
  }
  if (Object.is(adoptedDbValue, nextValue)) {
    return 'adopted';
  }
  return 'dirty';
};

/**
 * هوک ذخیره‌سازی دوگانه (IndexedDB + localStorage):
 * - خواندن هم‌زمان از localStorage برای باز شدن فوری بدون پرش تصویر
 * - همگام‌سازی خودکار با دیتابیس IndexedDB برای نگهداری مطمئن پلی‌لیست‌ها و کتابخانه‌های چند هزار آهنگی بدون کندی رابط کاربری
 * - برگرداندن فلگ isHydrated برای جلوگیری از اجرای همگام‌سازی اولیه پیش از بازیابی داده‌های IndexedDB
 */
export const usePersistentState = <T>(
  key: string,
  fallback: T,
  isValid?: (value: unknown) => value is T
) => {
  const [value, setValue] = useState<T>(() => readJSON(key, fallback, isValid));
  const [isHydrated, setIsHydrated] = useState<boolean>(() => !needsAsyncIdbHydration(key));
  const lastObservedRef = useRef<{ key: string; value: T }>({ key, value });
  const adoptedDbValueRef = useRef<unknown>(UNSET_DB_VALUE);
  const latestRef = useRef({ key, value });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxWaitStartRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const userTouchedRef = useRef(false);

  useEffect(() => {
    latestRef.current = { key, value };
  }, [key, value]);

  // بازیابی از دیتابیس IndexedDB در شروع (یا مهاجرت خودکار داده‌های قبلی به دیتابیس)
  useEffect(() => {
    let cancelled = false;
    const syncWithDatabase = async () => {
      try {
        const dbValue = await dbReadValue<unknown>(key);
        if (cancelled) return;

        if (!userTouchedRef.current) {
          const shouldAdoptDb = needsAsyncIdbHydration(key);
          if (dbValue !== undefined && (!isValid || isValid(dbValue))) {
            if (shouldAdoptDb) {
              adoptedDbValueRef.current = dbValue as T;
              setValue(dbValue as T);
              if (!Array.isArray(dbValue) || dbValue.length <= LOCAL_STORAGE_MAX_ARRAY_ITEMS) {
                writeJSON(key, dbValue);
              }
            }
          } else {
            // اولین اجرا یا مهاجرت داده‌ی فعلی به IndexedDB
            void dbWriteValue(key, latestRef.current.value);
          }
        }
      } finally {
        if (!cancelled) {
          setIsHydrated(true);
        }
      }
    };

    void syncWithDatabase();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    const schedulePersist = () => {
      const now = Date.now();
      if (maxWaitStartRef.current === null) {
        maxWaitStartRef.current = now;
      }

      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }

      const elapsed = now - maxWaitStartRef.current;
      const delay = elapsed >= 1200 ? 0 : Math.min(320, 1200 - elapsed);

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        maxWaitStartRef.current = null;
        if (dirtyRef.current) {
          dirtyRef.current = false;
          persistEverywhere(latestRef.current.key, latestRef.current.value);
        }
      }, delay);
    };

    const action = evaluatePersistTransition(
      lastObservedRef.current,
      adoptedDbValueRef.current,
      key,
      value
    );

    if (action === 'noop') {
      if (!dirtyRef.current) {
        return;
      }
      if (!timerRef.current) {
        schedulePersist();
      }
      return () => {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      };
    }

    lastObservedRef.current = { key, value };

    if (action === 'adopted') {
      adoptedDbValueRef.current = UNSET_DB_VALUE;
      return;
    }

    if (action === 'key-changed') {
      userTouchedRef.current = false;
      return;
    }

    userTouchedRef.current = true;
    dirtyRef.current = true;
    schedulePersist();

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [key, value]);

  // ذخیره قطعی هنگام بستن پنجره یا مخفی شدن تب در ویندوز
  useEffect(() => {
    const flush = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (dirtyRef.current) {
        dirtyRef.current = false;
        persistEverywhere(latestRef.current.key, latestRef.current.value);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };

    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibility);
      flush();
    };
  }, []);

  return [value, setValue, isHydrated] as const;
};
