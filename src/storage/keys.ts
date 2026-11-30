/** کلیدهای localStorage. مقدارها نباید عوض بشن، وگرنه داده‌ی قبلی کاربر گم می‌شه */
export const STORAGE_KEYS = {
  library: 'musicLibrary',
  playlists: 'playlists',
  equalizer: 'equalizerSettings',
  recentSearches: 'recentSearches',
  palette: 'appColorPalette',
  customBg: 'appCustomBackground',
  customBgBlur: 'appCustomBgBlur',
  customBgDim: 'appCustomBgDim',
  glassCardCovers: 'appGlassCardCovers',
  folders: 'musicFolders',
  volume: 'playerVolume',
  repeatMode: 'playerRepeatMode',
  shuffle: 'playerShuffle',
  lastPlayback: 'playerLastPlayback',
  playQueue: 'playerPlayQueue',
  soundSettings: 'soundSettings',
  displaySettings: 'displaySettings',
  playbackPrefs: 'playbackPreferences',
  linkedFolders: 'linkedFolders',
  skippedFolderPaths: 'skippedFolderPaths',
  sidebarCollapsed: 'appSidebarCollapsed',
  playlistsViewMode: 'playlistsViewMode',
  artistsViewMode: 'artistsViewMode',
  albumsViewMode: 'albumsViewMode',
  foldersViewMode: 'foldersViewMode',
} as const;

export type TabViewMode = 'grid' | 'list';

export const isTabViewMode = (value: unknown): value is TabViewMode =>
  value === 'grid' || value === 'list';

