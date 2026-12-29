export interface ViewerHost {
  worker: URL;
  permalink(path: string, revision: string): URL;
  load(
    format: string,
    path: string,
    revision: string,
    lang: string,
    signal: AbortSignal,
    filters?: URLSearchParams,
  ): Promise<Response>;
}
function local(path: string) {
  const u = new URL(path, location.origin);
  if (u.origin !== location.origin) throw Error("Origin");
  return u;
}
export function gitBucket(data: DOMStringMap): ViewerHost {
  return {
    worker: local(data.assets + "/worker.js"),
    permalink(path, rev) {
      return local(
        location.pathname.split("/blob/")[0] +
          "/blob/" +
          rev +
          "/" +
          path.split("/").map(encodeURIComponent).join("/"),
      );
    },
    load(format, path, rev, lang, signal, filters) {
      const u = local(data.api + "/" + format);
      u.search = new URLSearchParams({ rev, path, lang }).toString();
      return fetch(u, {
        signal,
        redirect: "error",
        method: filters ? "POST" : "GET",
        body: filters,
      });
    },
  };
}
