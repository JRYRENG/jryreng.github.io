// Tiny DOM helpers (same approach as the slime app).
type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k === "html") el.innerHTML = String(v);
    else if (k in el && typeof v !== "string") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}
let uid = 0;
export function slider(label: string, value: number, min: number, max: number, step: number, on: (v: number) => void, fmt: (v: number) => string = v => String(+v.toFixed(3)), opts: { title?: string; cls?: string; log?: boolean } = {}) {
  const id = `s${uid++}`, out = h("output", { for: id }, fmt(value));
  const toPos = (v: number) => (opts.log ? Math.log(v / min) / Math.log(max / min) : v);
  const fromPos = (x: number) => (opts.log ? min * Math.pow(max / min, x) : x);
  const input = h("input", {
    type: "range", id, min: opts.log ? 0 : min, max: opts.log ? 1 : max, step: opts.log ? 0.001 : step, value: String(toPos(value)), "aria-label": label,
    oninput: () => { const v = fromPos(+input.value); out.textContent = fmt(v); on(v); },
  });
  return h("div", { class: `row ${opts.cls ?? ""}`, title: opts.title }, h("label", { for: id }, label), out, input);
}
export function section(title: string, aside?: string, cls = "") { return h("h3", { class: cls }, title, aside ? h("small", {}, aside) : null); }
export function note(text: string, cls = "") { return h("p", { class: `note ${cls}` }, text); }
export function chips<T extends string>(opts: readonly T[], cur: T, on: (v: T) => void, label?: (v: T) => string, cls = "") {
  const wrap = h("div", { class: `chips ${cls}`, role: "group" });
  for (const o of opts) {
    const b = h("button", { type: "button", "aria-pressed": String(o === cur), onclick: () => { wrap.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); on(o); } }, label ? label(o) : o);
    wrap.append(b);
  }
  return wrap;
}
export function toggle(label: string, on: boolean, cb: (v: boolean) => void, cls = "") {
  const id = `t${uid++}`, i = h("input", { type: "checkbox", id, checked: on, onchange: () => cb(i.checked) });
  return h("div", { class: `row ${cls}` }, h("label", { for: id }, label), i);
}
export function select<T extends string>(label: string, opts: readonly T[] | [T, string][], cur: T, on: (v: T) => void, cls = "") {
  const id = `sel${uid++}`;
  const s = h("select", { id, onchange: () => on(s.value as T) });
  for (const o of opts) { const [v, l] = Array.isArray(o) ? o : [o, o]; s.append(h("option", { value: v, selected: v === cur }, l)); }
  return h("div", { class: `row ${cls}` }, h("label", { for: id }, label), s);
}
export const btn = (label: string, on: () => void, cls = "", title?: string) => h("button", { type: "button", class: `btn ${cls}`, onclick: on, title }, label);

let toastT = 0;
export function toast(msg: string, ms = 2800) {
  const t = document.getElementById("toast")!; t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = window.setTimeout(() => t.classList.remove("show"), ms);
}
let hintT = 0;
export function hint(msg: string, ms = 3500) {
  const t = document.getElementById("hint")!; t.textContent = msg; t.classList.add("show");
  clearTimeout(hintT); hintT = window.setTimeout(() => t.classList.remove("show"), ms);
}
export function pickFile(accept: string): Promise<File | null> {
  return new Promise(res => { const i = h("input", { type: "file", accept }); i.onchange = () => res(i.files?.[0] ?? null); i.click(); });
}
