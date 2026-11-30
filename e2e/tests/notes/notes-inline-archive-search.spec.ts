import { expect, test } from '../../fixtures/test.fixture';
import { fillMarkdownEditor } from '../../utils/markdown-editor';

/**
 * The notes panel: adding and editing in place, ticking checklist items,
 * archiving, search and the created date.
 *
 * Run: npm run e2e:file e2e/tests/notes/notes-inline-archive-search.spec.ts -- --retries=0
 */
test.describe('Notes panel', () => {
  test('adds a note inline with the caret in its heading', async ({
    page,
    workViewPage,
    notePage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.ensureNotesVisible();

    await notePage.addNoteBtn.click();
    await expect(notePage.newNoteEditor.locator('.cm-content')).toBeFocused();
    // Typed straight away, without placing the caret first.
    await page.keyboard.type(`${testPrefix} Groceries`);
    await notePage.commitInlineEdit(notePage.newNoteEditor);

    const note = notePage.getNoteByContent(`${testPrefix} Groceries`);
    await expect(note.locator('h1')).toHaveText(`${testPrefix} Groceries`);
    await expect(notePage.noteDialog).toHaveCount(0);

    const year = String(new Date().getFullYear());
    await expect(note.locator('.note-meta')).toContainText(year);
    await expect(note.locator('.note-meta')).toHaveAttribute('title', /^Created /);
  });

  test('does not save a new note that is left empty', async ({
    page,
    workViewPage,
    notePage,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.ensureNotesVisible();
    const notes = page.locator('notes note');
    const before = await notes.count();

    await notePage.addNoteBtn.click();
    await notePage.commitInlineEdit(notePage.newNoteEditor);

    await expect(notePage.newNoteEditor).toBeHidden();
    await expect(notes).toHaveCount(before);
  });

  test('edits a note in place and keeps the change after a reload', async ({
    page,
    workViewPage,
    notePage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.addNote(`${testPrefix}-before`);
    const note = notePage.getNoteByContent(`${testPrefix}-before`);

    await note.locator('.markdown-preview').click();
    const editor = notePage.openNoteEditor;
    await expect(editor).toBeVisible();
    await expect(notePage.noteDialog).toHaveCount(0);
    await fillMarkdownEditor(editor, `${testPrefix}-after`);
    // Escape leaves the editor and saves, like a click elsewhere.
    await editor.locator('.cm-content').press('Escape');
    await expect(editor).toBeHidden();

    await expect(notePage.getNoteByContent(`${testPrefix}-after`)).toBeVisible();
    await page.reload();
    await workViewPage.waitForTaskList();
    expect(await notePage.noteExists(`${testPrefix}-after`)).toBe(true);
    expect(await notePage.noteExists(`${testPrefix}-before`, 2000)).toBe(false);
  });

  test('ticks a checklist item without opening an editor', async ({
    page,
    workViewPage,
    notePage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.addNote(`- [ ] ${testPrefix}-eggs`);
    const note = notePage.getNoteByContent(`${testPrefix}-eggs`);
    const item = note.locator('.checkbox-wrapper');
    await expect(item).toHaveClass(/undone/);

    await item.locator('.checkbox').click();

    await expect(item).toHaveClass(/\bdone\b/);
    await expect(note.locator('inline-markdown')).toHaveCount(0);
    await expect(notePage.noteDialog).toHaveCount(0);

    await page.reload();
    await workViewPage.waitForTaskList();
    await notePage.ensureNotesVisible();
    await expect(
      notePage.getNoteByContent(`${testPrefix}-eggs`).locator('.checkbox-wrapper'),
    ).toHaveClass(/\bdone\b/);
  });

  test('archives a note and brings it back', async ({
    page,
    workViewPage,
    notePage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.addNote(`${testPrefix}-keep`);
    await notePage.addNote(`${testPrefix}-old`);
    const archivedToggle = page.locator('notes .search-row button[aria-pressed]');

    await notePage.clickNoteMenuItem(
      notePage.getNoteByContent(`${testPrefix}-old`),
      'archive',
    );

    await expect(notePage.getNoteByContent(`${testPrefix}-old`)).toHaveCount(0);
    await expect(notePage.getNoteByContent(`${testPrefix}-keep`)).toBeVisible();

    await archivedToggle.click();
    await expect(archivedToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('notes .list-title')).toHaveText('Archived notes');
    const archived = notePage.getNoteByContent(`${testPrefix}-old`);
    await expect(archived.locator('.archived-label')).toBeVisible();
    await expect(notePage.getNoteByContent(`${testPrefix}-keep`)).toHaveCount(0);

    await notePage.clickNoteMenuItem(archived, 'unarchive');
    await expect(notePage.getNoteByContent(`${testPrefix}-old`)).toHaveCount(0);

    await archivedToggle.click();
    await expect(notePage.getNoteByContent(`${testPrefix}-old`)).toBeVisible();
    await expect(
      notePage.getNoteByContent(`${testPrefix}-old`).locator('.archived-label'),
    ).toHaveCount(0);
  });

  test('searches active and archived notes', async ({
    page,
    workViewPage,
    notePage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    await notePage.addNote(`${testPrefix}-alpha`);
    await notePage.addNote(`${testPrefix}-beta`);
    await notePage.clickNoteMenuItem(
      notePage.getNoteByContent(`${testPrefix}-beta`),
      'archive',
    );
    const search = page.locator('notes input[type="search"]');

    await search.fill(testPrefix);
    await expect(notePage.getNoteByContent(`${testPrefix}-alpha`)).toBeVisible();
    await expect(notePage.getNoteByContent(`${testPrefix}-beta`)).toBeVisible();

    await search.fill(`${testPrefix}-BETA`);
    await expect(notePage.getNoteByContent(`${testPrefix}-beta`)).toBeVisible();
    await expect(notePage.getNoteByContent(`${testPrefix}-alpha`)).toHaveCount(0);

    await search.fill(`${testPrefix}-nothing-matches`);
    await expect(page.locator('notes .no-notes-info')).toHaveText(
      'No notes match your search',
    );

    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(notePage.getNoteByContent(`${testPrefix}-alpha`)).toBeVisible();
    await expect(notePage.getNoteByContent(`${testPrefix}-beta`)).toHaveCount(0);
  });
});
