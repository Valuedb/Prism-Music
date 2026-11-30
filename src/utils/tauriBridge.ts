import type {
  DesktopFolderScanResult,
  DesktopMiniPlayerAction,
  DesktopMiniPlayerState,
  DesktopMiniPlayerTick,
  DesktopPickedFile,
  WriteSongTagsPayload,
  WriteSongTagsResult,
} from '../types/index.ts';
import { isIgnoredFolderName } from './smartLibraryScanner.ts';
import { rewriteAudioFileTags } from './audioTagWriter.ts';

interface TauriFileFilter {
  name: string;
  extensions: string[];
}

interface TauriDialogAPI {
  open?: (options?: {
    multiple?: boolean;
    directory?: boolean;
    title?: string;
    filters?: TauriFileFilter[];
  }) => Promise<string | string[] | null>;
}

interface TauriFsDirEntry {
  name?: string;
  path?: string;
  isDirectory?: boolean;
  isFile?: boolean;
  children?: TauriFsDirEntry[];
}

interface TauriFsAPI {
  readFile?: (path: string) => Promise<Uint8Array>;
  readBinaryFile?: (path: string) => Promise<Uint8Array>;
  writeFile?: (path: string, data: Uint8Array) => Promise<void>;
  writeBinaryFile?: (
    pathOrOptions: string | { path: string; contents: Uint8Array },
    data?: Uint8Array
  ) => Promise<void>;
  readDir?: (path: string, options?: { recursive?: boolean }) => Promise<TauriFsDirEntry[]>;
  exists?: (path: string) => Promise<boolean>;
}

interface TauriWindowHandle {
  setTitle?: (title: string) => Promise<void>;
  isDecorated?: () => Promise<boolean>;
  isMaximized?: () => Promise<boolean>;
  minimize?: () => Promise<void>;
  toggleMaximize?: () => Promise<void>;
  close?: () => Promise<void>;
  startDragging?: () => Promise<void>;
  onResized?: (handler: () => void) => Promise<() => void>;
}

interface TauriGlobal {
  core?: {
    convertFileSrc?: (filePath: string, protocol?: string) => string;
  };
  tauri?: {
    convertFileSrc?: (filePath: string, protocol?: string) => string;
  };
  dialog?: TauriDialogAPI;
  fs?: TauriFsAPI;
  path?: {
    audioDir?: () => Promise<string>;
  };
  window?: {
    getCurrentWindow?: () => TauriWindowHandle;
    appWindow?: TauriWindowHandle;
  };
  event?: {
    listen?: (
      event: string,
      handler: (event: { payload: unknown }) => void
    ) => Promise<() => void>;
  };
  opener?: {
    revealItemInDir?: (path: string) => Promise<void>;
    openPath?: (path: string) => Promise<void>;
  };
  shell?: {
    open?: (path: string) => Promise<void>;
  };
}

interface TauriInternals {
  convertFileSrc?: (filePath: string, protocol?: string) => string;
  transformCallback?: (callback: (response: unknown) => void, once?: boolean) => number;
  metadata?: {
    currentWindow?: { label?: string };
  };
  invoke?: <T = unknown>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
    options?: Record<string, unknown>
  ) => Promise<T>;
}

interface TauriGlobalWithInvoke extends TauriGlobal {
  core?: {
    convertFileSrc?: (filePath: string, protocol?: string) => string;
    invoke?: TauriInternals['invoke'];
  };
  tauri?: {
    convertFileSrc?: (filePath: string, protocol?: string) => string;
    invoke?: TauriInternals['invoke'];
  };
  invoke?: TauriInternals['invoke'];
}

export const isMiniPlayerMode = (): boolean =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('mode') === 'mini-player';

const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'wav',
  'flac',
  'ogg',
  'aac',
  'opus',
  'weba',
  'wma',
]);

const getTauriGlobal = (): TauriGlobalWithInvoke | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { __TAURI__?: TauriGlobalWithInvoke }).__TAURI__;
};

const getTauriInternals = (): TauriInternals | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
};

const getTauriInvoke = (): TauriInternals['invoke'] | undefined => {
  const internals = getTauriInternals();
  if (typeof internals?.invoke === 'function') {
    return internals.invoke.bind(internals);
  }
  const tauri = getTauriGlobal();
  if (typeof tauri?.core?.invoke === 'function') {
    return tauri.core.invoke.bind(tauri.core);
  }
  if (typeof tauri?.tauri?.invoke === 'function') {
    return tauri.tauri.invoke.bind(tauri.tauri);
  }
  if (typeof tauri?.invoke === 'function') {
    return tauri.invoke.bind(tauri);
  }
  return undefined;
};

export const isTauriRuntime = (): boolean =>
  typeof window !== 'undefined' &&
  Boolean(
    getTauriInternals() ||
      getTauriGlobal() ||
      '__TAURI_IPC__' in window
  );

export const isWindowsDesktop = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  return /win/i.test(platform) || /windows/i.test(ua);
};

export const convertTauriFileSrc = (filePath: string): string | null => {
  try {
    const internals = getTauriInternals();
    if (typeof internals?.convertFileSrc === 'function') {
      return internals.convertFileSrc(filePath);
    }
    const tauri = getTauriGlobal();
    if (typeof tauri?.core?.convertFileSrc === 'function') {
      return tauri.core.convertFileSrc(filePath);
    }
    if (typeof tauri?.tauri?.convertFileSrc === 'function') {
      return tauri.tauri.convertFileSrc(filePath);
    }
  } catch {
    // ignore invalid fileSrc conversion
  }
  return null;
};

export const syncDesktopWindowTitle = (title: string): void => {
  if (typeof document !== 'undefined' && document.title !== title) {
    document.title = title;
  }
  if (!isTauriRuntime()) return;
  try {
    const tauri = getTauriGlobal();
    const win = tauri?.window?.getCurrentWindow?.() ?? tauri?.window?.appWindow;
    if (win?.setTitle) {
      void Promise.resolve(win.setTitle(title)).catch(() => {});
      return;
    }
    const invoke = getTauriInvoke();
    if (invoke) {
      void invoke('plugin:window|set_title', { label: 'main', value: title }).catch(() => {});
    }
  } catch {
    // ignore missing window title capability
  }
};

const getCurrentTauriWindowHandle = (): TauriWindowHandle | undefined => {
  const tauri = getTauriGlobal();
  return tauri?.window?.getCurrentWindow?.() ?? tauri?.window?.appWindow;
};

export const isDesktopWindowDecorated = async (): Promise<boolean> => {
  if (!isTauriRuntime()) return true;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.isDecorated) {
      return Boolean(await win.isDecorated());
    }
    const invoke = getTauriInvoke();
    if (invoke) {
      return Boolean(await invoke<boolean>('plugin:window|is_decorated', { label: 'main' }));
    }
  } catch {
    // fallback if capability query isn't exposed
  }
  return true;
};

export const isDesktopWindowMaximized = async (): Promise<boolean> => {
  if (!isTauriRuntime()) return false;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.isMaximized) {
      return Boolean(await win.isMaximized());
    }
    const invoke = getTauriInvoke();
    if (invoke) {
      return Boolean(await invoke<boolean>('plugin:window|is_maximized', { label: 'main' }));
    }
  } catch {
    // ignore
  }
  return false;
};

export const minimizeDesktopWindow = async (): Promise<void> => {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.minimize) {
      await win.minimize();
      return;
    }
    await getTauriInvoke()?.('plugin:window|minimize', { label: 'main' });
  } catch {
    // ignore
  }
};

export const toggleMaximizeDesktopWindow = async (): Promise<void> => {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.toggleMaximize) {
      await win.toggleMaximize();
      return;
    }
    await getTauriInvoke()?.('plugin:window|toggle_maximize', { label: 'main' });
  } catch {
    // ignore
  }
};

export const closeDesktopWindow = async (): Promise<void> => {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.close) {
      await win.close();
      return;
    }
    await getTauriInvoke()?.('plugin:window|close', { label: 'main' });
  } catch {
    // ignore
  }
};

export const startDesktopWindowDragging = async (): Promise<void> => {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentTauriWindowHandle();
    if (win?.startDragging) {
      await win.startDragging();
      return;
    }
    const invoke = getTauriInvoke();
    if (invoke) {
      try {
        await invoke('start_current_window_dragging');
        return;
      } catch {
        const label = getTauriInternals()?.metadata?.currentWindow?.label || 'main';
        await invoke('plugin:window|start_dragging', { label });
      }
    }
  } catch {
    // ignore
  }
};

export const subscribeDesktopWindowResize = (callback: () => void): (() => void) => {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlistenWin: (() => void) | null = null;

  const win = getCurrentTauriWindowHandle();
  if (win?.onResized) {
    void win
      .onResized(() => {
        if (active) callback();
      })
      .then((fn) => {
        if (active) unlistenWin = fn;
        else fn();
      })
      .catch(() => {});
  } else {
    const listen = getTauriGlobal()?.event?.listen;
    if (listen) {
      void listen('tauri://resize', () => {
        if (active) callback();
      })
        .then((fn) => {
          if (active) unlistenWin = fn;
          else fn();
        })
        .catch(() => {});
    }
  }

  window.addEventListener('resize', callback);
  return () => {
    active = false;
    window.removeEventListener('resize', callback);
    unlistenWin?.();
  };
};

const extractFileName = (filePath: string): string => {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
};

const isAudioPath = (filePath: string): boolean => {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  return AUDIO_EXTENSIONS.has(ext);
};

export const extractOpenedAudioFiles = (rawPaths: readonly string[]): DesktopPickedFile[] =>
  rawPaths
    .filter((p) => typeof p === 'string' && !p.startsWith('-') && isAudioPath(p))
    .map((p) => ({
      path: p,
      name: extractFileName(p),
    }));

const toUint8Array = (raw: unknown): Uint8Array | null => {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return null;
};

/**
 * اشتراک در رویدادهای Tauri (هم از طریق window.__TAURI__.event و هم مستقیم از طریق __TAURI_INTERNALS__ وقتی withGlobalTauri خاموش است)
 */
const subscribeTauriEvent = <T = unknown>(
  eventName: string,
  handler: (payload: T) => void
): (() => void) => {
  const tauri = getTauriGlobal();
  const invoke = getTauriInvoke();
  const internals = getTauriInternals();
  let active = true;
  let cleanup: (() => void) | null = null;

  if (tauri?.event?.listen) {
    void tauri.event
      .listen(eventName, (event) => {
        if (active) handler(event.payload as T);
      })
      .then((unlisten) => {
        if (active) cleanup = unlisten;
        else unlisten();
      })
      .catch(() => {});
  } else if (invoke && typeof internals?.transformCallback === 'function') {
    const callbackId = internals.transformCallback((rawEvent) => {
      if (!active) return;
      const evt = rawEvent as { payload?: T } | undefined;
      if (evt && 'payload' in evt) {
        handler(evt.payload as T);
      }
    }, false);
    void invoke<number>('plugin:event|listen', {
      event: eventName,
      target: { kind: 'Any' },
      handler: callbackId,
    })
      .then((eventId) => {
        const unlistenFn = () => {
          void invoke('plugin:event|unlisten', { event: eventName, eventId }).catch(() => {});
        };
        if (active) cleanup = unlistenFn;
        else unlistenFn();
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    cleanup?.();
  };
};

/**
 * اتصال خودکار پل دسکتاپ Tauri (هم از طریق APIهای سراسری __TAURI__ و هم از طریق __TAURI_INTERNALS__.invoke)
 */
export const initTauriDesktopBridge = (): void => {
  if (typeof window === 'undefined' || !isTauriRuntime()) return;
  if (window.desktopRuntime?.isDesktop) return;

  const tauri = getTauriGlobal();
  const invoke = getTauriInvoke();
  const dialog = tauri?.dialog;
  const fs = tauri?.fs;
  if (!dialog && !fs && !invoke) {
    return;
  }

  const openDialog = async (options?: {
    multiple?: boolean;
    directory?: boolean;
    title?: string;
    filters?: TauriFileFilter[];
  }): Promise<string | string[] | null> => {
    if (dialog?.open) {
      return dialog.open(options);
    }
    if (!invoke) return null;
    try {
      return await invoke<string | string[] | null>('plugin:dialog|open', {
        options: options ?? {},
      });
    } catch {
      return null;
    }
  };

  const readFileBytes = async (filePath: string): Promise<Uint8Array | null> => {
    try {
      if (fs?.readFile) {
        return toUint8Array(await fs.readFile(filePath));
      }
      if (fs?.readBinaryFile) {
        return toUint8Array(await fs.readBinaryFile(filePath));
      }
      if (invoke) {
        const res = await invoke<unknown>('plugin:fs|read_file', { path: filePath });
        return toUint8Array(res);
      }
      return null;
    } catch {
      return null;
    }
  };

  const writeFileBytes = async (
    filePath: string,
    bytes: Uint8Array
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      if (typeof fs?.writeFile === 'function') {
        await fs.writeFile(filePath, bytes);
        return { ok: true };
      }
      if (typeof fs?.writeBinaryFile === 'function') {
        if (fs.writeBinaryFile.length >= 2) {
          await fs.writeBinaryFile(filePath, bytes);
        } else {
          await fs.writeBinaryFile({ path: filePath, contents: bytes });
        }
        return { ok: true };
      }
      if (invoke) {
        await invoke('plugin:fs|write_file', bytes, {
          headers: { path: encodeURIComponent(filePath) },
        });
        return { ok: true };
      }
      return { ok: false, error: 'Tauri fs write API is not available' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const canWriteFile =
    typeof fs?.writeFile === 'function' ||
    typeof fs?.writeBinaryFile === 'function' ||
    Boolean(invoke);

  const writeSongTags = async (payload: WriteSongTagsPayload): Promise<WriteSongTagsResult> => {
    if (!canWriteFile) {
      return {
        ok: false,
        code: 'WRITE_API_UNAVAILABLE',
        error: 'Filesystem write permission is not enabled in this desktop build.',
      };
    }
    const existingBytes = await readFileBytes(payload.filePath);
    if (!existingBytes || existingBytes.byteLength === 0) {
      return {
        ok: false,
        code: 'FILE_READ_FAILED',
        error: 'Could not read the original audio file from disk.',
      };
    }
    let updatedBytes: Uint8Array;
    try {
      updatedBytes = rewriteAudioFileTags(existingBytes, payload.filePath, payload);
    } catch (err) {
      return {
        ok: false,
        code: 'TAG_ENCODE_FAILED',
        error: err instanceof Error ? err.message : 'Failed to encode audio tags.',
      };
    }
    const writeResult = await writeFileBytes(payload.filePath, updatedBytes);
    if (!writeResult.ok) {
      return {
        ok: false,
        code: 'FILE_WRITE_FAILED',
        error: writeResult.error || 'Could not write updated tags to disk.',
      };
    }
    return { ok: true };
  };

  const checkPathExists = async (targetPath: string): Promise<boolean | null> => {
    try {
      if (fs?.exists) {
        return Boolean(await fs.exists(targetPath));
      }
      if (invoke) {
        return Boolean(await invoke<boolean>('plugin:fs|exists', { path: targetPath }));
      }
    } catch {
      return null;
    }
    return null;
  };

  const readDirectoryEntries = async (dirPath: string): Promise<TauriFsDirEntry[] | null> => {
    try {
      if (fs?.readDir) {
        return await fs.readDir(dirPath);
      }
      if (invoke) {
        return await invoke<TauriFsDirEntry[]>('plugin:fs|read_dir', { path: dirPath });
      }
    } catch {
      return null;
    }
    return null;
  };

  const scanFolder = async (folderPath: string): Promise<DesktopFolderScanResult | null> => {
    if (!fs?.readDir && !invoke) return null;
    try {
      const exists = await checkPathExists(folderPath);
      if (exists === false) {
        return {
          folderPath,
          folderName: extractFileName(folderPath),
          files: [],
          missing: true,
        };
      }

      const files: DesktopPickedFile[] = [];
      const rootName = extractFileName(folderPath);

      const walk = async (dirPath: string, relFolder: string) => {
        const entries = await readDirectoryEntries(dirPath);
        if (!entries) return;
        for (const entry of entries) {
          const name = entry.name || (entry.path ? extractFileName(entry.path) : '');
          if (!name) continue;
          const sep = dirPath.includes('\\') ? '\\' : '/';
          const fullPath =
            entry.path || `${dirPath.replace(/[\\/]+$/, '')}${sep}${name}`;
          const isDir = Boolean(entry.isDirectory || Array.isArray(entry.children));
          if (isDir) {
            if (isIgnoredFolderName(name)) continue;
            await walk(fullPath, relFolder ? `${relFolder}/${name}` : name);
          } else if (isAudioPath(name)) {
            files.push({
              path: fullPath,
              name,
              folder: relFolder || rootName,
            });
          }
        }
      };

      await walk(folderPath, rootName);
      return {
        folderPath,
        folderName: rootName,
        files,
      };
    } catch {
      return null;
    }
  };

  let watchedPaths: string[] = [];
  const lastFingerprints = new Map<string, string>();
  const folderChangeListeners = new Set<(scan: DesktopFolderScanResult) => void>();
  let watchTimerId: number | null = null;
  let watchBusy = false;

  const computeFingerprint = (scan: DesktopFolderScanResult): string => {
    if (scan.missing) return '__missing__';
    return scan.files
      .map((f) => f.path)
      .sort()
      .join('|');
  };

  const pollWatchedFolders = async () => {
    if (watchBusy || watchedPaths.length === 0 || folderChangeListeners.size === 0) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    watchBusy = true;
    try {
      for (const folderPath of watchedPaths) {
        const scan = await scanFolder(folderPath);
        if (!scan) continue;
        const fp = computeFingerprint(scan);
        const prev = lastFingerprints.get(folderPath);
        lastFingerprints.set(folderPath, fp);
        if (prev !== undefined && prev !== fp) {
          folderChangeListeners.forEach((cb) => cb(scan));
        }
      }
    } finally {
      watchBusy = false;
    }
  };

  let focusPollBound = false;
  const handleWindowResumePoll = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void pollWatchedFolders();
  };

  const ensureWatchLoop = () => {
    if (watchedPaths.length > 0 && watchTimerId === null) {
      watchTimerId = window.setInterval(() => {
        void pollWatchedFolders();
      }, 3500);
      if (!focusPollBound) {
        focusPollBound = true;
        window.addEventListener('focus', handleWindowResumePoll);
        document.addEventListener('visibilitychange', handleWindowResumePoll);
      }
    } else if (watchedPaths.length === 0 && watchTimerId !== null) {
      window.clearInterval(watchTimerId);
      watchTimerId = null;
      if (focusPollBound) {
        focusPollBound = false;
        window.removeEventListener('focus', handleWindowResumePoll);
        document.removeEventListener('visibilitychange', handleWindowResumePoll);
      }
    }
  };

  const showItemInFolder = async (filePath: string): Promise<boolean> => {
    try {
      if (tauri?.opener?.revealItemInDir) {
        await tauri.opener.revealItemInDir(filePath);
        return true;
      }
    } catch {
      // try IPC fallback below
    }
    if (invoke) {
      try {
        await invoke('plugin:opener|reveal_item_in_dir', { paths: [filePath] });
        return true;
      } catch {
        try {
          await invoke('plugin:opener|reveal_item_in_dir', { path: filePath });
          return true;
        } catch {
          // try parent folder fallback in caller
        }
      }
    }
    return false;
  };

  const openFolder = async (folderPath: string): Promise<boolean> => {
    try {
      if (tauri?.opener?.openPath) {
        await tauri.opener.openPath(folderPath);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      if (tauri?.shell?.open) {
        await tauri.shell.open(folderPath);
        return true;
      }
    } catch {
      // fallback below
    }
    if (invoke) {
      try {
        await invoke('plugin:opener|open_path', { path: folderPath });
        return true;
      } catch {
        try {
          await invoke('plugin:shell|open', { path: folderPath });
          return true;
        } catch {
          // unsupported or denied
        }
      }
    }
    return false;
  };

  window.desktopRuntime = {
    platform: isWindowsDesktop() ? 'win32' : 'desktop',
    isDesktop: true,
    readFileBytes,
    writeSongTags: canWriteFile ? writeSongTags : undefined,
    pickAudioFiles: async () => {
      const selected = await openDialog({
        multiple: true,
        directory: false,
        filters: [
          {
            name: 'Audio Files',
            extensions: Array.from(AUDIO_EXTENSIONS),
          },
        ],
      });
      if (!selected) return [];
      const paths = Array.isArray(selected) ? selected : [selected];
      return paths.filter(isAudioPath).map((p) => ({
        path: p,
        name: extractFileName(p),
      }));
    },
    pickFolderPath: async () => {
      const selected = await openDialog({
        multiple: false,
        directory: true,
      });
      if (!selected || Array.isArray(selected)) return null;
      return {
        path: selected,
        name: extractFileName(selected),
      };
    },
    pickMusicFolder: async () => {
      const selected = await openDialog({
        multiple: false,
        directory: true,
      });
      if (!selected || Array.isArray(selected)) return null;
      return scanFolder(selected);
    },
    scanFolder,
    watchFolders: async (paths: string[]) => {
      watchedPaths = Array.from(new Set(paths.filter(Boolean)));
      for (const known of Array.from(lastFingerprints.keys())) {
        if (!watchedPaths.includes(known)) {
          lastFingerprints.delete(known);
        }
      }
      for (const p of watchedPaths) {
        if (!lastFingerprints.has(p)) {
          const initialScan = await scanFolder(p);
          if (initialScan) {
            lastFingerprints.set(p, computeFingerprint(initialScan));
          }
        }
      }
      ensureWatchLoop();
    },
    onFolderChanged: (callback) => {
      folderChangeListeners.add(callback);
      return () => {
        folderChangeListeners.delete(callback);
      };
    },
    inspectPaths: async (paths: string[]) => {
      const dirs: string[] = [];
      const files: DesktopPickedFile[] = [];
      for (const p of paths) {
        if (!p) continue;
        if (isAudioPath(p)) {
          files.push({ path: p, name: extractFileName(p) });
          continue;
        }
        const entries = await readDirectoryEntries(p);
        if (entries) {
          dirs.push(p);
        }
      }
      return { dirs, files };
    },
    checkPathsExist: async (paths: string[]) => {
      const out: Record<string, boolean> = {};
      await Promise.all(
        paths.map(async (p) => {
          const exists = await checkPathExists(p);
          out[p] = exists === null ? true : exists;
        })
      );
      return out;
    },
    showItemInFolder,
    openFolder,
    getDefaultMusicFolder: async () => {
      try {
        if (tauri?.path?.audioDir) {
          const audioPath = await tauri.path.audioDir();
          return audioPath ? { path: audioPath, name: extractFileName(audioPath) } : null;
        }
        if (invoke) {
          const audioPath = await invoke<string>('plugin:path|resolve_directory', {
            directory: 18,
          });
          return audioPath ? { path: audioPath, name: extractFileName(audioPath) } : null;
        }
      } catch {
        // ignore missing audioDir capability
      }
      return null;
    },
    consumePendingOpenFiles: async () => {
      if (!invoke) return [];
      try {
        const raw = await invoke<unknown>('consume_pending_open_files');
        if (!Array.isArray(raw)) return [];
        return extractOpenedAudioFiles(raw.filter((item): item is string => typeof item === 'string'));
      } catch {
        return [];
      }
    },
    onOpenFiles: (callback) => {
      const unlistenOpen = subscribeTauriEvent<unknown>('open-files', (payload) => {
        const rawPaths = Array.isArray(payload) ? payload : [];
        const picked = extractOpenedAudioFiles(
          rawPaths.filter((item): item is string => typeof item === 'string')
        );
        if (picked.length > 0) callback(picked);
      });
      const unlistenDragDrop = subscribeTauriEvent<{ paths?: unknown } | unknown>(
        'tauri://drag-drop',
        (payload) => {
          const rawPaths =
            payload && typeof payload === 'object' && 'paths' in payload && Array.isArray(payload.paths)
              ? payload.paths
              : [];
          const picked = extractOpenedAudioFiles(
            rawPaths.filter((p): p is string => typeof p === 'string')
          );
          if (picked.length > 0) callback(picked);
        }
      );
      const unlistenFileDrop = subscribeTauriEvent<unknown>('tauri://file-drop', (payload) => {
        const rawPaths = Array.isArray(payload) ? payload : [];
        const picked = extractOpenedAudioFiles(
          rawPaths.filter((p): p is string => typeof p === 'string')
        );
        if (picked.length > 0) callback(picked);
      });
      return () => {
        unlistenOpen();
        unlistenDragDrop();
        unlistenFileDrop();
      };
    },
    syncTaskbarPlaybackState: (hasSong: boolean, isPlaying: boolean) => {
      if (!invoke) return;
      void invoke('set_taskbar_playback_state', { hasSong, isPlaying }).catch(() => {});
    },
    onTaskbarMediaAction: (callback) =>
      subscribeTauriEvent<unknown>('taskbar-media-action', (action) => {
        if (action === 'prev' || action === 'toggle' || action === 'next') {
          callback(action);
        }
      }),
    openMiniPlayerWindow: async () => {
      if (!invoke) return false;
      try {
        return Boolean(await invoke<boolean>('open_desktop_popup'));
      } catch {
        return false;
      }
    },
    closeMiniPlayerWindow: async () => {
      if (!invoke) return;
      try {
        await invoke('close_desktop_popup');
      } catch {
        // ignore if command unavailable
      }
    },
    resizeMiniPlayerWindow: async (width: number, height: number) => {
      if (!invoke) return;
      try {
        await invoke('resize_desktop_popup', { width, height });
      } catch {
        // ignore
      }
    },
    focusMainWindow: async () => {
      if (!invoke) return;
      try {
        await invoke('focus_main_window');
      } catch {
        // ignore
      }
    },
    emitMiniPlayerState: (state: DesktopMiniPlayerState) => {
      if (!invoke) return;
      void invoke('relay_mini_player_state', { state }).catch(() => {});
    },
    emitMiniPlayerTick: (tick: DesktopMiniPlayerTick) => {
      if (!invoke) return;
      void invoke('relay_mini_player_tick', { tick }).catch(() => {});
    },
    emitMiniPlayerAction: (action: DesktopMiniPlayerAction) => {
      if (!invoke) return;
      void invoke('relay_mini_player_action', { action }).catch(() => {});
    },
    onMiniPlayerState: (callback) =>
      subscribeTauriEvent<DesktopMiniPlayerState>('mini-player-state', (payload) => {
        if (payload && typeof payload === 'object') callback(payload);
      }),
    onMiniPlayerTick: (callback) =>
      subscribeTauriEvent<DesktopMiniPlayerTick>('mini-player-tick', (payload) => {
        if (payload && typeof payload === 'object') callback(payload);
      }),
    onMiniPlayerAction: (callback) =>
      subscribeTauriEvent<DesktopMiniPlayerAction>('mini-player-action', (payload) => {
        if (payload && typeof payload === 'object' && 'type' in payload) callback(payload);
      }),
    onMiniPlayerClosed: (callback) =>
      subscribeTauriEvent<unknown>('mini-player-closed', () => {
        callback();
      }),
  };
};

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

/**
 * بهینه‌سازی رفتار WebView2 در Tauri و دسکتاپ ویندوز:
 * - جلوگیری از منوی راست‌کلیک مرورگر بیرون از فیلدهای متنی
 * - مسدودکردن کلیدهای پیش‌فرض مرورگر (چاپ، ذخیره صفحه، رفرش تصادفی، سورس، ناوبری با Alt)
 * - جلوگیری از زوم تصادفی با Ctrl+Wheel در محیط دسکتاپ
 */
export const applyDesktopWebViewHardening = (): (() => void) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  const isTauri = isTauriRuntime();
  const isDesktopShell = isTauri || Boolean(window.desktopRuntime?.isDesktop);
  const isWin = isWindowsDesktop();

  if (isDesktopShell || isWin) {
    root.classList.add('desktop-runtime');
  }
  if (isWin) {
    root.classList.add('windows-desktop');
  }

  if (!isDesktopShell) {
    return () => {
      root.classList.remove('desktop-runtime', 'windows-desktop');
    };
  }

  const handleContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (isEditableElement(target) || target?.closest('[data-allow-contextmenu="true"]')) {
      return;
    }
    e.preventDefault();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const editable = isEditableElement(e.target);

    if (e.key === 'F3' || e.key === 'F5' || e.key === 'F7') {
      e.preventDefault();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const code = e.code;
      if (
        code === 'KeyP' ||
        code === 'KeyS' ||
        code === 'KeyU' ||
        code === 'KeyG' ||
        code === 'KeyR' ||
        code === 'KeyJ' ||
        code === 'KeyH'
      ) {
        e.preventDefault();
        return;
      }
      if (!editable && (code === 'Equal' || code === 'Minus' || code === 'Digit0')) {
        e.preventDefault();
        return;
      }
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
      }
    }
  };

  const handleWheel = (e: WheelEvent) => {
    if (e.ctrlKey) {
      e.preventDefault();
    }
  };

  window.addEventListener('contextmenu', handleContextMenu);
  window.addEventListener('keydown', handleKeyDown, { capture: true });
  window.addEventListener('wheel', handleWheel, { passive: false });

  return () => {
    root.classList.remove('desktop-runtime', 'windows-desktop');
    window.removeEventListener('contextmenu', handleContextMenu);
    window.removeEventListener('keydown', handleKeyDown, { capture: true });
    window.removeEventListener('wheel', handleWheel);
  };
};
