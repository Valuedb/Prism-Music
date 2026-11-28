import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPopupPosition, getDefaultPopupPosition } from '../src/utils/pipRenderer.ts';

test('clampPopupPosition keeps floating popup fully inside standard viewport', () => {
  assert.deepEqual(
    clampPopupPosition({
      x: 500,
      y: 300,
      popupWidth: 334,
      popupHeight: 228,
      viewportWidth: 1280,
      viewportHeight: 800,
    }),
    { x: 500, y: 300 }
  );

  assert.deepEqual(
    clampPopupPosition({
      x: -120,
      y: -45,
      popupWidth: 334,
      popupHeight: 228,
      viewportWidth: 1280,
      viewportHeight: 800,
    }),
    { x: 12, y: 12 }
  );

  assert.deepEqual(
    clampPopupPosition({
      x: 1500,
      y: 950,
      popupWidth: 334,
      popupHeight: 228,
      viewportWidth: 1280,
      viewportHeight: 800,
    }),
    { x: 934, y: 560 }
  );
});

test('clampPopupPosition handles tiny viewports safely without inverting bounds', () => {
  const pos = clampPopupPosition({
    x: 400,
    y: 400,
    popupWidth: 304,
    popupHeight: 228,
    viewportWidth: 320,
    viewportHeight: 240,
    margin: 12,
  });
  assert.equal(pos.x, 12);
  assert.equal(pos.y, 12);
});

test('getDefaultPopupPosition anchors bottom-right in LTR and bottom-left in RTL', () => {
  const ltr = getDefaultPopupPosition({
    popupWidth: 334,
    popupHeight: 228,
    viewportWidth: 1200,
    viewportHeight: 800,
    margin: 18,
    isRtl: false,
  });
  assert.deepEqual(ltr, { x: 848, y: 554 });

  const rtl = getDefaultPopupPosition({
    popupWidth: 334,
    popupHeight: 228,
    viewportWidth: 1200,
    viewportHeight: 800,
    margin: 18,
    isRtl: true,
  });
  assert.deepEqual(rtl, { x: 18, y: 554 });
});

test('getDefaultPopupPosition stays above bottom PlayerBar when bottomOffset is provided', () => {
  const pos = getDefaultPopupPosition({
    popupWidth: 344,
    popupHeight: 266,
    viewportWidth: 1200,
    viewportHeight: 800,
    margin: 18,
    bottomOffset: 118,
    isRtl: true,
  });
  assert.deepEqual(pos, { x: 18, y: 416 });
});
