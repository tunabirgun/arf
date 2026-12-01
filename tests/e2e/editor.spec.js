import { test, expect } from '@playwright/test';

async function plantNote(page, body) {
  await page.addInitScript((body) => {
    const date = '2026-01-01T00:00:00.000Z';
    localStorage.setItem('arf-vault-v0', JSON.stringify([
      { id: 'editor-test', title: 'Editor test note', folder: '', tags: [], body, created: date, updated: date },
    ]));
    localStorage.setItem('arf-seedfolders-cleaned', '1');
  }, body);
  await page.goto('/');
  await expect(page.locator('h1.title')).toContainText('Editor test note');
}

async function editNote(page, body) {
  await plantNote(page, body);
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  const editor = page.locator('.cm-content');
  await expect(editor).toBeFocused();
  return editor;
}

for (const trigger of ['button', 'shortcut']) {
  test(`New note from the ${trigger} selects the title and Enter moves to the body`, async ({ page }) => {
    await plantNote(page, '');
    const newButton = page.locator('.newbtn');
    if (trigger === 'button') await newButton.click();
    else {
      const shortcut = await newButton.getAttribute('title');
      expect(shortcut).toMatch(/(?:Ctrl|⌘) N/);
      await page.keyboard.press(shortcut.includes('⌘') ? 'Meta+n' : 'Control+n');
    }

    const title = page.getByRole('textbox', { name: 'title' });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue('Untitled note');
    await page.keyboard.type('Fresh note');
    await expect(title).toHaveValue('Fresh note');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.type('Note body.');
    await page.getByRole('button', { name: 'Read', exact: true }).click();
    await expect(page.locator('h1.title')).toContainText('Fresh note');
    await expect(page.locator('.read')).toContainText('Note body.');
  });
}

test('Enter continues actual tasks and exits an empty task', async ({ page }) => {
  const editor = await editNote(page, '- [x] Finished');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const lines = editor.locator('.cm-line');
  await expect(lines).toHaveText(['- [x] Finished', '- [ ]']);
  await page.keyboard.press('Enter');
  await expect(lines).toHaveText(['- [x] Finished', '']);
});

test('Enter leaves list-shaped lines in fenced code alone', async ({ page }) => {
  const editor = await editNote(page, '~~~text\n- literal\n~~~');
  await editor.press('ArrowDown');
  await editor.press('End');
  await editor.press('Enter');
  await expect(editor.locator('.cm-line')).toHaveText(['~~~text', '- literal', '', '~~~']);
});

test('Enter before a list marker inserts a plain line', async ({ page }) => {
  const editor = await editNote(page, '- First item');
  await editor.press('Home');
  await editor.press('Enter');
  await expect(editor.locator('.cm-line')).toHaveText(['', '- First item']);
});

test('Enter renumbers the following items in a numbered list', async ({ page }) => {
  const editor = await editNote(page, '1. First\n2. Second');
  await editor.press('End');
  await editor.press('Enter');
  await expect(editor.locator('.cm-line')).toHaveText(['1. First', '2.', '3. Second']);
});

for (const [button, prefix] of [['Bullet list', '- '], ['Numbered list', '1. ']]) {
  test(`${button} leaves the next unselected line alone`, async ({ page }) => {
    const editor = await editNote(page, 'Selected\nUnselected');
    await editor.press('Shift+ArrowDown');
    await page.getByTitle(button, { exact: true }).click();
    await expect(editor.locator('.cm-line')).toHaveText([prefix + 'Selected', 'Unselected']);
  });
}
