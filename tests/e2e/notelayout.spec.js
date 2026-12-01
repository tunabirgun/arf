import { test, expect } from '@playwright/test';

// Note-column layout: the faint mark (the margin dot shown when the paragraph at the caret resembles another,
// unlinked note) sits level with the caret's row, under the Settings view zoom (html { zoom }) and when the
// caret is at a soft-wrap point after a space; and the editor and the read view are as wide as the title bar.
const T0 = '2026-01-01T00:00:00.000Z';
// short, unrelated paragraphs that put the test paragraph about 400 px below the top of the editor, where
// an unscaled zoom error is large enough to see (it grows with the caret's distance from that top)
const FILLER = ['Shopping list for Monday.', 'Call the workshop about the bicycle.', 'Lecture moved to room 4.', 'Seminar notes are in the blue folder.', 'Return the library book.', 'Lab meeting at noon.', 'Water the plants.'];
const PARA = 'Phase space holds every state a system can take. A trajectory is a curve through this space, and a bounded trajectory keeps coming back to the same region of it; the recurrence theorem bounds how long such a return can take for a flow that preserves measure';
const OTHER = { id: 'WL2', title: 'Phase space', folder: '', tags: [], created: T0, updated: T0,
  body: 'Phase space holds every state a system can take, positions and momenta together. A trajectory is a curve through this space, and a bounded trajectory returns to the same region.' };

test.use({ viewport: { width: 1600, height: 900 } });

async function openDraft(page, { zoom, body, others = [OTHER], write = true }) {
  await page.addInitScript(({ notes, zoom }) => {
    if (sessionStorage.getItem('planted')) return; sessionStorage.setItem('planted', '1');
    localStorage.setItem('arf-vault-v0', JSON.stringify(notes));
    localStorage.setItem('arf-seedfolders-cleaned', '1');
    localStorage.setItem('arf-zoom', String(zoom));
  }, { notes: [{ id: 'WL1', title: 'Draft', folder: '', tags: [], created: T0, updated: '2026-01-02T00:00:00.000Z', body }, ...others], zoom });
  await page.goto('/');
  await expect(page.locator('h1.title')).toContainText('Draft');
  if (!write) return;
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await expect(page.locator('.cm-content')).toBeFocused();
}

// Client rectangles of the test paragraph's characters, from DOM Ranges (no CodeMirror internals).
// Returns the first soft-wrap point that follows a space, a point well inside the row above it,
// and the paragraph length.
function wrapPoint(page) {
  return page.evaluate((head) => {
    const line = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent.startsWith(head));
    const chars = []; const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) for (let k = 0; k < t.data.length; k++) chars.push([t, k]);
    const rect = (i) => { const r = document.createRange(); r.setStart(chars[i][0], chars[i][1]); r.setEnd(chars[i][0], chars[i][1] + 1); const rs = r.getClientRects(); return rs[rs.length - 1]; };
    for (let i = 1; i < chars.length; i++) {
      if (chars[i - 1][0].data[chars[i - 1][1]] !== ' ') continue;
      const up = rect(i - 1), low = rect(i);
      if (low.top > up.bottom - 2) { const inside = rect(i - 12); return { index: i, x: inside.left + inside.width / 2, y: inside.top + inside.height / 2 }; }
    }
    return null;
  }, PARA.slice(0, 20));
}

// The caret's offset in the test paragraph (from the DOM selection), the mark's vertical centre, and the
// rectangle of the character on the caret's painted side: the one before it (side -1) or after it (side 1).
// At a soft-wrap point CodeMirror paints a caret with assoc -1 at the end of the upper row and one with
// assoc 1 at the start of the lower row; after typing (assoc 0) the browser keeps it after the typed text.
function measure(page, side = -1) {
  return page.evaluate(([head, side]) => {
    const line = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent.startsWith(head));
    const sel = getSelection(); const upto = document.createRange();
    upto.setStart(line, 0); upto.setEnd(sel.focusNode, sel.focusOffset);
    const caret = upto.toString().length;
    const chars = []; const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) for (let k = 0; k < t.data.length; k++) chars.push([t, k]);
    const [node, k] = chars[side < 0 ? caret - 1 : caret]; const r = document.createRange(); r.setStart(node, k); r.setEnd(node, k + 1);
    const rs = r.getClientRects(), ref = rs[rs.length - 1];
    const m = document.querySelector('.resemble').getBoundingClientRect();
    return { caret, markMid: (m.top + m.bottom) / 2, refMid: (ref.top + ref.bottom) / 2, refH: ref.height };
  }, [PARA.slice(0, 20), side]);
}

const filler = FILLER.join('\n\n') + '\n\n';
const placements = {
  'at the end of a paragraph': { body: filler + PARA + '.', async place(page) { await page.keyboard.press('Control+End'); }, caret: () => PARA.length + 1 },
  'after a trailing space at the end of a paragraph': { body: filler + PARA + '; see ', async place(page) { await page.keyboard.press('Control+End'); }, caret: () => PARA.length + 6 },
  'at a soft wrap after a space, reached with End': { body: filler + PARA + '.', async place(page, wp) { await page.mouse.click(wp.x, wp.y); await page.keyboard.press('End'); }, caret: (wp) => wp.index },
  'after a space typed at a soft wrap': { body: filler + PARA + '.', async place(page, wp) { await page.mouse.click(wp.x, wp.y); await page.keyboard.press('End'); await page.keyboard.press('Backspace'); await page.keyboard.type(' '); }, caret: (wp) => wp.index },
  // the same document position as the End case, painted at the start of the lower row instead
  'at the start of a wrapped row, reached with Home': { body: filler + PARA + '.', side: 1, async place(page, wp) { await page.mouse.click(wp.x, wp.y); await page.keyboard.press('End'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Home'); }, caret: (wp) => wp.index },
};

for (const zoom of [100, 108]) {
  for (const [where, p] of Object.entries(placements)) {
    test(`faint mark is level with the caret ${where}, at ${zoom} % view zoom`, async ({ page }) => {
      await openDraft(page, { zoom, body: p.body });
      const wp = await wrapPoint(page);
      expect(wp, 'the test paragraph wraps after a space').not.toBeNull();
      await p.place(page, wp);
      await expect(page.locator('.resemble')).toBeVisible();   // measured at once: the mark fades out after 5.5 s
      const m = await measure(page, p.side);
      expect(m.caret, 'caret position').toBe(p.caret(wp));
      const offset = m.markMid - m.refMid;
      test.info().annotations.push({ type: 'mark offset (px)', description: offset.toFixed(1) });
      // level = within a quarter of the caret row's glyph height; a one-row drop or a zoom error is several times that
      expect(Math.abs(offset), `mark centre is ${offset.toFixed(1)} px from the caret row centre`).toBeLessThan(m.refH / 4);
    });
  }
}

test('the write-mode editor is as wide as the title bar on an empty note, and stays so while typing', async ({ page }) => {
  await openDraft(page, { zoom: 100, body: '', others: [] });
  const widths = () => page.evaluate(() => ({
    editor: document.querySelector('.center > .editor').getBoundingClientRect().width,
    title: document.querySelector('.center > .titlebar').getBoundingClientRect().width,
  }));
  const empty = await widths();
  test.info().annotations.push({ type: 'empty note widths (px)', description: `editor ${empty.editor.toFixed(1)}, title bar ${empty.title.toFixed(1)}` });
  expect(Math.abs(empty.editor - empty.title), `editor ${empty.editor} px vs title bar ${empty.title} px`).toBeLessThan(0.5);
  for (const text of ['A short line', ' that grows.']) {
    await page.keyboard.type(text);
    const w = await widths();
    expect(Math.abs(w.editor - w.title), `after typing: editor ${w.editor} px vs title bar ${w.title} px`).toBeLessThan(0.5);
  }
});

test('the read view is as wide as the title bar on a short note, so its text starts under the title', async ({ page }) => {
  await openDraft(page, { zoom: 100, body: 'Short line.', others: [], write: false });
  await expect(page.locator('.center > .read')).toContainText('Short line.');
  const g = await page.evaluate(() => {
    const r = document.querySelector('.center > .read').getBoundingClientRect(), t = document.querySelector('.center > .titlebar').getBoundingClientRect();
    return { read: r.width, title: t.width, readLeft: r.left, titleLeft: t.left };
  });
  test.info().annotations.push({ type: 'short note widths (px)', description: `read ${g.read.toFixed(1)} at x ${g.readLeft.toFixed(1)}, title bar ${g.title.toFixed(1)} at x ${g.titleLeft.toFixed(1)}` });
  expect(Math.abs(g.read - g.title), `read view ${g.read} px vs title bar ${g.title} px`).toBeLessThan(0.5);
  expect(Math.abs(g.readLeft - g.titleLeft), `read view starts at x ${g.readLeft}, title bar at x ${g.titleLeft}`).toBeLessThan(0.5);
});
