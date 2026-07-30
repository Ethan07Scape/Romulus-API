const pages = [
  ["home", "index.html", "Overview", "Start here"],
  ["scripts", "skeleton.html", "Script anatomy", "Build your first script"],
  ["querying", "querying.html", "Querying", "Find actors, items, and widgets"],
  ["state", "state.html", "Game state", "Frames, domains, and availability"],
  ["interactions", "interactions.html", "Interactions", "Submit actions and observe effects"],
  ["events", "events.html", "Events and waits", "React without racing the game"],
  ["navigation", "navigation.html", "Navigation", "Walk routes and track progress"],
  ["paint", "paint.html", "Script paint", "Render native overlays"],
  ["examples", "examples.html", "Recipes", "Patterns you can reuse"]
];

const page = document.body.dataset.page || "home";
const sidebar = document.querySelector("#docs-sidebar");

if (sidebar) {
  sidebar.innerHTML = `
    <div class="sidebar-inner">
      <label class="search">
        <span aria-hidden="true">/</span>
        <input type="search" placeholder="Filter guides" aria-label="Filter guides">
        <kbd>Esc</kbd>
      </label>
      <div class="nav-group">
        <p>Core API guides</p>
        ${pages.map(([id, href, title, detail], index) => `
          <a href="${href}" data-page="${id}" data-search="${title} ${detail}" ${id === page ? 'aria-current="page"' : ""}>
            <span class="nav-index">${String(index + 1).padStart(2, "0")}</span>
            <span><strong>${title}</strong><small>${detail}</small></span>
          </a>`).join("")}
      </div>
      <div class="nav-group reference-links">
        <p>Reference</p>
        <a href="api/"><span class="nav-index">↗</span><span><strong>Javadocs</strong><small>Exact classes and methods</small></span></a>
        <a href="PUBLIC_API_MEMORY.md"><span class="nav-index">↗</span><span><strong>API memory</strong><small>Contracts and review rules</small></span></a>
      </div>
    </div>`;

  const input = sidebar.querySelector("input");
  const links = [...sidebar.querySelectorAll("[data-search]")];
  input.addEventListener("input", () => {
    const value = input.value.trim().toLowerCase();
    links.forEach(link => link.hidden = value && !link.dataset.search.toLowerCase().includes(value));
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      input.value = "";
      input.dispatchEvent(new Event("input"));
      input.blur();
    }
  });
}

document.querySelectorAll("[data-copy]").forEach(button => {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copy);
    if (!target) return;
    await navigator.clipboard.writeText(target.innerText);
    const label = button.textContent;
    button.textContent = "Copied";
    button.classList.add("copied");
    setTimeout(() => {
      button.textContent = label;
      button.classList.remove("copied");
    }, 1400);
  });
});

const menu = document.querySelector("[data-menu]");
if (menu && sidebar) {
  menu.addEventListener("click", () => {
    const open = document.body.classList.toggle("sidebar-open");
    menu.setAttribute("aria-expanded", String(open));
  });
}

document.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    sidebar?.querySelector("input")?.focus();
  }
  if (event.key === "Escape") {
    document.body.classList.remove("sidebar-open");
    menu?.setAttribute("aria-expanded", "false");
  }
});

