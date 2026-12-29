package ili;

import com.fasterxml.jackson.databind.ObjectMapper;
import guru.interlis.compiler.*;
import guru.interlis.diagnostics.*;
import guru.interlis.documentation.*;
import guru.interlis.execution.CancellationToken;
import guru.interlis.model.*;
import guru.interlis.projection.*;
import guru.interlis.repository.*;
import guru.interlis.source.*;
import guru.interlis.syntax.ParseMode;
import guru.interlis.workspace.*;
import java.io.IOException;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class Models {
  static final ObjectMapper JSON = new ObjectMapper();
  static final int MAX = 8 * 1024 * 1024;

  public record Result(
      CompiledSchema schema,
      DiagramDocument document,
      List<Diagnostic> diagnostics,
      Map<String, String> paths,
      String issue) {
    public DocumentationDocument catalog(String language) {
      if (schema == null) throw new IllegalArgumentException("Incomplete schema");
      return new DocumentationProjector()
          .project(
              schema,
              new DocumentationOptions(
                  List.of(),
                  DocumentationOptions.Language.valueOf(language.toUpperCase(Locale.ROOT)),
                  DocumentationOptions.Inheritance.SEPARATE,
                  Map.of(),
                  20000),
              CancellationToken.none());
    }

    public byte[] output(String format, String language) throws IOException {
      return switch (format) {
        case "catalog" -> JSON.writeValueAsBytes(catalog(language));
        default -> JSON.writeValueAsBytes(data(language));
      };
    }

    public String plant(
        Set<String> visible, Set<String> compact, String attrs, boolean types, boolean imports) {
      var d = Objects.requireNonNull(document);
      var nodes =
          d.nodes().stream()
              .filter(n -> visible.contains(n.canonicalName()))
              .map(
                  n ->
                      new DiagramNode(
                          n.id(),
                          n.kind(),
                          n.containerId(),
                          compact.contains(n.canonicalName()) ? n.canonicalName() : n.label(),
                          n.canonicalName(),
                          n.status(),
                          n.symbol(),
                          n.compartments().stream()
                              .filter(
                                  c ->
                                      !compact.contains(n.canonicalName())
                                          && !c.kind().name().equals("CONSTRAINTS")
                                          && (!c.kind().name().equals("ENUM_VALUES")
                                              || n.kind().name().equals("DOMAIN")))
                              .filter(
                                  c ->
                                      !attrs.equals("NONE")
                                          || !c.kind().name().equals("ATTRIBUTES"))
                              .map(
                                  c ->
                                      new DiagramCompartment(
                                          c.id(),
                                          c.kind(),
                                          c.members().stream()
                                              .filter(
                                                  m ->
                                                      !m.inherited()
                                                          || attrs.equals("OWN_AND_INHERITED"))
                                              .map(
                                                  m ->
                                                      types
                                                          ? m
                                                          : new DiagramMember(
                                                              m.id(),
                                                              m.kind(),
                                                              m.label(),
                                                              Optional.empty(),
                                                              m.cardinality(),
                                                              m.declaredSymbol(),
                                                              m.effectiveOwner(),
                                                              m.inherited(),
                                                              m.overridden(),
                                                              m.anchor()))
                                              .toList()))
                              .toList(),
                          n.anchor(),
                          n.modifiers(),
                          n.declaredTypeKind()))
              .toList();
      var ids = new HashSet<String>();
      nodes.forEach(n -> ids.add(n.id()));
      var parents = new HashSet<String>();
      nodes.forEach(n -> parents.add(n.containerId()));
      for (var c : d.containers())
        if (parents.contains(c.id())) c.parentId().ifPresent(parents::add);
      ids.addAll(parents);
      var subset =
          new DiagramDocument(
              d.schemaVersion(),
              d.snapshotId(),
              d.sourceRevisions(),
              d.inputKind(),
              d.completeness(),
              d.selection(),
              d.optionsFingerprint(),
              d.containers().stream().filter(c -> parents.contains(c.id())).toList(),
              nodes,
              d.edges().stream()
                  .filter(
                      e ->
                          (imports || !e.kind().name().equals("MODEL_IMPORT"))
                              && ids.contains(e.source().elementId())
                              && ids.contains(e.target().elementId()))
                  .toList(),
              d.notices());
      String text = PlantPackages.render(subset);
      return schema == null
          ? text.replace("@startuml", "@startuml\ncaption Incomplete model")
          : text;
    }

    Map<String, Object> data(String language) throws IOException {
      var response = new LinkedHashMap<String, Object>();
      var formatter = new DiagnosticMessageFormatter();
      var lang = language.equals("de") ? DiagnosticLanguage.DE : DiagnosticLanguage.EN;
      response.put("status", document == null ? "ERROR" : schema == null ? "PARTIAL" : "FRESH");
      response.put(
          "document",
          document == null ? null : JSON.readTree(new DiagramJsonCodec().encode(document)));
      response.put("paths", paths);
      var versions = new TreeMap<String, Map<String, String>>();
      if (schema != null && document != null) {
        for (var container : document.containers()) {
          if (container.kind().name().equals("MODEL")
              && container
                      .symbol()
                      .flatMap(ref -> schema.semanticGraph().symbol(ref.symbol()))
                      .orElse(null)
                  instanceof ModelSymbol m)
            versions.put(
                container.canonicalName(),
                Map.of(
                    "version",
                    m.modelVersion(),
                    "interlis",
                    m.header().languageVersion().literal()));
        }
      }
      response.put("versions", versions);
      response.put("issue", issue);
      response.put(
          "diagnostics",
          diagnostics.stream()
              .limit(150)
              .map(
                  d -> {
                    var item = new HashMap<String, Object>();
                    item.put("level", d.severity().name());
                    item.put("message", formatter.format(d, lang).text());
                    d.primaryRange()
                        .ifPresent(
                            r -> {
                              item.put("source", r.source().value());
                              item.put("startOffset", r.startOffset());
                            });
                    return item;
                  })
              .toList());
      return response;
    }
  }

  public static Result compile(
      Map<String, String> files, String path, List<String> repositories, CancellationToken token) {
    return compile(files, path, repositories, token, new Remote(repositories));
  }

  static Result compile(
      Map<String, String> files,
      String path,
      List<String> repositories,
      CancellationToken token,
      SourceLoader loader) {
    var engine = CompilerEngines.create();
    var paths = new HashMap<String, String>();
    var diagnostics = new ArrayList<Diagnostic>();
    String issue = "";
    try (var w = Workspaces.create(engine, WorkspaceConfiguration.defaults())) {
      var changes = new ArrayList<SourceUpdate>();
      SourceId root = null;
      for (var file : files.entrySet()) {
        if (!file.getKey().toLowerCase(Locale.ROOT).endsWith(".ili")) continue;
        var id =
            new SourceId("memory:/" + URLEncoder.encode(file.getKey(), StandardCharsets.UTF_8));
        if (file.getKey().equals(path)) root = id;
        paths.put(id.value(), file.getKey());
        changes.add(
            new SourceUpdate(
                id, new SourceExpectation.Absent(), new SourceChange.Replace(file.getValue())));
      }
      if (root == null) throw new IllegalArgumentException("Missing source");
      w.applyBatch(changes, w.currentRevision());
      List<ModelSelector> roots = List.of(new ModelSelector.BySource(root));
      var capture =
          w.capture(
              new AnalysisRequest(w.currentRevision(), roots), ParseMode.STRICT, Map.of(), token);
      Optional<ResolutionLock> lock;
      try {
        lock =
            Optional.ofNullable(files.get(path + ".lock.xml"))
                .map(new ResolutionLockCodec()::decode);
      } catch (IllegalArgumentException invalid) {
        issue = "INVALID_LOCK";
        lock = Optional.empty();
      }
      if (issue.isEmpty()
          && (lock.isPresent()
              || (!repositories.isEmpty() && !capture.resolution().pendingFetches().isEmpty()))) {
        var remote =
            repositories.stream()
                .map(URI::create)
                .map(
                    uri ->
                        new RepositorySource(
                            new RepositoryBase(uri),
                            new SourceLocator(uri.resolve("ilimodels.xml").toString())))
                .toList();
        var opts =
            new RepositoryResolveOptions(
                new RepositoryConfig(remote, FetchPolicy.defaults()), Map.of(), Map.of(), lock);
        var resolver = new RepositoryClosureService(loader, new InMemoryContentStore());
        var outcome = resolver.resolveCaptured(w, capture, w.configuration(), opts, token);
        if (outcome instanceof RepositoryResolutionOutcome.Prepared p) p.update().apply(w);
        else if (outcome instanceof RepositoryResolutionOutcome.Rejected r) {
          diagnostics.addAll(r.diagnostics());
          issue = r.problems().isEmpty() ? "IMPORT" : r.problems().getFirst().reason().name();
          var available =
              r.sources().values().stream()
                  .filter(t -> w.source(t.id()).isEmpty())
                  .map(
                      t ->
                          new SourceUpdate(
                              t.id(),
                              new SourceExpectation.Absent(),
                              new SourceChange.Replace(t.text())))
                  .toList();
          if (!available.isEmpty()) w.applyBatch(available, w.currentRevision());
        } else token.throwIfCancellationRequested();
        capture =
            w.capture(
                new AnalysisRequest(w.currentRevision(), roots), ParseMode.STRICT, Map.of(), token);
      }
      var outcome = engine.compile(capture.request(), token);
      CompiledSchema schema =
          outcome instanceof CompilationOutcome.Succeeded ok && issue.isEmpty()
              ? ok.schema()
              : null;
      AnalysisSnapshot analysis;
      if (schema != null) analysis = ((CompilationOutcome.Succeeded) outcome).analysis();
      else {
        var partial =
            w.capture(
                new AnalysisRequest(w.currentRevision(), roots), ParseMode.EDITOR, Map.of(), token);
        analysis = engine.analyze(partial.request(), token);
        if (outcome instanceof CompilationOutcome.Rejected rejected)
          diagnostics.addAll(rejected.analysis().diagnostics());
        if (outcome instanceof CompilationOutcome.Failed failed) diagnostics.add(failed.error());
      }
      diagnostics.addAll(analysis.diagnostics());
      var symbols =
          analysis.semanticGraph().rootModels().stream()
              .map(id -> new SymbolRef(analysis.snapshotId(), id))
              .toList();
      DiagramDocument document = null;
      if (!symbols.isEmpty()) {
        var options = DiagramOptions.textExportDefaults(new DiagramSelection(symbols));
        var all =
            new DiagramOptions(
                options.selection(),
                DiagramScope.WITH_DEPENDENCIES,
                options.visibleKinds(),
                options.inheritedMembers(),
                true,
                true,
                true,
                true,
                options.labelPolicy(),
                options.associationPresentation(),
                options.budget());
        var projection =
            DiagramProjectors.create()
                .project(
                    schema != null
                        ? new DiagramInput.FromSchema(schema)
                        : new DiagramInput.FromAnalysis(analysis),
                    all,
                    token);
        if (projection instanceof DiagramProjectionOutcome.Produced p) document = p.document();
        else issue = "PROJECTION";
      }
      return new Result(
          schema, document, diagnostics.stream().distinct().toList(), Map.copyOf(paths), issue);
    }
  }

  // Only administrator-approved HTTPS directories may supply imports. Never follow redirects.
  static final class Remote implements SourceLoader {
    private final List<String> bases;
    private int remaining = 32 * 1024 * 1024;
    private final Imports cache;

    Remote(List<String> bases) {
      this(bases, new Imports(1));
    }

    Remote(List<String> bases, Imports cache) {
      this.bases = bases;
      this.cache = cache;
    }

    public LoadedSource load(SourceLocator locator, FetchPolicy policy, CancellationToken token) {
      token.throwIfCancellationRequested();
      URI u = URI.create(locator.location()).normalize();
      if (policy.offline()
          || !"https".equals(u.getScheme())
          || u.getRawPath().contains("%")
          || u.getRawQuery() != null
          || u.getFragment() != null
          || bases.stream().noneMatch(base -> u.toString().startsWith(base)))
        throw new SourceLoadException(
            SourceLoadException.Reason.IO_FAILURE, "Unapproved repository", null);
      int limit = Math.min(remaining, Math.min(MAX, policy.maxBytes()));
      var hit = cache.find(u.toString(), limit);
      if (hit.isPresent()) {
        remaining -= hit.get().text().getBytes(StandardCharsets.UTF_8).length;
        return hit.get();
      }
      try {
        var http = (HttpURLConnection) u.toURL().openConnection();
        http.setInstanceFollowRedirects(false);
        http.setConnectTimeout(4000);
        http.setReadTimeout(6000);
        try {
          if (http.getResponseCode() != 200)
            throw new IOException("HTTP " + http.getResponseCode());
          try (var input = http.getInputStream()) {
            byte[] bytes = input.readNBytes(limit + 1);
            if (bytes.length > limit) throw new IOException("Repository limit");
            token.throwIfCancellationRequested();
            cache.add(
                u.toString(),
                new VerifiedContent(
                    new SourceId(u.toString()), ContentDigest.sha256(bytes), bytes));
            remaining -= bytes.length;
            return new LoadedSource(
                new SourceId(u.toString()),
                new String(bytes, StandardCharsets.UTF_8),
                ContentDigest.sha256(bytes).value(),
                "http");
          }
        } finally {
          http.disconnect();
        }
      } catch (IOException e) {
        throw new SourceLoadException(SourceLoadException.Reason.IO_FAILURE, "Import failed", e);
      }
    }
  }
}
