# GitBucket INTERLIS UML Viewer

Open an `.ili` file in GitBucket 4.48.0 on Java 25. The first visit opens the UML diagram. The viewer remembers explicit tab choices per local account. The viewer and admin page use the first supported language in the browser preferences and default to English. Supported UI and documentation languages are German, English, French and Italian. The compiler currently supplies German and English diagnostics, with English used for French and Italian. Identifiers and model comments stay as authored.

## Using the viewer

* When the viewer is 940 px wide or narrower, open **View** for diagram attributes, types and imports. **More actions** contains Copy link, Export and Full screen in both the diagram and catalogue. Use Tab to move between controls. Escape closes the open panel and returns focus to its button. Changing the width preserves the controls and their values.
* Each catalogue entry starts with its available source and diagram actions. Primer shows the translated element kind next to the name. The tree retains its single-letter markers. Each table keeps its columns while they fit and stacks values with translated captions when space runs out. The export still uses its own layout.

* In UML Diagram and Object Catalogue, open the model tree to see the element type in a circle. Hover over the letter for its full name. Search by name or full path. Each match shows its parent path below the name. Use × to clear the search and keep the selection.
* Select a model or topic in the searchable tree. Select a class on the canvas or in the tree for its documentation, constraints, relationships and source. The details panel lists the superclass, subclasses and associations separately. Follow a target to inspect it, use Source or Object Catalogue for the selected element, or close the panel with the circled ×. Narrow views stack the panels automatically.
* Object Catalogue shows all models declared in the open file in declaration order. Imported models appear as references. The tree follows the current section and its search filters only the tree. Select an entry or an internal reference to jump to it. Each section links to its own source and diagram target where available. Attribute tables group inherited members by origin. Associations list their roles and target classes.
* Show own, all or no attributes. Toggle types and imports. Expand a compact cross-topic reference from its details. The compiler chooses compact binary associations when lossless. Its other associations retain a node.
* The UML layout is read-only. Drag anywhere on the canvas, including a class, topic or relationship, to pan the whole view. Click without dragging to inspect an element. Nodes, frames and line bends cannot be moved individually.
* Zoom with the mouse wheel or the minus and plus buttons. The percentage button returns to 100% around the viewport centre. Fit or Home brings the whole diagram back into view. Full screen opens the tree. Escape exits full screen. Copy link targets the resolved commit and carries the semantic selection and filters. Browser clipboard access requires a secure context or localhost.
* Source uses the locally bundled Prism.js tokenizer and the [adapted Thoth Biblios grammar](viewer/src/interlis.ts) from commit 8412becc. It highlights even incomplete models without compiling them. The viewer keeps the stronger syntax colours and bold keywords. Line numbers remain clickable without underlines.
* Click a source line number to select it. Shift-click a second number to extend the selection in either direction. Copy link targets the displayed commit and file, including the range or `#source` for the entire file. A compiler error jump highlights the line with its diagnostic. Opening a line link directly loads the source without compiling it.
* Links to `#source`, `#L8-L10`, `#diagram` or `#catalog` override the `ili` query parameter and the saved tab, in that order of precedence. Git-backed declarations link to the same revision. External and unresolved symbols without a local declaration have no source jump.
* SVG and PNG exports open in **Graphic only** mode with transparency and no legend. **Standalone diagram** adds a model/topic heading, versions, a file and revision footer, a white background and a legend. Transparency and the legend can be changed independently. The legend only lists the relationship symbols and multiplicities used in the export.
* SVG and PNG retain the filtered diagram or clip it to the current viewport. A clipped SVG can still contain off-screen elements. PNG supports 1×, 2× and 4× within the 8192-pixel side and 32-megapixel limits.
* PlantUML exports the filtered model with a package for each visible model and nested packages for its topics. PlantUML controls the layout and styling. The dialog only offers format and filename. Incomplete models retain a warning.
* Both UML presentations include the full Git revision, snapshot, file paths and compiler revisions as JSON in SVG metadata or a PNG iTXt chunk named INTERLIS. These details travel with the exported file.
* The Object Catalogue exports all models declared in the open file in source order. Imported types remain references. HTML embeds the searchable tree, scripts, styles and fonts for offline use. Markdown includes a model and topic index. DOCX uses A4 landscape pages, editable tables and an updatable Word contents field (select it and press F9 to refresh). All three include the Git revision, compiler snapshot and source revisions. The optional “Include GitBucket links” checkbox adds absolute source and diagram permalinks pinned to that revision. Leave it unchecked to omit repository links. Technical metadata including source paths is still included.
* Partial analysis keeps recoverable nodes, unresolved references and diagnostics visible. The full catalogue requires successful compilation. Without usable symbols, open the diagnostics or source. No model edits or XTF validation occur.

## Build and verification

Use Bash, JDK 25, Node 22 or 24, npm, curl and shasum. On a clean checkout run

```sh
./build.sh
(cd viewer && npx playwright install chromium)
tests/verify.sh
```

The output is `build/gitbucket-interlis-plugin.jar`. The script uses the Scala 2.13.18 compiler directly against the pinned GitBucket WAR. The host provides Scala, JGit, Jackson and the servlet API. GitBucket needs no Node process. The five guru.interlis 0.2.0 snapshots are timestamped 20261225.201631 and verified against [sdk.sha256](sdk.sha256). Archive these artefacts for long-term builds in case snapshots expire. Set `INTERLIS_LIB` to the absolute lib directory of a compatible local compiler CLI installDist to override the pinned SDK. Its actual digests are recorded in the JAR. Run `npm ci` in viewer after changing the lockfile.

[CI](.github/workflows/build.yml) builds and tests the packaged Java services and the isolated component using Chromium with real compiler output. [Integration.java](tests/Integration.java) covers different revisions, concurrent requests, cache invalidation, a broken unrelated source, local precedence, a synthetic repository index and remote model, missing imports, malformed lock, PlantUML filters and catalogue renderers.

### Local GitBucket preview

Use the seeded synthetic development instances from the sibling gitbucket-infra checkout. These commands install into running local containers and create a public synthetic repository if absent. The browser tests use the local demonstration accounts and save the existing settings unchanged. Never run them against a production instance.

```sh
# Back up existing installations first, see Operation below.
./install-local.sh gitbucket-dev-gitbucket-1
tests/seed-local.sh
# Wait for PluginWatchThread to finish reloading on 8080.
(cd viewer && GITBUCKET_URL=http://localhost:8080 node test.cjs)
```

Use `tests/verify.sh gitbucket` only if both local demo instances already have the viewer and fixtures. It rebuilds the JAR and tests 8081 then 8080. Preserve the Original installation. Use the [lab](http://localhost:8080/__theme/lab.html#baum) on 8080 for Original with the current JAR. Check the [setup, backup and validation guide](../gitbucket-modern-theme-plugin/docs/PRIMER.md) before replacing an existing version.

Open [Modern Theme](http://localhost:8080/mira/interlis-viewer-demo/blob/main/Baum.ili) or [original GitBucket](http://localhost:8081/mira/interlis-viewer-demo/blob/main/Baum.ili). The existing civic-data parcel fixture exercises compiler errors. Browser tests include native raw, blame and history URLs, source ranges, class selection, browser language detection, sharing, export files, admin access, form validation, focus and overflow at widths 1440, 1024, 992, 991, 768, 390 and 320. Screenshots in build are suffixed by port.

## Operation

Back up the existing plugin JAR and `$GITBUCKET_HOME/interlis-settings.json` if present. Install the JAR in `$GITBUCKET_HOME/plugins/` and check GitBucket's plugin list and logs. To roll back, stop GitBucket, restore the old JAR and matching configuration or remove this JAR on first install, then restart. No database migration is needed.

Under **System administration → INTERLIS**, set one trusted HTTPS repository directory per line, in search order. The initial list is empty. Each root must expose `ilimodels.xml`. Allow only trusted model services at the network boundary. The loader disallows redirects, query strings and percent-encoded paths. Models and indices must be UTF-8. Regular Git files in the same commit take priority. An optional sibling `Baum.ili.lock.xml` contains the compiler's version 2 ResolutionLock XML. Lock identities must match source IDs, including the viewer's memory:/ identifiers for Git files. Without pins, a historical commit can resolve different external content after cache expiry.

| Setting | Default | Allowed |
| --- | --- | --- |
| Parallel analyses | half available CPUs, clamped to 1–4 | 1–16 |
| Cache generation | 300 seconds | 1–86400 seconds |
| Git model budget per analysis | 16 MiB | 1–128 MiB |
| Analysis timeout | 30 seconds | 1–120 seconds |

The engine reads at most 2000 selected regular files including all .ili blobs in the commit and the selected lock. Individual files are limited to 8 MiB. Remote downloads have a 32 MiB aggregate budget per analysis. The queue holds 16 jobs. Equal requests share one job. Eight analysis results are retained in memory, with failed analyses retried after at most 15 seconds. A separate bounded verified content store expires with the cache generation. Saving configuration invalidates both. Client-side filtering avoids per-filter compilation. The timeout uses cooperative cancellation. Calibrate concurrency and heap against representative repositories before deploying under load.

## Architecture and reuse

* [plugin](plugin/src/main/scala/Plugin.scala) registers the renderer, assets, repository-authorized routes and admin menu. Follow-up calls use an immutable SHA, file path and language. The API under `/{owner}/{repository}/interlis/` accepts diagram, source, catalog, html, md, docx and puml. PlantUML filters travel as POST form data. Full screen uses the blob URL with `?ili=diagram&full=1`. Query parameters never supply repository base URLs.
* [Models](plugin/src/main/java/ili/Models.java) uses CompilerEngines, a fresh workspace, RepositoryClosureService and the same projection contract as the language server. Checked schemas and editor analyses have distinct paths. VS Code and the XTF validator remain independent clients.
* [viewer](viewer/src/viewer.ts) is a Light DOM custom element. Serve viewer.js and viewer.css from viewer/build, set a [ViewerHost](viewer/src/host.ts) provider before appending the element and serve worker.js from the same origin. Set data-path, data-rev and optionally data-language. The provider supplies responses for the formats above, the worker URL and permalink generation. The element emits selection-change, view-state-change and cancelable open-source events. See [standalone.cjs](viewer/standalone.cjs) for an embedding without GitBucket.
* The renderer is adapted from interlis-vscode at ff72bd52da298596525c2c21ad3c9425536624f8. Its TypeScript contract and schemas come from the packaged projection JAR. Sprotty renders SVG and ELK runs in a local worker. The presentation limit per filtered diagram is 500 nodes, 500 containers, 1000 edges and 10000 members. Use narrower topic selections for large models.
* The Neutral reference is gitbucket-modern-theme-plugin 5e09280, design system 1.0, S01–S14 and the GitBucket plugin contract. Bootstrap controls inherit local theme tokens. The SVG and isolated host need scoped fallback styles. The diagram uses an inset keyboard outline so a scrolling canvas cannot clip it. Test by tabbing into the canvas in both themes.
* Neutral and the standalone fallback use stronger colours to distinguish INTERLIS keywords (`#005cb8`), types (`#007342`) and literals (`#a34200`). Keywords use `--gbm-weight-strong` (700). The code block uses a white background and shares the tab bar’s bottom border. Comments follow the theme. Check `MANDATORY TEXT*80` in the Source tab in both themes to compare all three colours.

### Optional Primer integration

Use the [host contract](../gitbucket-modern-theme-plugin/docs/PRIMER.md) in Light, Dark and System. Only the theme maps Primer to `--gbm-*` on `interlis-viewer` and `interlis-admin`. Keep standalone defaults in viewer.css. Source uses the host paper, keyword, type and string colours. Primer distinguishes class headers from attributes, tones down type annotations and highlights selected headers. Model frames are solid and topic frames are dashed. The viewer places labels around routed lines, markers, classes and earlier labels. A halo keeps text readable when space runs out. The transparent 14 px stroke for pointer input stays the same width when zooming. SVG and PNG downloads use the print palette without interactive headers, selection or hit areas. The viewer preserves pan and zoom when host padding changes. Resizing the GitBucket content pane or the standalone host refits the diagram. No theme selection is stored by the plugin.

The project and upstream compiler licences are in LICENSE and LICENSE-compiler. The renderer notice is in viewer/LICENSE-renderer. The build also bundles browser dependency notices under ili/assets. Live third-party repository operation, a matching production lockfile and production-scale load remain deployment checks.
