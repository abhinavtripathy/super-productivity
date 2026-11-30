import { TestBed } from '@angular/core/testing';
import { EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { Location } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { EMPTY, Observable, of, Subject } from 'rxjs';
import { NoteComponent } from './note.component';
import { Note } from '../note.model';
import { NoteService } from '../note.service';
import { NoteState } from '../note.model';
import { ProjectService } from '../../project/project.service';
import { WorkContextService } from '../../work-context/work-context.service';
import { ClipboardImageService } from '../../../core/clipboard-image/clipboard-image.service';
import { LocalDraft, LocalDraftService } from '../../../core/draft/local-draft.service';
import { DialogConfirmComponent } from '../../../ui/dialog-confirm/dialog-confirm.component';
import { DialogFullscreenMarkdownComponent } from '../../../ui/dialog-fullscreen-markdown/dialog-fullscreen-markdown.component';

describe('NoteComponent draft lifecycle', () => {
  let component: NoteComponent;
  let matDialog: jasmine.SpyObj<MatDialog>;
  let noteService: jasmine.SpyObj<NoteService>;
  let localDraftService: jasmine.SpyObj<LocalDraftService>;
  let contentChanged$: Subject<string>;
  let afterClosed$: Subject<unknown>;
  let confirmClosed$: Observable<boolean | undefined>;

  const NOTE: Note = {
    id: 'note-1',
    content: 'saved content',
  } as Note;

  const draftOf = (content: string, baseContent: string): LocalDraft => ({
    content,
    baseContent,
    updatedAt: Date.now(),
  });

  const getFullscreenDialogData = (): any =>
    matDialog.open.calls
      .allArgs()
      .find((args) => args[0] === DialogFullscreenMarkdownComponent)?.[1]?.data;

  const isFullscreenDialogOpened = (): boolean => getFullscreenDialogData() !== undefined;

  beforeEach(() => {
    contentChanged$ = new Subject<string>();
    afterClosed$ = new Subject<unknown>();
    confirmClosed$ = of(undefined);

    matDialog = jasmine.createSpyObj('MatDialog', ['open']);
    matDialog.open.and.callFake((comp: any): any => {
      if (comp === DialogConfirmComponent) {
        return { afterClosed: () => confirmClosed$ };
      }
      return {
        componentInstance: { contentChanged: contentChanged$, close: () => {} },
        afterClosed: () => afterClosed$,
      };
    });

    noteService = jasmine.createSpyObj('NoteService', ['update', 'remove']);
    noteService.state$ = of({ entities: { [NOTE.id]: NOTE } } as unknown as NoteState);
    localDraftService = jasmine.createSpyObj('LocalDraftService', [
      'loadDraft',
      'saveDraft',
      'clearDraft',
    ]);
    localDraftService.loadDraft.and.returnValue(undefined);

    const clipboardImageService = jasmine.createSpyObj('ClipboardImageService', [
      'resolveMarkdownImages',
    ]);
    clipboardImageService.resolveMarkdownImages.and.callFake((content: string) =>
      Promise.resolve(content),
    );

    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialog, useValue: matDialog },
        { provide: Location, useValue: { subscribe: () => ({ unsubscribe: () => {} }) } },
        { provide: NoteService, useValue: noteService },
        {
          provide: ProjectService,
          useValue: { getProjectsWithoutIdInTreeOrder$: () => EMPTY },
        },
        { provide: WorkContextService, useValue: { activeWorkContextTypeAndId$: EMPTY } },
        { provide: ClipboardImageService, useValue: clipboardImageService },
        { provide: LocalDraftService, useValue: localDraftService },
      ],
    });

    runInInjectionContext(TestBed.inject(EnvironmentInjector), () => {
      component = new NoteComponent();
    });
    component.noteSet = NOTE;
  });

  const editFullscreen = (): Promise<void> => component.editFullscreen({} as MouseEvent);

  // The save close-path awaits a store read before consuming the draft.
  const flushCloseHandler = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve));

  describe('opening', () => {
    it('opens with the note content when no draft exists', async () => {
      await editFullscreen();

      expect(getFullscreenDialogData()).toEqual({ content: NOTE.content });
      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
    });

    it('consumes a leftover draft the note already holds (crash landed between save and cleanup)', async () => {
      // Left in place, a later remote edit would turn it into a spurious
      // conflict prompt offering the note's own old text back.
      localDraftService.loadDraft.and.returnValue(draftOf(NOTE.content, 'older base'));

      await editFullscreen();

      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
      expect(getFullscreenDialogData()).toEqual({ content: NOTE.content });
    });

    it('restores a crash draft into the editor when the note is unchanged, keeping the draft stored', async () => {
      localDraftService.loadDraft.and.returnValue(draftOf('typed text', NOTE.content));

      await editFullscreen();

      // originalContent keeps the discard confirmation anchored to the
      // persisted note content rather than the recovered draft.
      expect(getFullscreenDialogData()).toEqual({
        content: 'typed text',
        originalContent: NOTE.content,
      });
      // The draft must survive until the user saves or discards: clearing on
      // open would lose the text again on a second crash.
      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
    });
  });

  describe('conflict prompt (note changed underneath the draft)', () => {
    beforeEach(() => {
      localDraftService.loadDraft.and.returnValue(draftOf('typed text', 'older base'));
    });

    it('opens the editor with the draft when the user chooses to review it', async () => {
      confirmClosed$ = of(true);

      await editFullscreen();

      expect(getFullscreenDialogData()).toEqual({
        content: 'typed text',
        originalContent: NOTE.content,
      });
      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
    });

    it('clears the draft and opens the saved version when the user keeps it', async () => {
      confirmClosed$ = of(false);

      await editFullscreen();

      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
      expect(getFullscreenDialogData()).toEqual({ content: NOTE.content });
    });

    it('keeps the draft and does not open the editor when the prompt is dismissed', async () => {
      confirmClosed$ = of(undefined);

      await editFullscreen();

      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
      expect(isFullscreenDialogOpened()).toBe(false);
    });

    it('ignores a second click while the prompt is pending', async () => {
      const pendingConfirm$ = new Subject<boolean>();
      confirmClosed$ = pendingConfirm$.asObservable();

      const first = editFullscreen();
      await editFullscreen();

      expect(
        matDialog.open.calls
          .allArgs()
          .filter((args) => args[0] === DialogConfirmComponent).length,
      ).toBe(1);
      pendingConfirm$.next(false);
      pendingConfirm$.complete();
      await first;
    });

    it('does not open the editor when the note changed while the prompt was up', async () => {
      // The captured snapshot is stale; dispatching its content on close would
      // revert whatever changed it (e.g. a sync) in the meantime.
      const pendingConfirm$ = new Subject<boolean>();
      confirmClosed$ = pendingConfirm$.asObservable();

      const opening = editFullscreen();
      component.noteSet = { ...NOTE, content: 'changed by sync meanwhile' } as Note;
      pendingConfirm$.next(true);
      pendingConfirm$.complete();
      await opening;

      expect(isFullscreenDialogOpened()).toBe(false);
    });
  });

  describe('while editing', () => {
    it('checkpoints the editor content against the note content at session start', async () => {
      await editFullscreen();

      contentChanged$.next('typed so far');

      expect(localDraftService.saveDraft).toHaveBeenCalledWith({
        entityType: 'NOTE',
        entityId: NOTE.id,
        content: 'typed so far',
        baseContent: NOTE.content,
      });
    });

    it('stops checkpointing once the dialog has closed', async () => {
      await editFullscreen();
      afterClosed$.next('final text');

      contentChanged$.next('late debounce emission');

      expect(localDraftService.saveDraft).not.toHaveBeenCalled();
    });
  });

  describe('closing', () => {
    it('updates the note and clears the draft on save', async () => {
      await editFullscreen();

      afterClosed$.next('final text');
      await flushCloseHandler();

      expect(noteService.update).toHaveBeenCalledWith(NOTE.id, {
        content: 'final text',
      });
      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
    });

    it('keeps the draft when the note no longer exists after the save dispatch', async () => {
      // Deleted on another device (and synced here) while the editor was
      // open: updateOne drops the update for a missing entity and NOTE has no
      // recreate fallback, so the draft is the only surviving copy.
      noteService.state$ = of({ entities: {} } as unknown as NoteState);
      await editFullscreen();
      contentChanged$.next('typed so far');

      afterClosed$.next('typed so far');
      await flushCloseHandler();

      expect(noteService.update).toHaveBeenCalled();
      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
    });

    it('clears the draft without updating on a user-confirmed discard', async () => {
      await editFullscreen();

      afterClosed$.next({ action: 'DISCARD' });

      expect(noteService.update).not.toHaveBeenCalled();
      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
    });

    it('keeps the draft on a disposal without result (crash stand-in)', async () => {
      // closeAll(), overlay disposal etc. emit undefined: the user neither
      // saved nor discarded, so the text must stay recoverable.
      await editFullscreen();
      contentChanged$.next('typed so far');

      afterClosed$.next(undefined);

      expect(noteService.update).not.toHaveBeenCalled();
      expect(localDraftService.clearDraft).not.toHaveBeenCalled();
    });

    it('removes the note and clears the draft when the note was emptied and saved', async () => {
      await editFullscreen();

      afterClosed$.next({ action: 'DELETE' });

      expect(noteService.remove).toHaveBeenCalled();
      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
    });
  });

  describe('checklist clicks in the preview', () => {
    const CHECKLIST = '# List\n- [ ] one\n- [x] two';

    const clickIn = (html: string, selector: string): HTMLElement => {
      const previewEl = document.createElement('div');
      previewEl.innerHTML = html;
      const target = previewEl.querySelectorAll<HTMLElement>(selector)[1];
      component.onContentClick({
        target,
        currentTarget: previewEl,
      } as unknown as MouseEvent);
      return previewEl;
    };
    const items =
      '<li class="checkbox-wrapper"><span class="checkbox">x</span><span class="checkbox-label">one</span></li>' +
      '<li class="checkbox-wrapper"><span class="checkbox">x</span><span class="checkbox-label">two</span></li>';

    beforeEach(() => {
      component.noteSet = { ...NOTE, content: CHECKLIST };
    });

    it('toggles the clicked item instead of starting to edit', () => {
      clickIn(items, '.checkbox');

      expect(noteService.update).toHaveBeenCalledWith(NOTE.id, {
        content: '# List\n- [ ] one\n- [ ] two',
      });
      expect(component.isEditingInline()).toBe(false);
    });

    it('edits instead of toggling when the item text is clicked', () => {
      clickIn(items, '.checkbox-label');

      expect(noteService.update).not.toHaveBeenCalled();
    });
  });

  describe('inline editing', () => {
    const clickPreview = (target: HTMLElement = document.createElement('p')): void =>
      component.onContentClick({
        target,
        currentTarget: document.createElement('div'),
      } as unknown as MouseEvent);

    let editingEvents: boolean[];

    beforeEach(() => {
      editingEvents = [];
      component.editingChange.subscribe((v) => editingEvents.push(v));
    });

    it('edits in place on a plain click, without the fullscreen editor', () => {
      clickPreview();

      expect(component.isEditingInline()).toBe(true);
      expect(editingEvents).toEqual([true]);
      expect(isFullscreenDialogOpened()).toBe(false);
    });

    it('ignores clicks on links', () => {
      clickPreview(document.createElement('a'));

      expect(component.isEditingInline()).toBe(false);
      expect(matDialog.open).not.toHaveBeenCalled();
    });

    it('opens the fullscreen editor for a locked note', async () => {
      component.noteSet = { ...NOTE, isLock: true };

      clickPreview();
      await flushCloseHandler();

      expect(component.isEditingInline()).toBe(false);
      expect(isFullscreenDialogOpened()).toBe(true);
    });

    // The fullscreen editor owns the "restore draft?" prompt.
    it('opens the fullscreen editor when a draft is waiting', async () => {
      localDraftService.loadDraft.and.returnValue(draftOf('draft', NOTE.content));

      clickPreview();
      await flushCloseHandler();

      expect(component.isEditingInline()).toBe(false);
      expect(matDialog.open).toHaveBeenCalled();
    });

    it('saves inline changes only when the text differs', () => {
      component.onInlineChanged(NOTE.content);
      component.onInlineChanged('new text');

      expect(noteService.update.calls.allArgs()).toEqual([
        [NOTE.id, { content: 'new text' }],
      ]);
    });

    it('reports the end of editing once', () => {
      clickPreview();

      component.stopInlineEdit();
      component.stopInlineEdit();

      expect(editingEvents).toEqual([true, false]);
    });
  });

  describe('toggleArchived', () => {
    beforeEach(() => {
      noteService.setArchived = jasmine.createSpy('setArchived');
    });

    it('archives an active note and closes the inline editor', () => {
      component.isEditingInline.set(true);

      component.toggleArchived();

      expect(noteService.setArchived).toHaveBeenCalledOnceWith(NOTE.id, true);
      expect(component.isEditingInline()).toBe(false);
    });

    it('unarchives an archived note', () => {
      component.noteSet = { ...NOTE, isArchived: true };

      component.toggleArchived();

      expect(noteService.setArchived).toHaveBeenCalledOnceWith(NOTE.id, false);
    });
  });

  describe('removeNote', () => {
    it('clears the draft along with the note', () => {
      component.removeNote();

      expect(noteService.remove).toHaveBeenCalled();
      expect(localDraftService.clearDraft).toHaveBeenCalledWith('NOTE', NOTE.id);
    });
  });
});
