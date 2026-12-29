import { langs, translate } from "./lang";
export const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export function remember(key: string, value?: string) {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function language() {
  return navigator.languages
    .map((tag) => tag.split("-")[0].toLowerCase())
    .find((code) => langs.includes(code)) ?? "en";
}
export const btn = (action: string, name: string, icon = "", extra = "") =>
  '<button type="button" class="btn btn-default btn-sm ' +
  extra +
  '" data-action="' +
  action +
  '">' +
  (icon
    ? '<i aria-hidden="true" class="octicon octicon-' + icon + '"></i> '
    : "") +
  escapeHtml(name) +
  "</button>";
let nextField = 0;
export function field(name: string, caption: string, body: string) {
  const id = "ili-field-" + ++nextField;
  return (
    '<div class="form-group ili-field"><label for="' + id + '">' +
    escapeHtml(caption) + "</label>" +
    body.replace("NAME", 'id="' + id + '" name="' + name + '"') +
    '<span class="error" role="alert" id="' + id + '-error"></span></div>'
  );
}

export function fieldError(input: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const group = input.closest(".ili-field")!;
  const error = group.querySelector<HTMLElement>(".error")!;
  group.classList.toggle("has-error", !!text);
  if (text) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", error.id);
  } else {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
  if (error.textContent !== text) error.textContent = text;
}

function repositories(area: HTMLTextAreaElement) {
  return area.value.split(/\s+/).filter(Boolean)
    .map((s) => (s.endsWith("/") ? s : s + "/"));
}

function validRepository(s: string) {
  try {
    const url = new URL(s);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.search && !url.hash && url.href === s;
  } catch {
    return false;
  }
}

export class Settings extends HTMLElement {
  connectedCallback() {
    const config = JSON.parse(this.dataset.config!);
    this.lang = language();
    const t = translate(this.lang);
    const fields = {
      parallel: [1, 16],
      ttl: [1, 86400],
      megabytes: [1, 128],
      seconds: [1, 120],
    };
    this.innerHTML =
      '<form class="ili-config"><h1>INTERLIS</h1>' +
      field(
        "repositories",
        t("repos"),
        '<textarea NAME rows="5" class="form-control">' +
          escapeHtml(config.repositories.join("\n")) +
          "</textarea>",
      ) +
      Object.entries(fields)
        .map(([id, [min, max]]) =>
          field(
            id,
            t(id as keyof typeof fields),
            '<input NAME class="form-control" required type="number" min="' +
              min +
              '" max="' +
              max +
              '" value="' +
              Number(config[id]) +
              '">',
          ),
        )
        .join("") +
      '<div class="ili-actions"><button class="btn btn-primary">' +
      t("save") +
      "</button>" +
      btn("cancel", t("cancel")) +
      '</div><p role="status"></p></form>';
    const form = this.querySelector("form")!,
      msg = this.querySelector("p")!;
    const area = form.querySelector("textarea")!;
    const numbers = form.querySelectorAll<HTMLInputElement>('input[type="number"]');
    const validate = (input: HTMLInputElement | HTMLTextAreaElement) => {
      const error = input instanceof HTMLTextAreaElement
        ? (repositories(input).every(validRepository) ? "" : t("invalidRepository"))
        : (input.validity.valid ? "" : t("integerRange")
            .replace("{min}", input.min).replace("{max}", input.max));
      fieldError(input, error);
      return !error;
    };
    for (const input of [area, ...numbers]) {
      input.oninput = () => {
        msg.textContent = "";
        if (input.hasAttribute("aria-invalid")) validate(input);
      };
    }
    form.noValidate = true;
    this.querySelector<HTMLButtonElement>("[data-action]")!.onclick = () => {
      const u = new URL(this.dataset.home!, location.origin);
      if (u.origin === location.origin) location.assign(u.href);
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      msg.textContent = "";
      const invalid = [area, ...numbers].filter(input => !validate(input));
      if (invalid.length) {
        invalid[0].focus();
        return;
      }
      const values: Record<string, unknown> = { repositories: repositories(area) };
      for (const input of numbers) values[input.name] = input.valueAsNumber;
      try {
        const r = await fetch(location.pathname, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Interlis-Settings": "1",
          },
          body: JSON.stringify(values),
        });
        if (!r.ok || (await r.text()) !== "OK") throw Error();
        msg.className = "alert alert-success";
        msg.textContent = t("saved");
      } catch {
        msg.className = "alert alert-danger";
        msg.textContent = t("fail");
      }
    };
  }
}
