const { chromium } = require("@playwright/test");
const fs = require("node:fs"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ hasTouch: true });
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "warning") console.log(m.text().slice(0, 240));
    });
    const server = require("node:http").createServer((req, res) => {
      const file = req.url.slice(1);
      if (["viewer.js", "worker.js", "viewer.css"].includes(file)) {
        res.setHeader(
          "Content-Type",
          file.endsWith("js") ? "application/javascript" : "text/css",
        );
        return res.end(fs.readFileSync("build/" + file));
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!DOCTYPE html><link rel="stylesheet" href="viewer.css"><script src="viewer.js"></script>',
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    server.unref();
    await page.goto("http://127.0.0.1:" + server.address().port + "/?ili=diagram");
    for (const [languages, expected] of [
      [["de-CH"], "de"],
      [["rm-CH", "fr-CH", "de"], "fr"],
      [["it-CH"], "it"],
      [["es"], "en"],
    ]) {
      const actual = await page.evaluate((languages) => {
        Object.defineProperty(navigator, "languages", { configurable: true, value: languages });
        localStorage.setItem("ili-language", "de");
        const admin = document.createElement("interlis-admin");
        admin.dataset.config = JSON.stringify({
          repositories: [], parallel: 1, ttl: 60, megabytes: 4, seconds: 10,
        });
        document.body.replaceChildren(admin);
        return [admin.lang, admin.querySelectorAll("select").length];
      }, languages);
      assert.deepEqual(actual, [expected, 0]);
    }
    const host = page.locator("interlis-viewer");
    const action = (k) =>
      host
        .locator('[data-action="' + k + '"]')
        .first()
        .click();
    for (const name of ["local", "partial"]) {
      await page.goto("http://127.0.0.1:" + server.address().port + "/?ili=diagram");
      const doc = require("../build/" + name + ".json");
      await page.evaluate(
        ({ doc, catalog }) => {
          const v = document.createElement("interlis-viewer");
          v.dataset.language = "en";
          v.dataset.path = "main.ili";
          v.provider = {
            worker: new URL("worker.js", location.href),
            permalink: () => new URL(location.href),
            load: async (format) =>
              Response.json(format === "diagram" ? doc : catalog),
          };
          document.body.appendChild(v);
        },
        { doc, catalog: require("../build/local-catalog.json") },
      );
      await host.locator("[data-label=Alt]").waitFor();
      assert.equal(await host.locator(".ili-head select").count(), 0);
      if (name === "local") {
        // Hosts can supply the contract before or after viewer.css. The
        // mounted SVG must also return to its own standalone palette.
        const svg = host.locator("svg.sprotty-graph");
        const paper = () => svg.evaluate(el => getComputedStyle(el).backgroundColor);
        const fallback = await paper();
        assert.equal(fallback, "rgb(255, 255, 255)");
        const style = await page.addStyleTag({
          content: "interlis-viewer { --gbm-surface: #102030; }",
        });
        assert.equal(await paper(), "rgb(16, 32, 48)");
        await style.evaluate(el => document.head.prepend(el));
        assert.equal(await paper(), "rgb(16, 32, 48)");
        await style.evaluate(el => el.remove());
        assert.equal(await paper(), fallback);
        const obj = host.locator(
          '[data-canonical-name="Baumkataster.Bestand.Objekt"]',
        );
        await obj.locator(".interlis-title").first().click();
        await host.locator(".ili-relations dt").first().waitFor();
        assert.deepEqual(await host.locator(".ili-relations dt").allTextContents(), ["Subclasses"]);
        assert.deepEqual(await host.locator(".ili-relations .ili-ref").allTextContents(), ["Alt", "Baum"]);
        // Stress the header layout independently of compiler identifier limits.
        const detail = host.locator(".ili-detail");
        assert(await detail.evaluate(panel => {
          const heading = panel.querySelector("h3");
          const path = panel.querySelector("small");
          heading.textContent = "Bestandskontrolle".repeat(5);
          path.textContent = "Baumkataster.".repeat(5) + "Bestand";
          const close = panel.querySelector("[data-action=close]").getBoundingClientRect();
          return panel.scrollWidth <= panel.clientWidth &&
            heading.getBoundingClientRect().right <= close.left &&
            close.right <= panel.getBoundingClientRect().right;
        }));
        await action("expand");
        await obj.locator(".interlis-member").first().waitFor();
        await action("expand");
        await obj
          .locator(".interlis-member")
          .first()
          .waitFor({ state: "detached" });
        await host.locator(".ili-imports").check();
        await host.locator("[data-label=Kontrolle]").waitFor();
        await action("catalog");
        const catalogue = host.locator(".ili-catalog");
        await catalogue.locator("section").first().waitFor();
        assert.deepEqual(await catalogue.locator("h2").allTextContents(), ["Archiv", "Historie", "Alt"]);
        assert.match(await catalogue.innerText(), /Baumkataster.Bestand.Objekt .*imported/);
        assert.equal(await catalogue.locator('[data-id="Baumkataster.Bestand.Objekt"]').count(), 0);
      } else {
        assert.match(
          await host.locator(".ili-status").innerText(),
          /Incomplete/,
        );
        assert((await host.locator(".ili-diagnostics button").count()) > 0);
        await host
          .locator('[data-kind="EXTERNAL_REFERENCE"]')
          .first()
          .waitFor();
        await action("export");
        await host.locator("dialog [name=scope]").selectOption("VISIBLE");
        const download = page.waitForEvent("download");
        await host.locator("dialog .btn-primary").click();
        const svg = fs.readFileSync(await (await download).path(), "utf8");
        assert.equal(svg.split("Incomplete model").length, 2);
        assert(!svg.includes("interlis-export-background"));
        await action("catalog");
        assert(await host.locator("[data-action=export]").isDisabled());
      }
    }
    // Two compiled models in one file, plus a separate navigation stress case.
    const multi = require("../build/multi.json");
    const data = require("../build/multi-catalog.json");
    for (const [locale, title, width] of [
      ["de", "Objektkatalog", 1440], ["en", "Object Catalogue", 1024],
      ["fr", "Catalogue des objets", 390], ["it", "Catalogo degli oggetti", 320],
    ]) {
      await page.setViewportSize({ width, height: 840 });
      await page.goto("http://127.0.0.1:" + server.address().port + "/?ili=catalog&element=Archiv.Historie.Alt");
      await page.evaluate(({ multi, data, locale }) => {
        const viewer = document.createElement("interlis-viewer");
        viewer.dataset.language = locale;
        viewer.dataset.path = "Baum.ili";
        viewer.provider = {
          worker: new URL("worker.js", location.href),
          permalink: () => new URL(location.href),
          load: async format => Response.json(format === "diagram" ? multi : data),
        };
        document.body.appendChild(viewer);
      }, { multi, data, locale });
      const box = host.locator(".ili-catalog");
      await box.locator("h2").first().waitFor();
      assert.equal(await host.locator("a[aria-current=page]").innerText(), title);
      assert.deepEqual(await box.locator("section").evaluateAll(nodes => nodes.map(n => n.dataset.name)),
        data.sections.map(s => s.name));
      await action("tree");
      const active = host.locator('.ili-results [aria-pressed=true]');
      await active.waitFor();
      assert.equal(await active.getAttribute("data-id"), "Archiv.Historie.Alt");
      assert(await box.evaluate(el => el.scrollWidth <= el.clientWidth));
      await box.locator('[data-name="Archiv.Historie.Alt"] dt + dd button').first().click();
      assert.equal(await active.getAttribute("data-id"), "Baumkataster.Bestand.Objekt");
      if (locale === "de") {
        const example = data.sections.find(s => s.name.endsWith(".Baum"));
        const attrs = Array.from({length: 100}, (_, i) => ({
          ...example.members[0], name: "Attribut" + i, description: "Beschreibung ".repeat(12),
        }));
        data.sections.splice(6, 0, ...Array.from({length: 200}, (_, i) => ({
          ...example, id: "test-" + i, name: "Baumkataster.Bestand.Test" + i,
          members: i === 0 ? attrs : [], inherited: [],
        })));
      } else {
        const longTable = box.locator('[data-name="Baumkataster.Bestand.Test0"]');
        assert.equal(await longTable.locator("tbody tr").count(), 100);
        assert.equal(await longTable.locator("thead th").count(), 4);
        const wrapper = longTable.locator(".ili-table");
        assert.equal(await wrapper.evaluate(el => el.classList.contains("ili-stacked")), width < 400);
        assert(await wrapper.evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.equal(await longTable.locator(".ili-column").first().isVisible(), width < 400);
        await box.evaluate(el => el.scrollTop = el.scrollHeight);
        await host.locator('.ili-results [aria-pressed=true][data-id="Archiv.Historie.Alt"]').waitFor();
        assert(await active.evaluate(el => {
          const list = el.parentElement.getBoundingClientRect();
          const row = el.getBoundingClientRect();
          return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
        }));
      }
      await action("diagram");
      await host.locator(".interlis-title").first().waitFor();
      if (width < 760) {
        const view = host.locator(".ili-view");
        await view.press("Enter");
        assert(await host.locator(".ili-attrs").evaluate(el => el === document.activeElement));
        await page.keyboard.press("Escape");
        assert(await view.evaluate(el => el === document.activeElement));
        await host.locator(".ili-more").click();
      }
      await action("export");
      const dialog = host.locator("dialog");
      await dialog.locator("[name=presentation]").selectOption("sheet");
      assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
      const pending = page.waitForEvent("download");
      await dialog.locator(".btn-primary").click();
      const svg = fs.readFileSync(await (await pending).path(), "utf8");
      const captions = { de: "UML-Diagramm", en: "UML Diagram", fr: "Diagramme UML", it: "Diagramma UML" };
      assert(svg.includes(captions[locale]));
      assert(svg.includes('"language":"' + locale + '"'));
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(
      "http://127.0.0.1:" + server.address().port + "/?ili=source",
    );
    await page.evaluate(() => {
      const elem = document.createElement("interlis-viewer");
      elem.dataset.path = "sample.ili";
      elem.provider = {
        load: async () =>
          new Response('/* MODEL\r\n CLASS */ TEXT !! END\n"!!" <img src=x>'),
      };
      document.body.appendChild(elem);
    });
    await host.locator("#L3").waitFor();
    assert.deepEqual(await host.locator(".ili-comment").allTextContents(), [
      "/* MODEL",
      " CLASS */",
      "!! END",
    ]);
    assert.equal(await host.locator(".ili-string").textContent(), '"!!"');
    assert.equal(
      await host.locator(".ili-source img, .ili-keyword").count(),
      0,
    );
    assert(await host.locator(".ili-source-copy").isHidden());
    await host.locator("#L3 a").click();
    await host.locator("#L1 a").click({ modifiers: ["Shift"] });
    assert.equal(new URL(page.url()).hash, "#L1-L3");
    assert.equal(await host.locator(".ili-mark").count(), 3);
    assert.equal(await page.evaluate(() => typeof window.Prism), "undefined");

    // The parent file must never acquire an imported file's line fragment.
    await page.goto("http://127.0.0.1:" + server.address().port + "/?ili=diagram");
    await page.evaluate(() => {
      const v = document.createElement("interlis-viewer");
      v.dataset.path = "main.ili";
      v.dataset.rev = "abc123";
      v.provider = {
        permalink: (path, rev) => new URL("/blob/" + rev + "/" + path, location.origin),
        load: async format => format === "source" ? new Response("!! a\r\n!! b\r\n!! c") :
          Response.json({
            document: null, status: "FAILED", paths: { imported: "sub/model.ili" },
            diagnostics: [{ source: "imported", startOffset: 6, level: "ERROR", message: "Test" }],
          }),
      };
      Object.defineProperty(navigator, "clipboard", { value: undefined });
      document.body.appendChild(v);
    });
    await action("diagnostic");
    await host.locator("#L2.ili-source-error").waitFor();
    assert.equal(new URL(page.url()).hash, "#source");
    await host.locator("#L3 a").click({ modifiers: ["Shift"] });
    assert.equal(new URL(page.url()).hash, "#source");
    let fallbackLink;
    page.once("dialog", async dialog => {
      fallbackLink = dialog.defaultValue();
      await dialog.dismiss();
    });
    await host.locator(".ili-source-copy").click();
    assert.equal(fallbackLink, new URL(page.url()).origin + "/blob/abc123/sub/model.ili#L2-L3");
    assert.deepEqual(errors, []);
    const url = require("node:url").pathToFileURL(require("node:path").resolve("../build/export.html")).href;
    for (const javaScriptEnabled of [true, false]) {
      const offline = await browser.newPage({ javaScriptEnabled, offline: true });
      offline.setDefaultTimeout(3000);
      offline.on("pageerror", error => errors.push(error.message));
      await offline.goto(url);
      assert.equal(await offline.locator("main section").count(), 9);
      assert(await offline.locator("a").evaluateAll(links =>
        links.every(a => a.hash && document.getElementById(a.hash.slice(1)))));
      if (javaScriptEnabled) {
        await offline.locator("input").fill("Historie.Alt");
        assert.equal(await offline.locator(".tree a:visible").count(), 1);
        await offline.locator("button").click();
        await offline.locator(".tree a").last().click();
        await offline.locator('.tree [aria-current][href="#archiv-historie-alt"]').waitFor();
        await offline.locator("summary").click();
        assert.equal(await offline.locator(".tree").isVisible(), false);
      }
      await offline.setViewportSize({ width: 360, height: 760 });
      assert(await offline.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await offline.emulateMedia({ media: "print" });
      assert.equal(await offline.locator(".toc a:visible").count(), 4);
      assert.equal(await offline.locator("nav").isVisible(), false);
      await offline.close();
    }
    assert.deepEqual(errors, []);
    console.log("Standalone passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
