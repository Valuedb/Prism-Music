import type { WriteSongTagsPayload } from '../types';

export interface ParsedDataUrlImage {
  mimeType: string;
  bytes: Uint8Array;
}

const textEncoder = new TextEncoder();

const concatBytes = (chunks: Uint8Array[]): Uint8Array => {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

const encodeAscii = (value: string): Uint8Array => {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value.charCodeAt(i) & 0x7f;
  }
  return out;
};

const encodeUtf16LeWithBom = (value: string): Uint8Array => {
  const out = new Uint8Array(2 + value.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[3 + i * 2] = (code >> 8) & 0xff;
  }
  return out;
};

const writeUint32BE = (target: Uint8Array, offset: number, value: number): void => {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
};

const readUint32BE = (source: Uint8Array, offset: number): number =>
  ((source[offset] << 24) |
    (source[offset + 1] << 16) |
    (source[offset + 2] << 8) |
    source[offset + 3]) >>>
  0;

const writeUint32LE = (target: Uint8Array, offset: number, value: number): void => {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
};

const readUint32LE = (source: Uint8Array, offset: number): number =>
  (source[offset] |
    (source[offset + 1] << 8) |
    (source[offset + 2] << 16) |
    (source[offset + 3] << 24)) >>>
  0;

const encodeSynchsafe = (size: number): Uint8Array =>
  new Uint8Array([
    (size >>> 21) & 0x7f,
    (size >>> 14) & 0x7f,
    (size >>> 7) & 0x7f,
    size & 0x7f,
  ]);

const decodeSynchsafe = (source: Uint8Array, offset: number): number =>
  ((source[offset] & 0x7f) << 21) |
  ((source[offset + 1] & 0x7f) << 14) |
  ((source[offset + 2] & 0x7f) << 7) |
  (source[offset + 3] & 0x7f);

const readFourCC = (source: Uint8Array, offset: number): string =>
  String.fromCharCode(
    source[offset],
    source[offset + 1],
    source[offset + 2],
    source[offset + 3]
  );

export const isTagWritableFilePath = (filePath?: string): boolean =>
  Boolean(filePath && /\.(mp3|flac|wav)$/i.test(filePath.trim()));

export const parseCoverDataUrl = (coverDataUrl?: string): ParsedDataUrlImage | null => {
  if (!coverDataUrl || typeof coverDataUrl !== 'string') return null;
  const trimmed = coverDataUrl.trim();
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(trimmed);
  if (!match) return null;

  const mimeType = match[1].toLowerCase();
  if (mimeType === 'image/svg+xml') return null;

  try {
    const base64 = match[2].replace(/\s+/g, '');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.byteLength > 0 ? { mimeType, bytes } : null;
  } catch {
    return null;
  }
};

const MANAGED_ID3_FRAME_IDS = new Set([
  'TIT2',
  'TPE1',
  'TALB',
  'TYER',
  'TDRC',
  'USLT',
  'APIC',
]);

const makeId3v23Frame = (frameId: string, payload: Uint8Array): Uint8Array => {
  const header = new Uint8Array(10);
  header.set(encodeAscii(frameId.slice(0, 4)), 0);
  writeUint32BE(header, 4, payload.byteLength);
  header[8] = 0;
  header[9] = 0;
  return concatBytes([header, payload]);
};

const makeId3v23TextFrame = (frameId: string, value: string): Uint8Array => {
  const payload = concatBytes([new Uint8Array([0x01]), encodeUtf16LeWithBom(value)]);
  return makeId3v23Frame(frameId, payload);
};

const makeId3v23LyricsFrame = (lyrics: string): Uint8Array => {
  // 0x01 = UTF-16 w/ BOM, 'eng' language, empty UTF-16 description (BOM + null), UTF-16 lyrics text
  const headerPrefix = new Uint8Array([0x01, 0x65, 0x6e, 0x67, 0xff, 0xfe, 0x00, 0x00]);
  const payload = concatBytes([headerPrefix, encodeUtf16LeWithBom(lyrics)]);
  return makeId3v23Frame('USLT', payload);
};

const makeId3v23PictureFrame = (image: ParsedDataUrlImage): Uint8Array => {
  const mimeBytes = encodeAscii(image.mimeType);
  // 0x00 = ISO-8859-1, mime + \0, pictureType = 0x03 (Cover front), description = \0, image bytes
  const prefix = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1);
  prefix[0] = 0x00;
  prefix.set(mimeBytes, 1);
  prefix[1 + mimeBytes.length] = 0x00;
  prefix[1 + mimeBytes.length + 1] = 0x03;
  prefix[1 + mimeBytes.length + 2] = 0x00;
  return makeId3v23Frame('APIC', concatBytes([prefix, image.bytes]));
};

const buildId3v23TagBytes = (
  fields: Omit<WriteSongTagsPayload, 'filePath'>,
  preservedFrames: Uint8Array[] = []
): Uint8Array => {
  const frames: Uint8Array[] = [];

  const title = fields.title?.trim();
  const artist = fields.artist?.trim();
  const album = fields.album?.trim();
  const year = fields.year?.trim();
  const lyrics = fields.lyrics?.trim();
  const cover = parseCoverDataUrl(fields.coverDataUrl);

  if (title) frames.push(makeId3v23TextFrame('TIT2', title));
  if (artist) frames.push(makeId3v23TextFrame('TPE1', artist));
  if (album) frames.push(makeId3v23TextFrame('TALB', album));
  if (year) frames.push(makeId3v23TextFrame('TYER', year));
  if (lyrics) frames.push(makeId3v23LyricsFrame(lyrics));
  if (cover) frames.push(makeId3v23PictureFrame(cover));

  for (const extra of preservedFrames) {
    frames.push(extra);
  }

  if (frames.length === 0) {
    return new Uint8Array(0);
  }

  const body = concatBytes(frames);
  const header = new Uint8Array(10);
  header[0] = 0x49; // I
  header[1] = 0x44; // D
  header[2] = 0x33; // 3
  header[3] = 0x03; // v2.3
  header[4] = 0x00;
  header[5] = 0x00;
  header.set(encodeSynchsafe(body.byteLength), 6);

  return concatBytes([header, body]);
};

const extractPreservedId3v23Frames = (
  tagBytes: Uint8Array,
  versionMajor: number,
  flags: number
): Uint8Array[] => {
  if (versionMajor !== 3 || (flags & 0xc0) !== 0) return [];
  const preserved: Uint8Array[] = [];
  let offset = 10;
  while (offset + 10 <= tagBytes.byteLength) {
    if (tagBytes[offset] === 0) break;
    const frameId = readFourCC(tagBytes, offset);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize = readUint32BE(tagBytes, offset + 4);
    const frameFlags0 = tagBytes[offset + 8];
    const frameFlags1 = tagBytes[offset + 9];
    const nextOffset = offset + 10 + frameSize;
    if (frameSize === 0 || nextOffset > tagBytes.byteLength) break;

    if (!MANAGED_ID3_FRAME_IDS.has(frameId) && frameFlags0 === 0 && (frameFlags1 & 0xc0) === 0) {
      preserved.push(tagBytes.subarray(offset, nextOffset));
    }
    offset = nextOffset;
  }
  return preserved;
};

const rewriteMp3Tags = (
  source: Uint8Array,
  fields: Omit<WriteSongTagsPayload, 'filePath'>
): Uint8Array => {
  let audioStart = 0;
  let preservedFrames: Uint8Array[] = [];

  if (
    source.byteLength >= 10 &&
    source[0] === 0x49 &&
    source[1] === 0x44 &&
    source[2] === 0x33
  ) {
    const versionMajor = source[3];
    const flags = source[5];
    const tagSize = decodeSynchsafe(source, 6);
    const hasFooter = versionMajor === 4 && (flags & 0x10) !== 0;
    const tagEnd = Math.min(source.byteLength, 10 + tagSize + (hasFooter ? 10 : 0));
    preservedFrames = extractPreservedId3v23Frames(
      source.subarray(0, Math.min(source.byteLength, 10 + tagSize)),
      versionMajor,
      flags
    );
    audioStart = tagEnd;
  }

  let audioEnd = source.byteLength;
  if (
    audioEnd - audioStart >= 128 &&
    source[audioEnd - 128] === 0x54 && // T
    source[audioEnd - 127] === 0x41 && // A
    source[audioEnd - 126] === 0x47 // G
  ) {
    audioEnd -= 128;
  }

  const tagBytes = buildId3v23TagBytes(fields, preservedFrames);
  const audioPayload = source.subarray(audioStart, audioEnd);
  return tagBytes.byteLength > 0 ? concatBytes([tagBytes, audioPayload]) : audioPayload;
};

const encodeVorbisCommentBlock = (fields: Omit<WriteSongTagsPayload, 'filePath'>): Uint8Array => {
  const vendorBytes = textEncoder.encode('Prism Music');
  const comments: string[] = [];

  const title = fields.title?.trim();
  const artist = fields.artist?.trim();
  const album = fields.album?.trim();
  const year = fields.year?.trim();
  const lyrics = fields.lyrics?.trim();

  if (title) comments.push(`TITLE=${title}`);
  if (artist) comments.push(`ARTIST=${artist}`);
  if (album) comments.push(`ALBUM=${album}`);
  if (year) comments.push(`DATE=${year}`);
  if (lyrics) comments.push(`LYRICS=${lyrics}`);

  const parts: Uint8Array[] = [];
  const vendorLen = new Uint8Array(4);
  writeUint32LE(vendorLen, 0, vendorBytes.byteLength);
  parts.push(vendorLen, vendorBytes);

  const countBuf = new Uint8Array(4);
  writeUint32LE(countBuf, 0, comments.length);
  parts.push(countBuf);

  for (const entry of comments) {
    const encoded = textEncoder.encode(entry);
    const lenBuf = new Uint8Array(4);
    writeUint32LE(lenBuf, 0, encoded.byteLength);
    parts.push(lenBuf, encoded);
  }

  return concatBytes(parts);
};

const encodeFlacPictureBlock = (image: ParsedDataUrlImage): Uint8Array => {
  const mimeBytes = encodeAscii(image.mimeType);
  const header = new Uint8Array(32 + mimeBytes.byteLength);
  writeUint32BE(header, 0, 3); // Cover (front)
  writeUint32BE(header, 4, mimeBytes.byteLength);
  header.set(mimeBytes, 8);
  let cursor = 8 + mimeBytes.byteLength;
  writeUint32BE(header, cursor, 0); // description length
  cursor += 4;
  writeUint32BE(header, cursor, 0); // width
  cursor += 4;
  writeUint32BE(header, cursor, 0); // height
  cursor += 4;
  writeUint32BE(header, cursor, 0); // color depth
  cursor += 4;
  writeUint32BE(header, cursor, 0); // indexed colors
  cursor += 4;
  writeUint32BE(header, cursor, image.bytes.byteLength);
  return concatBytes([header, image.bytes]);
};

const rewriteFlacTags = (
  source: Uint8Array,
  fields: Omit<WriteSongTagsPayload, 'filePath'>
): Uint8Array => {
  if (
    source.byteLength < 8 ||
    source[0] !== 0x66 || // f
    source[1] !== 0x4c || // L
    source[2] !== 0x61 || // a
    source[3] !== 0x43 // C
  ) {
    throw new Error('Invalid FLAC header');
  }

  const keptBlocks: Array<{ type: number; data: Uint8Array }> = [];
  let offset = 4;
  let reachedLast = false;

  while (!reachedLast && offset + 4 <= source.byteLength) {
    const headerByte = source[offset];
    reachedLast = (headerByte & 0x80) !== 0;
    const blockType = headerByte & 0x7f;
    const blockLen =
      (source[offset + 1] << 16) | (source[offset + 2] << 8) | source[offset + 3];
    const dataStart = offset + 4;
    const dataEnd = dataStart + blockLen;
    if (dataEnd > source.byteLength) {
      throw new Error('Truncated FLAC metadata block');
    }

    // Preserve STREAMINFO (0) and auxiliary blocks; replace PADDING (1), VORBIS_COMMENT (4), PICTURE (6)
    if (blockType !== 1 && blockType !== 4 && blockType !== 6) {
      keptBlocks.push({ type: blockType, data: source.subarray(dataStart, dataEnd) });
    }
    offset = dataEnd;
  }

  if (keptBlocks.length === 0 || keptBlocks[0].type !== 0) {
    throw new Error('Missing FLAC STREAMINFO block');
  }

  const blocks: Array<{ type: number; data: Uint8Array }> = [
    ...keptBlocks,
    { type: 4, data: encodeVorbisCommentBlock(fields) },
  ];

  const cover = parseCoverDataUrl(fields.coverDataUrl);
  if (cover) {
    blocks.push({ type: 6, data: encodeFlacPictureBlock(cover) });
  }

  const chunks: Uint8Array[] = [new Uint8Array([0x66, 0x4c, 0x61, 0x43])];
  blocks.forEach((block, index) => {
    const isLast = index === blocks.length - 1;
    const len = block.data.byteLength;
    const header = new Uint8Array(4);
    header[0] = (isLast ? 0x80 : 0x00) | (block.type & 0x7f);
    header[1] = (len >>> 16) & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = len & 0xff;
    chunks.push(header, block.data);
  });

  chunks.push(source.subarray(offset));
  return concatBytes(chunks);
};

const rewriteWavTags = (
  source: Uint8Array,
  fields: Omit<WriteSongTagsPayload, 'filePath'>
): Uint8Array => {
  if (
    source.byteLength < 12 ||
    readFourCC(source, 0) !== 'RIFF' ||
    readFourCC(source, 8) !== 'WAVE'
  ) {
    throw new Error('Invalid WAV RIFF header');
  }

  const keptChunks: Uint8Array[] = [source.subarray(0, 12)];
  let offset = 12;

  while (offset + 8 <= source.byteLength) {
    const chunkId = readFourCC(source, offset);
    const chunkSize = readUint32LE(source, offset + 4);
    const paddedEnd = Math.min(source.byteLength, offset + 8 + chunkSize + (chunkSize % 2));
    if (chunkId.toLowerCase() !== 'id3 ') {
      keptChunks.push(source.subarray(offset, paddedEnd));
    }
    offset = paddedEnd;
  }

  const id3Bytes = buildId3v23TagBytes(fields);
  if (id3Bytes.byteLength > 0) {
    const needsPad = id3Bytes.byteLength % 2 === 1;
    const chunkHeader = new Uint8Array(8);
    chunkHeader.set(encodeAscii('id3 '), 0);
    writeUint32LE(chunkHeader, 4, id3Bytes.byteLength);
    keptChunks.push(chunkHeader, id3Bytes);
    if (needsPad) keptChunks.push(new Uint8Array([0x00]));
  }

  const assembled = concatBytes(keptChunks);
  writeUint32LE(assembled, 4, assembled.byteLength - 8);
  return assembled;
};

/**
 * بازنویسی کامل تگ‌ها (عنوان، خواننده، آلبوم، سال، متن ترانه) و تصویر کاور
 * مستقیماً درون بایت‌های فایل اصلی صوتی (MP3 / FLAC / WAV).
 */
export const rewriteAudioFileTags = (
  sourceBytes: Uint8Array,
  fileNameOrPath: string,
  fields: Omit<WriteSongTagsPayload, 'filePath'>
): Uint8Array => {
  const lower = fileNameOrPath.trim().toLowerCase();

  if (
    lower.endsWith('.flac') ||
    (sourceBytes.byteLength >= 4 &&
      sourceBytes[0] === 0x66 &&
      sourceBytes[1] === 0x4c &&
      sourceBytes[2] === 0x61 &&
      sourceBytes[3] === 0x43)
  ) {
    return rewriteFlacTags(sourceBytes, fields);
  }

  if (
    lower.endsWith('.wav') ||
    (sourceBytes.byteLength >= 12 &&
      readFourCC(sourceBytes, 0) === 'RIFF' &&
      readFourCC(sourceBytes, 8) === 'WAVE')
  ) {
    return rewriteWavTags(sourceBytes, fields);
  }

  if (lower.endsWith('.mp3')) {
    return rewriteMp3Tags(sourceBytes, fields);
  }

  throw new Error('Direct file tag writing is supported for MP3, FLAC, and WAV files.');
};
