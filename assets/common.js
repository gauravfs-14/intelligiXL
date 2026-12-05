// Shared by the landing page and the docs: nav hairline, theme switch, menu.
(() => {
  // Sticky nav hairline once the page scrolls, without a scroll listener.
  const nav = document.getElementById("nav");
  const top = document.getElementById("top");
  if (nav && top && "IntersectionObserver" in window) {
    new IntersectionObserver(([e]) => nav.classList.toggle("is-stuck", !e.isIntersecting), {
      rootMargin: "-64px 0px 0px 0px",
      threshold: 0.98,
    }).observe(top);
  }

  // Theme switch in the footer: System follows the device, Light and Dark stick.
  const root = document.documentElement;
  const themeMeta = document.getElementById("theme-color");
  const systemLight = window.matchMedia("(prefers-color-scheme: light)");
  const choices = [...document.querySelectorAll("[data-theme-choice]")];
  function syncTheme() {
    const choice = root.dataset.theme || "system";
    const effective = root.dataset.theme || (systemLight.matches ? "light" : "dark");
    for (const b of choices) {
      const on = b.dataset.themeChoice === choice;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    }
    themeMeta.setAttribute("content", effective === "dark" ? "#141415" : "#fafafa");
  }
  function setTheme(choice) {
    if (choice === "system") delete root.dataset.theme;
    else root.dataset.theme = choice;
    try {
      if (choice === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", choice);
    } catch {}
    syncTheme();
  }
  choices.forEach((b, i) => {
    b.addEventListener("click", () => setTheme(b.dataset.themeChoice));
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const next = choices[(i + d + choices.length) % choices.length];
      setTheme(next.dataset.themeChoice);
      next.focus();
    });
  });
  systemLight.addEventListener("change", syncTheme);
  syncTheme();

  // Mobile menu.
  const menu = document.getElementById("nav-menu");
  const links = document.getElementById("nav-links");
  menu.addEventListener("click", () => {
    const open = links.classList.toggle("open");
    menu.setAttribute("aria-expanded", String(open));
  });
  links.addEventListener("click", (e) => {
    if (e.target.closest("a")) {
      links.classList.remove("open");
      menu.setAttribute("aria-expanded", "false");
    }
  });

})();
