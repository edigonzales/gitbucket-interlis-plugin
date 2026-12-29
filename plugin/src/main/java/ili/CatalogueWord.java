package ili;

import static ili.CatalogueExport.*;
import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.*;
import java.util.*;
import java.util.zip.*;

/** Minimal WordprocessingML package with native navigation, fields and editable tables. */
final class CatalogueWord {
  private static final String W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  private static final String R =
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  private static final String NS = " xmlns:w=\"" + W + "\" xmlns:r=\"" + R + "\"";
  private static final String REL =
      "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">";
  private static final String TYPES =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  private static final int WIDTH = 14998;
  private final Map<String, String> bookmarks = new HashMap<>();
  private final StringBuilder relationships = new StringBuilder(REL);
  private int next = 0;

  private static String relationship(String id, String type, String target, boolean external) {
    return "<Relationship Id=\""
        + id
        + "\" Type=\""
        + R
        + "/"
        + type
        + "\" Target=\""
        + xml(target)
        + "\""
        + (external ? " TargetMode=\"External\"" : "")
        + "/>";
  }

  private static String text(String s) {
    return "<w:t xml:space=\"preserve\">"
        + xml(s).replaceAll("\\R", "</w:t><w:br/><w:t xml:space=\"preserve\">")
        + "</w:t>";
  }

  private String runs(List<Run> runs) {
    var out = new StringBuilder();
    for (var run : runs) {
      if (run.href().isEmpty()) out.append("<w:r>" + text(run.text()) + "</w:r>");
      else {
        if (run.href().startsWith("#"))
          out.append("<w:hyperlink w:anchor=\"" + bookmarks.get(run.href().substring(1)) + "\">");
        else {
          String id = "link" + (++next);
          relationships.append(relationship(id, "hyperlink", run.href(), true));
          out.append("<w:hyperlink r:id=\"" + id + "\">");
        }
        out.append(
            "<w:r><w:rPr><w:color w:val=\"225E96\"/></w:rPr>"
                + text(run.text())
                + "</w:r></w:hyperlink>");
      }
    }
    return out.toString();
  }

  private static String p(String style, String content) {
    return "<w:p><w:pPr><w:pStyle w:val=\"" + style + "\"/></w:pPr>" + content + "</w:p>";
  }

  private static String plain(String style, String value) {
    return p(style, "<w:r>" + text(value) + "</w:r>");
  }

  private static String style(
      String id, String name, int size, String color, boolean bold, int before, int level) {
    return "<w:style w:type=\"paragraph\" w:styleId=\""
        + id
        + "\"><w:name w:val=\""
        + name
        + "\"/>"
        + (id.equals("Normal") ? "" : "<w:basedOn w:val=\"Normal\"/>")
        + "<w:qFormat/><w:pPr>"
        + (level > 0
                || id.equals("Column")
                || id.equals("Group")
                || id.equals("Lead")
                || id.equals("Path")
            ? "<w:keepNext/>"
            : "")
        + "<w:spacing w:before=\""
        + before
        + "\" w:after=\"85\"/>"
        + (level > 0 ? "<w:outlineLvl w:val=\"" + (level - 1) + "\"/>" : "")
        + "</w:pPr><w:rPr>"
        + (id.equals("Code") ? "<w:rFonts w:ascii=\"Courier New\" w:hAnsi=\"Courier New\"/>" : "")
        + (bold ? "<w:b/>" : "")
        + "<w:color w:val=\""
        + color
        + "\"/><w:sz w:val=\""
        + size
        + "\"/></w:rPr></w:style>";
  }

  private static String styles() {
    String ink = "24313D", muted = "52677A";
    var s =
        new StringBuilder(
            "<w:styles"
                + NS
                + "><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\""
                + " w:hAnsi=\"Calibri\"/></w:rPr></w:rPrDefault></w:docDefaults>");
    s.append(style("Normal", "Normal", 21, ink, false, 0, 0));
    s.append(style("Title", "Title", 40, ink, true, 0, 0));
    for (int i = 1; i <= 4; i++)
      s.append(style("Heading" + i, "heading " + i, 34 - i * 3, ink, true, i == 4 ? 130 : 230, i));
    s.append(style("Meta", "Metadata", 19, muted, false, 0, 0));
    s.append(style("Path", "Element path", 19, muted, false, 0, 0));
    s.append(style("Lead", "Element introduction", 21, ink, false, 0, 0));
    s.append(style("Code", "Code", 19, ink, false, 30, 0));
    s.append(style("Column", "Table header", 20, ink, true, 75, 0));
    s.append(style("Group", "Inherited", 20, muted, false, 75, 0));
    s.append(style("Cell", "Table text", 20, ink, false, 75, 0));
    return s.append("</w:styles>").toString();
  }

  private String table(Table table) {
    int n = table.headings().size();
    var out =
        new StringBuilder(
            "<w:tbl><w:tblPr><w:tblW w:w=\""
                + WIDTH
                + "\" w:type=\"dxa\"/><w:tblBorders><w:bottom w:val=\"single\" w:sz=\"5\""
                + " w:color=\"D6DFE7\"/><w:insideH w:val=\"single\" w:sz=\"4\""
                + " w:color=\"D6DFE7\"/></w:tblBorders><w:tblLayout"
                + " w:type=\"fixed\"/></w:tblPr><w:tblGrid>");
    int[] widths =
        switch (n) {
          case 2 -> new int[] {6000, 8998};
          case 3 -> new int[] {4200, 7300, 3498};
          case 4 -> new int[] {3050, 4900, 2350, 4698};
          default -> new int[] {WIDTH};
        };
    for (int w : widths) out.append("<w:gridCol w:w=\"" + w + "\"/>");
    out.append("</w:tblGrid>");
    for (int i = -1; i < table.rows().size(); i++) {
      var row =
          i < 0
              ? table.headings().stream().map(h -> List.of(new Run(h))).toList()
              : table.rows().get(i);
      boolean group = row.size() < n;
      out.append("<w:tr><w:trPr><w:cantSplit/>" + (i < 0 ? "<w:tblHeader/>" : "") + "</w:trPr>");
      for (int j = 0; j < row.size(); j++) {
        out.append(
            "<w:tc><w:tcPr><w:tcW w:w=\"" + (group ? WIDTH : widths[j]) + "\" w:type=\"dxa\"/>");
        if (group) out.append("<w:gridSpan w:val=\"" + n + "\"/>");
        if (i < 0 || group) out.append("<w:shd w:fill=\"" + (group ? "F2F6FA" : "E3EDF6") + "\"/>");
        out.append(
            "</w:tcPr>"
                + p(group ? "Group" : i < 0 ? "Column" : "Cell", runs(row.get(j)))
                + "</w:tc>");
      }
      out.append("</w:tr>");
    }
    return out.append("</w:tbl>").toString();
  }

  private void blocks(StringBuilder out, List<Block> blocks) {
    int firstTable = 0;
    while (firstTable < blocks.size() && !(blocks.get(firstTable) instanceof Table)) firstTable++;
    for (int i = 0; i < blocks.size(); i++) {
      var block = blocks.get(i);
      if (block instanceof Table t) out.append(table(t));
      else if (block instanceof Line line)
        out.append(
            p(
                switch (line.style()) {
                  case "meta" -> "Meta";
                  case "heading" -> "Heading4";
                  case "code" -> "Code";
                  default -> i < firstTable && firstTable < blocks.size() ? "Lead" : "Normal";
                },
                runs(line.runs())));
    }
  }

  private String document(CatalogueExport c) {
    var out = new StringBuilder("<w:document" + NS + "><w:body>");
    out.append(
        plain("Title", c.title)
            + plain("Normal", c.models)
            + plain("Meta", c.metadata)
            + plain("Heading4", c.t("contents")));
    int num = 0;
    for (var e : c.entries) bookmarks.put(e.id(), "entry" + (++num));
    var toc = c.entries.stream().filter(e -> e.level() < 3).toList();
    for (var e : toc) {
      String field =
          e == toc.getFirst()
              ? "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText"
                  + " xml:space=\"preserve\"> TOC \\o &quot;1-2&quot; \\h \\z"
                  + " </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>"
              : "";
      out.append(
          p(
              "Normal",
              field
                  + runs(
                      List.of(new Run((e.level() == 2 ? "      " : "") + e.name(), "#" + e.id())))
                  + (e == toc.getLast() ? "<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>" : "")));
    }
    num = 0;
    for (var e : c.entries) {
      num++;
      out.append(
          p(
              "Heading" + e.level(),
              "<w:bookmarkStart w:id=\""
                  + num
                  + "\" w:name=\""
                  + bookmarks.get(e.id())
                  + "\"/><w:r><w:rPr><w:rFonts w:ascii=\"Segoe UI Symbol\" w:hAnsi=\"Segoe UI"
                  + " Symbol\"/><w:b w:val=\"0\"/><w:color w:val=\"235E95\"/></w:rPr>"
                  + text(e.symbol())
                  + "</w:r><w:r>"
                  + text(" " + e.name())
                  + "</w:r><w:bookmarkEnd w:id=\""
                  + num
                  + "\"/>"));
      if (!e.path().isEmpty()) out.append(plain("Path", e.path()));
      blocks(out, e.blocks());
    }
    out.append(plain("Heading4", c.t("technical")));
    blocks(out, c.appendix);
    return out.append(
            """
            <w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/>
            <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
            <w:pgMar w:top="990" w:right="920" w:bottom="990" w:left="920" w:header="440" w:footer="440" w:gutter="0"/>
            </w:sectPr></w:body></w:document>
            """)
        .toString();
  }

  private static void part(ZipOutputStream zip, String name, String content) throws IOException {
    zip.putNextEntry(new ZipEntry(name));
    zip.write(content.getBytes(UTF_8));
    zip.closeEntry();
  }

  byte[] render(CatalogueExport c) throws IOException {
    var bytes = new ByteArrayOutputStream();
    try (var zip = new ZipOutputStream(bytes)) {
      String types =
          "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default"
              + " Extension=\"rels\""
              + " ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>";
      for (String name : List.of("document", "styles", "header", "footer")) {
        types +=
            "<Override PartName=\"/word/"
                + name
                + ".xml\" ContentType=\""
                + TYPES
                + (name.equals("document") ? "document.main" : name)
                + "+xml\"/>";
        if (!name.equals("document"))
          relationships.append(relationship(name, name, name + ".xml", false));
      }
      part(zip, "[Content_Types].xml", types + "</Types>");
      part(
          zip,
          "_rels/.rels",
          REL
              + relationship("doc", "officeDocument", "word/document.xml", false)
              + "</Relationships>");
      part(zip, "word/styles.xml", styles());
      part(zip, "word/header.xml", "<w:hdr" + NS + ">" + plain("Meta", c.models) + "</w:hdr>");
      part(
          zip,
          "word/footer.xml",
          "<w:ftr"
              + NS
              + ">"
              + p(
                  "Meta",
                  "<w:r>" + text(c.title + "   ·   ") + "</w:r><w:fldSimple w:instr=\"PAGE\"/>")
              + "</w:ftr>");
      part(zip, "word/document.xml", document(c));
      part(zip, "word/_rels/document.xml.rels", relationships + "</Relationships>");
    }
    return bytes.toByteArray();
  }
}
