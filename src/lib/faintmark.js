// Placement of the editor's faint mark: the margin dot sits level with the row the caret is painted on.

// Which side of the caret's position to measure. At a soft-wrap point one document position is both the
// end of a row and the start of the next. CodeMirror moves a native caret with a non-zero selection assoc
// to that side (-1: end of the upper row, after End, ArrowRight or a click past the row's end; 1: start of
// the lower row, after Home, ArrowLeft or a click at its start). With assoc 0, which typing leaves, the
// browser keeps the caret after the text just typed, at the end of the upper row. Measured in Chromium.
export function caretSide(assoc) {
  return assoc > 0 ? 1 : -1;
}

// The mark's CSS `top` inside its positioning context. caretTop and hostTop are client px, which a CSS zoom
// on an ancestor (Settings → View zoom sets html { zoom }) or a transform scales by `scale` relative to the
// context's own CSS px, so the difference is divided back by it. A missing or invalid scale counts as 1.
export function markTop(caretTop, hostTop, scale = 1, min = 2) {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Math.max(min, (caretTop - hostTop) / s);
}
