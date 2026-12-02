# Mermaid Viewer — Pele & Mermaid

Live previews for `.mmd` and `.mermaid` files, in your browser or beside your
VS Code editor. Includes pan and zoom, visual flowchart editing, themes, local
exports, and an interface in English, Italian, French, German, and Spanish.

## Interface preview

VS Code: syntax highlighting, Mermaid file icons, and a side-by-side preview
without extra side margins. The compact toolbar keeps the file name, zoom,
settings, and export controls on one row.

![Syntax highlighting and side-by-side preview in VS Code](docs/images/vscode-preview.png)

Browser app with the **Ocean** theme:

![Browser preview with the Ocean theme](docs/images/preview-ocean.png)

The **Plum** webview theme in a 420 px panel:

<img src="docs/images/webview-plum.png" alt="Compact Plum webview with a responsive vertical layout" width="420">

<img src="docs/images/webview-options.png" alt="Settings for rendering engine, responsive layout, and theme" width="420">

Screenshots use [the example diagram](examples/anteprima.mmd). Some screenshots
show the Italian interface.

## VS Code extension

1. Install `artifacts/mermaid-viewer.vsix` using **Extensions → … → Install from VSIX…**.
2. Open a `.mmd` or `.mermaid` file.
3. Click **Open Preview to the Side** in the editor toolbar, or run
   **Mermaid Viewer: Open Preview to the Side** from the command palette.
   The command is also available in the Explorer context menu.
4. Keyboard shortcut: `Cmd+K V` on macOS, `Ctrl+K V` on Windows/Linux.

The TextMate grammar highlights keywords, comments, arrows, strings, and colors.
Bracket pairing and `%%` comments are supported. Mermaid file icons have light
and dark variants; an icon theme with explicit file associations may override them.

The preview follows unsaved edits with a 100 ms debounce. Each file has its own
panel, which is reused when you invoke the command again. The extension requires
no Bun installation, server, or Internet connection.

Choose **Pele / Mermaid** and **Responsive** in **Preview settings**. Preferences
survive hiding the panel. Defaults for new previews are configurable in VS Code:

```json
{
  "mermaidViewer.engine": "pele",
  "mermaidViewer.responsive": true,
  "mermaidViewer.mode": "read"
}
```

The automatic theme follows VS Code. The webview fills the panel width without
VS Code's default side padding. Opening or dropping other files is disabled inside
the webview: open documents through the editor or Explorer.

Engine, Responsive, theme, language, and Markdown controls are in **Preview settings**,
next to **Export**. Narrow panels truncate the file name and show an export icon
instead of its label. A subtle divider appears when space allows. Menu and control
animations respect the system's reduced-motion preference.

SVG, PNG, and PDF exports use the native save dialog. PDFs are generated locally
on demand, without an external browser or online service.

## Language

Select **Automatic**, **English**, **Italiano**, **Français**, **Deutsch**, or
**Español** under **Preview settings → Language**. Automatic follows the browser
language or VS Code's display language, falling back to English for unsupported
languages. Switching languages updates the interface immediately and saves the
selection. Diagram content and file names are never translated.

VS Code command names, settings descriptions, panel titles, and host notifications
follow VS Code's display language. Diagnostic details supplied by the renderers,
operating system, or server retain their original wording.

## Browser app

Requires [Bun](https://bun.sh). Renderer assets are included in the repository;
no dependency installation or build is needed to start the app.

```bash
./mmv path/to/diagram.mmd
# Or start without an initial file:
bun server.ts
```

The server listens on `127.0.0.1:4321` and opens your browser. Use **Open…**, recent
files, or drag and drop. Files opened through the picker refresh on save. Dropping
a file may only provide a snapshot if the browser does not support filesystem
handles. Edits preserve the current zoom and position.

| Option | Default | Description |
|---|---|---|
| `PORT` | `4321` | Starting port; up to 12 ports are tried |
| `NO_OPEN` | — | Set to `1` to prevent automatically opening the browser |

If another viewer instance is already listening, the launcher opens the new file
in a tab of that instance. Allowed roots are the home directory, `/Volumes`, and
the startup directory. Real paths are checked, including symbolic links.

## Renderers and sizing

[Pele](https://pele.run/) is the default engine. Only its core and required diagram
types are loaded. Mermaid loads when selected. Both render locally: diagram source
is never sent to an external service.

| | Responsive on | Responsive off |
|---|---|---|
| Pele | Adapts the layout to available space; may wrap labels and change direction | Preserves direction and natural dimensions |
| Mermaid | Preserves the Mermaid layout and fits the zoom to the panel | Natural dimensions, initially at 100% zoom |

Toggling Responsive always recenters the diagram: enabling it fits the view;
disabling it centers at natural size (100%). Pele layout changes use a 120 ms
debounce and only run when the width changes. Height-only changes and fixed-mode
resizes do not rebuild the SVG. After manual pan or zoom, the point at the center
of the view is preserved. Zoom and **Fit and center** remain available in fixed
mode. Changing the engine or mode resets framing; file edits preserve the view.

Pele interprets Mermaid syntax using its own layout, so positions and edge routes
may differ. It does not support arbitrary HTML labels or external plugins;
Mermaid `themeVariables` do not apply to Pele. Switch to Mermaid to compare the
output. Rendering errors never silently change the engine. See
[Pele compatibility](https://pele.run/compatibility) and the
[research notes (Italian)](docs/pele.md).

Nine themes are available: Automatic, Light, Dark, Neutral, Forest, **Ocean**,
**Plum**, **Sand**, and **Graphite**. The four additional palettes style both the
interface and diagram with either engine. **Markdown in labels** converts bold,
italic, and code labels to Mermaid markdown strings without changing the source
file. Browser preferences are saved in localStorage. Diagram links and images
are disabled.

## Export and controls

- **SVG**: vector output with explicit dimensions, background, and embedded Pele
  theme variables.
- **PNG 1× / 2× / 4×**: Pele uses its SVG directly; Mermaid is rendered with SVG
  labels. Some multiline Mermaid labels cannot be exported as PNG; an error is
  shown in that case. The scale is reduced above 16,384 pixels per side or
  32 million pixels in total.
- **PDF**: the extension creates a PDF containing a 2× PNG on a page sized to the
  diagram, with the same resolution limits as PNG. Text is rasterized and cannot
  be selected. Some multiline Mermaid labels require Pele or SVG export. The
  browser app uses vector printing: select “Save as PDF”.

| Control | Action |
|---|---|
| Drag / scroll wheel | Pan |
| Cmd/Ctrl + wheel, pinch | Zoom around the pointer |
| `+`, `−` | Zoom |
| `0`, percentage button | Center at 100% |
| `F`, double click, Fit and center | Fit to the viewport |
| `E`, eye / pencil buttons | Switch between read-only and edit mode |
| Cmd/Ctrl + O | Open a file (browser only) |

Empty source clears the preview. A rendering error keeps the last valid diagram
and displays the error as text. Source length is limited to 50,000 characters.

## Visual editing (flowcharts)

Mermaid stores no coordinates: Dagre, ELK and Pele recompute the layout on every
render. Visual editing therefore does not move nodes freely. Each action in the
preview becomes a minimal patch of the source, and the new layout follows.

The toolbar has two modes:

- **Read-only** (eye, default): the preview behaves exactly as before — pan,
  zoom and export, with no selection and no changes to the file.
- **Edit** (pencil): nodes and edges can be selected and changed. Dragging the
  background still pans.

Switch with the two buttons, the arrow keys on them, or `E`. The choice is saved
like the other preferences. In VS Code, `mermaidViewer.mode` (`read` or `edit`)
sets the mode for new previews:

```json
{
  "mermaidViewer.mode": "read"
}
```

| Action | Result in the source |
|---|---|
| Double click a node | Edit its label inline (`A[Label]`, keeping quotes or Markdown backticks) |
| Double click an edge | Add, change or remove its label (`-->\|label\|` or `-- label -->`) |
| Select a node | **Add connected node**, **Shape** (14 delimiter shapes), **Delete node** with its edges |
| Shift-click two nodes | **Connect** them with `A --> B` |
| Select an edge | **Reverse** or **Delete** it |
| `Enter` / `F2`, `Delete`, `Esc` | Edit label, delete, clear selection |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z | Undo and redo |

Patches only replace the affected statement, plus any `class`, `style`, `click`
or `linkStyle` lines that reference it: comments, `%%{init}%%` directives,
frontmatter and the rest of the formatting are preserved. `linkStyle` indices are
renumbered when edges are added or removed. New nodes get the first free id
(`N1`, `N2`…) and stay in the subgraph of the selected node; edges between nodes
in different subgraphs are added at the root level, so subgraph membership does
not change. Both engines are supported: Pele and Mermaid expose node and edge ids
in the SVG, and the parser assigns edge ids (`L_A_B_0`, or `e1@-->`) the same way.

- **VS Code**: the preview sends the patch to the extension, which applies a
  `WorkspaceEdit` only if the document version is unchanged. The file stays
  unsaved; Undo and Redo in the preview run the editor's own commands, so
  `Cmd/Ctrl+Z` in the file undoes the same steps.
- **Browser app**: only files opened with **Open…** or a path can be edited.
  `POST /api/save` accepts same-origin JSON requests on `127.0.0.1`/`localhost`,
  writes only `.mmd`/`.mermaid` files inside the allowed roots (real paths are
  checked), refuses the write if the file on disk differs from the text the patch
  was computed from, and replaces the file atomically through a temporary file
  in the same folder. Undo and redo use a local history with the same checks.
  Dropped files stay read-only.

Limits: only `flowchart`/`graph` diagrams are editable; other types show a
read-only message. Editing pauses when the source uses syntax the parser does
not recognize (for example a trailing `%%` comment, which Mermaid rejects too),
and shows the line. Nodes defined with `@{ … }` metadata and edges inside
`A & B --> C & D` groups that cannot be split cleanly must be edited in the
source. Node positions, edge routes and subgraph layout cannot be set by hand.

The patch module (`public/editing/`) is plain JavaScript with no DOM, VS Code or
Bun dependency, so other hosts can reuse it: `describeFlowchart(text)` returns
nodes and edges, and `applyOperation(text, { type, … })` returns the edits and
the new text.

## Development and verification

```bash
bun install --frozen-lockfile
bun run test                # renderers, watcher, server, grammar, localization, editing patches and Mermaid fixtures
bun run test:extension      # tests in the installed VS Code Extension Host
bun run check:vendor        # verify vendored assets against installed packages
bun run package:extension   # verify assets and create artifacts/mermaid-viewer.vsix
```

On macOS, `test:extension` uses `/Applications/Visual Studio Code.app`. On other
systems, set `VSCODE_EXECUTABLE` to the VS Code executable. Tests use a temporary
profile and do not install the extension into your personal profile. Press F5 in
the repository to try it in an Extension Development Host.

`tests/browser.js` is an asynchronous expression you can run in the viewer's
console. It checks lazy rendering, responsive/fixed modes, updates, visual editing messages,
and SVG/PNG/PDF exports in an iframe with CSP and messaging equivalent to the
webview. Extension Host tests cover activation, side previews, unsaved edits,
visual edits with native undo/redo, panel reuse, and disposal. `tests/editing.test.js`
checks every patch against Mermaid's own parser and Pele's SVG ids.

```bash
node test.mjs path/to/folder # Mermaid regression checks on your own files
bun run vendor              # regenerate local assets from lockfile versions
```

The frontend is plain JavaScript. `public/app.js` coordinates the UI;
`viewport.js` owns pan, zoom and resize behavior; `file-browser.js` owns browser
file access; `exporter.js` captures immutable export inputs; `preferences.js`
validates persisted settings. `visual-editor.js` owns edit mode, selection and
the inline label editor; `editing/flowchart.js` reads flowchart sources with text
ranges and `editing/patch.js` turns operations into minimal edits. `async.js` coalesces superseded preview requests
and shares retryable library loads. `public/renderers.js` isolates the engines and
serializes Mermaid, whose configuration is global. Outdated render results are
ignored. `public/i18n.js` handles locale selection and explicit `data-i18n` bindings;
`public/translations.js` contains the frontend dictionaries. VS Code contributions
use `package.nls*.json`, and host messages use `extension/locales.json`.

`watch-file.ts` shares one poller per path across tabs and one native watcher per directory. It watches the directory
to handle atomic saves and compares contents every 500 ms, including on network
filesystems. `extension/extension.cjs` registers commands; `panel-registry.cjs` prevents duplicate
concurrent previews, `preview-panel.cjs` owns panel subscriptions, `document-edits.cjs`
applies preview patches as versioned `WorkspaceEdit`s, and
`webview-html.cjs` constructs the host HTML. The extension hosts the same frontend using local resources,
CSP, and message transport instead of HTTP/SSE.

Renderers are vendored for offline use without a build. Their licenses are under
`public/vendor`. The VSIX includes ready-to-use assets and a reproducible SHA-256 vendor manifest.
See the [dependency review](docs/dependencies.md) for pinned versions, audit results,
and the distinction between installed packages and embedded bundle dependencies.

## License

[MIT](LICENSE). Author: [@mmattia09](https://github.com/mmattia09).
