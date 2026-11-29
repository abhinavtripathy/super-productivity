import { type Locator, type Page } from '@playwright/test';
import { BasePage } from './base.page';
import { fillMarkdownEditor, markdownEditor } from '../utils/markdown-editor';

export class NotePage extends BasePage {
  readonly toggleNotesBtn: Locator;
  readonly addNoteBtn: Locator;
  readonly notesSection: Locator;
  readonly notesList: Locator;
  readonly noteDialog: Locator;

  constructor(page: Page, testPrefix: string = '') {
    super(page, testPrefix);
    this.toggleNotesBtn = page.locator('.e2e-toggle-notes-btn');
    // Use multiple selectors for addNoteBtn - the button text or ID
    this.addNoteBtn = page.locator(
      '#add-note-btn, button:has-text("Add new Note"), [role="button"]:has-text("Add new Note")',
    );
    // notes section can be the Angular component or the panel containing the add note button
    this.notesSection = page.locator(
      'notes, .notes-panel, [class*="notes"]:has(button:has-text("Add new Note"))',
    );
    this.notesList = page.locator('notes .notes, .notes-list');
    // Use dialog-fullscreen-markdown specifically as it's the note edit component
    this.noteDialog = page.locator('dialog-fullscreen-markdown');
  }

  /**
   * Ensures notes section is visible
   */
  async ensureNotesVisible(): Promise<void> {
    // Wait for the page to be ready
    await this.page.waitForLoadState('networkidle');

    // Check if "Add new Note" button is visible as indicator that notes panel is open
    const addNoteBtnVisible = await this.addNoteBtn
      .first()
      .isVisible({ timeout: 2000 })
      .catch(() => false);

    if (addNoteBtnVisible) {
      // Notes panel is already visible
      return;
    }

    // Also check if notesSection is visible
    const isNotesVisible = await this.notesSection
      .first()
      .isVisible({ timeout: 1000 })
      .catch(() => false);
    if (isNotesVisible) {
      return;
    }

    const isToggleBtnVisible = await this.toggleNotesBtn
      .isVisible({ timeout: 3000 })
      .catch(() => false);
    if (isToggleBtnVisible) {
      await this.toggleNotesBtn.click();
      // Wait for either the section or the add note button to become visible
      await this.page
        .locator('notes, button:has-text("Add new Note")')
        .first()
        .waitFor({ state: 'visible', timeout: 5000 });
    }
    // If toggle button not visible, notes might already be visible or on a page without notes
  }

  /**
   * Adds a note through the inline editor at the top of the list. The editor
   * opens with a `# ` heading; `content` replaces it as typed.
   */
  async addNote(content: string): Promise<void> {
    await this.ensureNotesVisible();

    // Wait for add note button to be visible
    await this.addNoteBtn.waitFor({ state: 'visible', timeout: 5000 });

    // Move mouse away first to dismiss any tooltip, then click
    await this.page.mouse.move(0, 0);
    await this.addNoteBtn.click();

    await fillMarkdownEditor(this.newNoteEditor, content);
    await this.commitInlineEdit(this.newNoteEditor);
    await this.newNoteEditor.waitFor({ state: 'hidden', timeout: 5000 });
  }

  /** The inline editor that "Add new note" opens above the list. */
  get newNoteEditor(): Locator {
    return this.page.locator('notes .new-note');
  }

  /**
   * Leaves an inline editor by moving focus away; it saves on blur. Escape
   * also works on desktop, but on a phone it closes the notes panel too.
   */
  async commitInlineEdit(scope: Locator): Promise<void> {
    await markdownEditor(scope).blur();
  }

  /** The inline editor of an existing note; only one can be open. */
  get openNoteEditor(): Locator {
    return this.page.locator('notes note inline-markdown');
  }

  /**
   * Gets a note by its content
   * Uses specific selector for the note component
   */
  getNoteByContent(content: string): Locator {
    // Use the Angular note component tag with the specific content
    // The structure is: <note><div class="note">content</div></note>
    return this.page.locator(`note:has-text("${content}")`);
  }

  /**
   * Replaces a note's content in place: a click on the note opens its inline
   * editor (desktop, unlocked note, no pending draft).
   */
  async editNote(note: Locator, newContent: string): Promise<void> {
    await note.locator('.markdown-preview').click();
    // Not scoped to `note`: a locator by the old text stops matching once the
    // text changes.
    const editor = this.openNoteEditor;
    await fillMarkdownEditor(editor, newContent);
    await this.commitInlineEdit(editor);
    await editor.waitFor({ state: 'hidden', timeout: 5000 });
  }

  /** Opens a note in the fullscreen editor via its menu. */
  async openFullscreen(note: Locator): Promise<void> {
    await this.clickNoteMenuItem(note, 'fullscreen');
    await this.noteDialog.waitFor({ state: 'visible', timeout: 5000 });
  }

  /** Clicks the note menu entry whose icon has the given ligature. */
  async clickNoteMenuItem(note: Locator, icon: string): Promise<void> {
    await note.hover();
    await note.locator('button:has(mat-icon:has-text("more_vert"))').click();
    await this.page
      .locator('.mat-mdc-menu-content button')
      .filter({ has: this.page.locator(`mat-icon:text-is("${icon}")`) })
      .click();
  }

  /**
   * Deletes a note via menu button
   */
  async deleteNote(note: Locator): Promise<void> {
    // Hover to reveal the menu button
    await note.hover();
    await this.page.waitForTimeout(200);

    // Find the menu button (more_vert) on the note
    const menuBtn = note.locator('button:has(mat-icon:has-text("more_vert"))');
    const menuBtnVisible = await menuBtn.isVisible({ timeout: 3000 }).catch(() => false);

    if (menuBtnVisible) {
      // Click menu button to open menu
      await menuBtn.click();
    } else {
      // Fallback: right-click on note
      await note.click({ button: 'right' });
    }

    // Click delete in menu
    const deleteBtn = this.page.locator(
      '.mat-mdc-menu-content button.color-warn, .mat-mdc-menu-content button:has(mat-icon:has-text("delete"))',
    );
    await deleteBtn.waitFor({ state: 'visible', timeout: 3000 });
    await deleteBtn.click();

    // Handle confirmation dialog if it appears
    const confirmDialog = this.page.locator('dialog-confirm');
    const confirmVisible = await confirmDialog
      .isVisible({ timeout: 3000 })
      .catch(() => false);
    if (confirmVisible) {
      const warnBtn = confirmDialog.locator('button[color="warn"]');
      await warnBtn.waitFor({ state: 'visible', timeout: 3000 });
      await warnBtn.click();
      await confirmDialog.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    }

    // Wait for note to be removed from DOM
    await note.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }

  /**
   * Checks if a note with the given content exists
   * Uses Playwright's waitFor for reliable detection
   */
  async noteExists(content: string, timeout = 15000): Promise<boolean> {
    await this.ensureNotesVisible();

    // Wait a bit for the UI to settle
    await this.page.waitForTimeout(1000);

    // Fast path: if "no notes" is visible, return false
    const noNotesVisible = await this.page
      .getByText('There are currently no notes')
      .isVisible()
      .catch(() => false);
    if (noNotesVisible) {
      return false;
    }

    try {
      // Try to find the content - if found within timeout, return true
      await this.page.getByText(content).first().waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      // Content not found within timeout - return false
      return false;
    }
  }

  /**
   * Gets the count of notes
   */
  async getNoteCount(): Promise<number> {
    await this.ensureNotesVisible();
    return this.notesSection.locator('note').count();
  }
}
