package ili;

import static ili.CatalogueExport.*;
import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.*;
import java.security.*;
import java.util.*;

final class CatalogueHtml {
  private static byte[] resource(String name) throws IOException {
    try (var in = CatalogueHtml.class.getResourceAsStream(name)) {
      return in.readAllBytes();
    }
  }

  private static String base64(byte[] data) {
    return Base64.getEncoder().encodeToString(data);
  }

  private static String stylesheet() throws IOException {
    return new String(resource("catalogue.css"), UTF_8)
        .replace("INTER_DATA", base64(resource("InterVariable.woff2")))
        .replace("MONO_DATA", base64(resource("OpenMono-Regular.ttf")));
  }

  private static String icon(Entry e) {
    return e.glyph().isBlank()
        ? ""
        : "<span class=icon title=\""
            + xml(e.kind())
            + "\" aria-label=\""
            + xml(e.kind())
            + "\">"
            + e.glyph()
            + "</span>";
  }

  private static void runs(StringBuilder out, List<Run> runs) {
    for (var run : runs) {
      if (!run.href().isEmpty()) out.append("<a href=\"" + xml(run.href()) + "\">");
      out.append(xml(run.text()));
      if (!run.href().isEmpty()) out.append("</a>");
    }
  }

  private static void blocks(StringBuilder out, List<Block> blocks) {
    for (var b : blocks) {
      if (b instanceof Line line) {
        String tag =
            switch (line.style()) {
              case "heading" -> "h5";
              case "code" -> "pre";
              default -> "p";
            };
        out.append("<" + tag + " class=" + line.style() + ">");
        runs(out, line.runs());
        out.append("</" + tag + ">");
      } else if (b instanceof Table table) {
        out.append("<div class=wrap><table><thead><tr>");
        for (var h : table.headings()) out.append("<th scope=col>" + xml(h) + "</th>");
        out.append("</tr></thead><tbody>");
        for (var row : table.rows()) {
          if (row.size() < table.headings().size()) {
            out.append(
                "</tbody><tbody><tr><th scope=rowgroup colspan=" + table.headings().size() + ">");
            runs(out, row.getFirst());
            out.append("</th></tr>");
          } else {
            out.append("<tr>");
            for (int i = 0; i < row.size(); i++) {
              out.append(i == 0 ? "<th scope=row>" : "<td>");
              runs(out, row.get(i));
              out.append(i == 0 ? "</th>" : "</td>");
            }
            out.append("</tr>");
          }
        }
        out.append("</tbody></table></div>");
      }
    }
  }

  static byte[] render(CatalogueExport c) throws IOException {
    String js = new String(resource("catalogue.js"), UTF_8).replace("\r\n", "\n");
    String hash;
    try {
      hash = base64(MessageDigest.getInstance("SHA-256").digest(js.getBytes(UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new AssertionError(e);
    }
    var out =
        new StringBuilder(
            "<!doctype html><html lang="
                + c.lang
                + "><meta charset=UTF-8><meta name=viewport content=\"width=device-width,"
                + " initial-scale=1\">");
    out.append(
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri"
            + " 'none'; font-src data:; style-src 'unsafe-inline'; script-src 'sha256-"
            + hash
            + "'\">");
    out.append("<title>" + xml(c.title + " · " + c.models) + "</title><style>")
        .append(stylesheet())
        .append("</style><body>");
    out.append(
        "<nav aria-label=\""
            + c.t("tree")
            + "\"><details open><summary>"
            + c.t("tree")
            + "</summary><div class=search hidden><input aria-label=\""
            + c.t("search")
            + "\" placeholder=\""
            + c.t("search")
            + "\"><button hidden aria-label=\""
            + c.t("clearSearch")
            + "\">×</button></div><div class=tree>");
    var toc = new StringBuilder("<div class=toc><h2>" + c.t("contents") + "</h2>");
    for (var e : c.entries) {
      String link =
          "<a href=\"#"
              + e.id()
              + "\" class=l"
              + e.level()
              + ">"
              + icon(e)
              + "<span>"
              + xml(e.name())
              + "<small>"
              + xml(e.path())
              + "</small></span></a>";
      out.append(link);
      if (e.level() < 3) toc.append(link);
    }
    out.append(
            "</div></details></nav><main><header><h1>"
                + c.title
                + "</h1><strong>"
                + xml(c.models)
                + "</strong><p class=meta>"
                + xml(c.metadata)
                + "</p></header>")
        .append(toc)
        .append("</div>");
    for (var e : c.entries) {
      int h = e.level() + 1;
      out.append(
          "<section id=\""
              + e.id()
              + "\"><h"
              + h
              + ">"
              + icon(e)
              + xml(e.name())
              + "</h"
              + h
              + ">");
      if (!e.path().isEmpty()) out.append("<small>" + xml(e.path()) + "</small>");
      blocks(out, e.blocks());
      out.append("</section>");
    }
    out.append("<footer><h2>" + c.t("technical") + "</h2>");
    blocks(out, c.appendix);
    out.append("</footer></main><script>").append(js).append("</script>");
    for (String file : List.of("Inter-OFL.txt", "OpenMono-OFL.txt"))
      out.append("<!-- ")
          .append(new String(resource(file), UTF_8).replace("--", "- -"))
          .append(" -->");
    return out.append("</body></html>").toString().getBytes(UTF_8);
  }
}
