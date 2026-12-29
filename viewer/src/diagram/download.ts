import { translate } from "../lang";
import { exportPng, type SvgArtifact } from "./export";
import type { DiagramCanvas } from "./interactive";
import { legendRows } from "./legend";

export interface Provenance {
  model: string;
  version: string;
  interlis: string;
  file: string;
  gitRevision: string;
  paths: Record<string, string>;
}
interface Layout {
  heading: string;
  subtitle: string;
  footer: string;
  warning: string;
  legend: string[];
  transparent: boolean;
  metadata: string;
}

export async function diagramDownload(
  canvas: DiagramCanvas,
  data: FormData,
  lang: string,
  name: string,
  source: Provenance,
  partial: boolean,
) {
  const doc = canvas.exportDocument();
  const t = translate(lang);
  const format = data.get("format");
  const scope = data.get("scope") === "VISIBLE" ? "VISIBLE" : "FULL";
  const image = canvas.exportSvg(scope);
  const now = new Date();
  const sheet = data.get("presentation") === "sheet";
  const { version, interlis, file, gitRevision, paths, model } = source;
  const sources = Object.entries(doc.sourceRevisions).map(([id, revision]) => ({
    id,
    path: paths[id] ?? id,
    revision,
  }));
  const legend = data.has("legend") ? legendRows(image.symbols, lang) : [];
  const layout: Layout = {
    heading: sheet ? name.split(".").join(" · ") : "",
    subtitle: sheet
      ? [
          t("diagram"),
          version && t("versionLabel") + " " + version,
          interlis && "INTERLIS " + interlis,
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
    footer: sheet
      ? [
          file.split("/").at(-1),
          gitRevision && "Git " + gitRevision.slice(0, 8),
          now.toLocaleDateString(lang === "de" ? "de-CH" : lang, {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          }),
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
    warning: partial ? t("partial") : "",
    legend,
    transparent: data.has("transparent"),
    metadata: JSON.stringify({
      model,
      version,
      interlis,
      file,
      gitRevision,
      sources,
      selection: name,
      scope,
      snapshotId: doc.snapshotId,
      sourceRevisions: doc.sourceRevisions,
      completeness: doc.completeness,
      created: now.toISOString(),
      language: lang,
    }),
  };
  const styled = decorate(image, layout);
  if (format === "svg")
    return new Blob([styled.svg], { type: "image/svg+xml" });
  const png = await exportPng(styled, Number(data.get("scale")));
  return pngWithMetadata(png.data, layout.metadata);
}

function decorate(image: SvgArtifact, layout: Layout): SvgArtifact {
  const ns = "http://www.w3.org/2000/svg";
  const parsed = new DOMParser().parseFromString(image.svg, "image/svg+xml");
  const diagram = parsed.documentElement;
  const metadata = diagram.querySelector("metadata")!;
  metadata.textContent = JSON.stringify({
    ...JSON.parse(metadata.textContent!),
    ...JSON.parse(layout.metadata),
  });
  diagram.querySelector("[data-partial]")?.remove();
  diagram.querySelector(".interlis-export-background")?.remove();
  diagram.removeAttribute("style");
  // Preserve the original viewBox inside its own viewport even when captions widen the sheet.
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("role", "img");
  svg.append(metadata);
  const measure = document.createElement("canvas").getContext("2d")!;
  const font = "Inter, system-ui, sans-serif";
  let width = image.width;
  let y = 0;
  function line(value: string, size: number, bold = false, color = "#52677a") {
    if (!value) return;
    const text = document.createElementNS(ns, "text");
    const weight = bold ? "600" : "400";
    measure.font = weight + " " + size + "px " + font;
    width = Math.max(
      width,
      Math.ceil(measure.measureText(value).width * 1.08) + 40,
    );
    text.setAttribute("xml:space", "preserve");
    text.setAttribute("font-family", font);
    text.setAttribute("font-weight", weight);
    text.setAttribute("font-size", String(size));
    text.setAttribute("fill", color);
    text.setAttribute("x", "18");
    text.setAttribute("y", String(y + size));
    text.textContent = value;
    svg.append(text);
    y += size + 8;
  }
  function rule() {
    const divider = document.createElementNS(ns, "line");
    divider.setAttribute("x2", "100%");
    divider.setAttribute("y1", String(y));
    divider.setAttribute("y2", String(y));
    divider.setAttribute("stroke", "#d7dee6");
    svg.append(divider);
  }
  if (layout.heading) {
    y += 14;
    line(layout.heading, 20, true, "#24313d");
    line(layout.subtitle, 13);
    y += 6;
    rule();
  }
  diagram.setAttribute("y", String(y));
  diagram.setAttribute("overflow", "hidden");
  svg.append(diagram);
  y += image.height;
  if (layout.legend.length || layout.footer || layout.warning) {
    rule();
    y += 10;
    line(layout.warning, 13, true, "#984507");
    let row = "";
    measure.font = "400 13px " + font;
    for (const item of layout.legend) {
      const joined = row ? row + "   ·   " + item : item;
      if (row && measure.measureText(joined).width > width - 40) {
        line(row, 13);
        row = item;
      } else row = joined;
    }
    line(row, 13);
    line(layout.footer, 12);
    y += 6;
  }
  diagram.setAttribute("x", String((width - image.width) / 2));
  if (!layout.transparent) {
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("class", "interlis-export-background");
    bg.setAttribute("width", "100%");
    bg.setAttribute("height", "100%");
    bg.setAttribute("fill", "#fff");
    svg.prepend(bg);
  }
  svg.setAttribute("viewBox", "0 0 " + width + " " + y);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(y));
  return {
    ...image,
    width,
    height: y,
    viewBox: { x: 0, y: 0, width, height: y },
    svg: new XMLSerializer().serializeToString(svg),
  };
}

// Canvas supplies a complete PNG. Insert an uncompressed UTF-8 iTXt chunk before IEND.
function pngWithMetadata(bytes: Uint8Array, json: string) {
  const payload = new TextEncoder().encode("iTXtINTERLIS\0\0\0\0\0" + json);
  const chunk = new Uint8Array(payload.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length - 4);
  chunk.set(payload, 4);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(payload.length + 4, ~crc);
  return new Blob([bytes.slice(0, -12), chunk, bytes.slice(-12)], {
    type: "image/png",
  });
}
