package ili;

import com.fasterxml.jackson.databind.JsonNode;
import guru.interlis.documentation.DocumentationDocument.*;
import guru.interlis.model.*;
import guru.interlis.projection.DiagramNode;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Stream;

/** Build one ordered catalogue. Format writers only handle presentation and link syntax. */
public final class CatalogueExport {
  record Run(String text, String href) {
    Run(String text) {
      this(text, "");
    }
  }

  interface Block {}

  record Line(String style, List<Run> runs) implements Block {
    Line(String style, String text) {
      this(style, List.of(new Run(text)));
    }
  }

  record Table(List<String> headings, List<List<List<Run>>> rows) implements Block {}

  record Entry(
      String id,
      int level,
      String glyph,
      String kind,
      String name,
      String path,
      List<Block> blocks) {
    String symbol() {
      return glyph.isEmpty() ? "" : Character.toString(0x24B6 + glyph.charAt(0) - 'A');
    }
  }

  final List<Entry> entries = new ArrayList<>();
  final List<Block> appendix = new ArrayList<>();
  final String lang, title, models, metadata;
  private final int locale;
  private final Map<String, Section> index = new HashMap<>();
  private final Map<String, String> ids = new HashMap<>();
  private final Map<String, Set<String>> derived = new HashMap<>(),
      uses = new HashMap<>(),
      children = new HashMap<>();
  private final Map<String, Set<List<Run>>> associations = new HashMap<>();
  private static final JsonNode labels = translations();

  private static JsonNode translations() {
    try (var in = CatalogueExport.class.getResourceAsStream("assets/catalogue.json")) {
      return Models.JSON.readTree(in);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  String t(String key) {
    return labels.required("labels").required(key).required(locale).asText();
  }

  static String xml(String s) {
    return s.replaceAll("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\ufffe\\uffff]", "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;");
  }

  static String leaf(String s) {
    return s.substring(s.lastIndexOf('.') + 1);
  }

  static String parent(String s) {
    return s.substring(0, Math.max(0, s.lastIndexOf('.')));
  }

  static String encode(String s) {
    return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
  }

  public static byte[] render(
      Models.Result result,
      String format,
      String lang,
      String rev,
      String path,
      String source,
      String repository)
      throws IOException {
    var c = new CatalogueExport(result, lang, rev, path, source, repository);
    return switch (format) {
      case "html" -> CatalogueHtml.render(c);
      case "md" -> CatalogueMarkdown.render(c);
      case "docx" -> new CatalogueWord().render(c);
      default -> throw new IllegalArgumentException(format);
    };
  }

  private CatalogueExport(
      Models.Result result,
      String lang,
      String rev,
      String path,
      String source,
      String repository) {
    this.lang = lang;
    locale =
        Arrays.asList(Models.JSON.convertValue(labels.get("langs"), String[].class)).indexOf(lang);
    title = t("catalog");
    var doc = result.catalog(lang);
    var graph = result.schema().semanticGraph();
    var versions = new LinkedHashMap<String, String>();
    var languages = new LinkedHashSet<String>();
    var taken = new HashSet<String>();
    for (var s : doc.sections()) {
      index.put(s.name(), s);
      index.put(s.id(), s);
      String slug = s.name().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]+", "-");
      String id = slug;
      for (int n = 2; !taken.add(id); n++) id = slug + "-" + n;
      ids.put(s.name(), id);
      add(children, parent(s.name()), s.name());
      if (s.kind().equals("MODEL")
          && graph.symbol(new SymbolId(s.id())).orElse(null) instanceof ModelSymbol m) {
        versions.put(s.name(), m.modelVersion());
        languages.add(m.header().languageVersion().literal());
      }
    }
    models =
        String.join(
            ", ",
            versions.entrySet().stream()
                .map(e -> (e.getKey() + " " + e.getValue()).strip())
                .toList());
    metadata =
        "INTERLIS "
            + String.join(", ", languages)
            + "  ·  "
            + path
            + "  ·  "
            + t("created")
            + " "
            + LocalDate.now();
    for (var s : doc.sections()) {
      if (!s.base().isBlank()) add(derived, canonical(s.base()), s.name());
      for (var member : s.members())
        if (!member.kind().equals("ROLE"))
          for (String key : member.references())
            if (index.containsKey(key) && index.get(key) != s) add(uses, canonical(key), s.name());
    }
    var nodes = new HashMap<String, DiagramNode>();
    var diagram = new HashSet<String>();
    result.document().containers().forEach(c -> diagram.add(c.canonicalName()));
    result
        .document()
        .nodes()
        .forEach(
            n -> {
              nodes.put(n.id(), n);
              diagram.add(n.canonicalName());
            });
    for (var edge : result.document().edges()) {
      var origin = edge.origin().map(o -> index.get(o.symbol().value())).orElse(null);
      if (origin != null) diagram.add(origin.name());
      if (!Set.of("ASSOCIATION", "ASSOCIATION_ROLE").contains(edge.kind().name())) continue;
      var a = nodes.get(edge.source().elementId());
      var b = nodes.get(edge.target().elementId());
      if (a == null || b == null) continue;
      for (var from : List.of(a, b)) {
        if (from.kind().name().equals("ASSOCIATION")) continue;
        var runs = new ArrayList<Run>();
        if (edge.kind().name().equals("ASSOCIATION") && !edge.label().isBlank()) {
          runs.add(origin == null ? new Run(edge.label()) : ref(origin.name()));
          runs.add(new Run(" → "));
        }
        runs.add(ref((from == a ? b : a).canonicalName()));
        associations.computeIfAbsent(from.canonicalName(), k -> new LinkedHashSet<>()).add(runs);
      }
    }
    String blob = "";
    int[] lines = {};
    if (!repository.isEmpty()) {
      var uri = URI.create(repository);
      if (uri.getHost() == null
          || !Set.of("http", "https").contains(uri.getScheme())
          || uri.getUserInfo() != null) throw new IllegalArgumentException("Repository URL");
      blob = repository + "/blob/" + rev + "/" + encode(path).replace("%2F", "/");
      lines =
          java.util.stream.IntStream.range(0, source.length())
              .filter(i -> source.charAt(i) == '\n')
              .toArray();
    }
    for (var s : doc.sections()) {
      String name = s.name(), container = parent(name);
      int level = s.kind().equals("MODEL") ? 1 : s.kind().equals("TOPIC") ? 2 : 3;
      var kind = labels.get("kinds").path(s.kind());
      var blocks = new ArrayList<Block>();
      entries.add(
          new Entry(
              ids.get(name),
              level,
              kind.path(0).asText(""),
              kind.path(locale + 1).asText(s.kind()),
              leaf(name),
              container,
              blocks));
      if (versions.containsKey(name) && !versions.get(name).isBlank())
        blocks.add(new Line("meta", t("versionLabel") + " " + versions.get(name)));
      if (s.abstractType()) blocks.add(new Line("meta", t("abstractLabel")));
      if (!s.description().isBlank()) blocks.add(new Line("body", s.description()));
      if (!s.type().isBlank()) blocks.add(new Line("code", s.type()));
      if (!s.base().isBlank()) relation(blocks, "superclass", List.of(s.base()));
      var subs = derived.getOrDefault(name, Set.of());
      relation(blocks, subs.size() > 1 ? "subclasses" : "subclass", subs);
      var links = associations.getOrDefault(name, Set.of());
      if (!links.isEmpty())
        blocks.add(
            new Line(
                "body", join(t(links.size() > 1 ? "associations" : "association") + " · ", links)));
      relation(blocks, "usedBy", uses.getOrDefault(name, Set.of()));
      relation(blocks, "contents", children.getOrDefault(name, Set.of()));
      table(blocks, s, false);
      table(blocks, s, true);
      if (!s.constraints().isEmpty()) {
        blocks.add(new Line("heading", t("conditions")));
        for (String code : s.constraints()) blocks.add(new Line("code", code));
      }
      if (!blob.isEmpty()) {
        var actions = new ArrayList<Run>();
        var range =
            graph
                .symbol(new SymbolId(s.id()))
                .flatMap(sym -> sym.header().nameRange())
                .orElse(null);
        if (range != null && path.equals(result.paths().get(range.source().value()))) {
          int pos = Arrays.binarySearch(lines, range.startOffset());
          actions.add(new Run(t("source"), blob + "#L" + (pos < 0 ? -pos : pos + 1)));
        }
        if (diagram.contains(name)) {
          if (!actions.isEmpty()) actions.add(new Run("  ·  "));
          actions.add(
              new Run(
                  t("diagram"),
                  blob
                      + "?ili=diagram&scope="
                      + encode(level < 3 ? name : container)
                      + (level < 3 ? "" : "&element=" + encode(name))));
        }
        if (!actions.isEmpty()) blocks.add(new Line("meta", actions));
      }
    }
    appendix.add(new Line("code", "Git · " + rev));
    appendix.add(new Line("code", "Snapshot · " + doc.snapshotId()));
    var rows = new ArrayList<List<List<Run>>>();
    new TreeMap<>(doc.sourceRevisions())
        .forEach(
            (key, value) ->
                rows.add(List.of(cell(result.paths().getOrDefault(key, key)), cell(value))));
    if (!rows.isEmpty()) appendix.add(new Table(List.of(t("file"), t("revision")), rows));
  }

  private static void add(Map<String, Set<String>> map, String key, String value) {
    map.computeIfAbsent(key, k -> new LinkedHashSet<>()).add(value);
  }

  private String canonical(String key) {
    return index.containsKey(key) ? index.get(key).name() : key;
  }

  private Run ref(String key) {
    String name = canonical(key);
    if (ids.containsKey(name)) return new Run(leaf(name), "#" + ids.get(name));
    return new Run(
        name
            + (name.contains(".")
                    && !name.startsWith("INTERLIS.")
                    && !index.containsKey(name.split("\\.")[0])
                ? " (" + t("imported") + ")"
                : ""));
  }

  private static List<Run> join(String prefix, Collection<List<Run>> groups) {
    var runs = new ArrayList<Run>();
    for (var group : groups) {
      runs.add(new Run(runs.isEmpty() ? prefix : ", "));
      runs.addAll(group);
    }
    return runs;
  }

  private void relation(List<Block> blocks, String key, Collection<String> names) {
    if (!names.isEmpty())
      blocks.add(
          new Line(
              "body", join(t(key) + " · ", names.stream().map(n -> List.of(ref(n))).toList())));
  }

  private static List<Run> cell(String value) {
    return List.of(new Run(value));
  }

  private List<Run> type(Member m) {
    String text = m.type();
    if (m.kind().equals("ROLE") && !m.references().isEmpty()) {
      String q = text.split(" ")[0];
      return join(
          Set.of("AGGREGATION", "COMPOSITION").contains(q) ? q + " " : "",
          m.references().stream().map(k -> List.of(ref(k))).toList());
    }
    var runs = new ArrayList<Run>();
    for (String key : new LinkedHashSet<>(m.references())) {
      String name = canonical(key);
      int at = text.indexOf(name);
      if (at < 0) {
        if (index.containsKey(key)) {
          runs.add(ref(key));
          runs.add(new Run(" "));
        }
        continue;
      }
      runs.add(new Run(text.substring(0, at)));
      runs.add(ref(key));
      text = text.substring(at + name.length());
    }
    runs.add(new Run(text));
    return runs;
  }

  private void table(List<Block> blocks, Section s, boolean roles) {
    var all =
        Stream.concat(s.members().stream(), s.inherited().stream())
            .filter(m -> m.kind().equals("ROLE") == roles)
            .toList();
    if (all.isEmpty()) return;
    boolean types =
        roles || all.stream().anyMatch(m -> !m.type().isBlank() || !m.references().isEmpty());
    boolean counts = all.stream().anyMatch(m -> !m.cardinality().isBlank());
    boolean desc = all.stream().anyMatch(m -> !m.description().isBlank());
    String key =
        roles
            ? "roles"
            : all.stream().allMatch(m -> m.kind().equals("PARAMETER"))
                ? "parameters"
                : all.stream().allMatch(m -> m.kind().equals("ENUM_ELEMENT")) ? "values" : "attrs";
    blocks.add(new Line("heading", t(key)));
    var heads = new ArrayList<>(List.of(t("name")));
    if (types) heads.add(t(roles ? "target" : "type"));
    if (counts) heads.add(t("count"));
    if (desc) heads.add(t("desc"));
    var rows = new ArrayList<List<List<Run>>>();
    var groups = new LinkedHashMap<String, List<Member>>();
    int own = (int) s.members().stream().filter(m -> m.kind().equals("ROLE") == roles).count();
    for (int i = 0; i < all.size(); i++) {
      var m = all.get(i);
      groups
          .computeIfAbsent(
              i < own ? "" : m.origin().isEmpty() ? s.base() : m.origin(), k -> new ArrayList<>())
          .add(m);
    }
    groups.forEach(
        (origin, members) -> {
          if (!origin.isEmpty())
            rows.add(List.of(List.of(new Run(t("inheritedFrom") + " "), ref(origin))));
          for (var m : members) {
            var row = new ArrayList<List<Run>>();
            row.add(cell(m.name()));
            if (types) row.add(type(m));
            if (counts) row.add(cell(m.cardinality()));
            if (desc) row.add(cell(m.description()));
            rows.add(row);
          }
        });
    blocks.add(new Table(heads, rows));
  }
}
