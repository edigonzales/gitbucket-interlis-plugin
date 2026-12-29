const { chromium } = require("@playwright/test"),
  assert = require("node:assert/strict");
(async () => {
  const fs = require("node:fs");
  const errors = [];
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "de-CH",
    });
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type()))
        console.log(m.text().slice(0, 450));
    });
    page.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url());
    });
    const base = process.env.GITBUCKET_URL || "http://localhost:8080";
    assert(["http://localhost:8080", "http://localhost:8081"].includes(base));
    const denied = await page.request.get(
      base + "/mira/field-notes/interlis/diagram",
      { maxRedirects: 0 },
    );
    assert([401, 403, 404, 302].includes(denied.status()));
    const host = page.locator("interlis-viewer");
    const action = (k) =>
      host
        .locator('[data-action="' + k + '"]')
        .first()
        .click();
    const downloads = "../build/downloads-" + new URL(base).port + "/";
    fs.mkdirSync(downloads, { recursive: true });
    const snap = (name) =>
      host.screenshot({
        path: "../build/" + name + "-" + new URL(base).port + ".png",
      });
    await page.goto(base + "/mira/interlis-viewer-demo/blob/main/Baum.ili");
    try {
      await host.locator(".interlis-title").first().waitFor();
      await page.waitForTimeout(300);
      await snap("overview");
      const diagram = host.locator(".interlis-canvas");
      for (const [selector, size, line] of [
        [".interlis-title", "15px", "21px"],
        [".interlis-member", "13px", "20px"],
        [".interlis-edge-label", "13px", "20px"],
        [".interlis-end-label", "13px", "20px"],
      ]) {
        const typography = await diagram.locator(selector).first().evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.fontSize, style.lineHeight];
        });
        assert.deepEqual(typography, [size, line], selector);
      }
      const rows = await diagram.locator('[data-label="Baum"]').evaluate((node) => {
        const frame = node.querySelector(".interlis-frame").getBoundingClientRect();
        const scale = node.getScreenCTM().a;
        return Array.from(node.querySelectorAll(".interlis-member"), (member) => {
          const box = member.getBoundingClientRect();
          return {
            y: (box.y - frame.y) / scale,
            inside: box.left >= frame.left && box.right <= frame.right && box.bottom <= frame.bottom,
          };
        });
      });
      assert(rows.length >= 2 && rows.every(row => row.inside));
      assert(Math.abs(rows[1].y - rows[0].y - 20) < 0.1);
      const repo = base + "/mira/interlis-viewer-demo";
      const rev = await host.getAttribute("data-rev");
      for (const part of ["raw", "blame", "commits"]) {
        const url = repo + "/" + part + "/" + rev + "/Baum.ili";
        const response = await page.request.get(url);
        assert(response.ok(), url + " " + response.status());
      }
      const style = await host.evaluate((h) => getComputedStyle(h).fontFamily);
      if (base.endsWith("8080")) assert.match(style, /Inter Variable/);
      const headerSizes = await host
        .locator(".ili-head a, .ili-head select")
        .evaluateAll((items) => items.map((item) => [
          getComputedStyle(item).fontSize,
          Math.round(item.getBoundingClientRect().height),
        ]));
      assert.deepEqual(headerSizes, [
        ["14px", 40], ["14px", 40], ["14px", 40],
      ]);
      const currentTab = host.locator(".ili-head a[aria-current=page]");
      assert.equal(await currentTab.getAttribute("data-action"), "diagram");
      const toggleTree = host.locator("[data-action=tree]");
      assert.equal(await toggleTree.getAttribute("aria-expanded"), "false");
      await host.locator(".ili-attrs").focus();
      await page.keyboard.press("Tab");
      assert.deepEqual(await host.locator(".ili-types").evaluate(el => {
        const style = getComputedStyle(el);
        return [el === document.activeElement, style.outlineWidth, style.outlineOffset, style.outlineColor];
      }), [true, "3px", "2px", "rgb(11, 95, 255)"]);
      const toolbar = host.locator(".ili-tools");
      const controls = toolbar.locator("button:visible, select:visible, label:visible");
      assert.equal(await controls.count(), 8);
      for (const control of await controls.all()) {
        const size = await control.evaluate((el) => [
          getComputedStyle(el).fontSize, el.getBoundingClientRect().height,
        ]);
        assert.deepEqual(size, ["14px", 32]);
      }
      const metrics = (locator) => locator.evaluate((el) => [
        getComputedStyle(el).fontSize,
        getComputedStyle(el).lineHeight,
        el.getBoundingClientRect().height,
      ]);
      const zoomButtons = host.locator(".ili-zoom button");
      assert.equal(await zoomButtons.count(), 4);
      for (const button of await zoomButtons.all()) {
        const [font, line, height] = await metrics(button);
        assert.deepEqual([font, line, height], ["14px", "17.5px", 32]);
        assert((await button.boundingBox()).width >= 32);
      }
      await page.keyboard.press("Tab");
      await host.locator("[data-action=tree]").focus();
      const ring = await host
        .locator("[data-action=tree]")
        .evaluate((e) => [
          getComputedStyle(e).outlineWidth,
          getComputedStyle(e).outlineOffset,
        ]);
      assert.deepEqual(ring, ["3px", "2px"]);
      assert.equal(
        await host
          .locator(".interlis-title")
          .filter({ hasText: /^Baum$/ })
          .count(),
        1,
      );
      // Every drag moves the viewport, including one that returns to its origin.
      await diagram.scrollIntoViewIfNeeded();
      const graph = diagram.locator("svg.sprotty-graph");
      const geometry = () => graph.evaluate(svg => Array.from(
        svg.querySelectorAll(".interlis-frame, .interlis-edge-line"), el => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        }));
      const panFrom = async (locator, dx, dy, back = false) => {
        const before = await geometry();
        const r = await locator.boundingBox();
        const x = Math.round(r.x + (locator === graph ? 12 : r.width/2));
        const y = Math.round(r.y + (locator === graph ? 12 : r.height/2));
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, {steps: 4});
        assert.equal(await graph.evaluate(el => getComputedStyle(el).cursor), "grabbing");
        if (back) await page.mouse.move(x, y);
        await page.mouse.up();
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const after = await geometry();
        assert(before.length >= 7);
        const delta = back ? [0,0,0,0] : [dx,dy,0,0];
        before.forEach((rect, i) => rect.forEach((n, j) =>
          assert(Math.abs(after[i][j] - n - delta[j]) < 1, JSON.stringify({i,j,before,after,delta}))));
        assert.equal(await graph.evaluate(el => getComputedStyle(el).cursor), "grab");
        assert.equal(await diagram.locator("[data-handle-kind]").count(), 0);
      };
      const objectTitle = diagram.locator('[data-label="Objekt"] .interlis-title').first();
      const association = diagram.locator(".interlis-edge-label", {hasText:"BaumKontrolle"});
      assert.equal(await objectTitle.evaluate(el=>getComputedStyle(el).cursor), "pointer");
      await panFrom(objectTitle, -120, 15);
      await panFrom(graph, 120, -15);
      await panFrom(diagram.locator('[data-label="Bestand"] > .interlis-title'), 24, 8);
      await panFrom(diagram.locator(".interlis-member").first(), -24, -8);
      await panFrom(association, 50, 20, true);
      assert(await host.locator(".ili-detail").isHidden());
      await association.click();
      await host.locator(".ili-detail h3", {hasText:"BaumKontrolle"}).waitFor();
      await panFrom(objectTitle, 20, 10);
      assert.equal(await host.locator(".ili-detail h3").innerText(), "BaumKontrolle");
      await action("close");
      await action("fit");
      await host
        .locator(".interlis-title")
        .filter({ hasText: "Kontrolle" })
        .first()
        .click();
      await host
        .locator(".ili-detail h3")
        .filter({ hasText: "Kontrolle" })
        .waitFor();
      const detail = host.locator(".ili-detail");
      const labels = detail.locator("dt");
      const links = detail.locator(".ili-ref");
      assert.deepEqual(await labels.allTextContents(), ["Assoziation"]);
      assert.deepEqual(await links.allTextContents(), ["BaumKontrolle → Baum"]);
      await detail.getByRole("button", { name: "Schliessen" }).press("Enter");
      await detail.waitFor({ state: "hidden" });
      await action("tree");
      assert.equal(await toggleTree.getAttribute("aria-expanded"), "true");
      const tree = host.locator(".ili-tree");
      const search = tree.locator("input");
      assert.deepEqual(await metrics(search), ["14px", "19.6px", 36]);
      assert.deepEqual(await metrics(tree.locator(".depth-0").first()), ["15px", "21px", 37]);
      assert.deepEqual(await metrics(tree.locator(".depth-2").first()), ["14px", "21px", 37]);
      const rowsInTree = tree.locator(".ili-results button");
      const clear = tree.locator("[data-action=clear-search]");
      const checkSearch = async (tab) => {
        const selected = () => tree.locator('[aria-pressed="true"]').evaluateAll(
          buttons => buttons.map(button => button.dataset.id),
        );
        const before = await selected();
        assert(await clear.isHidden());
        assert.deepEqual((await tree.locator(".ili-kind").allTextContents()).slice(0, 3), ["M", "T", "C"]);
        await search.fill("kontro");
        const hit = tree.getByRole("button", { name: "Kontrolle", exact: true });
        assert.equal(await hit.locator(".ili-kind").getAttribute("title"), "Klasse");
        assert.equal(await hit.locator("small").textContent(), "Baumkataster.Bestand");
        assert.equal(await rowsInTree.count(), tab === "diagram" ? 1 : 2);
        assert(await tree.evaluate(el => el.scrollWidth <= el.clientWidth));
        await tree.screenshot({ path: "../build/tree-" + tab + "-" + new URL(base).port + ".png" });
        await search.fill("baumkataster.bestand.ko");
        assert.equal(await rowsInTree.count(), 1);
        await search.fill("no-such-element");
        assert.equal(await rowsInTree.count(), 0);
        await search.press("Tab");
        assert(await clear.evaluate(el => document.activeElement === el));
        await page.keyboard.press("Enter");
        assert.equal(await search.inputValue(), "");
        assert(await search.evaluate(el => document.activeElement === el));
        assert(await clear.isHidden());
        assert.deepEqual(await selected(), before);
      };
      await checkSearch("diagram");
      await host.getByRole("button", { name: "Baum", exact: true }).click();
      await host.locator(".ili-detail").waitFor();
      await detail.locator("[data-action=catalog]").waitFor();
      assert.deepEqual(await metrics(detail.locator("h3")), ["16px", "24px", 24]);
      assert.equal(await detail.locator("h3").textContent(), "Baum");
      assert.equal(await detail.locator(".ili-kind").textContent(), "C");
      assert.equal(await detail.locator("small").textContent(), "Baumkataster.Bestand");
      assert.equal(await detail.locator("[data-action=dock]").count(), 0);
      assert.deepEqual(await labels.allTextContents(), ["Oberklasse", "Assoziation"]);
      assert.deepEqual(await links.allTextContents(), ["Objekt", "BaumKontrolle → Kontrolle"]);
      assert.doesNotMatch(await detail.innerText(), /extends/i);
      await snap("detail");
      await links.first().press("Enter");
      await detail.locator("h3", { hasText: "Objekt" }).waitFor();
      assert.deepEqual(await labels.allTextContents(), ["Unterklasse"]);
      assert.deepEqual(await links.allTextContents(), ["Baum"]);
      await links.first().click();
      await detail.locator("h3", { hasText: "Baum" }).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      // Wait for GitBucket's animated sidebar to release the mobile viewport.
      await page.waitForFunction(() => document.querySelector(".ili-detail").clientWidth >= 280);
      assert(await detail.evaluate(el => el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().top >= el.previousElementSibling.getBoundingClientRect().bottom - 1));
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await host.getAttribute("lang"), "de");
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"], {
          origin: base,
        });
      await action("share");
      const shared = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(shared, /blob\/[a-f0-9]{40}\/Baum.ili/);
      assert(shared.includes("element=Baumkataster.Bestand.Baum"));
      await page.goto(shared);
      await host.locator(".ili-detail [data-action=catalog]").waitFor();
      await detail.locator("[data-action=catalog]").click();
      await host.locator(".ili-catalog table").first().waitFor();
      if (await tree.isHidden()) await action("tree");
      await checkSearch("catalog");
      assert.equal(await tree.locator('[data-id$=".BaumKontrolle"] .ili-kind').textContent(), "A");
      const catalog = host.locator(".ili-catalog");
      const entry = name => catalog.locator('section[data-name$=".' + name + '"]');
      const activeEntry = name => tree.locator('[aria-pressed=true][data-id$="' + name + '"]').waitFor();
      assert.equal(await currentTab.innerText(), "Objektkatalog");
      assert.deepEqual(await catalog.locator("h2").allTextContents(),
        ["Baumkataster", "Bestand", "Objekt", "Baum", "Kontrolle", "BaumKontrolle"]);
      await activeEntry(".Baum");
      const treeClass = entry("Baum");
      assert.equal(await treeClass.locator("table").count(), 1);
      assert.equal(await entry("Kontrolle").locator("tbody tr").first().locator("td").first().innerText(), "INTERLIS.XMLDate");
      assert.equal(await treeClass.locator("thead th").count(), 3);
      assert.equal(await treeClass.locator("[scope=rowgroup]").innerText(), "Geerbt von Objekt");
      assert.deepEqual(await entry("BaumKontrolle").locator("tbody td").allTextContents(),
        ["Baum", "1", "Kontrolle", "0..*"]);
      await treeClass.locator("[scope=rowgroup] button").press("Enter");
      await activeEntry(".Objekt");
      await search.fill("kontro");
      await entry("Kontrolle").evaluate(el => el.parentElement.scrollTop = el.offsetTop);
      await activeEntry(".Kontrolle");
      assert.equal(await search.inputValue(), "kontro");
      await clear.click();
      await activeEntry(".Kontrolle");
      await catalog.evaluate(el => el.scrollTop = el.scrollHeight);
      await activeEntry(".BaumKontrolle");
      await catalog.evaluate(el => el.scrollTop = 0);
      await activeEntry("Baumkataster");
      await tree.getByRole("button", {name:"Baum", exact:true}).click();
      await activeEntry(".Baum");
      await action("tree");
      for (const [selector, size, line] of [
        ["small", "13px", "18.2px"],
        ["[data-kind=CLASS] h2", "18px", "24px"],
        ["h4", "15px", "21px"],
        ["p", "16px", "24px"],
        ["th", "14px", "21px"],
        ["td", "14px", "21px"],
        ["code", "13px", "20px"],
        [".ili-ref", "14px", "21px"],
      ]) {
        const dimensions = await metrics(catalog.locator(selector).first());
        assert.deepEqual(dimensions.slice(0, 2), [size, line], selector);
      }
      assert.equal(await catalog.locator(".btn").count(), 0);
      await snap("catalog");
      assert.match(
        await host.locator(".ili-catalog").innerText(),
        /Kardinalität/,
      );
      const checkFieldError = async (field, expected) => {
        const error = field.locator("..").locator("span.error");
        const id = await error.getAttribute("id");
        assert.equal(await field.getAttribute("aria-describedby"), expected ? id : null);
        assert.equal(await field.getAttribute("aria-invalid"), expected ? "true" : null);
        assert.equal(await error.isVisible(), expected);
        assert.equal(await field.evaluate(el => el.parentElement.classList.contains("has-error")), expected);
        if (expected) {
          assert.equal(await error.evaluate(el => getComputedStyle(el).color), "rgb(180, 35, 24)");
          assert(await error.textContent());
        }
      };
      const checkExportDialog = async () => {
        const dialog = host.getByRole("dialog", { name: /.+/ });
        assert.deepEqual((await metrics(dialog.locator("h3"))).slice(0, 2), ["16px", "22px"]);
        for (const control of await dialog.locator(".form-control:visible, .btn").all()) {
          const [font, , height] = await metrics(control);
          assert.deepEqual([font, height], ["14px", 36]);
        }
      };
      await action("export");
      const fileInput = host.locator("dialog [name=file]");
      await fileInput.fill("bad/name.html");
      await host.locator("dialog .btn-primary").click();
      await checkFieldError(fileInput, true);
      await fileInput.fill("model.html");
      await checkFieldError(fileInput, false);
      await page.keyboard.press("Escape");
      await host.locator("dialog").waitFor({ state: "detached" });
      assert(await toolbar.locator("[data-action=export]").evaluate(el => document.activeElement === el));
      for (const linked of [false, true]) for (const format of ["md", "docx", "html"]) {
        await action("export");
        await host.locator("dialog [name=format]").selectOption(format);
        await checkExportDialog();
        const option = host.locator("dialog [name=gitLinks]");
        assert.equal(await option.isChecked(), false);
        if (linked) await option.check();
        const p = page.waitForEvent("download");
        await host.locator("dialog .btn-primary").click();
        const file = downloads + (linked ? "linked." : "catalog.") + format;
        await (await p).saveAs(file);
        assert(fs.statSync(file).size > 150);
        if (format !== "docx") {
          const content = fs.readFileSync(file, "utf8");
          assert.match(content, /Kardinalität/);
          assert.equal(/\/blob\/[0-9a-f]{40}\/Baum.ili#L8/.test(content), linked);
        }
      }
      await entry("Kontrolle").locator("[data-action=diagram]").click();
      await detail.locator("h3", {hasText:"Kontrolle"}).waitFor();
      await detail.locator("[data-action=catalog]").click();
      await entry("Kontrolle").locator("[data-action=jump]").click();
      await host.locator(".ili-mark").first().waitFor();
      assert.match(await host.locator(".ili-mark").first().innerText(), /CLASS Kontrolle/);
      await action("diagram");
      await host.locator(".interlis-title").first().waitFor();
      for (const mode of ["NONE", "OWN_AND_INHERITED", "OWN"]) {
        await host.locator(".ili-attrs").selectOption(mode);
        await page.waitForFunction(
          (count) =>
            document
              .querySelector("interlis-viewer .interlis-canvas svg")
              ?.textContent.split("Identifikator").length ===
            count + 1,
          mode === "NONE" ? 0 : mode === "OWN" ? 1 : 2,
        );
      }

      await action("export");
      await snap("dialog");
      const dlg = host.locator("dialog");
      await fileInput.fill("model.txt");
      await dlg.locator(".btn-primary").click();
      await checkFieldError(fileInput, true);
      await dlg.locator("[name=format]").selectOption("png");
      await checkFieldError(fileInput, false);
      const exportUml = async (format, sheet, scale = 1, crop = false) => {
        const presentation = dlg.locator("[name=presentation]");
        assert.equal(await presentation.inputValue(), "graphic");
        await dlg.locator("[name=format]").selectOption(format);
        assert.equal(await presentation.isVisible(), format !== "puml");
        assert.equal(await dlg.locator("[name=legend]").isVisible(), format !== "puml");
        if (sheet) await presentation.selectOption("sheet");
        assert.equal(await dlg.locator("[name=transparent]").isChecked(), !sheet);
        assert.equal(await dlg.locator("[name=legend]").isChecked(), sheet);
        assert.equal(await dlg.locator("[name=scope]").isVisible(), format !== "puml");
        if (crop) await dlg.locator("[name=scope]").selectOption("VISIBLE");
        if (scale !== 1) await dlg.locator("[name=scale]").selectOption(String(scale));
        await checkExportDialog();
        const p = page.waitForEvent("download");
        await dlg.locator(".btn-primary").click();
        const path = downloads + (crop ? "crop" : sheet ? "sheet" : "diagram") +
          (scale === 1 ? "" : "-"+scale) + "." + format;
        await (await p).saveAs(path);
        return fs.readFileSync(path);
      };
      const plant = (await exportUml("puml", false)).toString();
      assert.match(plant, /^@startuml\npackage "Baumkataster" as P1 \{\n  package "Bestand" as P2 \{\n    class "Objekt"/);
      assert.match(plant, /kontrollen 0\.\.\*/);
      assert.doesNotMatch(plant, /^(skinparam|hide |title|legend|.*footer|<style>|' INTERLIS)/m);
      await action("export");
      for (const sheet of [false, true]) {
        for (const format of ["svg", "png"]) {
          const buf = await exportUml(format, sheet);
          const text = buf.toString();
          assert.match(text, /"gitRevision":"[a-f0-9]{40}"/);
          assert.match(text, /"interlis":"2.4"/);
          if (format === "png") {
            assert(buf.includes("iTXtINTERLIS"));
          } else {
            assert.match(text, /Baumart/);
            assert.equal(text.includes("UML-Diagramm"), sheet);
            assert.equal(text.includes("Vererbung"), sheet);
            assert.equal(text.includes("Genau ein Objekt"), sheet);
            assert(!text.includes("1..* Kardinalität"));
            assert(!text.includes(" selected"));
            assert.equal(text.includes("interlis-export-background"), sheet);
          }
          await action("export");
        }
      }
      const basePng = fs.readFileSync(downloads + "diagram.png");
      for (const scale of [2, 4]) {
        const larger = await exportUml("png", false, scale);
        for (const offset of [16, 20])
          assert.equal(larger.readUInt32BE(offset), basePng.readUInt32BE(offset)*scale);
        await action("export");
      }
      const crop = await exportUml("svg", true, 1, true);
      assert.match(crop.toString(), /overflow="hidden"/);
      assert.match(crop.toString(), /"scope":"VISIBLE"/);
      await action("full");
      await action("fit");
      assert(await host.evaluate((h) => h.classList.contains("ili-full")));
      await page.keyboard.press("Escape");
      for (const width of [1024, 992, 991, 768, 390, 320]) {
        await page.setViewportSize({
          width,
          height: width === 1024 ? 768 : 844,
        });
        await action("fit");
        await snap("size" + width);
        assert(await host.locator(".ili-head ul").evaluate(el => el.scrollWidth <= el.clientWidth),
          "tab overflow at " + width);
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
          0,
          "width " + width,
        );
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      const blob = repo + "/blob/" + rev + "/Baum.ili";
      await host.locator(".ili-head [data-action=source]").click();
      await page.goto(blob + "#catalog");
      await host.locator(".ili-catalog h2").first().waitFor();
      assert.equal(await currentTab.getAttribute("data-action"), "catalog");
      await page.goto(blob + "#diagram");
      await host.locator(".interlis-title").first().waitFor();
      assert.equal(await currentTab.getAttribute("data-action"), "diagram");
      await page.goto(blob + "#source");
      await host.locator("#L1").waitFor();
      assert.equal(await currentTab.getAttribute("data-action"), "source");
      await page.goto(blob + "#L8-L10");
      await host.locator(".ili-mark").first().waitFor();
      assert.equal(await host.locator(".ili-mark").count(), 3);
      const code = host.locator(".ili-source");
      const line = code.locator("#L8 > a");
      const pre = code.locator("pre");
      assert.equal(await pre.evaluate(el => getComputedStyle(el).tabSize), "4");
      assert.equal(await pre.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)");
      assert.equal(await host.locator(".ili-head").evaluate(el => getComputedStyle(el).borderBottomWidth), "1px");
      assert.equal(await pre.evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
      assert.equal(await pre.evaluate(el => getComputedStyle(el).borderWidth), "0px");
      assert.equal(await line.textContent(), "8");
      assert.deepEqual(await line.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.color, style.borderRightWidth, style.marginRight];
      }), ["rgb(91, 102, 115)", "1px", "12px"]);
      const codeFont = await pre.evaluate(el => getComputedStyle(el).fontFamily);
      if (base.endsWith("8080")) assert.match(codeFont, /OpenMono/);
      await page.evaluate(() => document.fonts.ready);
      for (const row of await pre.locator(":scope > .ili-lines > span").all()) {
        assert.deepEqual(await metrics(row), ["13px", "20px", 20]);
        const number = row.locator("a");
        assert.deepEqual(await metrics(number), ["13px", "20px", 20]);
        assert.equal(await number.evaluate(el => getComputedStyle(el).fontFamily), codeFont);
      }
      const decoration = () =>
        line.evaluate((a) => getComputedStyle(a).textDecorationLine);
      assert.equal(await decoration(), "none");
      await line.hover();
      assert.equal(await decoration(), "none");
      assert.deepEqual(
        await code.locator("#L10 .ili-number").allTextContents(),
        ["0.0", "100.0"],
      );
      assert.deepEqual(
        await code.locator("#L20 .ili-number").allTextContents(),
        ["0"],
      );
      assert.deepEqual(
        await code.locator("#L20 .ili-operator").allTextContents(),
        ["--", "..", "*", ";"],
      );
      for (const kind of [
        "keyword",
        "type",
        "string",
        "comment",
        "number",
        "operator",
      ]) {
        const token = code.locator(".ili-" + kind).first();
        assert.equal(
          await token.evaluate((e) => getComputedStyle(e).display),
          "inline",
        );
        assert(
          await token.evaluate(
            (e) =>
              getComputedStyle(e).color !==
              getComputedStyle(e.parentElement).color,
          ),
        );
      }
      for (const [kind, color] of Object.entries({
        keyword: "rgb(0, 92, 184)",
        type: "rgb(0, 115, 66)",
        string: "rgb(163, 66, 0)",
        number: "rgb(163, 66, 0)",
      })) {
        const styles = await code.locator(".ili-" + kind).evaluateAll((tokens) =>
          tokens.map((token) => {
            const style = getComputedStyle(token);
            return [style.color, style.fontWeight];
          }),
        );
        for (const style of styles)
          assert.deepEqual(style, [color, kind === "keyword" ? "700" : "400"], kind);
      }
      const text = await code.locator("pre > .ili-lines > span").evaluateAll((rows) =>
        rows
          .map((row) => {
            const copy = row.cloneNode(true);
            copy.querySelector("a").remove();
            return copy.textContent;
          })
          .join("\n"),
      );
      assert.equal(text, fs.readFileSync("../tests/models/Baum.ili", "utf8"));
      await snap("source");
      assert.match(
        await host.locator(".ili-mark").first().innerText(),
        /CLASS Baum/,
      );
      await code.locator("#L12 > a").click();
      await code.locator("#L12.ili-mark").waitFor();
      await page.goto(
        base + "/datenwerkstatt/civic-data/blob/main/model/parcels.ili#diagram",
      );
      const diagnostic = host.locator(".ili-diagnostics button").first();
      await diagnostic.waitFor();
      assert.deepEqual((await metrics(host.locator(".ili-status"))).slice(0, 2), ["13px", "18px"]);
      assert.deepEqual((await metrics(diagnostic)).slice(0, 2), ["14px", "20px"]);
      await action("diagnostic");
      await host.locator(".ili-mark").first().waitFor();
      await page.goto(base + "/admin/interlis");
      assert.equal(await page.locator("interlis-admin").count(), 0);
      await page.goto(base + "/signin");
      await page.fill("#userName", "root");
      await page.fill("#password", "root");
      await page.locator('input[type=submit][value="Sign in"]').click();
      await page.waitForURL((url) => url.pathname !== "/signin");
      await page.goto(base + "/admin/interlis");
      const form = page.locator("interlis-admin form");
      const area = form.locator("textarea");
      const value = await area.inputValue();
      const title = form.locator("h1");
      assert.deepEqual(await metrics(title), ["24px", "30px", 30]);
      assert.deepEqual((await metrics(area)).slice(0, 2), ["16px", "24px"]);
      for (const control of await form.locator("select, input, button").all()) {
        const [font, , height] = await metrics(control);
        assert.deepEqual([font, height], ["14px", 36]);
      }
      assert.equal(await form.locator("select").count(), 0);
      assert.equal(await page.locator("interlis-admin").getAttribute("lang"), "de");
      const parallel = form.locator("[name=parallel]");
      const original = await parallel.inputValue();
      const invalidUrl = "http://invalid.example/";
      await parallel.fill("17");
      await area.fill(invalidUrl);
      await form.locator(".btn-primary").click();
      await checkFieldError(area, true);
      await checkFieldError(parallel, true);
      await parallel.fill(original);
      await area.fill(value);
      await checkFieldError(parallel, false);
      await checkFieldError(area, false);
      await form.locator(".btn-primary").click();
      await form.locator(".alert-success").waitFor();
      assert.deepEqual(errors, []);
      console.log("passed", base);
    } catch (e) {
      await page.screenshot({ path: downloads + "failure.png" });
      console.log((await page.locator("body").innerText()).slice(-350));
      throw e;
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
