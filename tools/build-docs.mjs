// Builds docs/*.html from the Markdown docs on the app's main branch.
//
//   npm install && npm run docs            # reads origin/main
//   DOCS_REF=main npm run docs             # or any other ref
//
// Run it from this gh-pages checkout (a worktree of the app repo). The page
// shell (icon sprite, header, footer) is taken from index.html, so the docs
// always match the landing page.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REF = process.env.DOCS_REF || "origin/main";
const REPO = "https://github.com/gauravfs-14/intelligiXL";

const PAGES = [
  { slug: "index", title: "Getting started", blurb: "What it does, setup, the make commands and current limits", source: "README.md" },
  { slug: "configuration", title: "Configuration", blurb: "Environment variables, the Settings page and secret encryption", source: "docs/configuration.md" },
  { slug: "models", title: "Models", blurb: "Providers, model IDs, confidence, review thresholds and run settings", source: "docs/models.md" },
  { slug: "research", title: "Research", blurb: "Review strategies, metrics, statistics, the Evaluation Lab and the study runner", source: "docs/research.md" },
  { slug: "deployment", title: "Deployment", blurb: "Docker Compose, running on a host, volumes, backups and updates", source: "docs/deployment.md" },
  { slug: "architecture", title: "Architecture", blurb: "Processes, request flow, the data model and the code layout", source: "docs/architecture.md" },
  { slug: "testing", title: "Verification", blurb: "Unit checks and the API and worker integration suite", source: "docs/testing.md" },
];

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
const sha = git("rev-parse", "--short", REF).trim();
const read = (path) => git("show", `${REF}:${path}`);

// The README is for GitHub; the docs site takes its intro and the sections a
// first-time reader needs, and leaves screenshots and badges to the landing page.
function gettingStarted(readme) {
  const sections = readme.split(/^## /m);
  const intro = sections[0]
    .split("\n")
    .filter((l) => !l.startsWith("# ") && !l.startsWith("[![") && !l.startsWith("**On this page"))
    .join("\n");
  const keep = ["Features", "Quick start", "Commands", "Limitations"];
  const body = sections
    .slice(1)
    .filter((s) => keep.some((k) => s.startsWith(`${k}\n`)))
    .map((s) => `## ${s}`)
    .join("\n");
  return `# Getting started\n${intro}\n${body}`;
}

// House style for the site: no en or em dashes. Ranges take a hyphen and an
// empty table cell says None.
function tidy(md) {
  return md
    .replace(/\|\s*—\s*\|/g, "| None |")
    .replace(/(\d)\s*–\s*(\d)/g, "$1-$2")
    .replace(/\s*—\s*/g, ", ")
    .replace(/–/g, "-");
}

// GitHub's heading anchors, so links like #container-settings keep working.
function slugify(text, used) {
  let s = text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
  const base = s;
  for (let n = 1; used.has(s); n++) s = `${base}-${n}`;
  used.add(s);
  return s;
}

const PAGE_BY_FILE = new Map(PAGES.map((p) => [p.source.replace(/^docs\//, ""), p.slug]));

function rewriteHref(href, sourcePath) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash = ""] = href.split("#");
  const anchor = hash ? `#${hash}` : "";
  const file = path.replace(/^(\.\/)?(docs\/)?/, "");
  if (PAGE_BY_FILE.has(file)) {
    const slug = PAGE_BY_FILE.get(file);
    return `${slug === "index" ? "./" : `${slug}.html`}${anchor}`;
  }
  // Anything else lives in the repo: resolve it against the source file.
  const base = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1) : "";
  const parts = [];
  for (const seg of `${base}${path}`.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return `${REPO}/blob/main/${parts.join("/")}${anchor}`;
}

function render(md, sourcePath) {
  const used = new Set();
  const toc = [];
  let title = "";
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const plain = html.replace(/<[^>]+>/g, "");
        if (depth === 1) {
          title = plain;
          return `<h1>${html}</h1>\n`;
        }
        const id = slugify(plain, used);
        if (depth === 2) toc.push({ id, text: plain });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${html}</h${depth}>\n`;
      },
      link({ href, title: t, tokens }) {
        const out = rewriteHref(href, sourcePath);
        const ext = /^https?:/.test(out) && !out.startsWith(REPO) ? ' rel="noreferrer"' : "";
        let text = this.parser.parseInline(tokens);
        // "configuration.md" reads like a file on the site; name the page instead.
        const named = PAGES.find((p) => text.replace(/^docs\//, "") === p.source.replace(/^docs\//, ""));
        if (named) text = named.title;
        return `<a href="${out}"${t ? ` title="${t}"` : ""}${ext}>${text}</a>`;
      },
    },
  });
  let body = marked.parse(md);
  // Wide tables scroll inside their own box instead of the page.
  body = body.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
  return { title, toc, body };
}

// Page shell from the landing page.
const landing = readFileSync(join(ROOT, "index.html"), "utf8");
const pick = (re, name) => {
  const m = landing.match(re);
  if (!m) throw new Error(`Couldn't find the ${name} in index.html`);
  return m[0];
};
const upOneLevel = (html) =>
  html
    .replace(/href="#top"/g, 'href="../"')
    // Section links go back to the landing page; icon references (#i-...) stay.
    .replace(/href="#(?!i-)/g, 'href="../#')
    .replace(/href="(?!https?:|mailto:|\.\.\/|#)([^"]+)"/g, 'href="../$1"');
const sprite = pick(/<svg width="0" height="0"[\s\S]*?<\/svg>/, "icon sprite");
const header = upOneLevel(pick(/<header class="nav"[\s\S]*?<\/header>/, "header")).replace(
  '<a href="../docs/">Docs</a>',
  '<a href="./" aria-current="page">Docs</a>',
);
const footer = upOneLevel(pick(/<footer>[\s\S]*?<\/footer>/, "footer"));
const headBoot = pick(/<script>\s*\(function \(\) \{[\s\S]*?<\/script>/, "theme boot script");

function page({ slug, title, blurb }, { body, toc }) {
  const nav = PAGES.map(
    (p) =>
      `<a href="${p.slug === "index" ? "./" : `${p.slug}.html`}"${p.slug === slug ? ' aria-current="page"' : ""}>${p.title}</a>`,
  ).join("\n        ");
  const onPage = toc.length
    ? `<nav class="toc" aria-label="On this page"><p>On this page</p>${toc.map((t) => `<a href="#${t.id}">${t.text}</a>`).join("")}</nav>`
    : "";
  const i = PAGES.findIndex((p) => p.slug === slug);
  const prev = PAGES[i - 1];
  const next = PAGES[i + 1];
  const href = (p) => (p.slug === "index" ? "./" : `${p.slug}.html`);
  const pager = `<nav class="pager" aria-label="Pages">
        ${prev ? `<a href="${href(prev)}"><span>Previous</span>${prev.title}</a>` : "<span></span>"}
        ${next ? `<a class="next" href="${href(next)}"><span>Next</span>${next.title}</a>` : ""}
      </nav>`;
  const source = PAGES[i].source;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · IntelligiXL docs</title>
  <meta name="description" content="${blurb}">
  <meta name="theme-color" content="#141415" id="theme-color">
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="../assets/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="../assets/site.css">
  ${headBoot}
</head>
<body class="docs-page">
${sprite}
<a class="skip" href="#doc">Skip to content</a>
${header}
<div id="top"></div>
<div class="wrap docs">
  <aside class="docs-nav" aria-label="Documentation">
    <p>Documentation</p>
    <nav>
        ${nav}
    </nav>
  </aside>
  <main id="doc" class="doc">
    <article class="prose">
${body}
    </article>
    <p class="doc-source"><a href="${REPO}/blob/main/${source}">Edit ${source} on GitHub</a></p>
    ${pager}
  </main>
  ${onPage}
</div>
${footer}
<script src="../assets/common.js" defer></script>
</body>
</html>
`;
}

mkdirSync(join(ROOT, "docs"), { recursive: true });
for (const p of PAGES) {
  let md = read(p.source);
  if (p.slug === "index") md = gettingStarted(md);
  const rendered = render(tidy(md), p.source);
  writeFileSync(join(ROOT, "docs", `${p.slug}.html`), page(p, rendered));
  console.log(`docs/${p.slug}.html  ${rendered.toc.length} sections`);
}
console.log(`Built from ${REF} (${sha}).`);
