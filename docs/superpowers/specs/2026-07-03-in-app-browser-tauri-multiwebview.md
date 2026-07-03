# In-App Browser Component for Oh My Pi Desktop (Tauri 2 + multiwebview)

Date: 2026-07-03
Parent spec: `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`
Decision owner: Dr. Lin

## Decision

Use Tauri's `multiwebview` support, gated by the Tauri 2 `unstable` feature, to host the in-app browser as child webviews inside the main application window. The browser is not a popup, not an `iframe`, and not a child `WebviewWindow`. Each browser tab is a Tauri `Webview` attached to the main `Window` with explicit bounds that track the right-sidebar layout.

This decision implements the placeholder left in `desktop-gui-design.md` §"Center Pane 2: File Editor and Browser" (line 250), which already says the Tauri browser must be redesigned around Tauri WebView capabilities rather than Electron `<webview>`.

## Problem

The Oh My Pi desktop GUI reuses OpenChamber's right-sidebar pattern for files, context, and an in-app browser. OpenChamber's browser is built on Electron's `<webview>` tag, which has the following surface that the desktop GUI needs to preserve:

- Embedded inside the main window (no separate OS window).
- One webview per browser tab, with a URL bar, back/forward/refresh, loading state, and an error placeholder.
- Each tab persists its URL and is restorable.
- The frontend can call `loadURL`, `goBack`, `goForward`, `reload`, `getURL`, and `executeJavaScript` on the active webview.
- The Rust backend can capture a screenshot of the active webview for the element-Inspect feature, where the user picks a DOM element and the GUI captures a cropped image of that element (`ContextPanel.tsx:1953` calls `desktop_browser_capture_page` in OpenChamber's `main.mjs:3212`).
- A `partition` keeps cookies, local storage, and IndexedDB isolated from the main app and shared across browser tabs.

Tauri 2 stable does not have a `<webview>` tag. Tauri 2 exposes multiwindow and a stable `WebviewWindow` API, but the main "single window with multiple embedded webviews" capability is gated behind the unstable `multiwebview` feature. Tauri 3 will change the API.

The team has chosen the multiwebview path (Plan B) over the alternatives:

| Option | Form factor | Status | Why we did not pick it |
|---|---|---|---|
| A. Multi `WebviewWindow` (one per tab) | Each tab is an OS-level child window | Tauri 2 stable | Breaks the right-sidebar pattern; tabs would float in the OS window list |
| B. Tauri `multiwebview` child webviews | Tabs share the main window, just like Electron `<webview>` | Tauri 2 with `features = ["unstable"]`; exact minor pinned by PoC | Chosen |
| C. `wry::WebViewBuilder::build_as_child` directly | Tabs share the main window via the wry layer | wry 0.54 stable, Tauri high-level API still moving | We lose Tauri event/IPC/permission integration |
| D. CEF or Verso as a Tauri runtime | Tabs share the main window with a bundled Chromium / Servo | Experimental in Tauri (`feat/cef` branch, `tauri-runtime-verso`) | Adds 100+ MB to the binary, blocks the product build path |

## Architecture

### Component layout

The main window stays a single Tauri `WebviewWindow` that loads the React desktop shell. The browser panel lives inside the React shell, occupying the right sidebar's "Context" tab when the user opens a browser tab. The React shell mounts a host `<div>` as a layout anchor. The frontend reports that anchor's client rect to Rust, and Rust positions a child `Webview` over it with `Window::add_child(...)` and later `Webview::set_bounds(...)`. Each browser tab gets its own Tauri `Webview`; only the active tab's webview is visible.

```mermaid
flowchart TB
    subgraph MainWindow["Main Tauri WebviewWindow (label: main)"]
        direction TB
        ReactShell["React shell<br/>(app.tsx + ShellLayout)"]
        subgraph RightSidebar["Right sidebar"]
            TabBar["BrowserTabBar (React)"]
            Hosts["Host divs: one per tab<br/>(hidden except active)"]
        end
        ReactShell --> TabBar
        TabBar --> Hosts
    end
    Hosts -. "layout rects" .-> Rust
    Rust -. "Window::add_child(builder, position, size)" .-> ChildWV1["Child Webview (label: browser-tab-1)"]
    Rust -. "same API" .-> ChildWV2["Child Webview (label: browser-tab-2)"]
    ChildWV1 --> Engine1["WebView2 (Win) / WKWebView (macOS) / WebKitGTK (Linux X11)"]
    ChildWV2 --> Engine2
    Rust["Rust Tauri backend<br/>(src-tauri/src/browser.rs)"] -- "events / commands" --> MainWindow
    Rust -- "browser_* commands" --> ChildWV1
    Rust -- "browser_* commands" --> ChildWV2
```

The Rust backend owns the registry of browser tabs and the lifecycle of each child webview. The frontend never calls `Webview::new` directly; it asks Rust to create, navigate, capture, and close tabs through the `browser_*` Tauri command family.

### Why a Rust-side bridge, not frontend-side `Webview::new`

Tauri's public Rust API creates a child webview from the parent `Window`, not from a DOM node:

- `Window::add_child(WebviewBuilder, position, size)` creates the child webview within the native window.
- `Webview::set_bounds`, `set_position`, `set_size`, `show`, and `hide` keep the native child aligned to the React host rect.
- Capability and command ACL setup must ensure external browser content cannot call privileged Tauri commands.
- Cleanup must be tied to tab close and window close, not React unmount, so a hot reload of the React shell does not orphan the native webview.

Putting this in Rust keeps the React shell agnostic to platform code and gives us a single owner for the registry and bounds reconciliation.

### Why one main webview + child webviews, not a pure-React DOM

React can render the URL bar, tab strip, and error placeholder, but the actual web content has to live in a real webview, not a React tree. A `<webview>` tag in React only works in Electron. In Tauri, the equivalent is a `tauri::Webview` added as a child of the main native window and positioned to match the React host rectangle.

## Cargo setup

The Tauri dependency must enable the `unstable` feature and pin the minor version verified by the child-webview PoC. This is the only Tauri feature flag changed by this spec.

```toml
# src-tauri/Cargo.toml
[dependencies]
tauri = { version = "~2.11", features = ["unstable"] }  # replace with the PoC-verified minor if different
tauri-plugin-store = "2"  # for persisting open tabs and last URL per tab
```

The `unstable` feature is required for the multiwebview APIs used by this design. The implementation must verify the exact pinned Tauri minor exposes `Window::add_child` and `tauri::webview::WebviewBuilder`; keep the Tauri version pinned because the API is documented as unstable.

## Frontend surface

The frontend talks to the Rust backend through a small typed module. It never imports `@tauri-apps/api/webview` directly, because the Tauri JS API for child webviews is still evolving.

`src/browser/types.ts` (new file in this spec):

```ts
export type BrowserTabId = string;

export type BrowserTab = {
  id: BrowserTabId;
  title: string;
  url: string;
  pendingUrl: string | null;   // user typing but not yet navigated
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  status: "loading" | "loaded" | "error" | "crashed";
  lastError?: string;
};

export type BrowserCaptureRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserHostRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
};
```

`src/browser/ipc.ts` (new file) wraps the Tauri command family. The Rust commands are the source of truth, listed in "Rust commands" below.

The React component shape:

```tsx
function BrowserPanel() {
  const tabs = useBrowserTabs();          // subscribes to backend events
  const active = tabs.find(t => t.id === activeTabId);
  return (
    <div className="browser-panel">
      <BrowserTabBar tabs={tabs} activeId={activeTabId} onSelect={...} onClose={...} onNew={...} />
      {active ? (
        <>
          <BrowserToolbar tab={active} onBack={...} onForward={...} onReload={...} onSubmit={...} />
          <div data-browser-host={active.id} className="browser-host" />  // Rust positions the child Webview over this rect
          {active.status === "error" && <BrowserErrorPage error={active.lastError} onRetry={...} />}
        </>
      ) : (
        <BrowserEmptyState onNew={...} />
      )}
    </div>
  );
}
```

The host `<div>` is only the React-side layout anchor. Rust does not reparent into that DOM node. The frontend measures the host with `getBoundingClientRect()`, multiplies by the window scale factor when needed, and calls a Rust command such as `browser_set_bounds(id, rect)`. Rust then calls `Webview::set_bounds(...)`.

## Rust commands

All commands live in `src-tauri/src/browser.rs` and are registered in `lib.rs`. They are the only entry point for the frontend.

| Command | Returns | Purpose |
|---|---|---|
| `browser_list_tabs()` | `Vec<BrowserTab>` | List current tabs in this window |
| `browser_open_tab(url: String)` | `BrowserTab` | Create a new child webview and focus it |
| `browser_close_tab(id: BrowserTabId)` | `()` | Destroy the child webview and remove it from the registry |
| `browser_select_tab(id: BrowserTabId)` | `()` | Show the selected child webview and hide the inactive child webviews |
| `browser_navigate(id, url)` | `()` | Call `webview.navigate(url)` after normalizing |
| `browser_go_back(id)` | `()` | `webview.eval("history.back()")` — see notes |
| `browser_go_forward(id)` | `()` | `webview.eval("history.forward()")` |
| `browser_reload(id)` | `()` | Call `webview.reload()` |
| `browser_set_bounds(id, BrowserHostRect)` | `()` | Position the child webview over the React host rect |
| `browser_get_state(id)` | `BrowserTab` | Get `url`, derived navigation flags, `isLoading`, and `status` |
| `browser_capture_rect(id, BrowserCaptureRect)` | `{ mime, base64, width, height }` | Capture a region of the webview for Inspect |
| `browser_install_inspect_overlay(id)` | `()` | Inject the DOM-inspect script (see "Inspect" below) |

### Browser navigation methods

Tauri 2's Rust `Webview` handle exposes `url`, `navigate`, `reload`, `eval`, and `eval_with_callback`. It does **not** expose Electron-style `goBack`, `goForward`, `canGoBack`, or `canGoForward` methods.

The first version uses:

1. `webview.navigate(url)` for URL bar submissions.
2. `webview.reload()` for refresh.
3. `webview.eval("history.back()")` and `webview.eval("history.forward()")` for toolbar navigation.
4. A conservative derived navigation state, not a Chromium-equivalent history index. The UI may enable Back after the first successful navigation and disable Forward unless a later probe proves forward history exists.

Do not claim Electron parity for history state. Native history introspection is a known gap in Tauri 2's public `Webview` API.

### Reading JS values back

Use `Webview::eval_with_callback` when Rust needs a JSON-serialized value from the child webview. `Webview::eval` is fire-and-forget.

The Inspect feature cannot rely on arbitrary remote content invoking Tauri commands. The safe flow is polling-based:

1. Rust injects an Inspect overlay script with `webview.eval(INSPECT_SCRIPT)`.
2. The script paints a transparent overlay, listens for a click, stores `{ outerHTML, rect, cssPath }` in a private `window.__ompInspectPick` object, and clears the overlay.
3. Rust polls that object with `webview.eval_with_callback("JSON.stringify(window.__ompInspectPick ?? null)", callback)` until it receives a non-null value or times out.
4. Rust parses the value into `PreviewElementMetadata` and emits a `browser_inspect_picked` event to the main webview.
5. The main webview then calls `browser_capture_rect` to get the pixel region, and renders the cropped image with a callout to the right `ContextPanel.tsx` area.

This avoids granting the child webview Tauri IPC access just so the injected script can report a click.

### Capturing a screenshot of a child webview

Tauri 2.11's public `Webview` docs do **not** expose a `Webview::screenshot` API. This is a known gap versus Electron's `webContents.capturePage`.

Three options exist, in order of preference:

1. **Use a future native Tauri capture API** when it exists for child `Webview`.
2. **Platform-native capture**: `WKWebView.takeSnapshot` on macOS, `CoreWebView2Controller.CapturePreview` on Windows, and `webkit_web_view_get_snapshot` on Linux. This matches Electron's native capture path but requires per-platform Rust.
3. **DOM-side fallback**: use the Inspect overlay's bounding rect and an `html2canvas`-style approach inside the child webview, then return a base64 image to Rust.

The prototype ships with **option 3** only if a PoC confirms it works on the target pages. DOM-side capture cannot render cross-origin iframes, some canvas/video content, or sites that block script execution through CSP. If the PoC fails, downgrade v1 to "Inspect metadata only" and leave native capture as a follow-up, rather than pretending the crop is reliable.

The Inspect feature in `ContextPanel.tsx:1953` calls `desktop_browser_capture_page` with the active webview's `webContentsId`. In the Tauri port the nearest equivalent is `browser_capture_rect(id, rect)` with the rect computed from the Inspect overlay. The frontend contract remains `{ mime, base64, width, height }` only after the capture PoC passes.

## Capabilities, command ACL, and isolation

The browser webviews load untrusted remote content. They must not receive the main app's privileged command surface.

Important Tauri 2 facts:

- Capability files can target windows and webviews, and overlapping capabilities merge permissions.
- By default, commands registered with `tauri::Builder::invoke_handler` are allowed to all windows and webviews unless the app uses generated command ACL (`tauri_build::AppManifest::commands`) and matching permissions.
- Remote API access is denied by default unless a capability explicitly allows remote URLs. Do not add `remote.urls` for arbitrary browser content.

Implementation rules:

1. Keep `core:default` and app command permissions on the main app webview only.
2. Give browser child webviews either no permissions or the smallest explicit browser-only permission set.
3. Use command ACL generation for app commands, so privileged commands such as ACP requests, file operations, dialogs, and process controls are callable only from the main shell.
4. Add a test page that tries to call Tauri internals from a browser tab and assert failure.

Example browser capability shape, subject to the generated schema for the pinned Tauri version:

```json
{
  "identifier": "browser-tab",
  "description": "Permissions for child browser webviews. No app commands.",
  "webviews": ["browser-tab-*"],
  "permissions": []
}
```

This spec does not rely on capability scoping alone. The isolation boundary is: no remote API grant, no privileged command ACL for browser labels, and no IPC bridge from child content to Rust.

Persistent browser storage uses a browser-specific profile. Prefer `WebviewBuilder::data_store_identifier(...)` where supported; use `data_directory(...)` on platforms where a separate directory is the available isolation primitive. The goal is shared browser tabs, isolated from the main shell.

## Persistence

Browser tabs are persisted per workspace (not globally) using `tauri-plugin-store`:

- Active tab id
- Per-tab URL and title
- Per-tab last error (optional, for crash recovery on next open)

The Rust side writes to the store on `browser_close_tab` and on `browser_navigate` (debounced to 1s). The main webview reads the store on workspace switch and asks Rust to recreate the tabs. This matches the "per-workspace tab persistence" requirement in `desktop-gui-design.md` line 255.

Inspect mode state is **not** persisted. It is a transient UI mode that should always start off.

## Events from the child webview to the main webview

The Rust backend registers builder-time callbacks when it creates each child webview, then forwards state changes as `browser_tab_updated` events to the main webview. The main webview's reducer treats them as out-of-band updates, just like ACP frames in the agent pane.

| Child event | Tauri API | Forwarded as |
|---|---|---|
| Navigation requested | `WebviewBuilder::on_navigation` | `{ id, isLoading: true, url }` if allowed |
| Page load finished | `WebviewBuilder::on_page_load` | `{ id, isLoading: false, url, status: "loaded" }` |
| New window requested | `WebviewBuilder::on_new_window` | Spawn a new tab with the requested URL |
| Document title changed | `WebviewBuilder::on_document_title_changed` | `{ id, title }` |
| Native child closed unexpectedly | Registry health check / command error | `{ id, status: "crashed", lastError }` |

`canGoBack` and `canGoForward` are best-effort UI hints in v1. Tauri's public Rust `Webview` API does not expose Electron-equivalent history inspection. Do not write tests that require exact history-stack parity.

## Linux Wayland constraint

`wry::WebViewBuilder::build_as_child` does not support Wayland. Tauri inherits this limit. On Wayland sessions, the child webview will not render. Two fallbacks, in order:

1. Detect Wayland at startup (`XDG_SESSION_TYPE == "wayland"`), show a one-time warning banner in the browser panel: "Browser tabs require XWayland. Right-click → 'Open in system browser' is still available." Use the existing `@tauri-apps/plugin-opener` `openUrl` for the fallback.
2. If the user wants the in-app browser on Wayland, they must launch the app under XWayland. Document this in the README and in the warning banner.

This is the only platform-specific user-visible behavior in the spec. It is a Tauri / wry limitation, not a product decision.

## Mobile (iOS / Android) behavior

`build_as_child` does not work on iOS or Android. Tauri 2 mobile is currently a separate target with its own set of supported features. The mobile build of Oh My Pi Desktop does not get a child-webview browser panel in v1. The right sidebar on mobile falls back to:

- An external `Open in system browser` action that uses `@tauri-apps/plugin-opener` `openUrl`.
- A static "Browser preview is not available on mobile" placeholder.

This is consistent with the prototype's scope rule: "do not chase platform parity in the first version" (`desktop-gui-design.md` line 447).

## Version pinning

- Pin the Tauri minor used by the prototype after the child-webview PoC passes. The examples above use `~2.11` because the current docs.rs API checked for this spec is Tauri 2.11.5. If the implementation PoC chooses a different minor, update both Cargo snippets in this file in the same commit.
- The PoC must compile calls to `Window::add_child`, `WebviewBuilder::new`, `Webview::navigate`, `Webview::reload`, `Webview::eval`, `Webview::eval_with_callback`, and `Webview::set_bounds`.
- Review the Tauri changelog before any minor bump. The `scripts/check-rust.ts` preflight from the existing implementation plan already checks the toolchain; add a `tauri --version` check there as a guard.
- When Tauri promotes multiwebview to stable, drop the `unstable` feature flag and revisit whether native child-webview screenshot support exists. The Rust command surface (`browser_*`) is designed not to change in that migration.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| `multiwebview` API changes in a Tauri minor | Medium | Build break, must refit Rust commands | Pin Tauri minor; review `WebviewBuilder` and `Window::add_child` changelog before bumping |
| No native child-webview screenshot API | High | Inspect crop may be unavailable or inaccurate | Gate DOM-side capture behind PoC; fall back to metadata-only Inspect if needed |
| DOM-side capture misses cross-origin iframe/canvas/video/CSP-blocked content | High | Inspect image is incomplete | Present this as a limitation; do not call it Electron-equivalent |
| Wayland users see no browser | Medium (growing) | UX gap on Linux | Show a one-time warning, fall back to system browser via `plugin-opener` |
| Browser tab command isolation is misconfigured | Medium | Critical security | Use command ACL generation plus no remote API grant; verify with a malicious test page |
| Mobile users see no browser | Low (out of scope) | None in v1 | Document; out of prototype scope |
| Child webview uses more memory than expected | Medium | Higher per-tab memory cost | Limit to 8 tabs per workspace; show "Close other tabs" prompt on open |

## Acceptance criteria

The browser panel is done when:

1. A PoC on the pinned Tauri minor compiles and runs `Window::add_child` with a remote URL child webview.
2. The Rust backend exposes the `browser_*` command family from "Rust commands" above and the frontend can call each one.
3. `features = ["unstable"]` is the only Tauri feature flag added by this spec.
4. Opening a new tab in the right sidebar creates a Tauri `Webview` attached to the main window, positions it over the active host rect, and navigates to the URL.
5. Resizing the window, changing sidebar width, switching tabs, and hiding the browser panel call `browser_set_bounds` / `show` / `hide` so the native webview stays aligned with the React shell.
6. Closing a tab destroys the webview and removes it from the registry. No orphan WKWebView / WebView2 / WebKitGTKWebView survives a tab close.
7. The URL bar, back, forward, and refresh controls work on at least one desktop platform (macOS or Windows), with documented best-effort history button state.
8. The Inspect button paints an overlay in the child webview, captures a click, returns picked element metadata, and either produces a cropped image through the approved capture path or explicitly shows "image capture unavailable" when the DOM-side PoC fails.
9. Browser child webviews have no privileged command ACL and no remote API grant. Verify with a malicious page that attempts to call Tauri internals and confirm the call fails.
10. Browser tabs are persisted per workspace through `tauri-plugin-store`; reopening a workspace restores the previous tabs and the active tab.
11. On a Wayland session, the browser panel shows the documented warning and the Open in system browser fallback works.

## Locked decisions

- Tauri 2 `multiwebview` via `features = ["unstable"]` is the implementation path, after a pinned-minor PoC.
- Each browser tab is a Tauri `Webview` attached to the main window and positioned from a React host rect.
- The Rust backend owns the registry and the lifecycle. The frontend never creates child webviews directly.
- Browser child webviews receive no privileged command ACL and no remote API grant. Untrusted content cannot call Tauri commands.
- The DOM-side capture fallback is provisional for v1 and must pass a PoC; otherwise v1 ships Inspect metadata without cropped images.
- Linux Wayland shows a documented warning and falls back to the system browser.
- Mobile gets a placeholder, not a child webview, in v1.

## Open decisions

- Exact UX of the "tab limit" prompt (close other tabs vs. close oldest).
- Whether the Inspect overlay should also offer a "Copy CSS selector" action (it is captured for the crop; the question is whether to surface it as a separate user action).
- Where the captured Inspect image lives: clipboard only, or also saved into a scratch file in the workspace.
