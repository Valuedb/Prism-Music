import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBuffer } from 'music-metadata';
import {
  isTagWritableFilePath,
  parseCoverDataUrl,
  rewriteAudioFileTags,
} from '../../src/utils/audioTagWriter.ts';

const SAMPLE_JPEG_BASE64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const SAMPLE_JPEG_URL = `data:image/jpeg;base64,${SAMPLE_JPEG_BASE64}`;

// Minimal valid MPEG1 Layer3 frame header + dummy audio payload
const createSyntheticMp3Audio = (): Uint8Array => {
  const audio = new Uint8Array(418);
  audio[0] = 0xff;
  audio[1] = 0xfb;
  audio[2] = 0x90;
  audio[3] = 0x00;
  for (let i = 4; i < audio.length; i++) {
    audio[i] = (i * 17) & 0xff;
  }
  return audio;
};

// Minimal valid FLAC header (fLaC + STREAMINFO 34 bytes) + dummy frame
const createSyntheticFlac = (): { full: Uint8Array; audioSlice: Uint8Array } => {
  const streamInfo = new Uint8Array(34);
  // min/max block size = 4096
  streamInfo[0] = 0x10;
  streamInfo[1] = 0x00;
  streamInfo[2] = 0x10;
  streamInfo[3] = 0x00;
  // sample rate = 44100 (0x0AC44), channels = 2 ((1)<<1), bps = 16 ((15)<<4)
  streamInfo[10] = 0x0a;
  streamInfo[11] = 0xc4;
  streamInfo[12] = 0x42;
  streamInfo[13] = 0xf0;

  const header = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0x00, 0x00, 34]);
  const audioSlice = new Uint8Array([0xff, 0xf8, 0x69, 0x02, 0x11, 0x22, 0x33, 0x44]);

  const full = new Uint8Array(header.length + streamInfo.length + audioSlice.length);
  full.set(header, 0);
  full.set(streamInfo, header.length);
  full.set(audioSlice, header.length + streamInfo.length);
  return { full, audioSlice };
};

// Minimal valid RIFF WAVE file (fmt + data)
const createSyntheticWav = (): Uint8Array => {
  const buf = new Uint8Array(44 + 16);
  const view = new DataView(buf.buffer);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, buf.length - 8, true);
  buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  buf.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt 
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, 44100, true);
  view.setUint32(28, 176400, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  buf.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, 16, true);
  for (let i = 44; i < buf.length; i++) {
    buf[i] = i & 0xff;
  }
  return buf;
};

test('isTagWritableFilePath identifies MP3, FLAC, and WAV paths only', () => {
  assert.equal(isTagWritableFilePath('C:\\Music\\song.mp3'), true);
  assert.equal(isTagWritableFilePath('/audio/track.FLAC'), true);
  assert.equal(isTagWritableFilePath('track.wav'), true);
  assert.equal(isTagWritableFilePath('track.m4a'), false);
  assert.equal(isTagWritableFilePath(undefined), false);
});

test('parseCoverDataUrl ignores SVG placeholders and decodes raster data URLs', () => {
  assert.equal(parseCoverDataUrl('data:image/svg+xml;utf8,<svg/>'), null);
  const parsed = parseCoverDataUrl(SAMPLE_JPEG_URL);
  assert.ok(parsed);
  assert.equal(parsed.mimeType, 'image/jpeg');
  assert.ok(parsed.bytes.byteLength > 20);
});

test('rewriteAudioFileTags writes ID3v2.3 Persian metadata + JPEG cover to MP3 and preserves audio payload', async () => {
  const audioPayload = createSyntheticMp3Audio();
  const tagged = rewriteAudioFileTags(audioPayload, 'test.mp3', {
    title: 'آهنگ جدید من',
    artist: 'خواننده نمونه',
    album: 'آلبوم زمستان',
    year: '2026',
    lyrics: 'خط اول ترانه\nخط دوم ترانه',
    coverDataUrl: SAMPLE_JPEG_URL,
  });

  const parsed = await parseBuffer(tagged, { mimeType: 'audio/mpeg' });
  assert.equal(parsed.common.title, 'آهنگ جدید من');
  assert.equal(parsed.common.artist, 'خواننده نمونه');
  assert.equal(parsed.common.album, 'آلبوم زمستان');
  assert.equal(parsed.common.year, 2026);
  assert.ok(parsed.common.lyrics?.some((l) => (typeof l === 'string' ? l : l.text)?.includes('خط اول ترانه')));
  assert.equal(parsed.common.picture?.[0]?.format, 'image/jpeg');

  // Audio frames at the tail remain untouched byte-for-byte
  assert.deepEqual(tagged.subarray(tagged.byteLength - audioPayload.byteLength), audioPayload);
});

test('rewriteAudioFileTags replaces existing ID3v2 tags, strips stale ID3v1, and clears cover/optional fields', async () => {
  const audioPayload = createSyntheticMp3Audio();
  const initial = rewriteAudioFileTags(audioPayload, 'song.mp3', {
    title: 'Old Title',
    artist: 'Old Artist',
    album: 'Old Album',
    year: '2020',
    lyrics: 'Old lyrics',
    coverDataUrl: SAMPLE_JPEG_URL,
  });

  // Append a trailing 128-byte ID3v1 TAG block to verify it gets stripped
  const withId3v1 = new Uint8Array(initial.length + 128);
  withId3v1.set(initial, 0);
  withId3v1.set([0x54, 0x41, 0x47], initial.length); // "TAG"

  const updated = rewriteAudioFileTags(withId3v1, 'song.mp3', {
    title: 'New Title',
    artist: 'New Artist',
    album: undefined,
    year: undefined,
    lyrics: undefined,
    coverDataUrl: undefined,
  });

  const parsed = await parseBuffer(updated, { mimeType: 'audio/mpeg' });
  assert.equal(parsed.common.title, 'New Title');
  assert.equal(parsed.common.artist, 'New Artist');
  assert.equal(parsed.common.album, undefined);
  assert.equal(parsed.common.year, undefined);
  assert.equal(parsed.common.picture, undefined);
  assert.deepEqual(updated.subarray(updated.byteLength - audioPayload.byteLength), audioPayload);
});

test('rewriteAudioFileTags writes Vorbis comments and PICTURE block to FLAC while keeping STREAMINFO & audio frames', async () => {
  const { full, audioSlice } = createSyntheticFlac();
  const tagged = rewriteAudioFileTags(full, 'track.flac', {
    title: 'FLAC Track',
    artist: 'FLAC Artist',
    album: 'FLAC Album',
    year: '2025',
    lyrics: 'FLAC lyrics line',
    coverDataUrl: SAMPLE_JPEG_URL,
  });

  const parsed = await parseBuffer(tagged, { mimeType: 'audio/flac' });
  assert.equal(parsed.common.title, 'FLAC Track');
  assert.equal(parsed.common.artist, 'FLAC Artist');
  assert.equal(parsed.common.album, 'FLAC Album');
  assert.equal(parsed.common.year, 2025);
  assert.equal(parsed.common.picture?.[0]?.format, 'image/jpeg');
  assert.deepEqual(tagged.subarray(tagged.byteLength - audioSlice.byteLength), audioSlice);
});

test('rewriteAudioFileTags embeds ID3 chunk cleanly inside RIFF WAV', async () => {
  const wav = createSyntheticWav();
  const tagged = rewriteAudioFileTags(wav, 'sample.wav', {
    title: 'WAV Title',
    artist: 'WAV Artist',
    album: 'WAV Album',
    coverDataUrl: SAMPLE_JPEG_URL,
  });

  const parsed = await parseBuffer(tagged, { mimeType: 'audio/wav' });
  assert.equal(parsed.common.title, 'WAV Title');
  assert.equal(parsed.common.artist, 'WAV Artist');
  assert.equal(parsed.common.album, 'WAV Album');
  assert.equal(parsed.common.picture?.[0]?.format, 'image/jpeg');
});
