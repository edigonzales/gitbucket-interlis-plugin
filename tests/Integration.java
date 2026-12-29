package ili;

import guru.interlis.repository.*;
import guru.interlis.source.SourceId;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.eclipse.jgit.api.Git;

public class Integration {
  static final String src = "Baum.ili";
  static final String base = "https://models.example.invalid/";
  static final String index =
      """
      <TRANSFER xmlns="http://www.interlis.ch/INTERLIS2.3"><DATASECTION>
      <IliRepository20.RepositoryIndex BID="b1"><IliRepository20.RepositoryIndex.ModelMetadata TID="1">
      <Name>Baumkataster</Name><SchemaLanguage>ili2_4</SchemaLanguage><File>Baum.ili</File>
      <Version>2026-12-24</Version></IliRepository20.RepositoryIndex.ModelMetadata></IliRepository20.RepositoryIndex>
      </DATASECTION></TRANSFER>
      """;
  static final String child =
      """
      INTERLIS 2.4;
      MODEL Archiv (de) AT "https://example.org" VERSION "2026-12-25" =
      IMPORTS Baumkataster;
      TOPIC Historie =
      CLASS Alt EXTENDS Baumkataster.Bestand.Objekt =
        Zeit : TEXT;
      END Alt;
      END Historie;
      END Archiv.
      """;

  public static void main(String[] args) throws Exception {
    var temp = Path.of(args[0]);
    var text = Files.readString(Path.of("tests/models/Baum.ili"));
    try (var git = Git.init().setDirectory(temp.toFile()).call();
        var engine = new Engine(temp)) {
      var dir = git.getRepository().getDirectory();
      Files.writeString(temp.resolve(src), text);
      Files.writeString(temp.resolve("unrelated.ili"), "Broken syntax");
      git.add().addFilepattern(".").call();
      var rev =
          git.commit().setAuthor("Test", "test@example.invalid").setMessage("seed").call().name();
      assert Engine.commit(dir, "HEAD").equals(rev);
      long start = System.nanoTime();
      try (var threads = Executors.newFixedThreadPool(8)) {
        var jobs = new ArrayList<Future<Models.Result>>();
        for (int i = 0; i < 12; i++) jobs.add(threads.submit(() -> engine.analyze(dir, rev, src)));
        var value = jobs.getFirst().get();
        for (var job : jobs) assert job.get() == value;
        assert value.schema() != null : value.data("de").get("diagnostics");
        System.out.println(
            "12 concurrent requests in " + (System.nanoTime() - start) / 1000000 + " ms");
        var visible = new HashSet<String>();
        value.document().nodes().forEach(n -> visible.add(n.canonicalName()));
        assert visible.size() == 3;
        String diagram = value.plant(visible, Set.of(), "OWN_AND_INHERITED", false, false);
        assert diagram.startsWith(
                "@startuml\n"
                    + "package \"Baumkataster\" as P1 {\n"
                    + "  package \"Bestand\" as P2 {\n"
                    + "    class \"Objekt\"")
            : diagram;
        assert !diagram.contains("skinparam") && !diagram.contains("hide ");
        assert diagram.contains("N1 <|-- N2");
        assert value.data("de").get("versions").toString().contains("2026-12-24");
        assert diagram.contains("BaumKontrolle") && !diagram.contains("TEXT") : diagram;
        assert !value.plant(visible, Set.of(), "NONE", true, false).contains("Hoehe");
        for (String l : List.of("de", "en", "fr", "it"))
          for (String f : List.of("catalog", "html", "md", "docx"))
            assert (f.equals("catalog")
                        ? value.output(f, l)
                        : CatalogueExport.render(value, f, l, rev, src, text, ""))
                    .length
                > 128;
        for (boolean linked : List.of(false, true)) {
          byte[] word =
              CatalogueExport.render(
                  value,
                  "docx",
                  "de",
                  rev,
                  src,
                  text,
                  linked ? "https://example.invalid/demo/repo" : "");
          Map<String, String> parts = new HashMap<>();
          try (var zip = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(word))) {
            for (var part = zip.getNextEntry(); part != null; part = zip.getNextEntry()) {
              parts.put(
                  part.getName(),
                  new String(zip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            }
          }
          var main = parts.get("word/document.xml");
          assert main.contains("landscape")
              && main.contains("w:tblHeader")
              && main.contains("w:bookmarkStart");
          assert main.contains("Geerbt von") && main.contains("w:anchor") && main.contains(" TOC ");
          var links = parts.get("word/_rels/document.xml.rels");
          assert links.contains("External") == linked;
          assert links.contains("/blob/" + rev + "/Baum.ili#L8") == linked;
          assert links.contains("element=Baumkataster.Bestand.Baum") == linked;
        }
        engine.save(engine.settings());
        assert engine.analyze(dir, rev, src) != value;
      }
      Files.writeString(temp.resolve(src), child);
      git.add().addFilepattern(src).call();
      var next =
          git.commit().setAuthor("Test", "test@example.invalid").setMessage("change").call().name();
      assert Engine.source(dir, rev, src).equals(text);
      var partial = engine.analyze(dir, next, src);
      assert partial.schema() == null
          && partial.document() != null
          && !partial.diagnostics().isEmpty();
      assert partial.document().nodes().stream().anyMatch(n -> n.label().equals("Alt"));
      var local =
          Models.compile(
              Map.of("main.ili", child, src, text),
              "main.ili",
              List.of(base),
              () -> false,
              (a, b, c) -> {
                throw new AssertionError("Local import fetched");
              });
      assert local.schema() != null : local.data("en").get("diagnostics");
      String imported =
          new String(CatalogueExport.render(local, "md", "en", rev, "main.ili", child, ""));
      assert imported.contains("Baumkataster.Bestand.Objekt (imported)")
          && !imported.contains("## Ⓜ Baumkataster");
      assert imported.contains("| Baum.ili | 1 |") && imported.contains("| main.ili | 1 |");
      Files.write(Path.of("build/local.json"), local.output("diagram", "en"));
      Files.write(Path.of("build/local-catalog.json"), local.output("catalog", "en"));
      Files.write(Path.of("build/partial.json"), partial.output("diagram", "en"));
      var multi =
          Models.compile(
              Map.of(src, text + child.substring(child.indexOf("MODEL Archiv"))),
              src,
              List.of(),
              () -> false,
              (a, b, c) -> {
                throw new AssertionError();
              });
      assert multi.schema() != null : multi.data("en").get("diagnostics");
      String packages =
          multi.plant(
              Set.of("Baumkataster.Bestand.Objekt", "Archiv.Historie.Alt"),
              Set.of(),
              "NONE",
              true,
              true);
      assert packages.contains("package \"Archiv\"") && packages.contains("package \"Historie\"")
          : packages;
      assert packages.contains("package \"Bestand\"") && packages.contains("N1 <|-- N2") : packages;
      assert !packages.contains("class \"Kontrolle\"");
      assert !multi
          .plant(Set.of("Archiv.Historie.Alt"), Set.of(), "NONE", true, false)
          .contains("package \"Baumkataster\"");
      Files.writeString(Path.of("build/packages-multi.puml"), packages);
      var markdown = new String(CatalogueExport.render(multi, "md", "de", rev, src, text, ""));
      assert markdown.indexOf("## Ⓜ Baumkataster") >= 0
          && markdown.indexOf("## Ⓜ Archiv") > markdown.indexOf("## Ⓜ Baumkataster");
      assert markdown.contains("Geerbt von [Objekt](#baumkataster-bestand-objekt)")
          && !markdown.contains("NONE ");
      assert markdown.contains(rev) && markdown.contains(multi.document().snapshotId().value());
      Files.write(
          Path.of("build/export.html"),
          CatalogueExport.render(multi, "html", "de", rev, src, text, ""));
      Files.write(Path.of("build/multi.json"), multi.output("diagram", "en"));
      Files.write(Path.of("build/multi-catalog.json"), multi.output("catalog", "en"));
      String longName = "ObjektMitSehrLangemNamenFuerDieDarstellungImObjektkatalog";
      String twin =
          text.replace(
                  "END Baumkataster.",
                  "TOPIC Zweites = CLASS Baum = END Baum; CLASS "
                      + longName
                      + " = END "
                      + longName
                      + "; END Zweites; END Baumkataster.")
              .replace("Ein Baum im öffentlichen Raum.", "Text | &lt; <script>alert(1)</script>");
      var duplicate =
          Models.compile(
              Map.of(src, twin),
              src,
              List.of(),
              () -> false,
              (a, b, c) -> {
                throw new AssertionError();
              });
      assert duplicate.schema() != null : duplicate.data("de").get("diagnostics");
      String html = new String(CatalogueExport.render(duplicate, "html", "de", rev, src, twin, ""));
      assert html.contains("#baumkataster-zweites-baum")
          && html.contains("#baumkataster-bestand-baum");
      assert html.contains(longName) && !html.contains("<script>alert(1)");
      var external =
          Models.compile(
              Map.of("main.ili", child),
              "main.ili",
              List.of(base),
              () -> false,
              (a, b, c) -> {
                String data = a.location().equals(base + src) ? text : index;
                return new LoadedSource(
                    new SourceId(a.location()),
                    data,
                    ContentDigest.sha256(data.getBytes(java.nio.charset.StandardCharsets.UTF_8))
                        .value(),
                    "fixture");
              });
      assert external.schema() != null : external.issue() + external.data("en").get("diagnostics");
      var locked =
          Models.compile(
              Map.of(src, text, src + ".lock.xml", "<invalid/>"), src, List.of(), () -> false);
      assert locked.schema() == null && locked.issue().equals("INVALID_LOCK");
      System.out.println("Integration passed");
    }
  }
}
