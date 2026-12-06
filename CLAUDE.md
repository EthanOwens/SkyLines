# SkyLines

Local-first note-taking desktop app: Tauri v2 (Rust, `src-tauri/`) wrapping a Next.js 16 static export (`app/`, `components/`, `lib/`, `hooks/`, `stores/`). SQLite through tauri-plugin-sql is the source of truth; Firestore syncs in the background (`lib/sync/`).

## Commands

- Run the app with hot reload: `npm run tauri dev`
- Release build (installers in `src-tauri/target/release/bundle/`): `npm run tauri build`

## Verification

Run all of these after every change. Each must exit 0:

- `npx tsc --noEmit`
- `npm run build`
- `(cd src-tauri && cargo check)`
- `(cd functions && npm run build && npm test)`

## Testing

Behaviour is tested in the running app through the Tauri MCP server (`.mcp.json`, tools named `mcp__tauri__*`), which talks to a debug-only bridge plugin on `127.0.0.1:9223`.

- **Attach, don't launch.** The user runs `npm run tauri dev`. Start with `driver_session` (action `start`); if no app answers, stop and ask the user to start it. Then probe the bridge: `webview_execute_js` with `1+1` must answer. If it times out, run the focus command from Lessons once and retry; if it still times out, report COULDN'T TEST and ask the user to restart the app. Don't spend time on other steps. Never launch a second copy: the app is single-instance, so a second launch hands off to the running one and exits.
- **Test account only.** The app must be signed in as `dev@skylines.local` (the login page's dev-login button). Check first: the account menu in the top bar shows the signed-in email. If it shows any other account, stop and ask. Never sign in or out yourself. Everything created in the app syncs to Firestore under that account.
- **Windows:** `main`, `sticky-<id>` (sticky note pop-outs) and `image-editor-<id>`. Pass the label as `windowId` to the webview tools.
- **Tools:** find elements with `webview_dom_snapshot` or `webview_find_element`, act with `webview_interact` and `webview_keyboard`, and take evidence with `webview_screenshot`.
- **Clean up** notes, sticky notes and windows you created. Never edit or delete anything you didn't create, and never quit the app. Never pick a note to delete by its sidebar position (sidebar order isn't creation order): find its row by note id (e.g. the `note` prop on the row's React fiber), then confirm in SQLite that `deleted_at` is set on your note's id and no other.
- **Out of reach:** the system tray, the native menu bar, the global shortcut, OS dialogs and other apps. Those steps stay manual.

### Precondition

`node -e "require('net').connect(9223,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"`

### Lessons

- While the app window is hidden, screenshots come back stale, and timers and close animations stall: closed dialogs linger with `data-closed`, and awaited timeouts in `webview_execute_js` time out. The window goes hidden whenever another app takes focus, and `manage_window` focus doesn't wake it: before each batch of steps, bring the app to the front (macOS: `osascript -e 'tell application "System Events" to set frontmost of process "skylines" to true'`; Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/focus-app.ps1`), and rely on DOM and computed-style evidence. Focus lasts only moments after the focus command, so run it right before each focus-dependent call (formula-bar focus, Tab, pointing drags, Enter to edit a cell), and dispatch keys on the grid (`cell.closest('[tabindex]')`), not `document.activeElement`. If `1+1` times out while the app is fine, the page is missing `window.__TAURI__`, which the bridge needs to return results; keep `withGlobalTauri: true` in `tauri.conf.json`. A new window stuck on its loading spinner: reload it, or close it from inside (`plugin:window|close`, `sticky-*` only) and reopen it.
- Simulated events can't start a native window drag or trigger real keyboard focus, so mark those steps for the user. Synthetic Ctrl+Z doesn't undo (use the top-bar undo button); tool clicks send no `pointerdown`, so select a table (on `.tl-canvas`) or a cell (on the cell, before right-clicking for its menu) with synthetic `pointerdown` then `pointerup`, and target a cell input via `document.activeElement` (a bare `input` selector hits the hidden file input). To edit a cell, select it that way and press Enter (a tool double-click fails once the table loses focus); set input and select values with the native value setter plus an `input`/`change` event. Write `webview_execute_js` scripts as one expression or an IIFE (a leading `const` returns null).
- To make a text box, `editor.setCurrentTool('rich-text')` (not `text`, which makes a tldraw shape with no Cmd+K or ribbon), then dispatch synthetic `pointerdown` then `pointerup` on `.tl-canvas` (no awaits). The first click only deselects the previous box, so click twice.
- (fragile) Seed canvas data through the tldraw editor, reached by a React fiber walk up from `.tl-container`: on each fiber check every hook (follow `memoizedState.next`) for `memoizedState.current.createShape`, not just the first hook. Use a fresh shape id after one hits an error boundary, and keep `webview_execute_js` scripts synchronous (`await` times out). Seed `rich-text` shapes, not tldraw `text`, and enter edit mode (`setEditingShape`): only that editor has hover cards and chip handling.
- After code changes to modules with module-level state (e.g. `mainWindowRouter` in `lib/references/navigate.ts`), run `location.reload()` and re-enter a notebook before testing; hot reload leaves that state stale. (fragile) On Windows, `location.reload()` via `webview_execute_js` once hung the bridge (every call timed out); if it does, stop and ask the user to reload or restart the app.
- Canvas changes reach SQLite on a debounce. Wait for a save (e.g. reopen the dialog) before expecting new text boxes in DB-backed views: the picker, chips and missing state.
- To test paste, dispatch `new ClipboardEvent('paste', {clipboardData})` on the ProseMirror DOM; `view.pasteText()` has no clipboardData, so custom paste handlers are skipped. Do setup and the paste in separate `webview_execute_js` calls.
- Canvas-note content syncs to the Firestore `pages` collection, not `notes` (its `canvasJson` stays null). To check it, use REST `runQuery` with the bearer token from IndexedDB `firebaseLocalStorageDb` and a `userId == uid` filter (unfiltered returns 403; a 403 on a filtered query means the deployed rules lack that collection, so ask the user to publish `firestore.rules`). Run fetch/IndexedDB scripts fire-and-forget, store the result on `window`, and read it in a second call. To stop a call from reaching the OS (opening a URL, file dialogs), wrap `window.fetch` and resolve requests to `http://ipc.localhost/<cmd>` (e.g. `plugin%3Aopener%7Copen_url`) without forwarding them; `__TAURI_INTERNALS__.invoke` can't be reassigned.

## Gotchas

- SQL migrations in `src-tauri/src/lib.rs` are checksummed by tauri-plugin-sql. Never edit an existing migration; add a new version.
- Next.js builds as a static export (`output: "export"`, `trailingSlash: true`): no API routes or server-side rendering at runtime, pages take IDs as query params (`/note?id=...`), and `usePathname()` returns paths with a trailing slash.
- Every window created at runtime needs a capability file in `src-tauri/capabilities/` matching its label (`main`, `sticky-*`, `image-editor-*`), or its webview gets no permissions.
- The app is built on both Windows and macOS. On macOS, Rust linking needs `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk` because of a stray beta SDK.
- `.env.local` holds the Firebase `NEXT_PUBLIC_*` config, which is baked in at build time.
- Cloud Functions (`functions/`) are deployed manually by the user. Agents must never deploy them, run `firebase login` or set secrets.

## Preferences and notes

<!-- Add: how you like changes made, non-negotiables (platforms, offline, accessibility), things outside the repo (consoles, secrets), areas to leave alone and known issues. -->
