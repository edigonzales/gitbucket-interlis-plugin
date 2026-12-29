import { highlightLines } from "./highlight";
import type { translate } from "./lang";
import { escapeHtml } from "./ui";

type Jump = { startOffset: number; level?: string; message?: string };

export function renderSource(
  box: HTMLElement,
  copy: HTMLButtonElement,
  text: string,
  permalink: URL | undefined,
  local: boolean,
  t: ReturnType<typeof translate>,
  jump?: Jump,
) {
  const lines = highlightLines(text);
  const prefix = local || !permalink ? "" : escapeHtml(permalink.href.split("#")[0]);
  box.style.setProperty("--ili-digits", String(lines.length).length + "ch");
  box.innerHTML = '<pre><span class="ili-lines">' + lines.map((line, i) =>
    `<span id="L${i + 1}"><a href="${prefix}#L${i + 1}">${i + 1}</a>${line}</span>`,
  ).join("") + "</span></pre>";
  const rows = box.querySelectorAll(".ili-lines > span");
  const match = location.hash.match(/^#L(\d+)(?:-L(\d+))?$/);
  let anchor = jump
    ? text.slice(0, jump.startOffset).split(/\r\n?|\n/).length
    : Number(match?.[1] ?? 0);
  let fragment = "source";
  let suffix = "";
  let feedback: number | undefined;
  function label(copied: boolean) {
    copy.classList.toggle("ili-copied", copied);
    copy.title = copy.textContent = t(copied ? "copied" : "share") + suffix;
    copy.setAttribute("aria-label", copy.title);
  }
  copy.hidden = !permalink;
  copy.onclick = async function copyLink() {
    if (!permalink) return;
    const url = new URL(permalink);
    url.hash = fragment;
    try {
      await navigator.clipboard.writeText(url.href);
    } catch {
      window.prompt(t("share"), url.href);
      return;
    }
    if (copy.onclick !== copyLink || url.hash !== "#" + fragment) return;
    clearTimeout(feedback);
    label(true);
    feedback = window.setTimeout(() => {
      if (copy.onclick === copyLink) label(false);
    }, 1800);
  };

  function select(end: number, update: boolean, error?: string) {
    box.querySelectorAll(".ili-mark").forEach(row => {
      row.classList.remove("ili-mark", "ili-source-error");
      row.firstElementChild!.removeAttribute("aria-label");
    });
    const first = Math.min(anchor, end);
    const last = Math.min(rows.length, Math.max(anchor, end));
    const selected = first >= 1 && first <= last;
    if (selected) {
      for (let n = first; n <= last; n++) {
        const row = rows[n - 1];
        row.classList.add("ili-mark");
        if (error) row.classList.add("ili-source-error");
        row.firstElementChild!.setAttribute(
          "aria-label", t("line") + " " + n + " · " + (error || t("marked")),
        );
      }
    }
    fragment = selected ? "L" + first + (last > first ? "-L" + last : "") : "source";
    // An imported declaration can be previewed inside the parent file.
    // Only the commit permalink may use its path and line together.
    if (update) history.replaceState(history.state, "", "#" + (local ? fragment : "source"));

    clearTimeout(feedback);
    suffix = selected ? " " + fragment.replace("-", "–") : "";
    label(false);
  }

  select(
    jump ? anchor : Number(match?.[2] ?? anchor),
    !!jump,
    jump?.level === "ERROR" ? jump.message : undefined,
  );
  box.querySelector(".ili-mark")?.scrollIntoView({ block: "center", inline: "nearest" });
  box.onclick = event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a");
    if (!link || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const line = Number(link.hash.slice(2));
    if (!event.shiftKey || !rows[anchor - 1]) anchor = line;
    select(line, true);
  };
  return anchor;
}
