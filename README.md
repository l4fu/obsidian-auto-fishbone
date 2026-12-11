# ob-bone / Auto-Fishbone

An Obsidian plugin that builds customizable fishbone timeline diagrams from local notes using filter conditions. Everything runs locally — no network requests, no external services. Diagrams use an Excalidraw-style editor and are stored in Obsidian-Excalidraw-compatible Markdown, so the same file opens in both Auto-Fishbone and the Excalidraw plugin.

## Install

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/ob-fishbone/`, then enable the plugin in Obsidian.

Alternatively, install with [BRAT](https://github.com/TfTHacker/obsidian42-brat) from the GitHub repository `ob-fishbone/obsidian-auto-fishbone`, or download the three files from the latest [GitHub Release](../../releases/latest) and place them in the plugin folder. Every release attaches `main.js`, `manifest.json` and `styles.css`.

## Usage

Run `Auto-Fishbone: New fishbone` from the command palette, configure the main axis and any number of sub-axes (each with multiple conditions, a name and a color), generate the structure, review it, then switch shapes, edit axis conditions, add sub-axes, or export PNG / PDF. To create the file first and add conditions later, run `Auto-Fishbone: New empty fishbone document` (or press **创建空白文档** in the generate panel); new diagrams never overwrite an existing file.

Diagrams are saved as `.md` files inside the vault. In the plugin settings you can configure the **storage folder** (blank = vault root) and the **file name template** (default `fishidone` → `fishidone.md`; supports `{{topic}}`). Each file contains a standard Excalidraw scene in a `## Drawing` codeblock plus an Auto-Fishbone metadata section, so it opens in the Excalidraw plugin too. `Export .excalidraw file` writes a standalone `.excalidraw` for excalidraw.com.

**Auto-Fishbone stays the default viewer.** The frontmatter carries `excalidraw-open-md: true`, which makes Excalidraw's `fileShouldDefaultAsExcalidraw()` skip its automatic view swap, so double-clicking a fishbone file always lands in Auto-Fishbone. To edit the same file in Excalidraw, use an explicit entry point: right-click the file → **用 Excalidraw 打开**, the **用 Excalidraw 打开** toolbar button, or the `Open current fishbone in Excalidraw` command. Older files get the flag written automatically the first time they are opened.

By default, any file whose name ends with `fishidone.md` opens directly in the fishbone view when you double-click it. The suffix is configurable in settings (**Auto-open file name suffix**); leave it blank to turn this off. Other entry points: right-click the file and choose **View in Auto-Fishbone**, or run `Auto-Fishbone: View current fishbone file`.

The **view follows the reference fishbone prototype**: a single horizontal spine with a fish-head capsule, one slanted big bone per sub-axis (fragments split across time anchors are merged), note cards mounted along each bone with short dashed links, the axis name + filter summary on the outermost tip card, and orange evolution arrows along the spine. Every big bone uses the **same fixed slant**, so upper bones are parallel to each other and lower bones are parallel to each other; bone length grows with the card count instead of changing the angle. Cards sit on a fixed 104px slot grid, so the automatic layout is always collision-free even with dozens of cards. Cross-card wikilink lines are off by default to keep the diagram readable (enable same-bone curves in settings).

Each note card shows only the **document title** (or **title - section title** when a text search matched a section) and the **document link**. Hovering the link opens Obsidian's page preview; clicking opens the note in a tab without replacing the diagram. Old files are migrated once to this title + link format.

The **full Excalidraw-style editing mode** includes a drawing palette (select / pan / rectangle / ellipse / diamond / arrow / line / text / eraser), single-key shortcuts (V H R O D A L T E), click + Shift-click + marquee + Ctrl+A selection, real card/element deletion with Ctrl+Z undo, a floating **property inspector** (text, stroke/fill colours, line width, dash style, opacity, font size, width/height) with eight resize handles, Ctrl+C / Ctrl+V / Ctrl+D clipboard, arrow-key nudging, z-order, six alignment modes and a right-click context menu. Cards still slide only on their own side of a big bone; **Reset view** clears drag/size overrides and restores the parallel, collision-free layout without resurrecting deleted cards (there is a separate **Restore deleted cards** command). Wheel zoom, space/middle-button pan, inline editing and click-to-open-source-note are preserved. The fishbone view always lives in one main-area tab — it never opens in a sidebar or creates a second copy.

**Connectors stay attached while dragging.** Hovering a slanted big bone highlights it; dragging moves the entire bone as one unit — filter card, note cards, time tick, both anchors, the bone line and every short connector. Any arrow/line bound to a bone point or to a card on that bone is reflowed to its new endpoint, loose connectors sitting on the bone move along too, and the orange evolution arrow only follows the end glued to the dragged bone. Marquee-dragging a batch of cards keeps every connector attached as well: fishbone short links re-attach to card edge midpoints and user-drawn connectors (bound or visually attached) follow the cards. Both gestures persist all node coordinates (including anchors) plus connector `points/w/h`, so reopening the file reproduces exactly the same connections.

**The editing menu can be docked on any edge.** Settings → **编辑菜单位置**, or the `Editor panel: top / bottom / left / right` commands, move the whole toolbar to the top, bottom, left or right of the canvas. Top/bottom use a horizontal bar; left/right use a narrow scrollable vertical bar, and the property inspector floats on the opposite side so the two never overlap. The change applies immediately, without reopening the file.

**`.excalidrawlib` libraries are first-class assets**: import any Excalidraw library file (or a legacy array / single-item JSON) from the toolbar, a command or the settings tab, then insert any item from the **素材库 / library picker** onto the canvas. All shapes of one item share a group id so they move together and remain fully editable; selected elements can be exported back as a standard `.excalidrawlib`. `Export default icon library (.excalidrawlib)` still writes the built-in icon set for Excalidraw's Library → Import menu, and every built-in icon can be edited or re-imported in settings.

**Connectors snap to any element, including other connectors and the fishbone itself.** Endpoint snapping covers cards, shapes, text and icons, plus the start / end / midpoint of any arrow or line — and now the structural fishbone lines too (big bones, the main spine and the card short links, sampled at five ratios along each). The fishbone's own links are bindings as well: each card's short connector glues its bone end to a ratio point on the big bone and its card end to the card edge, and each big bone's root glues to a spine anchor, so card↔bone and bone↔spine stay snapped while anything is dragged. Bound endpoints follow their target (chains of line-to-line bindings reflow over several passes without recursion). The whole view is an editing surface: there is no default background — it inherits the Obsidian theme — and the **背景** toolbar button / settings let you set a background colour, image (vault path, data URI or URL), fill mode, opacity and an optional dot grid, per document or globally.

**Open any note as a fishbone in reading order.** Right-click any Markdown file → **按行文顺序打开为鱼骨图**, or run `Open current note as fishbone (reading order)`. Headings become big bones and the paragraphs / lists / quotes / code blocks beneath them become cards in document order; frontmatter is ignored. The source note is never rewritten — all edits are saved in plugin data, and **重新解析文档** rebuilds the diagram from the current note while keeping your edits. Limits (sections, blocks per section, summary length) are configurable in settings.

## Testing

Three layers, independent space under `test/`:

| Layer | Scope | Command | Needs Obsidian? |
|---|---|---|---|
| Unit (~60%) | Pure functions: axes, templates, layout, storage | `npm run test:unit` | No |
| Integration (~25%) | Real Obsidian API: commands, vault I/O | `npm run test:integration` | Yes |
| E2E (~15%) | Full workflows via WebdriverIO | `npm run test:e2e` | Yes |

- `npm test` — unit tests with coverage (fast, every change).
- `npm run test:integration` — integration tests in a disposable vault.
- `npm run test:e2e` — E2E tests in a sandboxed Obsidian.
- `npm run test:all` — all three layers in sequence.

See [agents.md](agents.md) § 8 for the when-to-run policy.

### CI & releases

- `.github/workflows/test.yml` runs type checks, unit tests with coverage, the offline smoke suite and a production build on every push/PR; integration and E2E suites run in a real Obsidian on macOS (E2E only on tags or manual dispatch).
- `.github/workflows/release.yml` triggers on a version tag (`vX.Y.Z` or `X.Y.Z`) or manual dispatch. It verifies that the tag, `manifest.json`, `package.json` and `versions.json` all agree, runs the checks and build, then publishes a GitHub Release with `main.js`, `manifest.json` and `styles.css` attached.
- To release: bump the version in `manifest.json`, `package.json` and `versions.json`, commit, then `git tag v0.8.0 && git push origin v0.8.0`.

## Documentation

- [Full README](docs/README.md)
- [Design specification](docs/概要设计.md)
- [Development guide](agents.md)

## License

MIT
