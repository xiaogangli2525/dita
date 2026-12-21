# Workspace architecture

## Workspace entry-point decomposition

`app.js` now creates shared state and assembles explicit ports for the editor, workspace services and feature composition. It contains no DOM event installation or workspace HTTP implementation. The existing `DitaApp` facade and proposal/save/editor interfaces remain available. Bootstrap view callbacks resolve services after construction, while factories keep their own per-instance state.

| Module | Responsibility |
| --- | --- |
| `app-dom.js` | DOM handles only; no listeners, network or application state |
| `workspace/workspace-controller.js` | Initialization, repository and branch switching, token adoption and directory refresh |
| `workspace/document-loader.js` | Shared disk reads and optional Git baselines for Topic tabs and Map chapters |
| `workspace/document-navigation.js` | Last-request-wins document opens, close behavior and guarded source jumps |
| `workspace/workspace-view.js` | Header and save status, tabs, outline, filename search and switching feedback |
| `app-actions.js` | Delegate toolbar and global keyboard commands to existing feature/editor controllers |
| `menu-controller.js` | Menu availability, keyboard navigation, focus restoration, bounds and async-action errors |

Workspace switching prevents overlapping requests, rejects switching during an active save, and makes the header/layout inert while a confirmed switch is pending. Failed switches retain current buffers and restore interaction. Directory refresh rejects a different workspace identity before mutating state. Navigation refuses a delayed source jump after a newer document wins. No HTTP/domain work is moved into the view.

When the Git lookup fails or returns an invalid baseline, the document loader uses the successful disk read as the comparison base and reports unknown Git status. Closing a document or switching workspaces invalidates the pending load before either result can register a buffer.

UI follow-up includes source-identity outline targets (metadata titles cannot shift headings), keyboard document/navigation tabs, panel-safe menu Escape, outside-click capture, no-file action availability and handled failed opens. Rule review retains partial choices per source during the open session, confirms discarding them on close, freezes editing/selection during writes and allows cancelling slow reads. Delivery content scrolls independently from always-reachable actions; step changes reset content scroll.


## Shared-state mutation ownership

`workspace-session.createSession(state)` installs getter-only views for workspace identity, directory/Map metadata, opened-document membership, active document, editor mode, undo target and Map Author membership. Arrays and nested descriptors are copied/frozen. Live Map/Set views support reads/iteration but expose no mutators or private collections through `forEach`.

Workspace, navigation, loader, Map, editor and creation/Save As controllers receive the session capability explicitly. They call `replaceWorkspace`, `refreshDirectory`, `registerDocument`, `closeDocument`, `activateDocument`, `upsertMap`, selection/mode/history operations instead of writing those state fields. Existing-buffer registration never replaces document identity or undo history. Closing an undo target falls back to the active document. Directory refresh preserves dirty Maps' last valid projections until their guarded source resolver publishes another projection. Invalid workspace payloads are rejected before lifecycle notification and token adoption.

Document content, disk acknowledgement and dirty/Git status mutations belong to `document-store`; `acknowledgeSave` is shared by ordinary saving and Save As. Save requests are copied/frozen before asynchronous sending, and mismatched path/content acknowledgements fail before advancing disk. Newer working edits and the Git comparison base remain independent.

ESLint rejects direct controller assignments to protected state and document fields, and direct mutation of the opened-document collection. Review decisions and frames are owned by review-session operations. The editor still owns visual-input suppression and selected DOM elements; these UI-only fields are not promoted into the workspace session. Live document handles remain compatible with history operations; their content writes are constrained by the store interface and lint rather than new Proxy objects.

## Review ownership and checked contracts

`review-session.js` owns review frames, decision maps, changed-group registration and the synchronous decision/history transaction. Topic and Map use the same operation. Captured frames bind the workspace, branch, active manual, document identity and source snapshot; stale actions fail before writing. Manual comparison snapshots live in a private WeakMap rather than extra fields on document buffers. Only `document-store` edits source or advances the disk baseline.

Undo/redo restores decisions for the affected document only, preserving later decisions in other Topics. History records their original Topic/Map scope so decisions can be translated when the user changes views. The existing editor history remains the source of undo/redo; review does not create a parallel history or save documents automatically.

`review-locations.js` owns source-to-body mapping and navigation; `editor/text-projection.js` maps XML offsets to visible text for review and AI selections, `review-markup.js` paints additions/deletions, and `review-view.js` creates Git/Oxygen cards. `review-navigation.js` indexes pending cards and uses DOM ranges to highlight matches in the active card. The controller coordinates these adapters. An Oxygen card also checks its captured source before applying its offsets. Invalid XML keeps source-level review without inventing a body location.

`review-contracts.d.ts` and `diff-core.d.ts` define the exchanged rows, groups, frames, decisions, storage and write ports. Review sessions and progress storage run under `@ts-check`; compile-time fixtures reject invalid decisions, mutable frames and namespaced indices passed to document-local operations. ESLint enforces review mutation ownership and preserves those restrictions in rendering/domain boundary configurations.

## Explicit prose-model export policy

`model-note-text.js` is an opt-in, source-format projection for footnote text. It recognizes complete model-label lists and limited explicit only/unsupported clauses, carries textual scope through continuation sentences and nested containers, and compacts retained labels through XML text spans. Balanced Oxygen insertion spans remain paired; deletion revisions and ambiguous known-model comparisons require review. It does not change the stored fragment-rule schema or source buffers.

`note-rules-core.project` applies reviewed sidecar rules first, then optionally projects unruled notes. It keeps fn shells for the publication pass, passes confirmed/excluded origins through conref resolution and reports policy counts. Profiling is applied to label fragments before interpretation, with its removed-element count retained. `manual-service` and all output formats consume that one projection. All-model publication bypasses prose projection.

The delivery checkbox is explicitly selected per manual/session. Its value participates in compiled-output caching and delivery records. A specific-model export with unresolved textual scope cannot silently return unchanged mixed-model notes. Model choices are disabled while a new condition snapshot loads, preventing a late capture from replacing a newer visible model selection. Rule-review actions retain the current manual scope.

Condition-file listings add bounded Chinese summaries from the actual validated rules; option values remain source paths. HTML note frames are produced once by the XML renderer, with no regex rewrite of nested `note-body` markup. Endnotes retain semantic ordered lists and anchors with dedicated content/return-link styles.


## Imported-content and local HTTP boundaries

Author attribute copying uses `setAuthorAttribute` before attaching source attributes to HTML. Event handlers, CSS, source resource overrides and editor-reserved attributes stay in inert JSON metadata; conversion restores them only to XML. This preserves original bytes and adjacent text edits without activating source handlers or permitting a source `data-dita-source` to replace editor identity. Generated image dimensions and application markers remain controlled by the renderer. CALS row/cell attributes continue to use their existing inert metadata.

`asset-core.safeLinkHref` rejects executable URL schemes after removing ASCII control/space obfuscation. Author uses it when copying href; the small Markdown HTML renderer tokenizes source once, escapes text and attribute delimiters, and never runs formatting over generated HTML. DITA publication links retain their stricter local-anchor/external-protocol validation.

The API validates Host before workspace bootstrap and asset reads, including same-origin GET requests with no Origin. Trusted hosts come from loopback addresses, an explicit bind address and `PUBLIC_ORIGIN`; wildcard binding alone does not trust arbitrary hosts. Existing Origin, workspace-token, optimistic-write and real-path checks still apply. Disposable demo mode supports the preview proxy; this does not add shared-server user authentication.

## Independent footnote delivery rules

`note-rules-core.js` is a pure shared module: it validates the versioned sidecar, partitions balanced XML fragments, proposes exact known-model mentions and projects confirmed rules into a new source Map. Source buffers are never edited. Rules bind to source path/XML position plus the original note, surrounding text and inherited product conditions. Changes invalidate the binding rather than triggering a fuzzy match. Inline markup stays atomic; block containers are reconstructed only when retained children remain. Revision PI boundaries stay together.

`note-rule-store.js` owns workspace-aware reads, optimistic saves and export-time revalidation of `.dita-note-rules.json`. `/api/note-rules` uses existing workspace/origin/real-path guards and atomic writes; same-path writes are serialized so overlapping saves cannot both accept the same base. Malformed sidecars return an explicit error and retain their bytes. The store refuses responses from replaced workspaces and prevents older reads from replacing newer save state.

`note-rules.js` owns only the review dialog. It obtains unmodified source notes through `manual-service`, deduplicates public origins, requires an explicit decision for every fragment and saves the independent config. Pending suggestions are never export rules. The original authoring/panel view bypasses projection. `manual-service` captures config in the delivery snapshot, applies rules before conref expansion and passes confirmed/excluded origins to `publication-core`; existing product/DITAVAL constraints still apply. Empty definitions remain through resolution so the publication pass can remove their calls and renumber all remaining notes correctly. Every output format consumes that same publication data.

Export re-reads rules before and after conversion, including cached checked output. Delivery records contain both normalized rule-config SHA-256 and the exact sidecar input hash. Rules for other source paths do not affect a captured manual. The implementation performs explicit fragment filtering, not natural-language rewriting; shared labels and inseparable inline/revision fragments are preserved for human review.

## DITAVAL and real-library compatibility

`profiling-core.js` is a pure, shared conditional-processing module. `manual-service` reads an explicitly selected workspace DITAVAL into its own snapshot field, filters Map references before resolution and skips excluded dependency branches. `publication-core` applies the same profile to expanded Topics, preserves original note origins and merges overlapping removal ranges. Whole excluded Topics are omitted from delivery entries; their source buffers remain intact. No DITAVAL is inferred from filenames or imported from an Oxygen project. Branch `ditavalref`, custom profiling specializations and flagging are explicit unsupported boundaries.

`publication-resolver.js` uses each reference's source path to filter Map branches by model before Topic deduplication, including local descendants of external references. Missing Topics remain in the delivery configuration until the model determines whether they are required. The prepared chapter order is shared by HTML, Markdown, office formats and knowledge indexing.

The delivery controller guards asynchronous profile changes by operation, workspace and selection generation, invalidates cached previews/checks, and records the captured profile's path/hash with source hashes. Invalid profile settings remain editable in the configuration step. `/api/filters` is a bounded, symlink-skipping workspace listing, and `/api/file` allows read-only DITAVAL access through the existing real-path checks.

Author rendering includes root `shortdesc` and an empty, non-persisted paragraph for bodyless Topics. Writing a first paragraph creates the appropriate body after metadata; title/summary-only edits leave absent bodies absent. Image presentation does not introduce a synthetic empty `alt` into the XML. `pdf-fonts.js` checks actual Han-character coverage on Linux before native export; it uses DOM text rather than layout-dependent `innerText`, which can be empty when all glyphs are missing. `npm run check:pdf` verifies the local renderer/font setup without writing a deliverable.

## Document loading, navigation and relocation

`document-loader.js` owns a single pending load per workspace/path for both tab opens and Map topics. It returns an existing buffer instead of replacing it, invalidates old workspaces and closed-document requests, and creates new document state through `document-store`. The editor owns one loader instance; the application adds a separate navigation revision so a delayed read can be cached without taking focus from a newer open/close action.

Save As captures source content, target identity/buffer/disk and navigation context. It rechecks the target before an overwrite, serializes duplicate submissions, and merges write acknowledgements without discarding subsequent edits or undo history. Closed targets stay closed and later navigation stays active. A newer disk acknowledgement is never rolled back by an older result.

`reference-paths.js` is shared browser/Node domain logic. The server resolves canonical source/destination paths and patches only local URI attribute values before writing a Save As copy; the browser demo uses the same rebaser. XML declaration, encoding, trivia and code remain intact. Nonempty `xml:base` stops unsupported cross-directory relocation. New Map copies return resolved metadata with the saved result, so no second asynchronous directory refresh can overwrite current buffers.

Map structure commands capture their selection/workspace, disable duplicate actions, and ignore results after a manual switch. New Topic references are resolved against the current Map directory while retaining existing workspace and Map-directory containment guards.

## Author input and structural commands

The inspector presents context-specific content settings and collapsed advanced XML attributes. It delegates image/xref editing to the existing resource controller and note applicability to the existing notes panel. It no longer depends on formatting tools or owns duplicate paragraph-insertion commands. A targeted `remove` command removes the selected content; the explicit table-delete path still removes its complete table. Advanced edits reselect the acknowledged source node after commit and retain disclosure state only for that selection.

`author-input.js` owns structural `beforeinput` operations and context-sensitive Tab behavior. It edits detached DOM copies through `author-selection`, then uses `applyAuthorEdit` and the shared document store for one undo transaction. Ordinary text/IME input continues through `input-history` and the source-preserving projection. A rejected projection restores the acknowledged Topic surface rather than leaving unsaved visual-only content in place.

On freshly rendered surfaces, `author-source` observes edits from mount time. It can patch one plain paragraph or table cell per input. Moving to another text node requires locating its original path in the latest XML and matching the exact pre-edit text. A mixed mutation, structural edit, stale source or tracked edit falls back to full serialization. After that, only the single interval proven by serialization can be reused until a fresh render.

`editor-format` handles inline markup, selection restoration and toolbar state through the shared selection service. `editor-tools` routes block insertion and source edits and provides the error handler.

`author-blocks.js` owns the table insertion dialog and paragraph/list/note/code conversions. `editor-tools` delegates visual table creation to it; source snippets remain separate. `author-selection` centralizes source-aware range capture, contiguous-paragraph validation, applicability comparisons, cross-paragraph deletion and duplicate-ID cleanup. Clipboard conversion uses the same range boundary rather than implementing a second cross-paragraph editor.

`resources` uses `author-commands.replace` for existing image/xref edits, retaining the command's source identity and stale-buffer checks. It preserves XML children and inline anchors; `asset-core.imagePresentation` supplies shared alt/dimension interpretation to Author and delivery views. The composition manifest declares all new ports explicitly.

This remains a lightweight source-preserving editor, with bounded structural commands rather than a complete DITA schema editor. It does not implement DTD validation, arbitrary complex-table editing or cross-Topic range mutations.

The application remains a local Node server and buildless browser client. This change extracts domain logic and feature controllers instead of replacing the framework or rewriting the source-preserving editor. New features have explicit boundaries; the existing XML/encoding, conflict checks, review behavior and undo model remain shared.

## Boundaries

| Layer | Modules | Responsibility |
| --- | --- | --- |
| Composition and contracts | `app.js`, `application.js`, `contracts.js`, `data-contracts.d.ts` | Validate factory/dependency declarations, provide narrow feature contexts, expose compatibility APIs, document shared data contracts |
| XML and document state | `xml-source.js`, `document-store.js`, `workspace-session.js`, `snapshot-data.js`, `lib/document-files.js` | Source ranges/validation, undo and acknowledgements, encoding, real-path containment and atomic writes |
| Shared domain | `manual-core.js`, `manual-domain.js`, `footnotes-core.js`, `publication-core.js`, `publication-resolver.js` | Versioned model configuration, applicability, publication membership, source edits, reuse resolution, publication preparation and note/model/save-selection projections |
| Manual service | `manual-service.js` | Capture workspace/model identities before IO, read a Map or Topic and its dependencies, verify freshness and expose domain operations through the existing service contract |
| Rendering compatibility | `app-core.js` | Explicit compatibility exports and state/DOM binding; assembles Author, source, Oxygen, diff and delivery modules |
| XML/Author adapters | `xml-dom.js`, `author-renderer.js`, `author-source.js`, `oxygen-core.js` | XML validation/DOM/ranges, explicit-document projection, source writes and document-local Oxygen processing |
| Delivery rendering | `delivery/delivery-core.js`, `delivery/publication-resources.js`, `delivery/delivery-document.js`, `delivery/markdown-literals.js`, `delivery/markdown-preview.js`, `delivery/delivery-data.js` | DITA-to-output conversion, HTML layout and Markdown preview |
| Diff algorithms | `diff-core.js` | Pure comparison/grouping and review application algorithms |
| Review workflow | `review/` | Git and Oxygen review, Topic and Map decision sessions, body decorations, change location and scoped progress storage |
| Knowledge publication | `knowledge/` | Publication plans, chapter extraction, Worker, indexing, reader and retrieval shared with `blink-cli` |
| Editor coordination | `editor/editor-controller.js`, `editor/input-history.js` | One document history across Source, Topic/Map Author and review; explicit service ports and surface/mode updates |
| Map authoring | `editor/map-author-controller.js`, `editor/map-source.js` | Instance-local Map rendering and refresh jobs, plus source-range edits for Map/Bookmap titles |
| Workspace presentation | `workspace-view.js`, `workspace-shell.js`, `menu-controller.js`, `app-dom.js`, `document-label.js`, `delivery/delivery-view.js` | Panels, resizing, focus, document labels and delivery readiness |
| Feature controllers | `save.js`, `drafts.js`, `project.js`, `search.js`, `resources.js`, `delivery/export.js`, `map-controller.js`, `documents.js`, `author-notes.js`, `editor/editor-tools.js` | Bind UI to shared domain rules and services |
| Persistence adapters | `workspace-client.js`, `draft-store.js`, `delivery/release-store.js`, `browser-files.js` | Workspace identity on requests, browser-local recovery/history, download and hashing |
| Server tools | `lib/workspace-tools.js` | Model config, bounded plaintext search, source provenance and image IO; receives the current root and existing IO/response helpers from the authenticated router |
| HTTP and Git boundaries | `lib/api-router.js`, `lib/http-utils.js`, `lib/git-service.js` | Shared request guard and API dispatch, bounded JSON/response helpers, and repository/branch/Git baseline operations |

`app.js` creates the compatibility `DitaApp` facade and delegates feature assembly to `application.js`. Workspace IO, navigation, presentation and event installation live in the controllers listed above. `workspace-shell.js` owns panel visibility and resizing; `inspector.js` owns element properties and table controls. `editor-controller.js` owns document history, modes, Topic synchronization and review coordination; it receives a frozen set of explicit ports, with a lazy selection service for initialization order. Its Map controller receives named IO/view/history callbacks, and input history receives only state/DOM/events. `editor-tools.js` owns Author selection formatting, body find/replace, structural insertion and explicit Source find/insertion; `author-selection.js` owns guarded ranges and detached-clone commits. Feature controllers receive declared capability subsets, while integration/browser callers retain the compatibility facade.

## Author and output rendering boundaries

`public/editor/` groups the controllers used by the editing surface. The Map authoring controller, Map title patcher and shared XML scanner use strict JavaScript type checking. The controller uses shared document state, history edit and workspace request types, and the title patcher consumes the scanner's typed source ranges.

The Map authoring controller indexes mounted Topic surfaces by file path. Edits, history restoration, review and footnote navigation share this lookup. Invalidation clears the index, and lookups reject detached surfaces. The manual domain builds source offsets per snapshot so repeated note references reuse the same parsed source. The note rule dialog rebuilds its lookup after each successful write and clears details when the selected filter has no results.

HTML and Markdown share a chapter rendering loop. `publication-resources` collects anchors and image paths together, then loads up to four distinct images concurrently. Failed reads are reported in document order. The renderer releases the temporary chapter DOM between files. Only shared note definitions survive the preparation pass. `markdown-literals` handles inline spans and block fences separately so a soft line break in a code span cannot turn into a literal table break tag.

The type gate requires every production JavaScript file under `public`, `lib` and `bin`, plus `server.js`, to enable `@ts-check` and belong to the strict TypeScript program. It excludes vendored code. Running `npm run typecheck` reports missing files by path. This applies equally to new controllers and existing code.

The offline reader embeds the lexical search factory. Each search engine keeps only its most recent manual, module and mode selection. Suggestions are built lazily from that selection so a normalized duplicate in another manual cannot supply the display title. Scope changes discard the cached selection. Filtering the publication collection affects card visibility only. Batch checks and exports still use the complete plan.

The diff algorithms, review views, delivery resource preparation, Markdown literals, knowledge highlights and AI proposal and scan views also use strict JavaScript type checking. The TypeScript project includes the editor, review, delivery, knowledge, AI and workspace directories, where each module enables checks with `@ts-check`. Workspace requests, document loading and navigation, AI source selection and task recovery, and XML text search use the same strict checks. The knowledge Worker resolves shared scripts relative to its own directory. The portable package includes the shared retrieval modules at the same relative paths used by the CLI and local reader.

`app-core.js` is a compatibility facade with explicit exports; existing `DitaVisualCore`/CommonJS callers retain their public API. It binds editor state/DOM only in compatibility methods, and assembles delivery using explicit parser, Oxygen and asset-path functions. New lower-level code imports its actual owner instead of depending on the facade.

| Module | Input / responsibility | Allowed lower dependencies |
| --- | --- | --- |
| `xml-dom` | Validated XML to DOM plus canonical source tree; serialization and element identity | `xml-source` |
| `oxygen-core` | A provided document or source string; local revision indices and tracked-change offsets | None |
| `author-renderer` | Source, explicit owner document and per-call context to an Author surface | XML DOM, Oxygen, asset and presentation helpers |
| `author-source` | Source string and detached/live surface to candidate XML; no history/save | XML DOM, Author projection, presentation and shared entity decoding |
| `markdown-preview` | Markdown string to preview/highlight HTML; no DITA parser or delivery factory | Asset URL policy |
| `delivery-document` | Already-rendered sections/notes plus escaped metadata to full HTML | None |
| `delivery-core` | Publication data and injected adapters to HTML/Markdown; per-export images/anchors/notes | Shared domain, output layout/preview and asset/presentation helpers |

The graph is acyclic: source conversion can project a baseline through the renderer, while the renderer never imports the writer. XML DOM and Oxygen modules never import Author or the facade. ESLint enforces the declared import lists, prevents application/IO access and disallows ambient `document` in these adapters. Only the XML DOM adapter chooses the platform DOM parser; the Author renderer requires an owner document. The facade retains browser-document defaults for compatibility. Script order in `index.html` follows the same dependency order as CommonJS.

`xml-dom.parseSource` returns `{ document, tree }` from the existing canonical validator. Source writes adapt its UTF-16 element/text ranges; the old separate XML lexer is removed. Unchanged ranges retain their original declaration, DOCTYPE, quote style, CRLF, CDATA, comments and processing instructions. For annotated text, small text edits preserve annotation/entity positions; edits crossing markers or ambiguous whitespace/CDATA-plus-annotation mappings stop with a Source-editing message. Ordinary CDATA nodes render as inert text in Author and HTML/Markdown, including outside preformatted blocks.

Rendering/source modules do not apply edits, own a workspace or record history. Controllers still check the selected file/surface freshness, call the existing document store and restore the surface on rejected conversion. HTML layout accepts trusted, already-rendered section/note bodies and escapes titles/model/version metadata; it does not replace the publication/URL policy. Per-call Author/export context isolation remains unchanged.

## Manual domain and workspace boundary

`manual-domain.js` accepts a captured snapshot and derives publication data, source-linked notes, model discovery and save candidates. Its named helpers separate project checks, rule projection, source indexing and usage mapping. It does not receive application state, DOM handles, network functions or the editor core. A Node batch/AI adapter can reuse these operations with explicit input data; it must still acquire an authorized scope and apply edits through the proposal/history boundary.

`manual-service.js` owns workspace reads, Map resolution, dependency capture, filter listing and freshness checks. The existing service methods delegate to the domain functions, so save, note, search and delivery controllers retain their interfaces. The composition manifest no longer grants the service `ditaCore`. Model config is copied and frozen after project readiness but before document IO; workspace, repository, branch, model-config content/error and actual model values must still match during capture and before use. Edits or configuration replacement during IO stop capture instead of mixing generations.

Captured source records, model settings, Map metadata and external rule metadata are detached/frozen by `snapshot-data.createSnapshot`. Captured Maps expose read-only iterable views over private collections; `Object.freeze(new Map())` is not used as an immutability guarantee. Consumers create derived copies. Rule review replaces its local snapshot through `createSnapshot` after an acknowledged rule save, preserving the original capture.

`manual-core.collectPreviewPaths` is the single shared membership traversal. `publication-core.preparePublication` uses it by default; delivery retains a compatibility alias. Headless callers no longer need to construct an Author/delivery renderer just to enumerate chapters. Existing first-use order, duplicate suppression and resource-only handling are preserved.

ESLint restricts the declared document-rule modules to known shared dependencies and vendored SAX, rejecting application/rendering/IO imports and common ambient DOM/network/storage access. The clean-process regression executes model filtering and note indexing without loading the editor or workspace services; the real HTTP regression prepares three models from data-only snapshots and verifies unchanged sources. These checks protect the boundary without adding a framework or a build step.

## Map title and asynchronous surface ownership

`map-author-controller.js` owns render generations and debounced directory jobs inside each instance. Completions check the workspace, active document identity, source and mode before changing the surface. Workspace changes cancel timers and invalidate pending successes and failures. Current directory failures report an error while retaining buffers; incomplete XML during typing keeps the last valid directory.

`map-source.js` patches only the existing title value, preserving declarations, encoding metadata, comments, processing instructions and unrelated source ranges. It handles Map `title`, Bookmap `booktitle/mainbooktitle`, the Bookmap alternative `title`, legacy title attributes, missing/self-closing titles and plain CDATA. Bookmap insertion keeps `booklibrary` before `mainbooktitle`. Titles containing inline markup, revision annotations or content references are displayed read-only with a Source-editing explanation, rather than flattened by a plain text edit. This is source-safe editing, not full DITA schema validation.

The Map title is a separate plaintext editing host. Native input/paste use the shared beforeinput/history pipeline; title-only undo/redo restores the title and caret without remounting chapters. The real HTTP/HTTPS acceptance library exercises continuous title input, grouped undo, save/reopen and unchanged dependency bytes. A separate GBK Bookmap covers CRLF, library/subtitle and trailing processing instructions. Late load/refresh and controller-isolation regressions live in `tests/map-author-controller.test.js`.

## Workspace presentation contract

Footnote presentation is owned by `footnote-presentation.js`, constructed with explicit state/DOM/events/manual ports. `publication-resolver.js` retains visible occurrence locations separately from reusable definition origins; `publication-core.js` creates a first-use sequence with shared numbers for repeated xrefs. `manual-service.js` maps those sites back to exact source XML paths. The presentation controller supplies the Author labels, list and edit-dialog label from one guarded snapshot. A chapter opened from the selected manual retains that manual's scope; an unrelated Topic uses its own scope. Cached dependencies are overlaid with current buffers for local updates; new dependencies trigger a fresh capture. Scope/workspace generations and snapshot checks discard late results. Failed captures clear plausible old labels. `author:rendered` reapplies presentation after partial mounts; label changes preserve original XML, source identity, caret and document history. Named definitions are marked explicitly and protected xref markers serialize their original source, never their display label.

Navigation geometry remains owned by `workspace-shell.js` and `workspace.css`: the desktop default is 296px, adjustable between 260px and the smaller of 400px/42% of the viewport. Only the preferred width is stored in browser storage; temporary viewport constraints do not overwrite it. Missing storage falls back to the default and does not block resizing. Pointer, keyboard and reset gestures share the same bounds. These preferences never enter document buffers or history. At 1000–1280px a right panel temporarily collapses the navigation column, keeping the editor and its actions accessible. Below 1000px settings and notes use an overlay. Mobile navigation owns its backdrop, close/focus behavior and defers keyboard handling to open dialogs. Header/footer measurements keep overlays within the actual available height.

The default desktop layout has document navigation, the writing area and an auxiliary tool rail. Properties, model notes and review share one optional, resizable panel. The shell owns the panel name, visibility, active buttons and ARIA state. Feature controllers request `shell.openPanel()` / `closePanel()` instead of toggling layout classes. Review still uses the editor's read-only review mode; closing review returns to writing. Narrow screens use drawers, and the same controls remain reachable. Escape belongs to an open modal first, then to workspace panels; closing a panel restores its opening control's focus.

`footnotes.setVisible()` only controls note content/refresh. Changing manual scope immediately removes previous actionable note cards while the next snapshot loads. This prevents navigating or editing stale cards during the refresh debounce. Element selection continues to be maintained while the properties panel is collapsed.

Document labels use the current buffer's XML title, falling back to the filename for missing/invalid titles. `document-label.js` caches labels by file object and exact source in a WeakMap. Map headers and navigation reuse that presentation function through an injected callback; the editor does not import the shell. Paths remain available as secondary information. The save badge describes the active Topic or active Map's loaded Topic scope; other open tabs retain their own dirty markers.

`delivery-view.js` presents configuration, check results and export readiness. `export.js` remains the sole owner of snapshots, preflight, conversion, cancellation and downloads. A completed check enables the export summary; model, format or version changes invalidate both the compiled output and the displayed check state. Direct preview/export actions still run the same preflight, and no view action bypasses stale-snapshot checks. The view is created lazily so the legacy export adapter has no UI initialization dependency.

Styles are layered explicitly: `tokens.css` defines visual primitives; `styles.css` renders document content; `workspace.css` owns shell geometry and responsive layout; `panels.css` styles feature controls and dialogs. New UI state belongs in controllers, not CSS selectors that infer feature state from unrelated DOM details.

## Assembly and lifecycle

`application.js` is the feature composition root. Its manifest names each factory, the ports it may consume, immediately required services and any public compatibility methods. Every feature receives a frozen context of live getters, rather than the whole application object. The save busy flag is the sole explicitly writable context port. This freezes the dependency surface, not the shared document state; editing controllers still coordinate state through document-store/editor APIs.

Immediate dependencies must be ready before construction. Some relationships are deliberately lazy: the manual service reads project configuration only when capturing; note/inspector callbacks request shell or writing tools only after startup. Live getters preserve these relationships without constructors discovering other controllers or registering services. Do not read a deferred service in a constructor; add it to the manifest's `requires` list and order its factory first when construction needs it.

`export.js` now registers `createExportController` and performs no DOM/event/application access at script load. Explicit construction owns its preview URL, configuration, cancellation, last delivery record and check result. The manual service and image-loading adapter are injected; export cannot silently construct another manual service. Compatibility methods and result getters are forwarded by the composition root. The unused parallel Topic loader/cache and obsolete dropdown-menu state have been removed: all publication reads use the shared manual snapshot service.

`data-contracts.d.ts` is the checked source for document snapshots/history, pending/applied proposals, save request/acknowledgement/results, manual captures and delivery request/compiled-output/record data. `contracts.js` aliases these types and documents remaining UI ports. `npm run typecheck` uses pinned TypeScript with strict checks and no emit; `@ts-check` covers the actual `document-store`, `save`, `snapshot-data`, `manual-service` and `delivery-data` implementations. Compile-time negative fixtures verify rejected fields, mutable snapshots and unsupported output formats. CI runs this check on Node 20 and 22. This is incremental boundary checking, not a claim that the entire JavaScript project is statically checked.

`document-store.createDocument()` is the single production constructor for opened Topics, Map children, new documents and Save As results. It establishes separate current/disk/Git-baseline values. `snapshotDocument()` returns a frozen, history-free value copy and derives dirty state from current versus disk. Manual capture and scoped saves consume these copies; snapshots cannot retain live undo arrays or change when later input/undo occurs.

`createEditorController(A, views)` receives the existing document state, workspace client, source rules and event bus through the application facade. View callbacks (`renderTabs`, `renderOutline`, `renderInspector`, `updateTree`, `refreshChrome`) and optional before/after mode-change hooks are injected by the entry point; the coordinator does not discover or initialize the footnote or export controllers. It creates the Author conversion API and review controller once and returns edit/history/mode operations. The facade's `setFileContent` and `setMode` retain their existing contracts for save, notes, resources and future AI proposals. The coordinator discards pending Map refresh timers and advances its render generation on `workspace:willChange`, before new workspace state is adopted.

`createGitService({getRoot, repositoriesRoot, checkedResolve})` owns Git process execution, encoded HEAD contents, repository discovery and protected branch switching. It obtains the current root through a getter at operation time, so it cannot retain a previous repository after a switch. Multiple service instances can use independent roots. The service does not own HTTP responses or workspace tokens; existing real-path checks and the server's workspace lock still protect calls.

`createApiHandler({workspace, git, documents, maps, ...originOptions})` receives explicit service groups. Its live workspace getters supply the current root/token, and its common identity/origin check runs before all tool and document routes. `server.js` retains workspace construction/switch rollback, Map tree operations, static serving and the read/write lock. Its existing exports remain compatibility entry points for existing consumers/tests. Map resolution, Map structure operations, single-file saves, Save As and batch saves share a 40 MiB JSON request limit, including the new content and any expected content. The default for other JSON routes is 5 MiB.

Remote branch enumeration uses a supplied URL and the fixed repositories directory. It runs outside the workspace lock and verifies the request's original token again before returning the list. Fetching remote-tracking refs, cloning, updating and pushing retain the write lock. The scheduler and the save and remote listing interfaces in `lib/api-operations.js` are checked by the project typecheck.

The browser starts with the editor and its declared ports. `application.start()` validates controller dependencies and installs small toolbar and menu handlers for AI and knowledge publication. `feature-loader.js` lists the scripts for AI, knowledge publication, template preview and Word rendering. On first use the loader hints parallel downloads, evaluates the scripts in order and shares pending work between callers. A failed load can resume at the missing dependency. A workspace or document change during loading cancels the original open request. The application needs no build step.

`delivery/document-structure.js` projects the filtered publication DOM into a shared table grid, ordered definition entries and topic-qualified fragments. A null cell represents an implicit gap before a named CALS column. A cell occupied by a previous rowspan is already represented by that spanning cell. HTML emits native captions, header groups and spans. Markdown emits pipe tables for simple grids and embeds the HTML grid for spans. The resource pass selects shared linked endnotes before any chapter renders so references inside HTML blocks and ordinary prose use one numbering sequence. Word converts captions to paragraphs before the row-based importer runs. Knowledge extraction inherits captions and header metadata from published HTML. In old packages, a short row cannot safely inherit column labels.

## Shared manual contract

`createManualService(A)` exposes:

- `captureSaveScope(path)` resolves the buffered Map and discovers dirty reuse sources on demand. The scope pins document contents and disk baselines and reports unreadable dependencies. Publication budgets apply to publication capture only.
- `verifyDeliverySources(snapshot)` rechecks disk XML, filters and the project registry. A changed registry invalidates the selection even when the open buffers still match.
- `capture(path)`: capture workspace/root/branch, project config, current buffers and the Map/Topic dependency closure before further interaction.
- `current(snapshot)`: reject changes to workspace, relevant buffers, their disk acknowledgements, open-file identity or project configuration.
- `prepare(snapshot, model)`: validate registered model names and create the publication copy without modifying source buffers.
- `listNotes(snapshot, model)`: use the publication note set and its recorded source origins. Source notes stay editable even when a registry typo needs correction.
- `saveCandidates(snapshot)`: return dirty opened files in this explicit scope, including referenced resources and excluding unrelated opened documents.

A synchronous `prepare` call has its own read-only XML cache. The cache keys on exact XML text and retains at most 512 trees, 4,194,304 UTF-16 code units and 150,000 nodes. Nested preparations receive separate caches. A finally block restores the previous scope on return or failure. Editing and validation outside preparation keep their ordinary parser behavior.

The note panel lists publishable note definitions/occurrences with the same ancestor conditions as delivery. Repeated references to one definition share one publishing entry. Reused notes navigate/edit the original source; local conditions on including elements still apply. The save controller shows the file list for a Map and submits the selected frozen snapshots together. Unselected files and edits made after submission stay dirty. Single-file saves use the same optimistic save coordinator.

The batch endpoint holds the workspace write lock across validation, staging, replacement and rollback. The service preflights XML, canonical targets, expected content and declared encodings. It syncs replacement and backup bytes beside each target, and records the batch phase in the service user's private state directory (overridable with DITA_SAVE_JOURNAL_DIR). Reopening a workspace rolls back a prepared batch or cleans up a committed one. When an external change prevents safe rollback, the service preserves the backup and identifies the conflicting file. The workspace lock applies to one workbench process. External Git or filesystem readers can observe individual replacements.

## Office delivery boundary

`export.js` orchestrates snapshots, preflight, cancellation, download and records for all four formats. `office-export.js` receives the same prepared, self-contained HTML as HTML delivery; it owns shared print styles, editable Word conversion and the explicitly labelled browser-print fallback. It contains no DITA applicability or source-loading rules. Word uses native paragraphs/tables/bookmarks and embedded images. Notes remain linked end-of-document definitions to preserve one shared number for repeated references; they are not native page-bottom footnotes. The HTML importer's automatic per-reference footnote conversion is deliberately avoided.

`lib/pdf-export.js` accepts prepared HTML and an optional explicit template capture via authenticated, same-origin `POST /api/export/pdf`, under the existing 5 MiB request limit. It validates the configuration again and renders only that captured package/metadata; it does not re-read the mutable template library. It launches a separate Chromium per job, with separate 60-second launch and 120-second render budgets (configurable by DITA_PDF_LAUNCH_TIMEOUT_MS and DITA_PDF_RENDER_TIMEOUT_MS, 1000–300000 ms) and one active PDF job. Logs identify the launch, isolated page, content load, font/image readiness, font coverage, template and PDF phases without recording document content. Launch timeout and component errors are reported separately. The renderer disables scripts/service workers and blocks all requests; an initial CSP allows only inline styles and data images. It cannot fetch remote or workspace files. Disconnects abort the renderer and cleanup closes Chromium. The route uses the workspace read lock so concurrent reads remain available. Fixed vendor routes serve only the three required `docx` UMD files from the installed package.

`workspace.capabilities.pdf` distinguishes a native PDF backend from the static demonstration. The demo's print dialog produces no unverifiable PDF hash or download record. Binary Word/PDF records hash the actual Blob bytes, not a string representation. Preview blobs are revoked when replaced/closed. Corporate Word templates use the native DOCX adapter; final Word/WPS pagination still requires local verification. Native page-bottom footnotes and full DITA-OT processing remain separate future work.

`template-core` is the pure configuration/capture boundary, with closed fields, normalized property order, bounded embedded raster resources and explicit renderer/schema versions. `template-pdf` dispatches by explicit renderer version and maps prepared content plus that data to page regions, cover, margin-box fields and watermark backgrounds; lint prohibits application/IO imports in both modules. The PDF adapter rasterizes only generated watermark backgrounds to keep diagonal watermark text out of body copying; document text/tables stay searchable. It verifies page-margin support, raster decoding, CJK glyph coverage and cover overflow before writing bytes.

`template-editor` maps fields to the current draft and renders the watermark preview. It reads the active draft on demand because `delivery-templates` can replace it while importing, upgrading or selecting a package. The controller owns the library and asynchronous operations.

`template-store` persists immutable ID/version JSON packages in the OS user directory (or injected directory), independent of DITA repositories. Concurrent create-only installation cannot replace an existing version; invalid files remain intact and produce list warnings. Demo storage is process-local. `template-routes` shares the existing workspace/origin guard. `delivery-templates` owns the separate template editor, browser-scoped choices and delivery fields; `export` owns generation/cancellation. Compilation keys include the entire detached template capture. Record data includes template ID/version/renderer, package SHA256 (including assets) and captured fields alongside the output hash. Selection changes invalidate checks; Word/HTML/Markdown never claim a PDF template. See [template contract and operation](enterprise-template-plan.md).

## UI events

`manual-core.createEvents()` supplies a small event boundary. Controllers can subscribe without being called directly from every editor action. An auxiliary listener failure is isolated so it cannot stop other document listeners.

Native dialog `close` events are queued and can arrive after that same dialog has reopened. Close listeners that invalidate capture generations, cancel delivery or restore external focus must first check that the dialog is still closed. Explicit cancel actions remain synchronous; a stale close event cannot cancel a newer open session. The note-rule, delivery and project UI regressions cover this ordering directly.

| Event | Emitted for | Consumers |
| --- | --- | --- |
| `document:changed` | Edit, undo/redo, or save acknowledgement | Draft backup, active content-search refresh and current-Topic writing search |
| `file:opened` / `file:closed` | Document lifecycle | Recovery availability and pending-write cancellation on close; closing a clean file preserves older recovery drafts |
| `file:discarded` | Confirmed close of an unsaved document, before removing its buffer | Remove the explicitly discarded document's recovery draft |
| `workspace:willChange` | Before replacing root/branch state | Flush pending recovery drafts under the old identity |
| `workspace:changed` | After adopting workspace/config | Recovery list and stale search clearing |
| `project:changed` | Model config acknowledgement | Refresh note/model information |

## Persistence and integrity

- `.dita-project.json` is optional Git-tracked JSON (`schema: 1`, `models: string[]`). The UI writes it with an exact expected-content check. Empty models mean registry validation is not enabled; populated models make unknown names publication/edit errors. A malformed file can be repaired explicitly without bypassing the baseline check.
- A confirmed common footnote uses the standard DITA metadata attribute `otherprops="applicability(common)"` as an application convention. It is distinct from an unresolved, unlabelled note. Existing unrelated metadata is retained. Conflicting product/ancestor conditions are rejected. This convention is not a full DITAVAL profile.
- Drafts are browser-local copies keyed by repository, branch, path, page owner and immutable revision. They retain the disk comparison base. Restore re-reads disk, requires matching disk content and no conflicting current edit, applies through the undo model and never saves automatically. A stale draft remains downloadable. Quota/storage failures are visible and do not block normal editing.

  A page writes its next immutable backup before deleting its own preceding revision; storage failure preserves the preceding backup. Independent pages never overwrite each other's copies. Cleanup after undo/discard affects only the current page's backup; saving an explicitly restored snapshot consumes that exact unchanged source backup. Legacy v1 backups remain readable. The recovery list identifies competing versions and offers per-snapshot download and discard.


- Delivery history is browser-local, repository-scoped and capped at 50 records. A record describes **download initiation**, not completion or customer receipt. It contains source Git metadata, unsaved paths, project/source/output SHA-256 hashes and the requested version/model/format, not document XML. JSON records can be archived separately. Previews create no release record.
- Compile/preview/download share one snapshot. Busy controls cannot change the requested scope. Cancel invalidates the operation synchronously and aborts pending image requests before a download can start. Image decoding is checked before successful preflight.
- XML browser downloads normalize the declaration to UTF-8 because the browser writes UTF-8 bytes. Editor contents and encoded filesystem saves keep their original declarations/encodings.

The HTTP server still performs workspace-token/origin checks before tool routes, uses real-path containment and serializes mutations through the workspace lock. Uploaded images are create-only, limited to 2 MiB and checked by shared `asset-core.js`; standalone image responses are sandboxed and served with `nosniff`. Existing file writes retain expected-content conflict checks.

## Extension guidance

Add shared rules to a domain module with a versioned contract; do not reproduce them in a controller. Add a UI feature as a controller created at the composition root and consume the manual/document APIs. New delivery formats should consume `prepare()` output and keep IO injected. The AI authoring adapter consumes an explicitly selected range from a captured source and produces an edit proposal for the shared history boundary; it never bypasses snapshot checks or automatically writes files/Git.

The static hosted demonstration is a separate persistence adapter. It reuses the same frontend/domain code and supplies browser-local mock workspace routes. Its capability metadata declares browser persistence and no real Git provenance. It is not a deployed multi-user filesystem/Git server.

## Verified and bounded scope

Unit/HTTP and Chromium checks cover editor/review/export behavior and the model, draft, search, upload, save-scope and delivery workflows. Boundary checks cover independent Git service instances, live repository roots, real repository switches with stale-tab rejection, Map child undo/review identity and disposal of pending Map refreshes. `shell-browser.test.js` additionally verifies panel state, keyboard resizing, document save scope, delivery-check invalidation, modal Escape and narrow-screen navigation. Integration now includes the supplied Chinese HTTP/HTTPS manual and its reachable shared content, images and DITAVAL, plus synthetic fixtures for race, conflict and unsupported-input cases. Historical MQTT fixtures remain test-only. This verifies software behavior, not the technical truth of product specifications. Existing supported/unsupported DITA boundaries remain documented in `publication-compatibility.md`.

Repository search scans at most 2,000 documents / 10 MiB per request, skips files above 1 MiB and returns at most 100 hits (30 per file), with truncation/warning indicators. It decodes actual XML text and entities, maps hits back to source ranges and overlays unsaved buffers in the client. This is bounded on-demand search, not a persistent large-corpus index. Draft and release storage is limited to the current browser and is not a backup service or server-side release archive.

## Author insertion and writing position

`author-notes.js` consumes the guarded selection and detached-clone operations from `author-selection.js`, including the actual child surface in a Map. A detached clone retains source-path metadata and receives a temporary footnote placeholder; the existing Author serializer captures its exact XML position. No live DOM or buffer changes occur while the form is open. The controller checks workspace, file identity, active path, source and model configuration again on submit. `footnotes-core.completeInsertion` reuses the existing escaping/applicability rules and removes the temporary identifier so the result is an inline occurrence, not an unused reusable definition. Explicit common scope is unavailable inside inherited product conditions.

`editor-controller.applyAuthorEdit` validates and commits through document-store before replacing only the affected surface. Author undo/redo also refreshes the affected Topic, keeping other Map chapters mounted and retaining scroll and a text-position bookmark when its source block is still available. Bookmarks are best-effort caret positions rather than a semantic editing history. Paragraph splits remove only newly cloned duplicate IDs; existing source identities stay intact. Composition key events are excluded from application undo/save shortcuts. Source, review and Map structure histories continue to use their existing paths.

## Writing tools and rendered-source identity

`author-selection.js` records a live range together with its Topic surface, source buffer, workspace and active path. Detached copies retain source-node metadata. Formatting, insertion and replacement serialize with the existing Author converter, validate XML and apply exactly once through `applyAuthorEdit`; they never write files. The rendered surface records its exact source buffer in a JavaScript property, not XML. A buffer/surface mismatch refuses edits rather than serializing stale DOM over a newer buffer. Normal Map buffer updates refresh only that child; live input records its new rendered-source identity without rebuilding the DOM.

Formatting wraps selected text runs rather than extracting mixed XML. Removing partial formatting retains the original attribute extent as `ph`, with emphasis retained on unselected runs. This preserves identifiers, product applicability and links without duplicating attributes. Editable list items and headings now retain source paths, and rich heading content stays editable through render/serialize cycles.

The writing find panel builds a read-only rendered-text index per selected Topic. It joins inline text within a block, stops at protected content/block boundaries and maps matches back to text nodes. CSS Custom Highlights do not add XML nodes; browsers without that API use the active DOM selection. Replace edits only text-node portions on a detached copy, retains surrounding elements/IDs and applies all chosen matches as one undo entry. Source search remains an explicitly labelled alternative in Source mode. Multi-Topic replacement and a full schema-aware rich-text engine remain outside this iteration.

## Input history and shared editing boundaries

`document-store.editDocument` accepts an optional grouping descriptor. Ordinary input merges only with the still-open last entry when the file content, operation key, cursor continuity and 900 ms interval agree. Composition uses a unique per-session key so intermediate text remains one action across longer candidate selection. Undo/redo, explicit commands and save requests close groups; a composition returning to its original text removes its empty entry. History remains bounded to 100 entries per document.

`public/editor/input-history.js` owns beforeinput/composition events and grouping boundaries. It captures before/after Source or Author selections through typed editor callbacks. `editor-controller.js` commits those descriptors through the existing store, restores Source selections or Author bookmarks after history travel, and exposes optional before/after selection metadata to migrated visual edits. `author-selection.js` owns source paths, block text offsets, marker/image boundaries, selection direction and scroll position. Legacy review and structural operations can still fall back to the previous best-effort caret behavior.

`note-scope.js` supplies one model/common/unresolved picker to new and existing note forms, reusing the project registry and core applicability rules. Existing unknown model names are retained as repairable chips rather than silently discarded. Edit forms freeze project identity as well as the note source. Local note list edits use an existing Topic surface in the active Map; shared references retain an explicit source-opening boundary.

Resources and notes now use the same guarded selection adapter as formatting and body replacement. Resource application runs on detached DOM, validates XML and commits once via `applyAuthorEdit`, keeping the active Map and other Topics mounted. Selected links modify text runs without deleting original inline elements/identifiers; images retain selected text and insert after it. Cancelling a picker restores its captured position only when that context is still current. Source-mode resource insertion keeps its explicit XML path. Image upload is a separate create-only IO operation and is not undone by cancelling the reference picker.


## Source commands and writing reliability

`author-commands.js` receives explicit state, DOM, XML core, selection, validation and apply dependencies. It captures the rendered source, file identity, active document and element source path. Attribute commands patch only the opening tag; table commands replace the selected table subtree; surrounding source remains byte-for-byte intact. Stale operations are refused before `applyAuthorEdit`, which remains the shared validated undo/selection boundary. No command mutates the live Author DOM before commit. `inspector.js` owns the property UI and context controls removed from the entry point. It reads actual XML attributes rather than transient HTML attributes or cell metadata.

`table-core.js` owns regular CALS table transformations without IO or application state. It keeps colspec names/positions and tgroup column counts aligned, creates fresh row/cell identities, preserves a body row and a column, and supports header conversion and positive column widths. Spans, nested tables and irregular column layouts are explicitly refused for structure changes. The Author renderer displays widths and span metadata. This remains a bounded CALS editor, not a schema-aware arbitrary table designer.

`clipboard.js` owns the paste/drop boundary. Inert HTML parsing and an element allowlist produce document content; foreign attributes, identifiers, scripts and image URLs are not copied. Basic rectangular HTML tables become CALS tables. Complex tables use a visible plain-text fallback. The selection adapter edits a detached copy, checks protected/single-block selection, validates XML and commits once through the shared history boundary. Applicability metadata propagates to new siblings when a conditioned paragraph is split. Source-mode paste remains explicit XML editing.

`document-templates.js` is a shared, IO-free template catalog. `documents.js` binds one form to create-only requests, validates relative paths and extensions, refuses stale workspace identities and retains errors for correction. Existing files are never replaced by this workflow.

`body-navigation.js` shares rendered source paths between search and footnotes. It reuses a mounted Map child, checks the expected source, highlights the target and retains one preceding writing bookmark. Content not rendered in Author can be located through the explicit Source action in search. This navigation is independent of file persistence.

The current performance check uses a synthetic 400-paragraph Topic and twelve sequential source-preserving edits. Conversion still processes a complete Topic; one redundant XML parse is now removed by passing the existing parsed source into the projection renderer. The supplied HTTP manual is covered by delivery acceptance; this synthetic timing check does not benchmark its full library. Large-corpus indexing, Map virtualization and a general incremental document model remain future work guided by measured bottlenecks.

## Remote library boundary

`lib/remote-repositories.js` owns URL/name/ref validation, staged cloning, remote branch discovery, update inspection and guarded fast-forward updates. Its live root getter follows workspace changes. The remote transport adapter is injectable for local bare-repository tests and is never selected by HTTP data. Production accepts HTTPS and SSH only. Commands use argument arrays, noninteractive credentials, explicit protocol allowlists, disabled hooks/submodule recursion and 120-second network limits. The Git runner waits for child closure and bounds stdout, with process-group termination on timeout.

Clone runs in a hidden sibling staging directory and cleans failures before publishing a new library; it never selects a workspace by itself. Update checks fetch into an isolated temporary ref without changing origin tracking refs or FETCH_HEAD, verify the captured workspace again, and report ahead/behind counts. The network request runs outside the workspace lock. Closing the check dialog aborts the HTTP request and its Git process group; temporary refs are cleaned with a separate non-aborted operation. Update requires the checked local/remote SHA pair, re-fetches, refuses dirty/divergent/ahead histories and unfinished Git operations, and uses `merge --ff-only --no-overwrite-ignore`. No reset, stash, rebase, force push or automatic commit is performed. Standard Git credentials remain outside HTTP and browser storage.

`api-router.js` places the routes behind the existing workspace identity/origin guard and server mutation lock. Clone returns a local path; the existing repository-selection route adopts it. Actual updates rotate identity before rebuilding workspace state, so old tabs cannot save against the previous checkout. A missing initial document directory yields an empty loadable workspace.

`remote-libraries.js` is a feature with declared state/API/event/status ports and injected workspace-reload/navigation callbacks. It prevents buffer loss on import/update, invalidates checks on workspace change, separates check from update, and offers an explicit Map chooser. Capability metadata disables it in the static browser-local adapter. Public hosting of the local filesystem/Git server is outside the current single-user deployment model.


## Contextual writing and note applicability

`author-context.js` owns a small selection/caret toolbar outside the editable DOM. It opens only through Alt+Z, never from pointer or selection movement. It delegates commands to `editor-tools`, which already owns validation, detached projections, history and resource dialogs. It checks source/workspace/selection freshness before restoring a selection and executing; input, IME, scrolling, mode changes and document events dismiss the UI. No second editor or command implementation is introduced.

`manual-service.listNotes` attaches deduplicated visible usages grouped by source identity in one pass, retaining inherited conditions per occurrence. Synthetic origin entries and named definitions do not count as uses; block conrefs count even without separately editable fn markers. The source-preserving publication graph remains authoritative. Counts are explicitly scoped to the current manual.

`footnotes` owns single-click detail previews, the shared source/impact view and the existing editor. `note-scope` supplies live applicability feedback from the original ancestor restrictions, current selection and project registry. Mounted public sources edit in place and restore the original call selection on apply/cancel. Other public-source navigation uses `bodyNavigation.remember` to preserve a return location. All popovers stay outside the XML projection and cannot create document/history changes.

Shortcut help is a native dialog owned by `workspace-shell`; the menu delegates to that controller rather than writing an unobtrusive status line. Dialog focus and Escape stay within the native modal boundary; application-level document shortcuts defer while a dialog is open.


## Expanded contextual commands and reusable notes

The contextual controller routes paragraph insertion/format clearing to `editor-tools`, conversions to `author-blocks`, existing link editing to `resources`, and table/unlink commands to `author-commands`. It owns visibility and keyboard positioning only. Additional actions expand within the same bounded toolbar. Table commands restore the source cell's new XML path after row/column/header movement.

Format clearing changes only b/i/codeph within the selected text. Original attributes stay on neutral ph nodes; unselected emphasis and protected inline nodes retain their formatting. Unlink patches the xref wrapper into a ph while preserving raw inner XML and non-link attributes.

`note-reuse-core` indexes eligible source definitions and builds escaped relative references without UI or IO. `note-reuse` owns the asynchronous picker and stale selection/snapshot guards. Manual capture optionally includes explicitly declared resource-only topics. Reuse validates a detached publication before one source-preserving insertion; public source buffers remain untouched. The publication engine filters each xref occurrence by its inherited model conditions as well as the target definition conditions; usage summaries retain both constraints.

Automatic note presentation captures run only when Author contains note markers; opening a manual without notes does not launch redundant background document reads. Explicit note panels and reuse pickers still capture on demand.


## Document presentation

`document-presentation.js` owns the standard note labels/tones and preformatted block vocabulary shared by Author, inspector, conversions and delivery. `document.css` owns the document typography separately from shell/panel layout. Generated Author labels use projection metadata and CSS, never editable text nodes.

Author renders codeblock, msgblock, screen, pre and lines as preformatted surfaces while retaining inline XML nodes, exact whitespace and source mappings. Delivery preserves response blocks in HTML/Markdown and emits CALS colgroups for proportional column widths. Note types and custom othertype labels flow through the existing source-preserving attribute command and undo history.


## Model discovery and release markers

`model-discovery.js` shares candidate discovery between project setup, footnote filters and delivery. It reads product tokens and explicit CALS applicability tables headed 模组系列 / 模组子型号. Table discovery uses the first column as the series name; it does not split or infer submodels or parse natural-language footnotes. Evidence records retain the source path and declaration kind.

`tbd` is a release marker, omitted from model candidates and registry validation. Rows restricted entirely to that marker remain pending rather than imported as supported models. DITAVAL and source publication behavior are unchanged. Existing registry values are projected without the marker; the stored file stays untouched until explicit Save. Discovery only fills the editable registry form, and unassigned footnotes continue to be retained with an explicit delivery warning.


## Export and recovery failures

Author projections own an explicit context per render, passed through headings, inline nodes, images and footnote markers. Delivery owns a context per export; the public standalone Markdown conversion creates a fresh one. Neither module retains a fallback context across operations. Reentrant Author projections and overlapping exports are regression-tested.

HTML and Markdown share image preparation. When an embedding loader is provided, failed, empty or invalid results stop the export with image-path issues. Calls without a loader retain the existing reference-based API behavior. The controller adds cancellation and UI state; it no longer duplicates image-failure policy. Git provenance failures remain warnings bound to the captured delivery record.

Release history read/format errors propagate so the UI can distinguish unavailable history from an empty list; appending never overwrites corrupted history. Draft listing returns recoverable entries plus warnings, preserves damaged entries, and propagates storage-access failures. Messages and diagnostics do not include document content.


## Maintenance checks and model-settings lifecycle

`npm run lint` checks first-party JavaScript in the browser, backend, scripts and tests. The pinned ESLint configuration separates Node code from browser/evaluated-browser contexts, excludes vendored source and manual inputs, and requires zero warnings. Intentional control-character filters carry local explanatory exceptions. `.editorconfig` applies text conventions to code/configuration/documentation, leaving DITA encoding untouched. These checks complement runtime contracts and regression tests; they do not add a build step or whole-project type checking.

The project-model controller clears configuration and comparison bases on `workspace:willChange`. Settings open immediately in a loading state so reads can be cancelled; request/view generations prevent late responses from reopening or repopulating a closed dialog. A failed read disables mutation until reopening succeeds. While a save is pending, inputs/discovery/close are locked and repeated submits are ignored; failed writes retain the form. Export continues to use captured configuration and existing stale/conflict checks.


## Appearance preferences

`public/appearance/theme-preference.js` owns validated browser-local preference values and the live system-color-scheme subscription. `public/appearance/theme-init.js` applies the resolved root attribute synchronously in the head, before styles/first paint, preventing a saved dark choice from starting with the light palette. Storage denial falls back to a usable in-memory preference; no workspace identity, document or delivery settings enter this service.

`appearance-controller.js` receives only the theme service and the existing Author selection service. It builds native radio-card choices, exposes a dialog to the rail/View menu, and restores a still-current Author caret on close through the existing guarded selection boundary. It never edits buffers or remounts Author surfaces. The system choice is a full-width automatic-mode row below the four visual presets; its value remains distinct from the resolved root theme.

`tokens.css` holds semantic shell, document, selection and status colors and preset overrides. Existing shell/panel/document styles consume these tokens; rich source semantics and warning/success distinctions remain explicit. Preset miniatures in `appearance.css` use private fixed swatch variables so choices remain recognizable inside any active theme. Export rendering owns its separate CSS and does not receive the appearance preference. Browser regression compares complete HTML bytes across light/dark, preserves unsaved XML/history/selection, checks representative text-color contrast, and covers persistence, live OS changes, unavailable storage and narrow keyboard/scroll operation.


Appearance detail checks resolve the real inherited/translucent background of representative controls, chapter labels, summaries and placeholder text. Muted colors are selected against tinted surfaces as well as paper. Shared hover-border and scrollbar-thumb tokens keep controls and long writing/panel regions coherent across presets; component focus rules use the semantic focus ring instead of low-contrast divider colors. Disabled primary actions retain their non-hover palette. The appearance dialog's current-style badge derives the resolved style from the existing preference service, including live system changes; no additional preference state is introduced.


## AI authoring adapter

`ai-scan-core` extracts source fragments and command context. `ai-scan-plan` splits large commands across bounded comparison batches with at least two distinct chapters in each batch. `ai-scan-evidence` checks literal quotes, command identity and applicable models on the server and during browser recovery. A Map reference can provide several alternative scopes. Within each branch, explicit product and confirmed note conditions narrow the model set. Unknown model families are left for review. `ai-scan-view` builds the evidence cards. `ai-proposal-view` projects both sides of the same inline diff. The controller retains responsibility for selection, approvals, undo and applying edits.

`ai-proposal-view` owns checkbox state, row controls and the return position when previewing a source. Each render invalidates the previous rows and their pending navigation callbacks. `ai-authoring` validates the captured document before navigation and applies checked changes through the document store.

`ai-context` locates local candidates or maps a unique Author selection to source. `ai-edit-core` owns bounded source text fragments and validates exact original text, fragment IDs, duplicate edits, pending questions and XML validity. It preserves all markup and bytes outside edited text ranges. `ai-technical-review` checks edited fragments against adjacent text within the same condition and block. This additional context stays local and does not expand the editable selection. `ai-authoring` owns its dialog, async lifecycle and review state, using declared composition ports and the existing document proposal/history commands. `app.js` only passes the new capability to the menu.

`ai-provider` implements compatible Chat Completions using the local service connection configuration and the versioned `ai-writing-rules` document on every request. It has no workspace IO and exposes only nonsecret configuration. `ai-routes` sits behind the usual Host/Origin/token guard; it does not hold the workspace lock over upstream latency and verifies the token after completion. Both browser and server validate model results. Provider implementation and boundary fixtures participate in strict type checks.

The feature is opt-in through a separate settings dialog or startup environment defaults; demo mode cannot use inherited model keys. Generation uses only selected text/conditions and the user instruction/model field. Search is local and bounded; a manual snapshot can contain dependency definitions, whose shared impact still needs human review. This is a text revision workflow, not an autonomous repository agent or a technical-fact/DITA-schema validator. See [setup and limits](ai-editing.md). Offline customer delivery is implemented separately; see [knowledge delivery](knowledge-base.md). Customer AI question answering remains future work.


### Conversational revision and persistent connection

`ai-conversation` owns immutable user requirements and the latest cumulative proposal against one captured source. The checked boundary bounds rounds/input and validates earlier patches before they can enter model context. After applying, the controller rebases to the resulting source and clears applied patch operations while retaining user requirements and pending questions. Failures/cancellation leave the previous valid proposal available; a file/workspace/base change invalidates it. Context belongs to a scoped local task, never to a global workspace singleton or provider-side chat.

`ai-task-store` is a separate injected-storage adapter. It whitelists versioned task data keyed by repository root, branch and opened document/Map: source target, validated active conversation, visible transcript summaries, unsent input and pending-proposal flag. Restoring rebuilds editable fragments and validates earlier edits through the same edit/conversation boundaries. It never serializes connection credentials, DOM, request controllers or document write operations. The controller recaptures source and, for manual searches, compares a fingerprint of the entire referenced snapshot and configuration. Changed or unavailable evidence keeps the prior task visible but read-only. Scan tasks require fresh scan evidence after reload. No recovery sends model requests, reapplies edits, saves files or restarts an interrupted generation.

Checkpointing runs on input, task completion, dialog/workspace changes and page lifecycle events. Quota/denied storage falls back to current-page memory with a visible warning. Invalid persisted records remain on disk rather than being silently overwritten; the explicit New Task action can clear them. AI task recovery and document draft recovery remain independent.

The UI separates a conversation composer, cumulative review and a single explicit apply action. Clearly supported edits can accompany pending questions. Unsupported structural operations have a direct limitation field instead of an endless clarification loop. `ai-writing-policy` reads the repository-owned rules at service startup, independent of the JSON protocol and the workspace operation playbook.

`ai-config-store` persists only the connection fields in the OS user's configuration directory, using a same-directory temporary file, sync and rename with restricted POSIX permissions. Saved settings override environment defaults; demo mode does not read credentials. Configuration responses omit secrets. A failed save retains the previous runtime connection. The configuration adapter is separate from document/workspace IO and can be injected in tests.


### Chat-first document context

Opening the assistant exposes one composer and the current context. A selected range is reused; otherwise `documentTarget` gathers bounded editable text from the current Topic with per-fragment inherited conditions. Large Topics rank relevant blocks and explicitly mark partial context. Ambiguous Map matches require one inline chapter choice, rather than an upfront scope form. The server rebuilds the same scope, so fragment IDs and source guards remain deterministic across turns.

Plans and cumulative edits share the conversation. Explicit execution of a plan can generate/apply guarded text edits; newly generated technical-value/command/model/unit/constraint changes instead show concrete differences for review. Technical change flags and exact source lines aid review; they are not domain-fact or full cross-reference consistency validation.

### Repeatable AI acceptance

`scripts/check-ai.js` is a separate maintenance command backed by `scripts/ai-acceptance.js` and a versioned real-HTTP fixture corpus. It reuses the actual provider/settings, edit, scan and conversation boundaries without entering frontend assembly or gaining document-write capabilities. Default execution only prepares source ranges and explicit expected edits; `--live` must find a configured compatible provider before making sequential requests. Reports distinguish preflight, attempted model calls, automatic checks and required human review. Source paths are contained within the selected library, conflict variants exist only in memory, and two consecutive provider failures stop further calls without hiding semantic failures. See [acceptance workflow](ai-acceptance.md).

### Versioned PDF layout refinements

`manual-v2` adds explicit artwork/text watermark sources, aspect-preserving logo placement and whole-sheet image mode, independent cover ink, page-edge-aware watermark positioning, and header/footer spacing. The original `manual-v1` template identities and renderer output are retained in `template-pdf-v1` with pinned digest regressions. Import preserves a legacy package; upgrading is an explicit editor action that creates a new version. Current built-ins are version 1.1.0; the two 1.0.0 versions stay available for old bindings.

PDF geometry regression tests rasterize actual A4 and Letter output using Poppler and measure a distinctive fixture image's bounds/ratio/center plus footer text bounds. CI installs Poppler; development machines without it skip only this geometry subtest. Production export does not depend on Poppler.

## Offline knowledge delivery

`knowledge.js` owns sealed page-local captures and source recipes, with explicit invalidation when publication fields or metadata change. `knowledge-plans-ui.js` handles saved-plan selection/import/export, and `knowledge-metadata-ui.js` handles chapter aliases/definition review. A completed capture is independent of later workspace switches; pending capture operations are cancelled on workspace replacement. The current-workspace quick-add batch remains all-or-nothing. Cross-repository checks invalidate targeted old captures, stage each result privately, verify again at the end, then seal passing items together; failed/cancelled entries remain pending and block delivery. Retry targets only unfinished entries. Preview/download share a compiled package until the collection or publication fields change.

`knowledge-capture.js` uses the existing manual snapshot, project validation, note rules, explicit prefix policy and HTML renderer. It rejects unsaved buffers, rechecks XML disk sources and note rules, embeds images, and records exact source/output hashes. Explicit other-model body conditions remaining after DITAVAL cause rejection. Unlabelled prose is retained under the existing delivery policy; the tool cannot infer its technical applicability.

`knowledge-document.js` reads only published HTML, namespaces DOM anchors, associates each Topic with its used footnotes and extracts text/toc metadata. `knowledge-retrieval.js` adapts the user-provided SDK starter search core (1.1.0), with attribution. The pure `knowledge-baud.js` factory handles framing, numeric units, ranges and denials. `knowledge-evidence.js` classifies questions and binds evidence to each subject and passage. The browser worker, Python runtime and portable CLI include both factories. Offline HTML embeds the same factory source. The typed `knowledge-search.js` bridge provides the shared authoring/offline runtime, validates compiled-index fingerprints through the core, and preserves exact command/parameter/numeric matching, Chinese tokenization, aliases, prefix completion and definition priority. Scope/mode/module filtering applies before ranking limits and to suggestions; the reader uses the same records as package compilation.

`knowledge-package.js` validates the single-model collection and assembles the portal, original per-manual HTML and provenance manifest. `knowledge-zip.js` writes standard CRC32/UTF-8 ZIP entries, using the pinned fflate build for DEFLATE and storing entries directly when compression would increase their size. Preflight uses the uncompressed archive size to bound work before inference. `knowledge-reader.js` embeds content/index/runtime in one HTML file, performs no network reads, and owns the standalone responsive navigation/search/highlight/copy UI. Search, packaging and archive boundaries participate in strict type checking and enforce lower-layer dependencies through lint.

`knowledge-plan.js` validates schema-1 source recipes, paths and chapter overrides independently of DOM/IO. The UI supplies storage; a separate key per saved plan prevents unrelated plan overwrites, and an expected serialized value detects stale same-plan saves (localStorage is not a transactional concurrency service). Only recipes are persisted, never raw HTML, model keys or XML buffers. Restored/imported recipes are pending until recaptured; import never initiates arbitrary-directory IO. Explicit re-association uses the already active workspace. Repository/branch-local UI preferences prevent profile leakage, and all async filter callbacks check generation, workspace token and open-dialog identity.

`knowledge-metadata.js` applies only overrides matching the filtered chapter fingerprint and existing symbols. Changed/removed chapters or invalid definitions block publication until reviewed or cleared. Aliases and definition markers remain sidecar publication settings. The original DITA is unchanged. Search, recipe, package and ZIP implementations have strict type-checked boundaries.

Workspace switches preserve sealed captures; refresh clears captures but can restore saved recipes. Automatic remote pulls, incremental generation and customer AI answers remain separate extensions.


### Isolated multi-repository sources

`knowledge-sources.js` configures registered repository roots, manual entry points and optional Git revisions in the existing plan. `knowledge-batch.js` requests an isolated snapshot, rehydrates it through the strictly checked `knowledge-source-data.js` boundary, and passes the original snapshot/domain/HTML capture pipeline explicit ports. It never replaces the application workspace or document state. Relevant open working-copy buffers must match the saved source; unrelated drafts are retained. Git-version mode deliberately ignores uncommitted working content.

`lib/knowledge-vector-routes.js` validates vector inputs before starting an NDJSON response. It checks chapter structure, duplicate manual IDs and the archive budget before creating an index builder. The shared request limit and cancellation signal still apply during streaming.

`lib/knowledge-routes.js` owns catalog/capture/verify, behind the common Host/Origin/workspace-token guard. It uses the existing manual service and domain rules with a source-specific reader rather than changing DOCS_ROOT. `lib/knowledge-repository.js` restricts real roots to the active root or allowed Git repositories, requires the actual Git top level, bounds traversal/bytes/file counts, skips symlinks and unregistered nested repositories, and reads committed files by blob OID from a pinned tree. Exact dependencies in initialized direct submodules use a local module reader, with the parent gitlink pin for revision captures and saved files for working-tree captures. Git reads disable replacement objects and optional locks; no checkout/fetch/pull/stash/write occurs. `lib/map-reader.js` extracts the shared Map tree/title logic so the regular server and isolated reader use the same structural projection.

The snapshot includes only required XML/profile/conref dependencies, project/rule metadata and images in the prepared publication. Raw byte digests, including sidecar absence, support final verification; source/branch/ref changes fail the item. A bounded second source check after all render operations prevents an early item's later disk/ref change from being silently accepted. The client schedules up to two captures at a time, waits for the entire capture phase, then verifies the receipts with the same limit. When cancelled tasks still occupy server slots, read-only capture and verification requests retry HTTP 429 up to three times with delays of 80, 160 and 320 ms. Cancellation or workspace changes prevent another attempt. Progress updates affect one card at a time. Only the current task can commit results, in plan order. The server holds at most two active source operations and stores no long-lived source sessions. These independent read operations bypass the active-workspace IO lock while retaining the common API guard; ordinary editing/save/switch locking is unchanged.

Knowledge publication supplies an explicit Topic predicate to the shared capture service before dependency IO. It currently omits only the canonical Chinese/English shared service-and-support Topics. Normal manual capture uses its default scope. The same predicate ignores obsolete overrides for the omitted Topics while retaining unrelated stale-metadata checks.

`public/workspace/git-commit.js` presents the selected saved document versions. The server validates the workspace token, branch, baseline and Git's actual commit index before writing a commit. Remote push reuses the remote-update check and sends the verified local commit to its configured upstream.

The browser knowledge reader can load from a static export or from `lib/knowledge-reader-server.js`. The loopback reader uses the existing Node semantic index and model. Both modes share browser navigation and lexical search. `knowledge-highlights` supplies the same identifier boundaries for result excerpts and source navigation. It is included in the static HTML and loaded before the reader by the Worker, browser, Python and portable Node bundles.
