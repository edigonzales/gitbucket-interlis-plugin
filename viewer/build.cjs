const fs = require("node:fs"),
  Ajv = require("ajv/dist/2020"),
  standalone = require("ajv/dist/standalone").default;
const ajv = new Ajv({ strict: true, allErrors: true, code: { source: true } });
const schema = require("./src/generated/diagram-document-1.0.schema.json");
fs.writeFileSync(
  "src/generated/schema-validator.cjs",
  standalone(ajv, ajv.compile(schema)),
);
fs.writeFileSync(
  "src/generated/schema-validator.d.cts",
  'declare const validate: { (value: unknown): value is import("./diagram-document").DiagramDocumentDto; errors?: unknown }; export = validate;',
);
// Run only Prism's tokenizer. Keep its global registry and automatic DOM scan
// away from GitBucket and other hosts embedding this component.
fs.writeFileSync(
  "src/generated/prism-core.cjs",
  "var window, global, WorkerGlobalScope;\n" +
    fs.readFileSync(require.resolve("prismjs/components/prism-core"), "utf8"),
);
fs.writeFileSync(
  "src/generated/prism-core.d.cts",
  'export { tokenize } from "prismjs";',
);
const result = require("esbuild").buildSync({
  entryPoints: ["src/viewer.ts"],
  outfile: "build/viewer.js",
  bundle: true,
  target: "es2022",
  metafile: true,
  legalComments: "linked",
});
fs.copyFileSync("node_modules/elkjs/lib/elk-worker.min.js", "build/worker.js");
fs.writeFileSync(
  "build/viewer.css",
  ["diagram", "viewer"]
    .map((n) => fs.readFileSync("src/" + n + ".css", "utf8"))
    .join("\n"),
);
// Package the same translations and element symbols for server-side exports.
const languageModule = require("esbuild").buildSync({
  entryPoints: ["src/lang.ts"], format: "esm", write: false,
});
(async () => {
  const {labels, treeKinds, langs} = await import(
    "data:text/javascript;base64," + Buffer.from(languageModule.outputFiles[0].contents).toString("base64")
  );
  fs.writeFileSync("build/catalogue.json", JSON.stringify({labels, kinds: Object.fromEntries(treeKinds), langs}));
})();
const packages = new Set(["elkjs", "prismjs"]);
for (const input of Object.keys(result.metafile.inputs)) {
  const match = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);
  if (match) packages.add(match[1]);
}
let notices = fs.readFileSync("LICENSE-renderer", "utf8");
for (const name of packages) {
  const dir = "node_modules/" + name + "/";
  const paths = fs
    .readdirSync(dir)
    .filter((p) => /^(license|licence|notice|copying)/i.test(p));
  if (!paths.length) paths.push("README.md");
  for (const p of paths)
    notices += "\n" + name + "\n" + fs.readFileSync(dir + p, "utf8");
}
fs.writeFileSync("build/notices.txt", notices);
