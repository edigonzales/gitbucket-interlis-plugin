package ili;

import static ili.CatalogueExport.*;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

final class CatalogueMarkdown {
  private static String escape(String s) {
    return s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replaceAll("([\\\\`*_{}\\[\\]|~#!])", "\\\\$1")
        .replaceAll("\\R", "<br>");
  }

  private static String runs(List<Run> runs) {
    return runs.stream()
        .map(
            r ->
                r.href().isEmpty()
                    ? escape(r.text())
                    : "["
                        + escape(r.text())
                        + "]("
                        + r.href().replace("(", "%28").replace(")", "%29")
                        + ")")
        .collect(Collectors.joining());
  }

  private static void blocks(StringBuilder out, List<Block> blocks) {
    for (var block : blocks) {
      if (block instanceof Line line) {
        if (line.style().equals("code")) {
          var code = line.runs().getFirst().text();
          String fence = "```";
          while (code.contains(fence)) fence += "`";
          out.append(fence + "\n" + code + "\n" + fence);
        } else out.append(line.style().equals("heading") ? "##### " : "").append(runs(line.runs()));
      } else if (block instanceof Table table) {
        int n = table.headings().size();
        out.append("| " + String.join(" | ", table.headings()) + " |\n|" + " --- |".repeat(n));
        for (var row : table.rows()) {
          out.append("\n| ");
          for (int i = 0; i < n; i++)
            out.append(i < row.size() ? runs(row.get(i)) : "").append(i + 1 == n ? " |" : " | ");
        }
      }
      out.append("\n\n");
    }
  }

  static byte[] render(CatalogueExport c) {
    var out =
        new StringBuilder(
            "# "
                + c.title
                + "\n\n**"
                + escape(c.models)
                + "**\n\n"
                + escape(c.metadata)
                + "\n\n## "
                + c.t("contents")
                + "\n\n");
    for (var e : c.entries)
      if (e.level() < 3)
        out.append(
            (e.level() == 2 ? "  " : "") + "- [" + escape(e.name()) + "](#" + e.id() + ")\n");
    for (var e : c.entries) {
      out.append(
          "\n<a id=\""
              + e.id()
              + "\"></a>\n\n"
              + "#".repeat(e.level() + 1)
              + " "
              + e.symbol()
              + " "
              + escape(e.name())
              + "\n\n");
      if (!e.path().isBlank()) out.append("*" + escape(e.path()) + "*\n\n");
      blocks(out, e.blocks());
    }
    out.append("## " + c.t("technical") + "\n\n");
    blocks(out, c.appendix);
    return out.toString().getBytes(StandardCharsets.UTF_8);
  }
}
