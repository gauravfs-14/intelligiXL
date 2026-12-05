(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Hero: a Smart Column on synthetic road-safety rows. Confidence is the
  // app's own measure, so a row is flagged when it falls under the threshold.
  const rows = [
    ["Delivery van turns across cycle lane", "Near miss", 58],
    ["Two cars collide at signal", "Collision", 94],
    ["Damaged crossing signal", "Infrastructure", 89],
    ["Cyclist avoids opening car door", "Near miss", 67],
    ["Scooter struck in turning conflict", "Collision", 97],
    ["Faded markings at school crossing", "Infrastructure", 84],
    ["Pedestrian steps back from kerb", "Near miss", 73],
    ["Rear-end collision near bus stop", "Collision", 52],
    ["Blocked bicycle lane", "Infrastructure", 91],
    ["Driver brakes at uncontrolled crossing", "Near miss", 78],
  ];

  const panel = document.getElementById("panel");
  const list = document.getElementById("rows");
  const input = document.getElementById("threshold");
  const out = document.getElementById("threshold-out");
  const count = document.getElementById("tray-count");
  const flagIcon = '<svg class="icon flag" aria-hidden="true"><use href="#i-flag"/></svg>';

  list.innerHTML = rows
    .map(
      ([title, label, p]) =>
        `<div class="row pending" role="row" data-p="${p}">
          <div class="title" role="cell">${title}</div>
          <div role="cell"><span class="lbl">${label}</span><span class="meter" style="--p:${p}" aria-hidden="true"><i></i></span><span class="pct">${p}%</span>${flagIcon}</div>
        </div>`,
    )
    .join("");
  const rowEls = [...list.children];

  function applyThreshold() {
    const t = Number(input.value);
    out.value = `${t}%`;
    panel.style.setProperty("--t", `${t}%`);
    let flagged = 0;
    for (const el of rowEls) {
      const done = !el.classList.contains("pending");
      const under = Number(el.dataset.p) < t;
      el.classList.toggle("flagged", done && under);
      if (done && under) flagged++;
    }
    const n = rowEls.filter((el) => !el.classList.contains("pending")).length;
    count.innerHTML =
      n < rowEls.length
        ? `Labeling <strong>${n} of ${rowEls.length}</strong> rows`
        : `<strong>${flagged} ${flagged === 1 ? "row" : "rows"}</strong> waiting for review`;
  }

  input.addEventListener("input", applyThreshold);

  // Rows fill in one at a time, the way a generation run streams in.
  if (reduce) {
    rowEls.forEach((el) => el.classList.remove("pending"));
    applyThreshold();
  } else {
    applyThreshold();
    rowEls.forEach((el, i) =>
      setTimeout(() => {
        el.classList.remove("pending");
        applyThreshold();
      }, 600 + i * 220),
    );
  }

  // Entrance and section reveals.
  const rise = document.querySelectorAll(".rise");
  if (reduce || !("IntersectionObserver" in window)) {
    rise.forEach((el) => el.classList.add("in"));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    rise.forEach((el) => io.observe(el));
  }

  // Sticky nav hairline once the page scrolls, without a scroll listener.
  const nav = document.getElementById("nav");
  const top = document.getElementById("top");
  if ("IntersectionObserver" in window) {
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

  // Review card.
  const decided = document.getElementById("decided");
  const messages = {
    confirm: "Confirmed as Collision. The model's answer stays on record next to yours.",
    correct: "In the app you would pick the right answer here. It is saved next to the model's.",
    skip: "Skipped. The row stays in the queue for later.",
  };
  document.querySelectorAll("[data-decide]").forEach((b) =>
    b.addEventListener("click", () => {
      decided.textContent = messages[b.dataset.decide];
    }),
  );

  // Screens tabs, with arrow-key support.
  const captions = {
    "tab-data": "Source records sit next to each Smart Column's label, confidence and review flag. Search, filter, edit cells and export from the same grid.",
    "tab-review": "Rows under the threshold wait here with their full label distribution. Confirm, correct or skip each one.",
    "tab-insights": "Label distributions for each Smart Column, plus a cross-tab that compares two columns. Filter by confidence.",
  };
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const caption = document.getElementById("shot-caption");
  function select(tab) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    }
    caption.textContent = captions[tab.id];
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      const next = tabs[(i + d + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });

  // Copy the quick-start commands.
  const copy = document.getElementById("copy");
  copy.addEventListener("click", async () => {
    const label = copy.querySelector("span");
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      label.textContent = "Copied";
    } catch {
      label.textContent = "Copy failed";
    }
    setTimeout(() => (label.textContent = "Copy"), 1600);
  });
})();
