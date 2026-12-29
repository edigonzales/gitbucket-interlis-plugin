import { diagramDownload, type Provenance } from "./diagram/download";
import type { DiagramCanvas } from "./diagram/interactive";
import { translate } from "./lang";
import { field, fieldError, escapeHtml } from "./ui";
export function exportDialog(
  host: HTMLElement,
  lang: string,
  catalog: boolean,
  name: string,
  source: Provenance,
  canvas: DiagramCanvas | undefined,
  download: (format: string, gitLinks: boolean) => Promise<Blob>,
  partial: boolean,
) {
  const dialog = document.createElement("dialog"),
    t = translate(lang);
  const choices = catalog ? ["html", "md", "docx"] : ["svg", "png", "puml"];
  const label = (key: "transparent" | "legend" | "gitLinks") =>
    '<label><input type="checkbox" name="' +
    key +
    '" ' +
    (key === "transparent" ? "checked" : "") +
    "> " +
    t(key) +
    "</label>";
  const select = (options: string) =>
    '<select class="form-control" NAME>' + options + "</select>";
  dialog.setAttribute("aria-label", t("export"));
  dialog.innerHTML =
    "<form><h3>" +
    t("export") +
    `<button type="button" class="ili-dismiss" title="${t("close")}" aria-label="${t("close")}"><span>×</span></button></h3>` +
    field(
      "format",
      t("formatLabel"),
      select(
        choices
          .map(
            (c) =>
              '<option value="' +
              c +
              '">' +
              (c === "puml"
                ? "PlantUML"
                : c === "md"
                  ? "Markdown"
                  : c.toUpperCase()) +
              "</option>",
          )
          .join(""),
      ),
    ) +
    '<div class="ili-images">' +
    field(
      "presentation",
      t("presentation"),
      select(
        '<option value="graphic">' +
          t("graphic") +
          '</option><option value="sheet">' +
          t("sheet") +
          "</option>",
      ),
    ) +
    field(
      "scope",
      t("scope"),
      select(
        '<option value="FULL">' +
          t("whole") +
          '</option><option value="VISIBLE">' +
          t("visible") +
          "</option>",
      ),
    ) +
    label("transparent") +
    label("legend") +
    '</div><div class="ili-scale">' +
    field(
      "scale",
      t("scale"),
      select(
        [1, 2, 4]
          .map((n) => '<option value="' + n + '">' + n + "×</option>")
          .join(""),
      ),
    ) +
    "</div>" +
    field(
      "file",
      t("file"),
      '<input NAME class="form-control" required maxlength="180" value="' +
        escapeHtml(name.replaceAll(".", "_") || "interlis") +
        '">',
    ) +
    (catalog ? label("gitLinks") : "") +
    '<div class="ili-actions"><button type="button" class="btn btn-default">' +
    t("cancel") +
    '</button><button class="btn btn-primary">' +
    t("export") +
    '</button></div><p role="alert"></p></form>';
  host.append(dialog);
  const form = dialog.querySelector("form")!,
    format = form.querySelector("select")!,
    file = form.querySelector<HTMLInputElement>("[name=file]")!;
  const msg = form.querySelector("p")!;
  form.noValidate = true;
  function validateFile() {
    const ext = "." + format.value;
    const valid =
      file.value.length > ext.length &&
      file.value.endsWith(ext) &&
      !/[\\/]/.test(file.value) &&
      file.validity.valid;
    fieldError(file, valid ? "" : t("invalidFilename").replace("{ext}", ext));
    return valid;
  }
  file.oninput = () => {
    msg.textContent = "";
    if (file.hasAttribute("aria-invalid")) validateFile();
  };
  const presentation = form.querySelector<HTMLSelectElement>(
    "[name=presentation]",
  )!;
  presentation.onchange = () => {
    const sheet = presentation.value === "sheet";
    form.querySelector<HTMLInputElement>("[name=transparent]")!.checked =
      !sheet;
    form.querySelector<HTMLInputElement>("[name=legend]")!.checked = sheet;
  };
  function update() {
    dialog.querySelector<HTMLElement>(".ili-images")!.hidden =
      catalog || format.value === "puml";
    dialog.querySelector<HTMLElement>(".ili-scale")!.hidden =
      format.value !== "png";
    file.value =
      file.value.replace(/\.(svg|png|puml|html|md|docx)$/i, "") +
      "." +
      format.value;
    msg.textContent = "";
    if (file.hasAttribute("aria-invalid")) validateFile();
  }
  format.onchange = update;
  update();
  dialog.onclose = () => dialog.remove();
  format.autofocus = true;
  for (const button of form.querySelectorAll<HTMLButtonElement>('button[type="button"]'))
    button.onclick = () => dialog.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form),
      f = format.value;
    msg.textContent = "";
    if (!validateFile()) {
      file.focus();
      return;
    }
    try {
      const blob =
        catalog || f === "puml"
          ? await download(f, data.has("gitLinks"))
          : await diagramDownload(canvas!, data, lang, name, source, partial);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.value;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      dialog.close();
    } catch (err) {
      console.warn(err);
      msg.className = "alert alert-danger";
      msg.textContent = t("fail");
    }
  };
  dialog.showModal();
}
