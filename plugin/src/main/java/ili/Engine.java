package ili;

import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.*;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.treewalk.TreeWalk;

/** Instances belong to a single plugin lifecycle. Authorization happens before every call. */
public final class Engine implements AutoCloseable {
  public record Config(
      List<String> repositories, int parallel, int ttl, int megabytes, int seconds) {
    public Config {
      if (parallel < 1
          || parallel > 16
          || ttl < 1
          || ttl > 86400
          || megabytes < 1
          || megabytes > 128
          || seconds < 1
          || seconds > 120
          || repositories.size() > 16) throw new IllegalArgumentException();
      repositories = List.copyOf(repositories);
      for (String base : repositories) {
        var uri = URI.create(base);
        if (!"https".equals(uri.getScheme())
            || uri.getHost() == null
            || uri.getUserInfo() != null
            || uri.getQuery() != null
            || uri.getFragment() != null
            || !base.endsWith("/")
            || !uri.equals(uri.normalize())) throw new IllegalArgumentException();
      }
    }
  }

  private final Path settings;
  private volatile Config config;
  private final ThreadPoolExecutor pool;

  private record Key(
      File repository, String revision, String path, Config config, Imports imports) {}

  private Imports imports;

  private record Entry(long expires, Models.Result value) {}

  private final Map<Key, Entry> cache = new LinkedHashMap<>(16, 0.75f, true);
  private final Map<Key, CompletableFuture<Models.Result>> running = new HashMap<>();

  public Engine(Path home) throws IOException {
    settings = home.resolve("interlis-settings.json");
    config =
        Files.exists(settings)
            ? Models.JSON.readValue(settings.toFile(), Config.class)
            : new Config(
                List.of(),
                Math.clamp(Runtime.getRuntime().availableProcessors() / 2, 1, 4),
                300,
                16,
                30);
    pool =
        new ThreadPoolExecutor(
            config.parallel,
            16,
            30,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16),
            Thread.ofPlatform().daemon().name("ili-", 0).factory());
    pool.setMaximumPoolSize(config.parallel);
    pool.allowCoreThreadTimeOut(true);
  }

  public String settings() throws IOException {
    return Models.JSON.writeValueAsString(config);
  }

  public synchronized void save(String json) throws IOException {
    Config next = Models.JSON.readValue(json, Config.class);
    Path temp = Files.createTempFile(settings.getParent(), "ili", ".tmp");
    try {
      Models.JSON.writeValue(temp.toFile(), next);
      Files.move(
          temp, settings, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    } finally {
      Files.deleteIfExists(temp);
    }
    if (next.parallel > config.parallel) pool.setMaximumPoolSize(next.parallel);
    pool.setCorePoolSize(next.parallel);
    pool.setMaximumPoolSize(next.parallel);
    config = next;
    imports = null;
    cache.clear();
  }

  public static String commit(File repo, String ref) throws IOException {
    try (var git = Git.open(repo);
        var walk = new RevWalk(git.getRepository())) {
      var id = git.getRepository().resolve(ref + "^{commit}");
      if (id == null) throw new FileNotFoundException();
      return walk.parseCommit(id).name();
    }
  }

  private static boolean model(String path) {
    return path.toLowerCase(Locale.ROOT).endsWith(".ili");
  }

  private static boolean regular(FileMode mode) {
    return mode == FileMode.REGULAR_FILE || mode == FileMode.EXECUTABLE_FILE;
  }

  private static String read(Repository repository, ObjectId id, int limit) throws IOException {
    var data = repository.open(id, Constants.OBJ_BLOB).getBytes(limit);
    return new String(data, StandardCharsets.UTF_8);
  }

  public static String source(File dir, String revision, String path) throws IOException {
    if (!model(path)) throw new FileNotFoundException();
    try (var git = Git.open(dir);
        var walk = new RevWalk(git.getRepository())) {
      var tree = walk.parseCommit(ObjectId.fromString(revision)).getTree();
      try (var item = TreeWalk.forPath(git.getRepository(), path, tree)) {
        if (item == null || !regular(item.getFileMode(0))) throw new FileNotFoundException();
        return read(git.getRepository(), item.getObjectId(0), Models.MAX);
      }
    }
  }

  private Models.Result load(Key key, long deadline) throws IOException {
    Map<String, String> files = new LinkedHashMap<>();
    int left = key.config.megabytes * 1024 * 1024;
    try (var git = Git.open(key.repository);
        var walk = new RevWalk(git.getRepository());
        var tree = new TreeWalk(git.getRepository())) {
      tree.addTree(walk.parseCommit(ObjectId.fromString(key.revision)).getTree());
      tree.setRecursive(true);
      while (tree.next()) {
        if (System.nanoTime() > deadline || Thread.interrupted()) throw new CancellationException();
        var path = tree.getPathString();
        if (!regular(tree.getFileMode(0)) || (!model(path) && !path.equals(key.path + ".lock.xml")))
          continue;
        long size = tree.getObjectReader().getObjectSize(tree.getObjectId(0), Constants.OBJ_BLOB);
        if (size > left || size > Models.MAX || files.size() >= 2000)
          throw new IllegalArgumentException("Model limit");
        left -= size;
        files.put(path, read(git.getRepository(), tree.getObjectId(0), Models.MAX));
      }
    }
    if (!files.containsKey(key.path) || !model(key.path)) throw new FileNotFoundException();
    return Models.compile(
        files,
        key.path,
        key.config.repositories,
        () -> System.nanoTime() > deadline || Thread.currentThread().isInterrupted(),
        new Models.Remote(key.config.repositories, key.imports));
  }

  public Models.Result analyze(File repo, String rev, String path) throws Exception {
    Key key;
    CompletableFuture<Models.Result> future;
    synchronized (this) {
      if (imports == null || imports.expires <= System.nanoTime()) {
        imports = new Imports(config.ttl);
        cache.clear();
      }
      key = new Key(repo, rev, path, config, imports);
      var existing = cache.get(key);
      if (existing != null && existing.expires > System.nanoTime()) return existing.value;
      future = running.get(key);
      if (future == null) {
        var job = new CompletableFuture<Models.Result>();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(key.config.seconds);
        pool.execute(
            () -> {
              try {
                var result = load(key, deadline);
                synchronized (this) {
                  if (config == key.config && imports == key.imports && !pool.isShutdown()) {
                    long ttl = result.schema() == null ? Math.min(15, config.ttl) : config.ttl;
                    cache.put(
                        key, new Entry(System.nanoTime() + TimeUnit.SECONDS.toNanos(ttl), result));
                    while (cache.size() > 8) cache.remove(cache.keySet().iterator().next());
                  }
                }
                job.complete(result);
              } catch (Throwable ex) {
                job.completeExceptionally(ex);
              } finally {
                synchronized (this) {
                  running.remove(key);
                }
              }
            });
        running.put(key, job);
        future = job;
      }
    }
    return future.get(key.config.seconds, TimeUnit.SECONDS);
  }

  public synchronized void close() {
    pool.shutdownNow();
    running.values().forEach(job -> job.cancel(true));
    running.clear();
    cache.clear();
  }
}
