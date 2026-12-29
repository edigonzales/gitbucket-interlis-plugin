import type { DiagramDocumentDto } from "./types";
import { translate } from "../lang";

// Track visible labels and markers separately. A cropped line may have both ends off-screen.
export function legendSymbols(
  doc: DiagramDocumentDto,
  viewport?: SVGSVGElement,
) {
  const symbols = new Set<string>();
  const bounds = viewport?.getBoundingClientRect();
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      !bounds ||
      (r.left < bounds.right &&
        r.right > bounds.left &&
        r.top < bounds.bottom &&
        r.bottom > bounds.top)
    );
  };
  const edges = new Map(
    Array.from(
      viewport?.querySelectorAll(".sprotty-edge[data-edge-id]") ?? [],
      (el) => [el.getAttribute("data-edge-id"), el] as const,
    ),
  );
  for (const edge of doc.edges) {
    const group = edges.get(edge.id);
    if (viewport && !group) continue;
    const shown = (selector: string) =>
      !group || Array.from(group.querySelectorAll(selector)).some(visible);
    if (edge.kind === "INHERITANCE" && shown("[data-inheritance=true]"))
      symbols.add("inheritance");
    const association =
      edge.kind === "ASSOCIATION" || edge.kind === "ASSOCIATION_ROLE";
    const ends = [edge.sourceEnd, edge.targetEnd];
    if (
      association &&
      ends.every((e) => e.aggregation === "NONE") &&
      shown(".interlis-edge-line")
    )
      symbols.add("association");
    for (const end of ends) {
      for (const kind of ["COMPOSITION", "AGGREGATION"])
        if (
          end.aggregation === kind &&
          shown('[data-aggregation="' + kind + '"]')
        )
          symbols.add(kind.toLowerCase());
      const c = end.cardinality;
      if (!c) continue;
      const upper = c.maximum.kind === "unbounded" ? "*" : c.maximum.value;
      const value = c.minimum === upper ? upper : c.minimum + ".." + upper;
      if (
        !group ||
        Array.from(group.querySelectorAll(".interlis-end-label")).some(
          (el) => visible(el) && el.textContent?.split(" ").at(-1) === value,
        )
      )
        symbols.add(value);
    }
  }
  return [...symbols];
}

export function legendRows(symbols: string[], lang: string) {
  const t = translate(lang);
  const rows: string[] = [];
  for (const [kind, glyph] of [
    ["inheritance", "─▷"],
    ["association", "──"],
    ["aggregation", "◇─"],
    ["composition", "◆─"],
  ] as const)
    if (symbols.includes(kind)) rows.push(glyph + "  " + t(kind));
  for (const value of symbols.filter((v) => /^\d/.test(v))) {
    const [lo, hi] = value.split("..");
    const meaning =
      value === "1"
        ? t("exactlyOne")
        : value === "0..1"
          ? t("optionalOne")
          : value === "0..*"
            ? t("many")
            : hi === "*"
              ? t("atLeast") + " " + lo
              : hi
                ? lo + " " + t("rangeTo") + " " + hi
                : t("exactly") + " " + lo;
    rows.push(value + "  " + meaning);
  }
  return rows;
}
