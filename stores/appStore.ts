import { create } from "zustand";
import type { Editor } from "@tiptap/react";
import type { Editor as TldrawEditor, TLShapeId } from "@tldraw/tldraw";
import type {
  Folder,
  InitialSyncState,
  Note,
  Notebook,
  Page,
  SyncFailure,
  SyncStatus,
  UserSettings,
} from "@/types";
import type { Theme } from "@/lib/themes/types";
import { BUILTIN_THEMES } from "@/lib/themes/builtin";
import type { ClipboardEntry } from "@/lib/clipboard/sidebarClipboard";
import type { MultiSelection, Pos, Range } from "@/lib/tables/grid";

// The table being edited and its selection. Lives here, not in shape props, so
// selecting never creates history entries or triggers autosave.
export interface ActiveTable {
  shapeId: TLShapeId;
  anchor: Pos;
  focus: Pos;
  multi: MultiSelection | null;
}

// The cell text being typed, in the cell's own input or the formula bar. Not saved until committed.
export interface TableDraft {
  shapeId: TLShapeId;
  col: number;
  row: number;
  value: string;
  caret: number;
  from: "cell" | "bar";
  // The reference that pointing at cells just inserted, which the next point or drag replaces.
  pointed: { start: number; end: number } | null;
}

// Session-only history of note visits, kept separate from browser history so UI
// interactions like switching ribbon tabs don't count as pages.
export interface NoteHistoryEntry {
  noteId: string;
}

interface AppState {
  folders: Folder[];
  notes: Note[];
  notebooks: Notebook[];
  // Lets the picker tell "not loaded yet" from "no notebooks". Reset to false
  // when the signed-in account changes.
  notebooksLoaded: boolean;
  selectedNoteId: string | null;
  // The sidebar's selected folder, separate from its expanded state. The
  // toolbar's New Note/New Folder create inside it, or at the notebook root
  // when null.
  selectedFolderId: string | null;
  // The open notebook.
  selectedNotebookId: string | null;
  // A folder the sidebar should expand down to, set when a folder reference is
  // followed. `at` makes a repeat follow count as a new request.
  revealedFolder: { id: string; at: number } | null;
  sidebarOpen: boolean;
  syncStatus: SyncStatus;
  syncFailures: SyncFailure[];
  // "pending" until the first server snapshots land after launch; the canvas is
  // read-only meanwhile.
  initialSync: InitialSyncState;
  // The Ribbon is a sibling of the editor, so it reaches the Tiptap editor
  // through here. Null when no text editor is active.
  activeEditor: Editor | null;
  // Bumped by the Ribbon's link button; the active editor opens its Insert
  // link dialog when this changes.
  linkDialogRequest: number;
  // The tldraw editor, set while any canvas note is open. Can be set together
  // with activeEditor; undo/redo prefer activeEditor.
  activeCanvasEditor: TldrawEditor | null;
  // Set while a table shape is being edited; null otherwise. Only the owning
  // table clears it.
  activeTable: ActiveTable | null;
  tableDraft: TableDraft | null;
  // A merge waiting for the user to confirm that it will discard cell contents.
  mergeRequest: { shapeId: TLShapeId; range: Range } | null;
  // The dropdown list dialog: "apply" also gives the selection the chosen list.
  dropdownRequest: { shapeId: TLShapeId; mode: "apply" | "edit" } | null;
  // The link or comment dialog for the selected cell of a table.
  cellLinkRequest: { shapeId: TLShapeId; mode: "link" | "comment" } | null;

  // Where the click that started editing a shape landed, so RichTextShape can
  // put the cursor there. Read once and cleared; never set for new shapes.
  pendingEditClickPoint: { shapeId: TLShapeId; clientX: number; clientY: number } | null;

  // historyIndex is -1 when the stack is empty.
  noteHistory: NoteHistoryEntry[];
  historyIndex: number;
  // Set just before Back/Forward navigation and cleared by the page's load
  // effect, so that navigation doesn't push a new visit.
  isHistoryNavigation: boolean;

  // Starts with the built-in themes so the picker works before user themes load
  // from disk.
  availableThemes: Theme[];
  userThemesLoaded: boolean;
  // Kept in the store so the picker updates immediately on click.
  selectedThemeId: string | null;

  // What's currently cut or copied in the sidebar; the paste logic lives in
  // lib/clipboard/sidebarClipboard.ts.
  clipboard: ClipboardEntry | null;

  // The open note's pages and selection, shared by CanvasEditor and
  // PageSidebar. Not part of the history stack (history is per note).
  // pagesLoading lets the sidebar avoid flashing "no pages" during the first
  // load.
  pages: Page[];
  selectedPageId: string | null;
  pagesLoading: boolean;

  // The signed-in user's synced settings; null until loaded (and after an
  // account switch), so one account's values are never shown for another.
  userSettings: UserSettings | null;

  // Back to the initial data and navigation slices when the signed-in account changes.
  resetForUser: () => void;
  setUserSettings: (settings: UserSettings | null) => void;
  setFolders: (folders: Folder[]) => void;
  setNotes: (notes: Note[]) => void;
  setNotebooks: (notebooks: Notebook[]) => void;
  setNotebooksLoaded: (loaded: boolean) => void;
  setSelectedNote: (id: string | null) => void;
  setSelectedFolder: (id: string | null) => void;
  setSelectedNotebook: (id: string | null) => void;
  revealFolder: (id: string) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSyncStatus: (status: SyncStatus) => void;
  setSyncFailures: (failures: SyncFailure[]) => void;
  setInitialSync: (state: InitialSyncState) => void;
  setActiveEditor: (editor: Editor | null) => void;
  requestLinkDialog: () => void;
  setActiveCanvasEditor: (editor: TldrawEditor | null) => void;
  setActiveTable: (table: ActiveTable | null) => void;
  setTableDraft: (draft: TableDraft | null) => void;
  setMergeRequest: (request: AppState["mergeRequest"]) => void;
  setDropdownRequest: (request: AppState["dropdownRequest"]) => void;
  setCellLinkRequest: (request: AppState["cellLinkRequest"]) => void;
  setPendingEditClickPoint: (point: AppState["pendingEditClickPoint"]) => void;
  setIsHistoryNavigation: (value: boolean) => void;
  setAvailableThemes: (themes: Theme[]) => void;
  setUserThemesLoaded: (loaded: boolean) => void;
  setSelectedThemeId: (id: string | null) => void;
  setClipboard: (entry: ClipboardEntry | null) => void;
  setPages: (pages: Page[]) => void;
  setSelectedPageId: (id: string | null) => void;
  setPagesLoading: (loading: boolean) => void;
  // Ignores a visit identical to the current entry, and drops the forward
  // history when visiting from the middle of the stack.
  visitNote: (entry: NoteHistoryEntry) => void;
  // Returns undefined at either end; the caller does the navigation.
  goBack: () => NoteHistoryEntry | undefined;
  goForward: () => NoteHistoryEntry | undefined;
}

export const useAppStore = create<AppState>((set, get) => ({
  folders: [],
  notes: [],
  notebooks: [],
  notebooksLoaded: false,
  selectedNoteId: null,
  selectedFolderId: null,
  selectedNotebookId: null,
  revealedFolder: null,
  sidebarOpen: true,
  syncStatus: "saved",
  syncFailures: [],
  initialSync: "pending",
  activeEditor: null,
  linkDialogRequest: 0,
  activeCanvasEditor: null,
  activeTable: null,
  tableDraft: null,
  mergeRequest: null,
  dropdownRequest: null,
  cellLinkRequest: null,
  pendingEditClickPoint: null,
  noteHistory: [],
  historyIndex: -1,
  isHistoryNavigation: false,
  availableThemes: BUILTIN_THEMES,
  userThemesLoaded: false,
  selectedThemeId: null,
  clipboard: null,
  pages: [],
  selectedPageId: null,
  pagesLoading: true,
  userSettings: null,

  setUserSettings: (userSettings) => set({ userSettings }),
  resetForUser: () =>
    set({
      userSettings: null,
      folders: [],
      notes: [],
      notebooks: [],
      notebooksLoaded: false,
      selectedNoteId: null,
      selectedFolderId: null,
      selectedNotebookId: null,
      revealedFolder: null,
      noteHistory: [],
      historyIndex: -1,
      isHistoryNavigation: false,
      clipboard: null,
      pages: [],
      selectedPageId: null,
      pagesLoading: true,
    }),
  setFolders: (folders) => set({ folders }),
  setNotes: (notes) => set({ notes }),
  setNotebooks: (notebooks) => set({ notebooks }),
  setNotebooksLoaded: (loaded) => set({ notebooksLoaded: loaded }),
  setSelectedNote: (id) => set({ selectedNoteId: id }),
  setSelectedFolder: (id) => set({ selectedFolderId: id }),
  setSelectedNotebook: (id) => set({ selectedNotebookId: id, selectedFolderId: null }),
  revealFolder: (id) => set({ revealedFolder: { id, at: Date.now() } }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setSyncStatus: (syncStatus) => set({ syncStatus }),
  setSyncFailures: (syncFailures) => set({ syncFailures }),
  setInitialSync: (initialSync) => set({ initialSync }),
  setActiveEditor: (activeEditor) => set({ activeEditor }),
  requestLinkDialog: () => set((s) => ({ linkDialogRequest: s.linkDialogRequest + 1 })),
  setActiveCanvasEditor: (activeCanvasEditor) => set({ activeCanvasEditor }),
  setActiveTable: (activeTable) => set({ activeTable }),
  setTableDraft: (tableDraft) => set({ tableDraft }),
  setMergeRequest: (mergeRequest) => set({ mergeRequest }),
  setDropdownRequest: (dropdownRequest) => set({ dropdownRequest }),
  setCellLinkRequest: (cellLinkRequest) => set({ cellLinkRequest }),
  setPendingEditClickPoint: (pendingEditClickPoint) => set({ pendingEditClickPoint }),
  setIsHistoryNavigation: (value) => set({ isHistoryNavigation: value }),
  setAvailableThemes: (availableThemes) => set({ availableThemes }),
  setUserThemesLoaded: (loaded) => set({ userThemesLoaded: loaded }),
  setSelectedThemeId: (selectedThemeId) => set({ selectedThemeId }),
  setClipboard: (clipboard) => set({ clipboard }),
  setPages: (pages) => set({ pages }),
  setSelectedPageId: (selectedPageId) => set({ selectedPageId }),
  setPagesLoading: (pagesLoading) => set({ pagesLoading }),

  visitNote: (entry) => {
    const { noteHistory, historyIndex } = get();
    const current = historyIndex >= 0 ? noteHistory[historyIndex] : undefined;
    if (current && current.noteId === entry.noteId) {
      return;
    }
    const truncated = noteHistory.slice(0, historyIndex + 1);
    const next = [...truncated, entry];
    set({ noteHistory: next, historyIndex: next.length - 1 });
  },

  goBack: () => {
    const { noteHistory, historyIndex } = get();
    if (historyIndex <= 0) return undefined;
    const nextIndex = historyIndex - 1;
    set({ historyIndex: nextIndex });
    return noteHistory[nextIndex];
  },

  goForward: () => {
    const { noteHistory, historyIndex } = get();
    if (historyIndex >= noteHistory.length - 1) return undefined;
    const nextIndex = historyIndex + 1;
    set({ historyIndex: nextIndex });
    return noteHistory[nextIndex];
  },
}));
