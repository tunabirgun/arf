import { describe, it, expect } from 'vitest';
import { caretSide, markTop } from '../../src/lib/faintmark.js';

describe('caretSide', () => {
  it('measures the end of the upper row for a caret associated backward (End, ArrowRight, a click past the row end)', () => {
    expect(caretSide(-1)).toBe(-1);
  });
  it('measures the start of the lower row for a caret associated forward (Home, ArrowLeft, a click at the row start)', () => {
    expect(caretSide(1)).toBe(1);
  });
  it('follows the text just typed when the selection has no association', () => {
    expect(caretSide(0)).toBe(-1);
  });
});

describe('markTop', () => {
  it('is the caret offset from the host when nothing is scaled', () => {
    expect(markTop(460, 60)).toBe(400);
    expect(markTop(460, 60, 1)).toBe(400);
  });
  it('maps a zoomed client offset back to the CSS px the mark is laid out in', () => {
    // a caret 540 CSS px below the host renders 540 × scale client px below it; the mark must get 540 back
    for (const scale of [1.08, 0.7, 1.6]) {
      const hostTop = 60 * scale;
      expect(markTop(hostTop + 540 * scale, hostTop, scale)).toBeCloseTo(540, 9);
    }
  });
  it('treats a missing or invalid scale as unscaled', () => {
    for (const scale of [undefined, 0, -1, NaN, Infinity]) expect(markTop(460, 60, scale)).toBe(400);
  });
  it('keeps the mark inside the host at the top', () => {
    expect(markTop(50, 60)).toBe(2);
    expect(markTop(50, 60, 1, 0)).toBe(0);
  });
});
