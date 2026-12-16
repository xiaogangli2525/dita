# Publication compatibility verification

Current acceptance includes the supplied Chinese HTTP/HTTPS manual under `examples/http_httpsusermanual`, including its reachable shared content, images and selected DITAVAL. The real-manual regression checks model-specific HTML notes and original-byte preservation; synthetic workflows cover all four delivery formats, failures and edge cases. See `verification.md` for the current test baseline and recorded full-corpus checks. Product-specification truth and equivalence to an approved released manual require domain review.

The original fixture workflow below was introduced after PR #4 (`ba21c6386fe87874d7e3fc50dc06ed79adc257f7`). Its fictional MQTT fixture remains under `tests/fixtures/manual` for deterministic regressions; it is not the default demo.

## Verified workflow

The fixture contains an independent function Map, two Topics, a resource-only reuse Topic, a local SVG, a DTD declaration, a GBK-declared Chinese Topic, a CALS table, a simple table, a list and a command example. Source fixtures are stored as UTF-8 in Git; the browser test encodes the GBK Topic to actual GBK bytes before starting the server.

- Edit the GBK Topic, save through HTTP and verify Chinese text, the encoding declaration and the saved change using GBK decoding.
- Edit the reusable resource without saving, then export the function Map. Output uses the edited resource buffer while its disk source remains unchanged.
- Preview M100/M200/M300 in Chromium; verify included/excluded notes, unchanged body, rendered images, working target anchors and table structure.
- Download both HTML and Markdown for each model (six actual browser downloads); verify filenames, model scope, embedded images, shared note content and absence of unused resource content.
- Keep existing editing, undo/review, export-snapshot and responsive regressions.

The initial fixture milestone passed 105 unit/HTTP tests and 12 Chromium checks; these are historical counts. For the current baseline, see `verification.md`. Run `npm test` and `npm run test:browser`. `DITA_CHROMIUM_EXECUTABLE` can select an installed Chromium binary.

## Supported publication behavior

| Case | Behavior |
| --- | --- |
| `fn product` and Topic ancestor `product` | The selected model must match each group on the note and its ancestors. Within a group a value can match on its own. |
| Map or Bookmap `product` | Filter each reference and its ancestry before deduplicating. A Topic with multiple references publishes once, at its first surviving position. Explicit local reuse still resolves through the referenced source. |
| Notes without any product condition | Retained by default; reviewed sidecar rules or explicitly enabled source-format prefix projection can filter their content for a selected model |
| Local `fn`/paragraph/other same-element `conref` | Resolve in publication copies; preserve the including element's attributes and ID; omit the referenced root ID when not locally supplied |
| Chained `conref` and images | Resolve relative to each source file and rebase image URIs into the including Topic |
| `xref type="fn"` across local files | Load dependencies even outside the Map; one definition/number for repeated calls across chapters |
| Map `processing-role="resource-only"` | Cascade the role; omit resource chapters; explicit normal descendants can publish |
| Local Topic/element links | Rewrite HTML and Markdown to explicit anchors; reject missing/out-of-Map targets |
| CALS/simple tables, list/table footnotes | Preserve content and publication context; HTML retains valid CALS row/column spans |
| Invalid or unsafe input | Report the file/reason and stop; no partial download |
| Explicit workspace DITAVAL | Filter Map branches and Topic/inline/image/note elements with `prop` include/exclude/passthrough rules. Repeated group names combine, bare values belong to the group named after the attribute, and empty groups have no effect. The delivery record includes the captured profile path and hash. |

Dependency loading is bounded to 128 files and 8M UTF-16 code units. Expansion is bounded to 24 references in a chain, 1,024 substitutions per publication preparation and 4M UTF-16 code units per expanded document. Paths must remain inside the selected workspace, with the HTTP server still enforcing real-path containment.

## Explicit remaining boundaries

This remains a lightweight publisher, not DITA-OT or a DTD/schema-validating processor. Common direct local reuse is supported; complete DITA processing is not claimed.

- Key-based reuse (`keyref`/`conkeyref`), push/range conrefs (`conaction`/`conrefend`), `xml:base`, child Maps/key scopes and Map Topic fragments are rejected.
- An explicitly selected DITAVAL supports `audience`, `platform`, `product`, `props`, `otherprops`, `deliveryTarget`, defaults and groups. Use it for Topic body filtering and Map `props`/`otherprops`. A DITAVAL exclusion of the selected model applies to a reference or note even when another value in its product group survives. Unknown/unconfigured DITAVAL values default to inclusion. Flagging (`flag`, `revprop`), custom profiling specializations and branch `ditavalref` are rejected. Select the intended workspace profile in the delivery dialog.
- Reused content with fragment-only xrefs needing ID relocation, duplicate IDs introduced by reuse, nested footnotes and footnote references inside other footnotes are rejected. DITA specialization generalization and external entity expansion are not implemented.
- Ordinary local links must point into the published Topics; a link whose target anchor cannot be emitted by the chosen format stops export. Other attachments are not packaged. HTML has valid explicit anchors; Markdown uses raw HTML anchors, so consumers must use a renderer that permits them.
- Markdown uses pipe tables for simple grids. Tables with merged cells use embedded HTML with native spans. Such manuals use linked HTML endnotes throughout. Use a reader that supports embedded HTML. Invalid spans still stop publication. Images remain embedded in both formats. Nested list notes are rendered once and share the same numbering context.

The supplied HTTP manual has undergone software acceptance. Before broader rollout, compare each new functional manual with its approved release and inspect model applicability. Product truth, full schema conformance and unseen company-specific structures still require separate verification.

Additional shared content in the supplied library exercises these boundaries outside the HTTP Map. In `common_parameters/parameter_test.dita`, the inline `ph` references in the basic section point to `li` targets in `product_parameters.dita`. The configuration section also references IDs that are missing from `product_configurations.dita`. The publisher reports the incompatible element types or the exact missing target, as appropriate. `g_product_description.dita` uses `keyref="product"` and requires key expansion before publication. The library files are used as supplied by the regression.

Reference specifications consulted: [OASIS DITA conref](https://docs.oasis-open.org/dita/dita/v1.3/os/part2-tech-content/langRef/attributes/theconrefattribute.html), [conditional processing](https://docs.oasis-open.org/dita/dita/v1.3/os/part2-tech-content/archSpec/base/condproc.html) and [Map cascading](https://docs.oasis-open.org/dita/dita/v1.3/cs01/part1-base/archSpec/base/cascading-in-a-ditamap.html). The supported subset above defines this implementation's behavior.

## Workspace integration

The note panel, manual save scope and delivery now consume `manual-service.js` snapshots. Source origins survive reuse expansion, so the panel can open shared note definitions for editing. Topic ancestor product matching is shared with publication. Explicit confirmed-common metadata is separate from unresolved applicability. See `architecture.md` for recovery, registry, search and delivery-record boundaries and the expanded regression workflow.
