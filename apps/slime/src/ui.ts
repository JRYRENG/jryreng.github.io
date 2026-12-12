// Tiny DOM helpers for the control panel.
type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && typeof v !== "string") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}
let uid = 0;
export function slider(label: string, value: number, min: number, max: number, step: number, on: (v: number) => void, fmt: (v: number) => string = v => String(+v.toFixed(4)), title?: string) {
  const id = `s${uid++}`, out = h("output", { for: id }, fmt(value));
  const input = h("input", { type: "range", id, min, max, step, value: String(value), "aria-label": label, oninput: () => { const v = +input.value; out.textContent = fmt(v); on(v); } });
  return h("div", { class: "row", title }, h("label", { for: id }, label), out, input);
}
export function section(title: string, note?: string, aside?: string) {
  const out: HTMLElement[] = [h("h3", {}, title, aside ? h("small", {}, aside) : null)];
  if (note) out.push(h("p", { class: "note" }, note));
  return out;
}
export function chips<T extends string>(opts: readonly T[], cur: T, on: (v: T) => void, label?: (v: T) => string) {
  const wrap = h("div", { class: "chips", role: "group" });
  for (const o of opts) {
    const b = h("button", { type: "button", "aria-pressed": String(o === cur), onclick: () => { wrap.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); on(o); } }, label ? label(o) : o);
    wrap.append(b);
  }
  return wrap;
}
export function toggle(label: string, on: boolean, cb: (v: boolean) => void) {
  const id = `t${uid++}`, i = h("input", { type: "checkbox", id, checked: on, onchange: () => cb(i.checked) });
  return h("div", { class: "row" }, h("label", { for: id }, label), i);
}
let toastT = 0;
export function toast(msg: string, ms = 2600) {
  const t = document.getElementById("toast")!; t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = window.setTimeout(() => t.classList.remove("show"), ms);
}
export function pickFile(accept: string): Promise<File | null> {
  return new Promise(res => { const i = h("input", { type: "file", accept }); i.onchange = () => res(i.files?.[0] ?? null); i.click(); });
}
