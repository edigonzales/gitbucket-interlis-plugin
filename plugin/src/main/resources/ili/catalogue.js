(() => {
  const tree = document.querySelector(".tree");
  const links = [...tree.querySelectorAll("a")];
  const sections = [...document.querySelectorAll("section")];
  const input = document.querySelector("input");
  const clear = document.querySelector("button");
  input.parentElement.hidden = false;
  const names = links.map(link => {
    const path = link.querySelector("small").textContent;
    return (path + "." + link.lastChild.firstChild.textContent).toLowerCase();
  });
  function filter() {
    const query = input.value.trim().toLowerCase();
    clear.hidden = !input.value;
    tree.classList.toggle("filtered", !!query);
    links.forEach((link, i) => link.hidden = !names[i].includes(query));
  }
  input.addEventListener("input", filter);
  clear.onclick = () => {
    input.value = "";
    filter();
    input.focus();
  };
  // Leave enough scroll range to align even the last anchor with the viewport.
  function adjustEnd() {
    const last = sections.at(-1);
    if (!last) return;
    const main = document.querySelector("main");
    const footer = document.querySelector("footer");
    main.style.paddingBottom = Math.max(64, innerHeight - last.offsetHeight - footer.offsetHeight) + "px";
  }
  let active, pending;
  function sync() {
    pending = false;
    let low = 0, high = sections.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sections[mid].getBoundingClientRect().top <= 32) low = mid + 1;
      else high = mid;
    }
    const link = links[Math.max(0, low - 1)];
    if (!link || link === active) return;
    active?.removeAttribute("aria-current");
    active = link;
    active.setAttribute("aria-current", "location");
    const rect = link.getBoundingClientRect(), bounds = tree.getBoundingClientRect();
    if (!link.hidden && (rect.top < bounds.top || rect.bottom > bounds.bottom))
      tree.scrollTop += rect.top - bounds.top - bounds.height / 2;
  }
  addEventListener("scroll", () => {
    if (!pending) pending = requestAnimationFrame(sync);
  });
  addEventListener("resize", () => { adjustEnd(); sync(); });
  document.fonts.ready.then(() => {adjustEnd(); sync();});
  adjustEnd();
  sync();
})();
