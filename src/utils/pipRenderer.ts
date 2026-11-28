import type { Song } from '../types';
import { withAlpha } from './color.ts';
import { formatTrackTime } from './time.ts';

export interface PopupPosition {
  x: number;
  y: number;
}

export interface ClampPopupBoundsInput {
  x: number;
  y: number;
  popupWidth: number;
  popupHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
}

export const clampPopupPosition = ({
  x,
  y,
  popupWidth,
  popupHeight,
  viewportWidth,
  viewportHeight,
  margin = 12,
}: ClampPopupBoundsInput): PopupPosition => {
  const safeMargin = Math.max(0, Math.min(margin, Math.floor(viewportWidth / 6)));
  const maxX = Math.max(safeMargin, viewportWidth - popupWidth - safeMargin);
  const maxY = Math.max(safeMargin, viewportHeight - popupHeight - safeMargin);

  return {
    x: Math.round(Math.min(maxX, Math.max(safeMargin, x))),
    y: Math.round(Math.min(maxY, Math.max(safeMargin, y))),
  };
};

export const getDefaultPopupPosition = (params: {
  popupWidth: number;
  popupHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
  bottomOffset?: number;
  isRtl?: boolean;
}): PopupPosition => {
  const {
    popupWidth,
    popupHeight,
    viewportWidth,
    viewportHeight,
    margin = 18,
    bottomOffset,
    isRtl = false,
  } = params;
  const effectiveBottom = bottomOffset ?? margin;
  const preferredX = isRtl ? margin : viewportWidth - popupWidth - margin;
  const preferredY = viewportHeight - popupHeight - effectiveBottom;
  return clampPopupPosition({
    x: preferredX,
    y: preferredY,
    popupWidth,
    popupHeight,
    viewportWidth,
    viewportHeight,
    margin: Math.min(margin, 14),
  });
};

export interface DocumentPictureInPictureApi {
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
  window?: Window | null;
}

export const getDocumentPipApi = (): DocumentPictureInPictureApi | null => {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  if (!candidate || typeof candidate.requestWindow !== 'function') return null;
  return candidate;
};

export const isTopLevelContext = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
};

export const supportsDocumentPip = (): boolean =>
  Boolean(getDocumentPipApi()) && isTopLevelContext();

export const supportsVideoPip = (): boolean => {
  if (typeof document === 'undefined') return false;
  const videoTest = document.createElement('video');
  return Boolean(
    document.pictureInPictureEnabled &&
      typeof videoTest.requestPictureInPicture === 'function' &&
      typeof (document.createElement('canvas') as HTMLCanvasElement & { captureStream?: unknown })
        .captureStream === 'function'
  );
};

export const copyDocumentStylesToPipWindow = (targetWin: Window): void => {
  if (typeof document === 'undefined') return;
  const doc = targetWin.document;
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
      const style = doc.createElement('style');
      style.textContent = rules;
      doc.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        doc.head.appendChild(link);
      }
    }
  }
};

const drawRoundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
};

const truncateCanvasText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string => {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
};

export interface PipCanvasFrameOptions {
  song: Song | null;
  coverImg: HTMLImageElement | null;
  primaryColor: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  fontFamily?: string;
}

export const drawPipCanvasFrame = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: PipCanvasFrameOptions
): void => {
  const { song, coverImg, primaryColor, currentTime, duration, isPlaying, fontFamily } = opts;
  const resolvedFont = fontFamily || 'Vazirmatn, system-ui, -apple-system, sans-serif';

  ctx.clearRect(0, 0, width, height);

  // Dark rich base backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#13141a');
  bgGrad.addColorStop(1, '#0b0c10');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft artwork ambient backdrop if loaded
  if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.filter = 'blur(26px) saturate(160%)';
    const scale = Math.max(width / coverImg.naturalWidth, height / coverImg.naturalHeight);
    const dw = coverImg.naturalWidth * scale;
    const dh = coverImg.naturalHeight * scale;
    ctx.drawImage(coverImg, (width - dw) / 2, (height - dh) / 2, dw, dh);
    ctx.restore();
  }

  // Primary radial glow accent
  const radial = ctx.createRadialGradient(width * 0.2, height * 0.35, 10, width * 0.2, height * 0.35, width * 0.75);
  radial.addColorStop(0, withAlpha(primaryColor, 0.28));
  radial.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, width, height);

  // Artwork card on left
  const artSize = Math.round(height * 0.56);
  const artX = 28;
  const artY = Math.round((height - artSize) / 2) - 10;

  ctx.save();
  drawRoundedRectPath(ctx, artX, artY, artSize, artSize, 18);
  ctx.clip();
  if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
    ctx.drawImage(coverImg, artX, artY, artSize, artSize);
  } else {
    ctx.fillStyle = withAlpha(primaryColor, 0.22);
    ctx.fillRect(artX, artY, artSize, artSize);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, artX, artY, artSize, artSize, 18);
  ctx.stroke();
  ctx.restore();

  // Text column
  const textX = artX + artSize + 22;
  const maxTextW = Math.max(120, width - textX - 26);

  // Status dot + label
  ctx.save();
  ctx.fillStyle = isPlaying ? primaryColor : 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.arc(textX + 5, artY + 18, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `600 13px ${resolvedFont}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillText('Prism Music', textX + 16, artY + 23);

  // Title
  ctx.font = `700 22px ${resolvedFont}`;
  ctx.fillStyle = '#ffffff';
  const titleText = truncateCanvasText(ctx, song?.name || 'Prism Music', maxTextW);
  ctx.fillText(titleText, textX, artY + 66);

  // Artist
  ctx.font = `500 16px ${resolvedFont}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  const artistText = truncateCanvasText(ctx, song?.artist || '—', maxTextW);
  ctx.fillText(artistText, textX, artY + 96);
  ctx.restore();

  // Bottom progress track + timestamps
  const barX = 28;
  const barW = width - 56;
  const barY = height - 36;
  const ratio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  drawRoundedRectPath(ctx, barX, barY, barW, 6, 3);
  ctx.fill();

  if (ratio > 0) {
    ctx.fillStyle = primaryColor;
    drawRoundedRectPath(ctx, barX, barY, Math.max(6, barW * ratio), 6, 3);
    ctx.fill();
  }

  ctx.font = `600 13px ${resolvedFont}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
  ctx.fillText(formatTrackTime(currentTime), barX, barY + 22);
  const totalLabel = formatTrackTime(duration);
  const totalWidth = ctx.measureText(totalLabel).width;
  ctx.fillText(totalLabel, barX + barW - totalWidth, barY + 22);
  ctx.restore();
};
