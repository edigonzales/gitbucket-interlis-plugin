import { highlightLines } from "./highlight";
import { gitBucket, type ViewerHost } from "./host";
import {
  DiagramCanvas,
  defaultInteractiveSettings,
} from "./diagram/interactive";
import type {
  DiagramDocumentDto as Diagram,
  DiagramNodeDto as Node,
  SourceRangeDto as Range,
} from "./diagram/types";
import type { AttributeMode } from "./diagram/settings";
import { translate, langs, treeKind } from "./lang";
import {
  escapeHtml as esc,
  btn,
  language,
  remember,
  Settings,
} from "./ui";
import { exportDialog } from "./download";

import { fitCatalogue, renderCatalogue, type Section } from "./catalog";

type Analysis = {
  document: Diagram | null;
  status: string;
  paths: Record<string, string>;
  versions?: Record<string, { version: string; interlis: string }>;
  issue: string;
  diagnostics: (Range & { message: string; level: string })[];
};
type Tab = "source" | "diagram" | "catalog";

function tabFromHash(): Tab | undefined {
  const hash = location.hash.slice(1);
  if (/^L\d+(?:-L\d+)?$/.test(hash)) return "source";
  if (hash === "source" || hash === "diagram" || hash === "catalog") return hash;
}
let instance = 0;
class InterlisViewer extends HTMLElement {
  private canvas?: DiagramCanvas;
  private expectedKind = "";
  private key = "";
  private locale = "en";
  private tab: Tab = "diagram";
  private attrs: AttributeMode = "OWN";
  private scope = "";
  private selected = "";
  private expanded = new Set<string>();
  private compact = new Set<string>();
  private analysis?: Analysis;
  private sections: Section[] = [];
  private currentEntry = "";
  private entries = new Map<string, HTMLElement>();
  private treeItems = new Map<string, HTMLElement>();
  private sources = new Map<string, string>();
  private epoch = 0;
  private treeOpen = false;
  private resize?: ResizeObserver;
  private isFull = false;
  private visible: Node[] = [];
  private path = "";
  private revision = "";
  private types = true;
  private imports = false;
  private events = new AbortController();
  private q<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.querySelector<T>(selector)!;
  }
  private get doc() {
    return this.analysis?.document;
  }
  private get t() {
    return translate(this.locale);
  }
  private emit(name: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  }
  private report(error: unknown) {
    console.warn("INTERLIS", error);
    if (!this.isConnected) return;
    const box = this.q(".ili-error");
    box.hidden = false;
    box.textContent =
      error instanceof Error && error.message === "503"
        ? this.t("busy")
        : this.t("fail");
    box.insertAdjacentHTML("beforeend", " " + btn("retry", this.t("retry")));
  }
  private run(task: Promise<unknown>) {
    task.catch((err) => this.report(err));
  }
  provider?: ViewerHost;
  private async load(
    format: string,
    path = this.path,
    filters?: URLSearchParams,
  ) {
    const r = await this.provider!.load(
      format,
      path,
      this.revision,
      this.locale,
      this.events.signal,
      filters,
    );
    if (!r.ok) throw Error(String(r.status));
    return r;
  }
  connectedCallback() {
    if (this.events.signal.aborted) this.events = new AbortController();
    this.provider ??= gitBucket(this.dataset);
    this.path = this.dataset.path || "";
    this.revision = this.dataset.rev || "";
    this.key = "ili-tab:" + this.dataset.user;
    this.locale = langs.includes(this.dataset.language || "")
      ? this.dataset.language!
      : language();
    const fallback = this.querySelector("pre");
    if (fallback && !this.sources.has(this.path))
      this.sources.set(this.path, fallback.textContent || "");
    const p = new URLSearchParams(location.search);
    const active = tabFromHash() || p.get("ili") || remember(this.key);
    this.tab = active === "source" || active === "catalog" ? active : "diagram";
    this.expectedKind = p.get("kind") || "";
    this.attrs =
      p.get("attrs") === "NONE"
        ? "NONE"
        : p.get("attrs") === "OWN_AND_INHERITED"
          ? "OWN_AND_INHERITED"
          : "OWN";
    this.scope = p.get("scope") || "";
    this.selected = p.get("element") || "";
    this.types = p.get("types") !== "0";
    this.imports = p.get("imports") === "1";
    this.expanded = new Set(p.getAll("expand"));
    this.isFull = this.tab !== "source" && p.get("full") === "1";
    this.treeOpen = this.isFull;
    this.mount();
    const dismiss = (event: Event) => {
      const open = this.querySelector('.ili-toggle[aria-expanded="true"]');
      const target = event.target as Element;
      if (open && !open.contains(target) && !open.nextElementSibling?.contains(target))
        this.closeTools();
    };
    for (const event of ["pointerdown", "focusin"])
      document.addEventListener(event, dismiss, { signal: this.events.signal });
    window.addEventListener(
      "hashchange",
      () => {
        const tab = tabFromHash();
        if (tab) this.run(this.show(tab));
      },
      { signal: this.events.signal },
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && this.closeTools(true)) {
          e.preventDefault();
          return;
        }
        if (
          e.key === "Escape" &&
          this.isFull &&
          !this.querySelector("dialog[open]")
        )
          this.full(false);
      },
      { signal: this.events.signal },
    );
  }
  disconnectedCallback() {
    this.resize?.disconnect();
    this.canvas?.dispose();
    this.events.abort();
    this.epoch++;
  }
  private closeTools(restore = false) {
    const toggle = this.querySelector<HTMLButtonElement>('.ili-toggle[aria-expanded="true"]');
    if (!toggle) return false;
    toggle.setAttribute("aria-expanded", "false");
    if (restore) toggle.focus();
    return true;
  }
  private mount() {
    this.canvas?.dispose();
    this.canvas = undefined;
    this.entries.clear();
    this.treeItems.clear();
    const t = this.t;
    this.lang = this.locale;
    const uid = "ili-" + ++instance;
    const toggle = (key: "view" | "more", caption: string) =>
      `<button type="button" class="btn btn-default btn-sm ili-toggle ili-${key}"` +
      ` aria-expanded="false" aria-controls="${uid}-${key}" aria-label="${t(key)}" title="${t(key)}">${caption}</button>`;
    const zoom = (action: string, text: string, title: string) =>
      `<button type="button" class="btn btn-default btn-sm" data-action="${action}"` +
      ` aria-label="${title}" title="${title}"><span>${text}</span></button>`;
    this.classList.toggle("ili-full", this.isFull);
    this.innerHTML =
      '<div class="ili-head"><ul class="nav nav-tabs">' +
      (["source", "diagram", "catalog"] as const)
        .map(
          (k) =>
            '<li><a href="#' +
            k +
            '" data-action="' +
            k +
            '">' +
            t(k) +
            "</a></li>",
        )
        .join("") +
      "</ul></div>" +
      '<div class="ili-error alert alert-danger" role="alert" hidden></div>' +
      '<div class="ili-tools">' +
      btn("tree", t("tree"), "list-unordered") +
      toggle("view", t("view") + ' <span aria-hidden="true">▾</span>') +
      `<div id="${uid}-view" class="ili-options"><label>` +
      t("attrs") +
      ' <select class="form-control ili-attrs"><option value="NONE">' +
      t("none") +
      '</option><option value="OWN">' +
      t("own") +
      '</option><option value="OWN_AND_INHERITED">' +
      t("all") +
      "</option></select></label>" +
      '<label><input class="ili-types" type="checkbox"> ' +
      t("types") +
      '</label><label><input class="ili-imports" type="checkbox"> ' +
      t("imports") +
      "</label></div>" +
      '<span class="ili-spacer"></span>' +
      '<span class="ili-feedback" role="status"></span>' +
      toggle("more", "<span>…</span>") +
      `<div id="${uid}-more" class="ili-more-actions">` +
      btn("share", t("share"), "link") +
      btn("export", t("export"), "desktop-download") +
      btn("full", this.isFull ? t("back") : t("full"), "screen-full") +
      "</div></div>" +
      '<div class="ili-stage"><aside class="ili-tree"><div class="ili-search"><input type="search" class="form-control" aria-label="' +
      t("search") +
      '" placeholder="' +
      t("search") +
      '"><button type="button" data-action="clear-search" hidden aria-label="' +
      t("clearSearch") +
      '" title="' + t("clearSearch") +
      '"><span>×</span></button></div><div class="ili-results"></div></aside>' +
      '<div class="ili-center"><div class="ili-map"><div class="interlis-canvas" id="ili-canvas-' +
      instance +
      '"></div><div class="ili-zoom btn-group">' +
      zoom("out", "−", t("zoomOut")) +
      zoom("reset-zoom", "100%", t("resetZoom")) +
      zoom("in", "+", t("zoomIn")) +
      zoom("fit", t("fit"), t("fitDiagram")) +
      "</div></div>" +
      '<div class="ili-catalog"></div></div><aside class="ili-detail" hidden></aside></div>' +
      '<div class="ili-source" hidden></div><div class="ili-status" role="status">' +
      t("loading") +
      '</div><div class="ili-diagnostics"></div>';
    this.q<HTMLSelectElement>(".ili-attrs").value = this.attrs;
    this.q<HTMLInputElement>(".ili-types").checked = this.types;
    this.q<HTMLInputElement>(".ili-imports").checked = this.imports;
    this.q(".ili-catalog").onscroll = () => this.trackEntry();
    this.q<HTMLInputElement>(".ili-tree input").oninput = () => this.tree();
    const tools = this.q(".ili-tools");
    this.onclick = (e) => {
      const toggle = (e.target as Element).closest(".ili-toggle");
      if (toggle) {
        const open = toggle.getAttribute("aria-expanded") === "true";
        this.closeTools();
        if (!open) {
          toggle.setAttribute("aria-expanded", "true");
          toggle.nextElementSibling?.querySelector<HTMLElement>("select,button")?.focus();
        }
        return;
      }
      const a = (e.target as Element).closest<HTMLElement>("[data-action]");
      if (a) {
        if (a instanceof HTMLAnchorElement && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
        e.preventDefault();
        this.closeTools(!!a.closest(".ili-more-actions"));
        this.run(this.action(a));
      }
    };
    this.onchange = (e) => {
      const x = e.target as HTMLInputElement;
      if (x.matches(".ili-attrs")) this.attrs = x.value as AttributeMode;
      else if (x.matches(".ili-types")) this.types = x.checked;
      else if (x.matches(".ili-imports")) this.imports = x.checked;
      else return;
      this.run(this.paint());
    };
    this.resize?.disconnect();
    // Observe the available pane, outside the theme's variable content
    // padding. The expanded sidebars differ by 2px between skins.
    const pane = this.closest(".content-wrapper") ?? this;
    let previous = pane.clientWidth;
    const catalogue = this.q(".ili-catalog");
    let catalogueWidth = 0;
    this.resize = new ResizeObserver(() => {
      if (this.tab === "catalog" && catalogue.clientWidth !== catalogueWidth) {
        catalogueWidth = catalogue.clientWidth;
        if (catalogueWidth) fitCatalogue(catalogue);
      }
      const width = pane.clientWidth;
      const toggle = tools.querySelector<HTMLElement>('.ili-toggle[aria-expanded="true"]');
      if (toggle && !toggle.offsetWidth) this.closeTools();
      if (pane !== this && Math.abs(width - previous) <= 2) return;
      if (width !== previous && !this.isFull && this.tab === "diagram" && this.canvas?.isCurrent())
        this.run(this.canvas.fit());
      previous = width;
    });
    this.resize.observe(catalogue);
    this.resize.observe(pane);
    if (pane !== this) this.resize.observe(this);
    this.run(this.show(this.tab));
  }
  private async show(tab: Tab, range?: Range) {
    this.closeTools();
    const epoch = ++this.epoch;
    const destination = this.tab === "source" && this.currentEntry
      ? this.currentEntry : this.selected || this.scope;
    this.tab = tab;
    if (tab === "source" && this.isFull) this.full(false);
    this.querySelectorAll(".nav a").forEach((a) => {
      const active = a.getAttribute("data-action") === tab;
      a.parentElement!.classList.toggle("active", active);
      if (active) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    this.q(".ili-tools").hidden = this.q(".ili-stage").hidden =
      tab === "source";
    this.q(".ili-source").hidden = tab !== "source";
    this.q(".ili-view").hidden = tab !== "diagram";
    this.q(".ili-options").hidden = this.q(".ili-map").hidden =
      tab !== "diagram";
    this.q(".ili-catalog").hidden = tab !== "catalog";
    this.setTree(this.treeOpen);
    this.q(".ili-detail").hidden = true;
    this.q(".ili-error").hidden = true;
    if (!this.analysis) this.q(".ili-status").textContent = this.t("loading");
    if (tab === "source") {
      await this.source(range);
      return;
    }
    if (!this.analysis) {
      const value: Analysis = await (await this.load("diagram")).json();
      if (epoch !== this.epoch) return;
      this.analysis = value;
      if (
        this.expectedKind &&
        value.document?.nodes.some(
          (n) =>
            n.canonicalName === this.selected && n.kind !== this.expectedKind,
        )
      ) {
        this.selected = "";
        this.q(".ili-error").hidden = false;
        this.q(".ili-error").textContent = this.t("missing");
      }
      this.expectedKind = "";
      this.q(".ili-diagnostics").innerHTML =
        value.diagnostics
          .map(
            (d, i) =>
              '<button type="button" data-action="diagnostic" ' +
              (value.paths[d.source] ? "" : "disabled") +
              ' data-id="' +
              i +
              '" class="alert alert-' +
              (d.level === "ERROR" ? "danger" : "warning") +
              '">' +
              esc(d.message) +
              "</button>",
          )
          .join("") + (value.issue ? `<div class="alert alert-danger">${esc(value.issue)}</div>` : "");
    }
    const valid = this.analysis.status === "FRESH",
      available = !!this.doc?.nodes.length;
    const level = valid ? "success" : available ? "warning" : "failure";
    const message = valid ? this.t("good") : available ? this.t("partial") : this.t("error");
    this.status(message, level);
    this.q<HTMLButtonElement>("[data-action=export]").disabled =
      tab === "catalog" ? !valid : !available;
    if (!this.scope)
      this.scope =
        this.doc?.containers.find((c) =>
          this.doc!.selection.some((ref) => ref.symbol === c.symbol?.symbol),
        )?.canonicalName || "";
    this.tree();
    if (tab === "diagram" && available) await this.paint();
    if (epoch !== this.epoch) return;
    if (!available && !(tab === "catalog" && valid)) {
      this.q(".ili-map").hidden = true;
      this.q(".ili-catalog").hidden = false;
      this.q(".ili-catalog").textContent = this.t("error");
    }
    if (!valid) {
      if (tab === "catalog")
        this.q(".ili-catalog").textContent = this.t("checked");
      return;
    }
    if (tab === "diagram" && !this.selected) return;
    await this.ensureCatalog(epoch);
    if (epoch !== this.epoch) return;
    if (tab === "catalog") this.catalog(destination);
    else if (this.selected) this.details();
  }
  private async ensureCatalog(epoch: number) {
    if (!this.sections.length && this.analysis?.status === "FRESH") {
      const catalog = await (await this.load("catalog")).json();
      if (epoch !== this.epoch) return;
      if (catalog.snapshotId !== this.doc?.snapshotId)
        throw Error("Revision mismatch");
      this.sections = catalog.sections;
      this.tree();
    }
  }
  private async source(range?: Pick<Range, "source" | "startOffset">) {
    const epoch = this.epoch;
    const path = range ? this.analysis?.paths[range.source] : this.path;
    if (!path) {
      this.q(".ili-status").textContent = this.t("missing");
      return;
    }
    if (!this.sources.has(path))
      this.sources.set(path, await (await this.load("source", path)).text());
    if (this.tab !== "source" || epoch !== this.epoch) return;
    const text = this.sources.get(path)!;
    const match = location.hash.match(/^#L(\d+)(?:-L(\d+))?$/);
    const start = range
      ? text.slice(0, range.startOffset).split("\n").length
      : Number(match?.[1] || 0);
    const end = range ? start : Number(match?.[2] || start);
    const box = this.q(".ili-source");
    const link =
      path === this.path
        ? ""
        : esc(this.provider!.permalink(path, this.revision).href.split("#")[0]);
    this.status(path);
    box.innerHTML =
      "<pre>" +
      highlightLines(text)
        .map(
          (line, i) =>
            '<span id="L' +
            (i + 1) +
            '" class="' +
            (i + 1 >= start && i + 1 <= end ? "ili-mark" : "") +
            '"><a href="' +
            link +
            "#L" +
            (i + 1) +
            '">' +
            (i + 1) +
            "</a>" +
            line +
            "</span>",
        )
        .join("") +
      "</pre>";
    if (start)
      box.querySelector(".ili-mark")?.scrollIntoView({ block: "center" });
  }
  private async jump(range?: Range | null) {
    if (!range || !this.analysis?.paths[range.source]) return;
    if (
      !this.dispatchEvent(
        new CustomEvent("open-source", {
          detail: range,
          bubbles: true,
          cancelable: true,
        }),
      )
    )
      return;
    await this.show("source", range);
  }
  private tree() {
    const input = this.q<HTMLInputElement>(".ili-search input");
    this.q("[data-action=clear-search]").hidden = !input.value;
    const d = this.doc;
    if (!d) return;
    const term = input.value.trim().toLowerCase();
    const item = (
      value: string,
      label: string,
      kind: string,
      action: "scope" | "choose",
      level: number,
    ) => {
      const type = treeKind(kind, this.locale);
      const path = term ? value.slice(0, Math.max(0, value.lastIndexOf("."))) : "";
      const active = value === (this.tab === "catalog" ? this.currentEntry :
        action === "scope" ? this.scope : this.selected);
      const icon = type
        ? `<span class="ili-kind" aria-hidden="true" title="${esc(type.title)}">${type.glyph}</span>`
        : "";
      const scope = active && action === "scope" && this.tab === "diagram";
      const description = [type?.title, path, scope && this.t("scope")].filter(Boolean).join(", ");
      return (
        `<button type="button" data-action="${action}" class="${term ? "ili-hit" : "depth-" + level}"` +
        ` data-id="${esc(value)}" aria-pressed="${active}" aria-label="${esc(label)}" aria-description="${esc(description)}">` +
        icon + "<span>" + esc(label) +
        (path ? `<small>${esc(path)}</small>` : "") +
        "</span>" +
        (scope ? `<span class="ili-scope" title="${esc(this.t("scope"))}" aria-hidden="true"></span>` : "") +
        "</button>"
      );
    };
    let html = "";
    const visit = (id: string | null, level: number) => {
      for (const c of d.containers.filter((c) => c.parentId === id)) {
        if (!term || c.canonicalName.toLowerCase().includes(term))
          html += item(c.canonicalName, c.label, c.kind, "scope", level);
        visit(c.id, level + 1);
        for (const n of d.nodes.filter(
          (n) =>
            n.containerId === c.id &&
            n.kind !== "EXTERNAL_REFERENCE" &&
            n.canonicalName.toLowerCase().includes(term),
        ))
          html += item(
            n.canonicalName,
            n.label,
            n.kind,
            "choose",
            level + 1,
          );
      }
    };
    const results = this.q(".ili-results");
    this.treeItems.clear();
    if (this.tab === "catalog") {
      for (const section of this.sections) {
        if (!section.name.toLowerCase().includes(term)) continue;
        const parts = section.name.split(".");
        html += item(section.name, parts.at(-1)!, section.kind, "choose", parts.length - 1);
      }
    } else visit(null, 0);
    results.innerHTML = html || esc(this.t("missing"));
    if (this.tab === "catalog") {
      for (const button of results.querySelectorAll<HTMLElement>("button[data-id]"))
        this.treeItems.set(button.dataset.id!, button);
      this.revealEntry();
    }
  }
  private async paint() {
    const d = this.doc;
    if (!d) return;
    const scope = d.containers.find((c) => c.canonicalName === this.scope);
    if (!scope) {
      this.q(".ili-status").textContent = this.t("missing");
      this.scope = d.containers[0]?.canonicalName || "";
    }
    const initial = new Set(
      d.nodes
        .filter(
          (n) =>
            n.status === "UNRESOLVED" ||
            n.canonicalName.startsWith(this.scope + ".") ||
            this.expanded.has(n.canonicalName) ||
            (this.imports &&
              (scope?.kind === "MODEL" ||
                !n.canonicalName.startsWith(this.scope.split(".")[0] + "."))),
        )
        .map((n) => n.id),
    );
    const boundary = new Set<string>();
    for (const e of d.edges) {
      const a = e.source.elementId,
        b = e.target.elementId;
      if (initial.has(a) && !initial.has(b)) boundary.add(b);
      if (initial.has(b) && !initial.has(a)) boundary.add(a);
    }
    this.compact.clear();
    const nodes = d.nodes
      .filter((n) => initial.has(n.id) || boundary.has(n.id))
      .map((n) => {
        if (!boundary.has(n.id)) return n;
        this.compact.add(n.canonicalName);
        return {
          ...n,
          label: (n.status === "UNRESOLVED" ? "? " : "▸ ") + n.canonicalName,
          compartments: [],
        };
      });
    const parents = new Set(nodes.map((n) => n.containerId));
    for (const c of d.containers)
      if (parents.has(c.id) && c.parentId) parents.add(c.parentId);
    const containers = d.containers.filter(
      (c) => parents.has(c.id) || scope?.id === c.id,
    );
    const ids = new Set([...nodes, ...containers].map((x) => x.id));
    const sub = {
      ...d,
      containers,
      nodes,
      edges: d.edges
        .filter(
          (e) => ids.has(e.source.elementId) && ids.has(e.target.elementId),
        )
        .map((e) => ({
          ...e,
          source: boundary.has(e.source.elementId)
            ? { ...e.source, memberId: null }
            : e.source,
          target: boundary.has(e.target.elementId)
            ? { ...e.target, memberId: null }
            : e.target,
        })),
    };
    this.visible = nodes;
    if (!this.canvas)
      this.canvas = new DiagramCanvas(
        this.q(".interlis-canvas"),
        {
          zoomChanged: (scale) => {
            const reset = this.q('[data-action="reset-zoom"]');
            const percent = Math.round(scale * 100) + "%";
            reset.textContent = percent;
            reset.setAttribute("aria-label", percent + " · " + this.t("resetZoom"));
          },
          navigate: (id) => {
            const node = nodesForId(this.visible, id);
            const edge = this.doc?.edges.find((e) => e.id === id);
            if (node) this.run(this.select(node.canonicalName, false));
            else if (edge) {
              this.run(this.canvas!.select([edge.id]));
              const epoch = this.epoch;
              this.run(
                this.ensureCatalog(epoch).then(() => {
                  if (epoch === this.epoch) {
                    this.selected =
                      this.sections.find((s) => s.id === edge.origin?.symbol)
                        ?.name || edge.label;
                    this.details();
                  }
                }),
              );
            }
          },
        },
        this.provider!.worker,
      );
    this.canvas.filters.set("types", this.types);
    this.canvas.filters.set("edges.STRUCTURE_COMPOSITION", true);
    this.canvas.filters.set("edges.DOMAIN_USE", true);
    this.canvas.filters.set(
      "edges.MODEL_IMPORT",
      this.imports || d.nodes.some((n) => n.status === "UNRESOLVED"),
    );
    this.canvas.filters.set("constraints", false);
    const applied = await this.canvas.accept(
      sub,
      this.scope +
        ":" +
        this.attrs +
        ":" +
        this.types +
        ":" +
        this.imports +
        ":" +
        [...this.expanded].join(","),
      {
        ...defaultInteractiveSettings,
        direction: "UP",
        attributeMode: this.attrs,
        showLocalEnumerationValues: false,
      },
    );
    if (!applied || this.tab !== "diagram") return;
    if (this.selected) await this.select(this.selected, false);
    this.emit("view-state-change", this.link());
  }
  private async select(name: string, center: boolean) {
    this.selected = name;
    this.tree();
    this.emit("selection-change", name);
    const epoch = this.epoch;
    await this.ensureCatalog(epoch);
    if (epoch !== this.epoch || this.selected !== name) return;
    const n = this.visible.find((n) => n.canonicalName === name);
    if (!n) {
      const relation = this.sections.find((s) => s.name === name);
      const edge = this.doc?.edges.find(
        (e) => e.origin?.symbol === relation?.id && relation,
      );
      if (edge) {
        this.details();
        await this.canvas?.select([edge.id]);
        return;
      }
      this.q(".ili-status").textContent = this.t("missing");
      return;
    }
    const opening = this.q(".ili-detail").hidden;
    this.details();
    await this.canvas?.select([n.id]);
    if (opening) {
      await this.canvas?.fit();
      return;
    }
    if (center && this.canvas) {
      const el = Array.from(
        this.querySelectorAll<SVGGraphicsElement>("[data-element-id]"),
      ).find((e) => e.dataset.elementId === n.id);
      if (el) {
        const rect = el.getBoundingClientRect(),
          frame = this.q(".interlis-canvas").getBoundingClientRect();
        await this.canvas.pan(
          rect.x + rect.width / 2 - frame.x - frame.width / 2,
          rect.y + rect.height / 2 - frame.y - frame.height / 2,
        );
      }
    }
  }
  private detailRelations(node: Node | undefined, base?: string) {
    const doc = this.doc;
    if (!doc) return "";
    const nodes = new Map(doc.nodes.map(n => [n.id, n]));
    const parents = new Map<string, string>();
    const children = new Map<string, string>();
    const associations: string[] = [];
    const other: string[] = [];
    const link = (target: Node, label = target.label) =>
      `<button type="button" class="ili-ref" data-action="choose" data-id="${esc(target.canonicalName)}">${esc(label)}</button>`;

    // INHERITANCE points from the subclass to its superclass.
    if (node) for (const edge of doc.edges) {
      const outgoing = edge.source.elementId === node.id;
      if (!outgoing && edge.target.elementId !== node.id) continue;
      const target = nodes.get(outgoing ? edge.target.elementId : edge.source.elementId);
      if (!target) continue;
      if (edge.kind === "INHERITANCE") {
        (outgoing ? parents : children).set(target.canonicalName, link(target));
      } else {
        const group = edge.kind === "ASSOCIATION" || edge.kind === "ASSOCIATION_ROLE"
          ? associations : other;
        group.push(link(target, edge.label ? edge.label + " → " + target.label : target.label));
      }
    }
    if (base && !parents.size) {
      const target = doc.nodes.find(n => n.canonicalName === base);
      parents.set(base, target ? link(target) : esc(base));
    }
    const t = this.t;
    const row = (title: string, values: string[]) => values.length
      ? `<dt>${esc(title)}</dt><dd>${values.join("")}</dd>` : "";
    const rows =
      row(t("superclass"), [...parents.values()]) +
      row(t(children.size > 1 ? "subclasses" : "subclass"), [...children.values()]) +
      row(t(associations.length > 1 ? "associations" : "association"), associations) +
      row(t("related"), other);
    return rows ? `<dl class="ili-relations">${rows}</dl>` : "";
  }
  private details() {
    const n = this.doc?.nodes.find((x) => x.canonicalName === this.selected);
    const section = this.sections.find((s) =>
      n?.symbol ? s.id === n.symbol.symbol : s.name === this.selected,
    );
    const panel = this.q(".ili-detail"),
      t = this.t;
    panel.hidden = false;
    const kind = n?.kind || section?.kind || "";
    const type = treeKind(kind, this.locale);
    const split = this.selected.lastIndexOf(".");
    const name = this.selected.slice(split + 1);
    const path = split < 0 ? "" : this.selected.slice(0, split);
    const icon = type
      ? `<span class="ili-kind" title="${esc(type.title)}" aria-hidden="true">${type.glyph}</span>`
      : "";
    const action = (key: string, label: string, glyph: string) =>
      `<button type="button" data-action="${key}"><i aria-hidden="true" class="octicon octicon-${glyph}"></i>${esc(label)}</button>`;
    const actions =
      (this.analysis?.paths[this.anchor()?.source || ""]
        ? action("jump", t("source"), "code") : "") +
      (section ? action("catalog", t("catalog"), "book") : "");
    const constraints =
      section?.constraints ||
      n?.compartments
        .find((c) => c.kind === "CONSTRAINTS")
        ?.members.map((m) => m.label) ||
      [];
    panel.innerHTML =
      '<div class="ili-detail-head">' + icon +
      `<div><h3 aria-description="${esc(type?.title || kind)}">${esc(name)}</h3>` +
      (path ? `<small>${esc(path)}</small>` : "") + "</div>" +
      `<button type="button" data-action="close" title="${esc(t("close"))}" aria-label="${esc(t("close"))}">` +
      '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
      '<circle cx="12" cy="12" r="10"/><path d="M8 8l8 8M16 8l-8 8"/></svg></button></div>' +
      (section?.description ? `<p>${esc(section.description)}</p>` : "") +
      (this.compact.has(this.selected) && n?.symbol
        ? btn("expand", t("expand"))
        : this.expanded.has(this.selected)
          ? btn("expand", t("collapse"))
          : "") +
      (constraints.length
        ? "<h4>" +
          t("conditions") +
          "</h4><code>" +
          constraints.map(esc).join("<br>") +
          "</code>"
        : "") +
      this.detailRelations(n, section?.base) +
      (actions ? `<div class="ili-detail-links">${actions}</div>` : "");
  }
  private anchor(name = this.selected) {
    const d = this.doc;
    if (!d) return;
    const element = d.nodes.find(n => n.canonicalName === name) ||
      d.containers.find(c => c.canonicalName === name);
    if (element?.anchor) return element.anchor.nameRange;
    const id = this.sections.find(s => s.name === name)?.id;
    return id ? d.edges.find(e => e.origin?.symbol === id)?.anchor?.nameRange : undefined;
  }
  private catalog(destination: string) {
    const box = this.q(".ili-catalog");
    if (!this.entries.size && this.doc && this.analysis) {
      box.innerHTML = renderCatalogue(this.sections, this.doc, this.locale, this.analysis.paths);
      for (const section of box.querySelectorAll<HTMLElement>("section[data-name]"))
        this.entries.set(section.dataset.name!, section);
    }
    fitCatalogue(box);
    const target = destination || this.sections[0]?.name;
    if (!this.entries.has(target)) {
      this.q(".ili-error").textContent = this.t("missing");
      this.q(".ili-error").hidden = false;
      this.trackEntry();
      return;
    }
    this.goToEntry(target, false);
  }
  private goToEntry(name: string, focus: boolean) {
    const entry = this.entries.get(name);
    if (!entry) return;
    const box = this.q(".ili-catalog");
    box.scrollTop = entry.offsetTop - (box.firstElementChild as HTMLElement).offsetTop;
    this.markEntry(name);
    if (focus) {
      entry.querySelector("h2")?.focus({ preventScroll: true });
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        entry.animate([{ backgroundColor: "var(--selected)" }, { backgroundColor: "transparent" }], 750);
    }
  }
  private trackEntry() {
    if (this.tab !== "catalog" || !this.entries.size) return;
    const box = this.q(".ili-catalog");
    // Binary search avoids scanning the entire document on each scroll.
    const top = box.scrollTop + (box.firstElementChild as HTMLElement).offsetTop + 1;
    let lo = 0, hi = box.children.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if ((box.children[mid] as HTMLElement).offsetTop <= top) lo = mid;
      else hi = mid;
    }
    const name = (box.children[lo] as HTMLElement).dataset.name!;
    if (name !== this.currentEntry) this.markEntry(name);
  }
  private markEntry(name: string) {
    this.treeItems.get(this.currentEntry)?.setAttribute("aria-pressed", "false");
    this.currentEntry = name;
    this.treeItems.get(name)?.setAttribute("aria-pressed", "true");
    this.revealEntry();
  }
  private revealEntry() {
    const item = this.treeItems.get(this.currentEntry);
    if (!item || !this.treeOpen || this.tab !== "catalog") return;
    const list = this.q(".ili-results");
    const bounds = list.getBoundingClientRect(), rect = item.getBoundingClientRect();
    if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom;
  }
  private diagramTarget(name: string) {
    if (!this.doc) return;
    const container = this.doc.containers.find(c => c.canonicalName === name);
    const node = this.doc.nodes.find(n => n.canonicalName === name);
    const parent = this.doc.containers.find(c => c.id === node?.containerId ||
      c.canonicalName === name.slice(0, name.lastIndexOf(".")));
    this.scope = container?.canonicalName || parent?.canonicalName || this.scope;
    this.selected = container ? "" : name;
  }
  private link() {
    const u = this.provider!.permalink(this.path, this.revision);
    u.hash = "";
    u.search = new URLSearchParams({
      v: "1",
      ili: this.tab,
      scope: this.scope,
      element: this.tab === "catalog" ? this.currentEntry : this.selected,
      kind: this.tab === "catalog" ? "" :
        this.visible.find((n) => n.canonicalName === this.selected)?.kind || "",
      attrs: this.attrs,
      types: this.types ? "1" : "0",
      imports: this.imports ? "1" : "0",
      full: this.isFull ? "1" : "0",
    }).toString();
    for (const name of this.expanded) u.searchParams.append("expand", name);
    return u.href;
  }
  private status(message: string, level?: "success" | "warning" | "failure") {
    const glyph = level === "success" ? "✓" : level === "warning" ? "⚠" : "×";
    this.q(".ili-status").innerHTML =
      (level ? `<span aria-hidden="true" class="ili-${level}"><span>${glyph}</span></span> ` : "") +
      esc(message) + ' · <span class="ili-revision">' + esc(this.revision.slice(0, 8)) + "</span>";
  }
  private setTree(open: boolean) {
    this.treeOpen = open;
    this.q(".ili-tree").hidden = !open;
    if (open) this.revealEntry();
    this.q("[data-action=tree]").setAttribute("aria-expanded", String(open));
  }
  private full(value: boolean) {
    this.isFull = value;
    this.classList.toggle("ili-full", value);
    this.q("[data-action=full]").textContent = this.t(value ? "back" : "full");
    this.setTree(value);
    this.emit("view-state-change", this.link());
  }
  private async action(a: HTMLElement) {
    const k = a.dataset.action!,
      id = a.dataset.id || "";
    switch (k) {
      case "diagram":
      case "source":
      case "catalog":
        if (k === "diagram" && id) this.diagramTarget(id);
        if (k === "diagram" && !id && this.tab === "catalog" && this.selected &&
            this.doc?.containers.some(c => c.canonicalName === this.selected))
          this.diagramTarget(this.selected);
        if (a.closest("ul")) remember(this.key, k);
        history.replaceState(history.state, "", "#" + k);
        return this.show(k);
      case "retry":
        this.analysis = undefined;
        this.sections = [];
        this.entries.clear();
        this.currentEntry = "";
        return this.show(this.tab);
      case "clear-search": {
        const input = this.q<HTMLInputElement>(".ili-search input");
        input.value = "";
        this.tree();
        input.focus();
        break;
      }
      case "tree":
        this.setTree(!this.treeOpen);
        if (this.tab === "diagram") await this.canvas?.fit();
        break;
      case "full":
        this.full(!this.isFull);
        break;
      case "share":
        await navigator.clipboard.writeText(this.link());
        if (this.q(".ili-more").offsetWidth) {
          const feedback = this.q(".ili-feedback");
          feedback.textContent = this.t("copied");
          setTimeout(() => (feedback.textContent = ""), 1800);
        } else {
          a.textContent = this.t("copied");
          setTimeout(() => (a.textContent = this.t("share")), 1800);
        }
        break;
      case "scope":
        this.selected = "";
        this.scope = id;
        this.expanded.clear();
        return this.show(this.tab);
      case "choose": {
        if (this.tab === "catalog") return this.goToEntry(id, true);
        const node = this.doc?.nodes.find((n) => n.canonicalName === id);
        if (!this.visible.some((n) => n.canonicalName === id)) {
          this.scope =
            this.doc?.containers.find(
              (c) => c.id === node?.containerId || c.canonicalName === id,
            )?.canonicalName || this.scope;
          this.selected = node ? id : "";
          if (this.tab === "diagram") await this.paint();
        }
        return this.select(id, true);
      }
      case "expand":
        if (this.expanded.has(this.selected))
          this.expanded.delete(this.selected);
        else this.expanded.add(this.selected);
        return this.paint();
      case "close":
        this.q(".ili-detail").hidden = true;
        this.selected = "";
        this.tree();
        await this.canvas?.select([]);
        return this.canvas?.fit();
      case "jump":
        if (id) this.markEntry(id);
        else this.currentEntry = "";
        return this.jump(this.anchor(id || this.selected));
      case "diagnostic":
        return this.jump(this.analysis?.diagnostics[Number(id)]);
      case "reset-zoom":
        if (this.canvas) return this.canvas.zoom(1 / this.canvas.getViewport().zoom);
        break;
      case "fit":
        return this.canvas?.fit();
      case "in":
      case "out":
        return this.canvas?.zoom(k === "in" ? 1.2 : 1 / 1.2);
      case "export": {
        const model = this.scope.split(".")[0];
        const versions = this.analysis?.versions?.[model];
        exportDialog(
          this,
          this.locale,
          this.tab === "catalog",
          this.scope,
          {
            model, version: versions?.version ?? "", interlis: versions?.interlis ?? "",
            file: this.path, gitRevision: this.revision, paths: this.analysis?.paths ?? {},
          },
          this.canvas,
          async (format, gitLinks) => {
            const filters =
              format === "puml"
                ? new URLSearchParams({
                    visible: this.canvas!.exportDocument().nodes.map((n) => n.canonicalName).join(","),
                    compact: [...this.compact].join(","),
                    attrs: this.attrs,
                    types: this.types ? "1" : "0",
                    imports: this.imports ? "1" : "0",
                  })
                : gitLinks ? new URLSearchParams({ gitLinks: "1" }) : undefined;
            const response = await this.load(format, this.path, filters);
            const snapshot = response.headers.get("X-Interlis-Snapshot");
            if (snapshot && snapshot !== this.doc?.snapshotId)
              throw Error("Stale export");
            return response.blob();
          },
          this.analysis?.status !== "FRESH",
        );
        break;
      }
    }
  }
}
function nodesForId(nodes: Node[], id: string) {
  return nodes.find(
    (n) =>
      n.id === id ||
      n.compartments.some((c) => c.members.some((m) => m.id === id)),
  );
}
if (!customElements.get("interlis-viewer"))
  customElements.define("interlis-viewer", InterlisViewer);
if (!customElements.get("interlis-admin"))
  customElements.define("interlis-admin", Settings);
