package ili;

import guru.interlis.repository.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** A bounded generation. Dependent analyses cannot outlive the index and model content. */
final class Imports {
  final long expires;
  private final InMemoryContentStore store = new InMemoryContentStore();
  private final Map<String, ContentDigest> locations = new HashMap<>();
  private int left = 32 * 1024 * 1024;

  Imports(int ttl) {
    expires = System.nanoTime() + TimeUnit.SECONDS.toNanos(ttl);
  }

  synchronized Optional<LoadedSource> find(String url, int limit) {
    ContentDigest digest = locations.get(url);
    if (digest == null) return Optional.empty();
    return store
        .lookup(digest)
        .map(
            data -> {
              byte[] bytes = data.bytes();
              if (bytes.length > limit)
                throw new SourceLoadException(
                    SourceLoadException.Reason.IO_FAILURE, "Import budget", null);
              return new LoadedSource(
                  data.sourceId(),
                  new String(bytes, StandardCharsets.UTF_8),
                  digest.value(),
                  "verified-cache");
            });
  }

  synchronized void add(String url, VerifiedContent data) {
    int size = data.bytes().length;
    if (size > left || locations.containsKey(url) || locations.size() >= 512) return;
    store.put(data);
    locations.put(url, data.digest());
    left -= size;
  }
}
