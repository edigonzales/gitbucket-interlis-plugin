package ili;

import guru.interlis.projection.*;
import java.util.*;

/** Add model and topic packages while keeping the SDK's node aliases and relations. */
final class PlantPackages {
  static String render(DiagramDocument doc) {
    // Leave stereotype icons and all other presentation choices to PlantUML.
    String raw =
        new PlantUmlRenderer()
            .render(doc)
            .replaceAll("(?m)^hide <<(?:structure|domain|association)>> circle\\R", "");
    if (doc.nodes().isEmpty()) return raw;

    // The pinned SDK emits a brace-delimited declaration per node in document order,
    // then the relationships. Keep those outside packages for cross-topic references.
    var declarations = new LinkedHashMap<String, StringBuilder>();
    int end = raw.indexOf('\n') + 1;
    var out = new StringBuilder(raw.substring(0, end));
    for (var node : doc.nodes()) {
      int close = raw.indexOf("\n}\n", end);
      if (close < 0) throw new IllegalStateException("Missing PlantUML declaration");
      declarations
          .computeIfAbsent(node.containerId(), k -> new StringBuilder())
          .append(raw, end, close + 3);
      end = close + 3;
    }
    var children = new LinkedHashMap<String, List<DiagramContainer>>();
    var aliases = new HashMap<String, String>();
    for (var c : doc.containers()) {
      children.computeIfAbsent(c.parentId().orElse(""), k -> new ArrayList<>()).add(c);
      aliases.put(c.id(), "P" + (aliases.size() + 1));
    }
    // Emit only containers with visible descendants, including model-level declarations.
    for (var model : children.getOrDefault("", List.of())) {
      open(out, model, aliases, "");
      var own = declarations.remove(model.id());
      if (own != null) out.append(own.toString().indent(2));
      for (var topic : children.getOrDefault(model.id(), List.of())) {
        var content = declarations.remove(topic.id());
        if (content == null) continue;
        open(out, topic, aliases, "  ");
        out.append(content.toString().indent(4)).append("  }\n");
      }
      out.append("}\n");
    }
    for (var unframed : declarations.values()) out.append(unframed);
    return out.append(raw.substring(end)).toString();
  }

  private static void open(
      StringBuilder out, DiagramContainer c, Map<String, String> aliases, String indent) {
    String label = c.label().replaceAll("[^\\p{L}\\p{N}_. -]", "_");
    out.append(indent)
        .append("package \"")
        .append(label)
        .append("\" as ")
        .append(aliases.get(c.id()))
        .append(" {\n");
  }
}
