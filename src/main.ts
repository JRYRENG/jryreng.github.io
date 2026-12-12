import "./styles/main.css";
import { World, type Phase, type Target, type Tag } from "./scene/World.ts";
import { projects, statusLabel, type Project } from "./config/projects.ts";
import { socials } from "./config/socials.ts";
import type { QualitySetting } from "./config/quality.ts";
import { setupContact } from "./ui/contact.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const body = document.body;
const visible = projects.filter(p => p.visible);
const coarse = matchMedia("(pointer: coarse)").matches;

// ---------------- routing: #/  #/galaxy  #/project/<slug>  #/about ----------------
type Route = { name: "origin" } | { name: "galaxy" } | { name: "project"; slug: string } | { name: "about" };
const parse = (h: string): Route => {
  const m = h.replace(/^#\/?/, "").split("/");
  if (m[0] === "galaxy") return { name: "galaxy" };
  if (m[0] === "about") return { name: "about" };
  if (m[0] === "project" && m[1]) return { name: "project", slug: decodeURIComponent(m[1]) };
  return { name: "origin" };
};
const go = (hash: string) => { if (location.hash !== hash) location.hash = hash; else apply(parse(hash)); };

// ---------------- world ----------------
let world: World | undefined;
const qualityKey = "jryreng.quality";
const savedQuality = (localStorage.getItem(qualityKey) as QualitySetting) || "auto";
const tagEls = new Map<string, HTMLDivElement>();
for (const p of visible) {
  const el = document.createElement("div");
  el.className = "tag";
  el.innerHTML = `<span class="t-name"></span><span class="t-desc"></span>`;
  el.querySelector(".t-name")!.textContent = p.title;
  el.querySelector(".t-desc")!.textContent = p.summary;
  el.style.opacity = "0";
  $("tags").append(el);
  tagEls.set(p.id, el);
}
{
  const el = document.createElement("div");
  el.className = "tag tag-about";
  el.innerHTML = `<span class="t-name">About / Contact</span>`;
  el.style.opacity = "0";
  $("tags").append(el);
  tagEls.set("about", el);
}
const label = $("label");

try {
  world = new World($<HTMLCanvasElement>("universe"), {
    hover(t: Target | null, x: number, y: number) {
      label.classList.toggle("on", t?.kind === "blackhole");
      if (t?.kind === "blackhole") { label.textContent = "About / Contact"; label.style.transform = `translate(${x + 26}px, ${y - 30}px)`; }
    },
    tags(tags: Tag[]) {
      const shown = new Set(tags.map(t => t.id));
      for (const [id, el] of tagEls) if (!shown.has(id)) el.style.opacity = "0";
      for (const t of tags) {
        const el = tagEls.get(t.id)!;
        el.style.opacity = t.visible ? String(0.55 + 0.45 * t.hover) : "0";
        el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, 0)`;
        el.classList.toggle("on", t.hover > 0.5);
      }
    },
    phase: onPhase,
    select(t: Target) {
      if (t.kind === "origin") go("#/galaxy");
      else if (t.kind === "blackhole") go("#/about");
      else { const p = visible.find(p => p.id === t.id); if (p) go(`#/project/${p.slug}`); }
    },
    quality(level, setting) {
      const sel = $<HTMLSelectElement>("quality");
      sel.value = setting;
      sel.options[0].textContent = setting === "auto" && innerWidth > 420 ? `Auto · ${level}` : "Auto";
      sel.title = `${world?.particleCount ?? ""} particles`;
    },
  }, savedQuality);
  (window as unknown as { __jry: unknown }).__jry = { world, go };
} catch (e) {
  console.warn("WebGL universe unavailable:", e);
  $("fallback").hidden = false;
  body.classList.add("no-webgl", "in-galaxy");
}

// ---------------- phases / hints ----------------
let hintTimer = 0;
function hint(text: string, delay = 0, fadeAfter = 0) {
  const h = $("hint");
  clearTimeout(hintTimer);
  h.classList.add("gone");
  hintTimer = window.setTimeout(() => {
    h.textContent = text; h.classList.toggle("gone", !text);
    if (fadeAfter) hintTimer = window.setTimeout(() => h.classList.add("gone"), fadeAfter);
  }, delay);
}
function onPhase(p: Phase) {
  body.classList.toggle("at-origin", p === "origin");
  body.classList.toggle("expanding", p === "expanding");
  body.classList.toggle("in-galaxy", p === "galaxy" || p === "focus" || p === "about");
  if (p === "origin") hint("Interact with the origin", 900);
  else if (p === "galaxy") hint(coarse ? "Drag to orbit · Pinch to zoom · Tap a symbol" : "Drag to orbit · Scroll to zoom · Select a symbol", 300, 7000);
  else hint("");
}
onPhase("origin");

// ---------------- panel ----------------
function showPanel(p: Project) {
  const panel = $("panel");
  panel.style.setProperty("--p-accent", p.palette.primary);
  $("panel-category").textContent = p.category;
  const o = p.orbit;
  $("panel-coords").textContent = o ? `r ${o.radius.toFixed(2)} · θ ${((o.angle * 180) / Math.PI).toFixed(1)}°` : "";
  $("panel-title").textContent = p.title;
  $("panel-status").textContent = statusLabel[p.status] + (p.available ? "" : " · not yet launchable");
  $("panel-summary").textContent = p.summary;
  $("panel-description").textContent = p.description;
  $("panel-tags").replaceChildren(...p.tags.map(t => Object.assign(document.createElement("li"), { textContent: t })));
  const launch = $<HTMLAnchorElement>("panel-launch");
  if (p.available && p.url) { launch.href = p.url; launch.removeAttribute("aria-disabled"); launch.textContent = "Launch"; }
  else { launch.removeAttribute("href"); launch.setAttribute("aria-disabled", "true"); launch.textContent = "Not yet available"; }
  const src = $<HTMLAnchorElement>("panel-source");
  src.hidden = !p.sourceUrl;
  if (p.sourceUrl) src.href = p.sourceUrl;
  panel.hidden = false;
  panel.setAttribute("tabindex", "-1");
  panel.focus({ preventScroll: true });
}
const hidePanel = () => { $("panel").hidden = true; };

// ---------------- about ----------------
function showAbout() {
  body.classList.remove("falling");
  body.classList.add("about-open");
  $("about").hidden = false;
  $("about").focus({ preventScroll: true });
}
function hideAbout() { body.classList.remove("falling", "about-open"); $("about").hidden = true; }

// ---------------- router ----------------
let first = true;
function apply(r: Route) {
  closeOverlays();
  if (r.name !== "project") hidePanel();
  if (r.name !== "about") hideAbout();
  const w = world;
  if (!w) {   // no WebGL: the index, panels and about page still work
    if (r.name === "project") { const p = visible.find(p => p.slug === r.slug); if (p) showPanel(p); }
    if (r.name === "about") showAbout();
    first = false;
    return;
  }
  switch (r.name) {
    case "origin":
      if (w.phase !== "origin") w.collapse();
      break;
    case "galaxy":
      if (first) w.instantGalaxy();
      else if (w.phase === "origin" || w.phase === "collapsing") { if (w.phase === "collapsing") w.instantGalaxy(); else w.expand(); }
      else if (w.phase === "focus" || w.phase === "about") w.backToGalaxy();
      break;
    case "project": {
      const p = visible.find(p => p.slug === r.slug);
      if (!p) { history.replaceState(null, "", "#/galaxy"); apply({ name: "galaxy" }); return; }
      w.focusProject(p.id);
      showPanel(p);
      break;
    }
    case "about":
      if (first) { w.instantGalaxy(); w.openAbout(() => {}); showAbout(); }
      else { body.classList.add("falling"); w.openAbout(showAbout); }
      break;
  }
  first = false;
}
addEventListener("hashchange", () => apply(parse(location.hash)));

// ---------------- overlays & actions ----------------
function closeOverlays() { $("index").hidden = true; $("help").hidden = true; }
function openOverlay(id: "index" | "help") {
  const el = $(id), was = el.hidden;
  closeOverlays();
  el.hidden = !was;
  if (!el.hidden) (el.querySelector("button") as HTMLElement)?.focus();
}
const list = $("index-list");
for (const p of visible) {
  const li = document.createElement("li"), b = document.createElement("button");
  b.type = "button";
  b.style.setProperty("--i-accent", p.palette.primary);
  b.innerHTML = `<span class="i-title"></span><span class="i-meta"></span>`;
  b.querySelector(".i-title")!.textContent = p.title;
  b.querySelector(".i-meta")!.textContent = `${p.category} · ${statusLabel[p.status]}`;
  b.addEventListener("click", () => go(`#/project/${p.slug}`));
  li.append(b); list.append(li);
}
{
  const li = document.createElement("li"), b = document.createElement("button");
  b.type = "button";
  b.innerHTML = `<span class="i-title">About / Contact</span><span class="i-meta">The black hole at the centre</span>`;
  b.addEventListener("click", () => go("#/about"));
  li.append(b); list.append(li);
}
// only configured profiles are shown; with none, the whole "Elsewhere" block stays hidden
const linked = socials.filter(s => s.url);
$("socials").replaceChildren(...linked.map(s => {
  const li = document.createElement("li");
  li.append(Object.assign(document.createElement("a"), { href: s.url, textContent: s.label, className: "btn", rel: "noopener me", target: "_blank" }));
  return li;
}));
$("elsewhere").hidden = !linked.length;

document.addEventListener("click", e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!el) return;
  e.preventDefault();
  switch (el.dataset.action) {
    case "index": openOverlay("index"); break;
    case "help": openOverlay("help"); break;
    case "close-index": case "close-help": closeOverlays(); break;
    case "about": go("#/about"); break;
    case "galaxy": go("#/galaxy"); break;
    case "origin": go("#/"); break;
    case "reset": if (location.hash.startsWith("#/project")) go("#/galaxy"); else world?.resetCamera(); break;
  }
});
$("origin-btn").addEventListener("click", () => go("#/galaxy"));
$("skip").addEventListener("click", () => world?.skip());
$<HTMLSelectElement>("quality").addEventListener("change", e => {
  const v = (e.target as HTMLSelectElement).value as QualitySetting;
  localStorage.setItem(qualityKey, v);
  world?.setQuality(v);
});
$("panel-launch").addEventListener("click", e => { if ((e.currentTarget as HTMLElement).getAttribute("aria-disabled")) e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!$("index").hidden || !$("help").hidden) closeOverlays();
  else if (!$("panel").hidden || !$("about").hidden) go("#/galaxy");
  else if (body.classList.contains("expanding")) world?.skip();
});
setupContact($<HTMLFormElement>("contact"));

apply(parse(location.hash));
