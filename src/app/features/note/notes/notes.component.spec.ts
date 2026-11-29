import { TestBed } from '@angular/core/testing';
import { EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { BehaviorSubject, EMPTY } from 'rxjs';
import { NotesComponent } from './notes.component';
import { Note } from '../note.model';
import { NoteService } from '../note.service';
import { WorkContextService } from '../../work-context/work-context.service';
import { LayoutService } from '../../../core-ui/layout/layout.service';

describe('NotesComponent', () => {
  let component: NotesComponent;
  let noteService: jasmine.SpyObj<NoteService>;
  let notes$: BehaviorSubject<Note[]>;

  const note = (id: string, content: string): Note => ({
    id,
    projectId: 'P',
    isPinnedToToday: false,
    content,
    created: 1,
    modified: 1,
  });

  beforeEach(() => {
    notes$ = new BehaviorSubject<Note[]>([]);
    noteService = jasmine.createSpyObj('NoteService', ['add']);
    noteService.notes$ = notes$;
    noteService.archivedNotes$ = new BehaviorSubject<Note[]>([]);

    TestBed.configureTestingModule({
      providers: [
        { provide: NoteService, useValue: noteService },
        { provide: WorkContextService, useValue: {} },
        { provide: LayoutService, useValue: {} },
        { provide: ActivatedRoute, useValue: { queryParams: EMPTY } },
      ],
    });
    runInInjectionContext(TestBed.inject(EnvironmentInjector), () => {
      component = new NotesComponent();
    });
  });

  describe('adding a note', () => {
    it('shows the inline editor and clears search and the archive view', () => {
      component.searchQuery.set('old query');
      component.isShowArchived.set(true);

      component.addNote();

      expect(component.isAddingNote()).toBe(true);
      expect(component.searchQuery()).toBe('');
      expect(component.isShowArchived()).toBe(false);
    });

    it('does not create a note from the empty heading', () => {
      component.addNote();

      component.onNewNoteChanged('# ');
      component.onNewNoteChanged('##   ');
      component.onNewNoteChanged('');

      expect(noteService.add).not.toHaveBeenCalled();
    });

    // The editor commits on blur and again on destroy.
    it('creates the note once, at the top of the list', () => {
      component.addNote();

      component.onNewNoteChanged('# Groceries');
      component.onNewNoteChanged('# Groceries');

      expect(noteService.add).toHaveBeenCalledOnceWith({ content: '# Groceries' }, true);
    });

    it('creates a second note after adding again', () => {
      component.addNote();
      component.onNewNoteChanged('# One');
      component.finishAddNote();
      component.addNote();
      component.onNewNoteChanged('# Two');

      expect(noteService.add.calls.allArgs()).toEqual([
        [{ content: '# One' }, true],
        [{ content: '# Two' }, true],
      ]);
      expect(component.isAddingNote()).toBe(true);
    });

    it('hides the editor when it is closed', () => {
      component.addNote();

      component.finishAddNote();

      expect(component.isAddingNote()).toBe(false);
    });
  });

  describe('search', () => {
    it('searches every note while a query is typed', () => {
      notes$.next([note('a', 'Groceries: eggs'), note('b', 'Standup notes')]);

      component.onSearchInput({ target: { value: 'EGGS' } } as unknown as Event);

      expect(component.isSearching()).toBe(true);
      expect(component.searchResults().map((n) => n.id)).toEqual(['a']);
    });

    it('treats a blank query as not searching', () => {
      component.searchQuery.set('   ');

      expect(component.isSearching()).toBe(false);
    });

    it('clears the query', () => {
      component.searchQuery.set('eggs');

      component.clearSearch();

      expect(component.searchQuery()).toBe('');
    });
  });

  it('toggles the archived notes view', () => {
    component.toggleShowArchived();
    expect(component.isShowArchived()).toBe(true);

    component.toggleShowArchived();
    expect(component.isShowArchived()).toBe(false);
  });

  describe('onNoteEditingChange', () => {
    it('tracks which note is being edited', () => {
      component.onNoteEditingChange('a', true);
      expect(component.editingNoteId()).toBe('a');

      component.onNoteEditingChange('a', false);
      expect(component.editingNoteId()).toBeNull();
    });

    // Focus moving from note A to note B ends A's editing after B started.
    it('keeps the newer note when an older one stops editing', () => {
      component.onNoteEditingChange('a', true);
      component.onNoteEditingChange('b', true);

      component.onNoteEditingChange('a', false);

      expect(component.editingNoteId()).toBe('b');
    });
  });
});
