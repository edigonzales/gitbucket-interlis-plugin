import type { TokenStream } from "prismjs";
import { tokenize } from "./generated/prism-core.cjs";
import { interlis } from "./interlis";
import { escapeHtml } from "./ui";

// Tokenize before splitting so a comment spanning several line anchors
// remains a comment. Only the grammar supplies class names.
export function highlightLines(source: string): string[] {
  const lines = [""];
  function append(stream: TokenStream, type?: string) {
    if (Array.isArray(stream)) {
      for (const item of stream) append(item, type);
    } else if (typeof stream === "string") {
      let first = true;
      for (const part of stream.split(/\r\n?|\n/)) {
        if (!first) lines.push("");
        first = false;
        if (!part) continue;
        const text = escapeHtml(part);
        lines[lines.length - 1] += type
          ? `<span class="ili-${type}">${text}</span>`
          : text;
      }
    } else {
      append(stream.content, stream.type);
    }
  }
  append(tokenize(source, interlis));
  return lines;
}
