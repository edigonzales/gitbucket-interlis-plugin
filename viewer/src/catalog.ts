import { escapeHtml as esc } from "./ui";
import { translate, treeKind } from "./lang";
import type { DiagramDocumentDto as Diagram } from "./diagram/types";

type Member = {
  kind: string;
  origin: string;
  name: string;
  type: string;
  cardinality: string;
  description: string;
  references: string[];
};
export type Section = {
  id: string;
  kind: string;
  name: string;
  description: string;
  type: string;
  base: string;
  members: Member[];
  inherited: Member[];
  constraints: string[];
};

const short = (name: string) => name.slice(name.lastIndexOf(".") + 1);
const parent = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf(".")));

export function renderCatalogue(
  sections: Section[], doc: Diagram, locale: string, paths: Record<string, string>,
) {
  const t = translate(locale);
  const index = new Map<string, Section>();
  const children = new Map<string, Set<string>>();
  const uses = new Map<string, Set<string>>();
  const derived = new Map<string, Set<string>>();
  const relations = new Map<string, Set<string>>();
  const nodes = new Map(doc.nodes.map(n => [n.id, n]));
  const elements = new Map([...doc.containers, ...doc.nodes].map(n => [n.canonicalName, n]));
  const edges = new Map(doc.edges.filter(e => e.origin).map(e => [e.origin!.symbol, e]));
  function add(map: Map<string, Set<string>>, key: string, value: string) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(value);
  }
  for (const s of sections) {
    index.set(s.id, s);
    index.set(s.name, s);
    add(children, parent(s.name), s.name);
  }
  function ref(key: string, label?: string) {
    const target = index.get(key);
    if (!target) return esc(key) + (key.includes(".") && !key.startsWith("INTERLIS.") && !index.has(key.split(".")[0])
      ? ` <span class="ili-imported">(${t("imported")})</span>` : "");
    return `<button type="button" class="ili-ref" data-action="choose" data-id="${esc(target.name)}" title="${esc(target.name)}">${esc(label || short(target.name))}</button>`;
  }
  for (const s of sections) {
    if (s.base) add(derived, index.get(s.base)?.name || s.base, s.name);
    for (const member of s.members) {
      for (const key of member.references) {
        const target = index.get(key);
        if (target && target !== s && member.kind !== "ROLE") add(uses, target.name, s.name);
      }
    }
  }
  for (const edge of doc.edges) {
    if (edge.kind !== "ASSOCIATION" && edge.kind !== "ASSOCIATION_ROLE") continue;
    const source = nodes.get(edge.source.elementId);
    const target = nodes.get(edge.target.elementId);
    if (!source || !target) continue;
    const association = edge.origin && index.get(edge.origin.symbol);
    for (const [from, to] of [[source, target], [target, source]]) {
      if (from.kind === "ASSOCIATION") continue;
      const prefix = edge.kind === "ASSOCIATION" && edge.label
        ? (association ? ref(association.name, edge.label) : esc(edge.label)) + " → " : "";
      add(relations, from.canonicalName, prefix + ref(to.canonicalName));
    }
  }

  function table(s: Section, roles: boolean) {
    const matches = (m: Member) => (m.kind === "ROLE") === roles;
    const own = s.members.filter(matches);
    const inherited = s.inherited.filter(matches);
    const all = [...own, ...inherited];
    if (!all.length) return "";
    const descriptions = all.some(m => m.description?.trim());
    const counts = all.some(m => m.cardinality);
    const types = roles || all.some(m => m.type || m.references.length);
    const heading = roles ? "roles" : all.every(m => m.kind === "PARAMETER")
      ? "parameters" : all.every(m => m.kind === "ENUM_ELEMENT") ? "values" : "attrs";
    const columns: ("name" | "target" | "type" | "count" | "desc")[] = ["name"];
    if (types) columns.push(roles ? "target" : "type");
    if (counts) columns.push("count");
    if (descriptions) columns.push("desc");
    function type(m: Member) {
      if (roles && m.references.length) {
        const qualifier = m.type.split(" ")[0];
        return (["AGGREGATION", "COMPOSITION"].includes(qualifier) ? esc(qualifier) + " " : "") +
          m.references.map(key => ref(key)).join(", ");
      }
      let text = m.type || "";
      let html = "";
      for (const key of new Set(m.references)) {
        const name = index.get(key)?.name || key;
        const at = text.indexOf(name);
        if (at < 0) {
          if (index.has(key)) html += ref(key) + " ";
          continue;
        }
        html += esc(text.slice(0, at)) + ref(key);
        text = text.slice(at + name.length);
      }
      return html + esc(text);
    }
    const row = (m: Member) => "<tr>" + columns.map(column => {
      if (column === "name") return `<th scope="row">${esc(m.name)}</th>`;
      const value = column === "count" ? esc(m.cardinality)
        : column === "desc" ? esc(m.description) : type(m);
      return `<td data-column="${column}"><span class="ili-column" aria-hidden="true">${esc(t(column))}</span><span>${value}</span></td>`;
    }).join("") + "</tr>";
    const groups = new Map<string, Member[]>();
    for (const m of inherited) {
      const origin = m.origin || s.base;
      if (!groups.has(origin)) groups.set(origin, []);
      groups.get(origin)!.push(m);
    }
    return `<h4>${t(heading)}</h4><div class="ili-table"><table class="table"><thead><tr>` +
      columns.map(c => `<th scope="col" data-column="${c}">${esc(t(c))}</th>`).join("") + "</tr></thead>" +
      (own.length ? "<tbody>" + own.map(row).join("") + "</tbody>" : "") +
      [...groups].map(([origin, members]) =>
        `<tbody><tr><th scope="rowgroup" colspan="${columns.length}">` +
        (origin ? t("inheritedFrom") + " " + ref(origin) : t("inherited")) +
        "</th></tr>" + members.map(row).join("") + "</tbody>").join("") +
      "</table></div>";
  }

  return sections.map(s => {
    const type = treeKind(s.kind, locale);
    const path = parent(s.name);
    const element = elements.get(s.name) || edges.get(s.id);
    const range = element?.anchor?.nameRange;
    const level = s.kind === "MODEL" ? 2 : s.kind === "TOPIC" || !path.includes(".") ? 3 : 4;
    const action = (key: string, icon: string, label: string) =>
      `<button type="button" data-action="${key}" data-id="${esc(s.name)}"><i aria-hidden="true" class="octicon octicon-${icon}"></i>${label}</button>`;
    const actions = (range && paths[range.source] ? action("jump", "code", t("source")) : "") +
      (element ? action("diagram", "graph", t("diagram")) : "");
    const row = (label: string, values: string[]) => values.length
      ? `<dt>${label}</dt><dd>${values.join(", ")}</dd>` : "";
    const refs = (map: Map<string, Set<string>>) => [...(map.get(s.name) || [])].map(key => ref(key));
    const subclasses = refs(derived);
    const associations = [...(relations.get(s.name) || [])];
    const info = row(t("superclass"), s.base ? [ref(s.base)] : []) +
      row(t(subclasses.length > 1 ? "subclasses" : "subclass"), subclasses) +
      row(t(associations.length > 1 ? "associations" : "association"), associations) +
      row(t("usedBy"), refs(uses)) + row(t("contents"), refs(children));
    return `<section data-name="${esc(s.name)}" data-kind="${esc(s.kind)}">` +
      `<div class="ili-catalog-head"><div class="ili-detail-head">` +
      (type ? `<span class="ili-kind" aria-hidden="true" title="${esc(type.title)}">${type.glyph}</span>` : "") +
      `<div><h2 tabindex="-1" aria-level="${level}" aria-description="${esc(type?.title || s.kind)}">${esc(short(s.name))}</h2>` +
      (type ? `<span class="ili-kind-name" aria-hidden="true">${esc(type.title)}</span>` : "") +
      (path ? `<small>${esc(path)}</small>` : "") + "</div></div>" +
      (actions ? `<div class="ili-detail-links">${actions}</div>` : "") + "</div>" +
      (s.description ? `<p>${esc(s.description)}</p>` : "") +
      (s.type ? `<code>${esc(s.type)}</code>` : "") +
      (info ? `<dl class="ili-relations">${info}</dl>` : "") +
      table(s, false) + table(s, true) +
      (s.constraints.length ? `<h4>${t("conditions")}</h4><code class="ili-constraints">${s.constraints.map(esc).join("<br>")}</code>` : "") +
      "</section>";
  }).join("");
}

// Let native table layout measure the actual localized content. Batch the
// writes and reads so a large catalogue only needs one measurement pass.
export function fitCatalogue(box: HTMLElement) {
  const tables = [...box.querySelectorAll<HTMLElement>(".ili-table")];
  for (const table of tables) table.classList.remove("ili-stacked");
  const narrow = tables.filter(table => table.scrollWidth > table.clientWidth);
  for (const table of narrow) table.classList.add("ili-stacked");
}
