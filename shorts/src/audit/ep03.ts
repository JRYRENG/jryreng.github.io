// Frame audit for ep03 (runs in headless Chromium, no WebGL needed): for every output frame, poses the
// active shot(s) exactly as the renderer would, then checks
//  - geometry: each shot's containment/collision checks (bore, table, gripper/cube, diorama bounds)
//  - framing: each essential object's projected bounds (all vertices, after animation) stay inside the
//    safe area and out of the label/caption bands
//  - text: every overlay box (measured in the real font) is inside the safe area, and boxes don't overlap
import * as THREE from "three";
import { BAND, FRAME_H, FRAME_W, SAFE, itemStyle } from "../engine/overlay";
import { buildEntries, overlayAt } from "../episodes/ep03/Ep03";
import { DURATION, FPS, LOOP } from "../episodes/ep03/context";
import { S } from "../episodes/ep03/shots/kit";

const v = new THREE.Vector3();
function projBox(shot: S, obj: THREE.Object3D) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0;
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if (!o.visible) return; const m = o as THREE.Mesh; if (!(m as any).geometry) return;
    const pos = m.geometry.attributes.position; const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
    const mats = inst ? Array.from({ length: inst.count }, (_, i) => { const mm = new THREE.Matrix4(); inst.getMatrixAt(i, mm); return mm; }) : [new THREE.Matrix4()];
    const step = Math.max(1, Math.floor(pos.count / 64));
    for (const im of mats) { if (Math.abs(im.determinant()) < 1e-12) continue;
      for (let i = 0; i < pos.count; i += inst ? step : 1) { v.fromBufferAttribute(pos, i).applyMatrix4(im).applyMatrix4(m.matrixWorld).project(shot.camera);
        const x = (v.x * 0.5 + 0.5) * FRAME_W, y = (-v.y * 0.5 + 0.5) * FRAME_H; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); n++; } }
  });
  return n ? { x0, y0, x1, y1 } : null;
}

export async function run(stepFrames = 1) {
  await document.fonts.ready;
  const entries = buildEntries();
  const total = DURATION; const N = Math.round(total * FPS);
  const issues: Record<string, { first: number; last: number; n: number; worst: string }> = {};
  const add = (k: string, t: number, d: string) => { const e = issues[k] ??= { first: t, last: t, n: 0, worst: d }; e.last = t; e.n++; if (d.length) e.worst = d; };
  const root = document.createElement("div"); root.style.cssText = `position:absolute;left:0;top:0;width:${FRAME_W}px;height:${FRAME_H}px;`; document.body.appendChild(root);
  const essBoxes: Record<string, { y0: number; y1: number; x0: number; x1: number }> = {};
  for (let f = 0; f < N; f += stepFrames) {
    const t = f / FPS;
    let i = entries.length - 1; while (i > 0 && entries[i].start > t) i--;
    const act: { e: typeof entries[0]; lt: number; full: boolean }[] = [{ e: entries[i], lt: t - entries[i].start, full: true }];
    const td = entries[i].transDur ?? 0.4;
    if (i > 0 && t < entries[i].start + td / 2) act.push({ e: entries[i - 1], lt: t - entries[i - 1].start, full: false });
    if (i < entries.length - 1 && t > entries[i + 1].start - (entries[i + 1].transDur ?? 0.4) / 2) act.push({ e: entries[i + 1], lt: t - entries[i + 1].start, full: false });
    if (t > total - LOOP) act.push({ e: entries[0], lt: t - total, full: false });
    for (const { e, lt, full } of act) {
      const s = e.shot; s.update(lt); s.scene.updateMatrixWorld(true); s.camera.updateMatrixWorld(); s.camera.updateProjectionMatrix();
      for (const c of s.checks) { const r = c(lt); if (r) add(`geometry ${s.id}: ${r.replace(/[\d.-]+/g, "#")}`, t, r); }
      if (!full) continue;   // framing is judged on the shot that owns the frame (transitions are dissolves)
      for (const es of s.essentials) {
        if (es.when && !es.when(lt)) continue;
        const b = projBox(s, es.obj); if (!b) continue;
        const key = `${s.id}/${es.name}`; const eb = essBoxes[key] ??= { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
        eb.x0 = Math.min(eb.x0, b.x0); eb.x1 = Math.max(eb.x1, b.x1); eb.y0 = Math.min(eb.y0, b.y0); eb.y1 = Math.max(eb.y1, b.y1);
        if (b.x0 < SAFE.x0 || b.x1 > SAFE.x1) add(`frame ${key}: outside safe x`, t, `x ${b.x0.toFixed(0)}..${b.x1.toFixed(0)}`);
        if (!es.bandsOk && (b.y0 < BAND.labelBottom || b.y1 > BAND.captionTop)) add(`frame ${key}: enters text band`, t, `y ${b.y0.toFixed(0)}..${b.y1.toFixed(0)}`);
      }
    }
    // text boxes
    const items = overlayAt(t, entries).filter((x) => x.opacity > 0.05);
    root.innerHTML = ""; const els = items.map((it) => { const d = document.createElement("div"); Object.assign(d.style, Object.fromEntries(Object.entries(itemStyle(it)).map(([k, vv]) => [k, typeof vv === "number" && !["fontWeight", "lineHeight", "opacity"].includes(k) ? vv + "px" : String(vv)]))); d.textContent = it.text; root.appendChild(d); return d; });
    const rects = els.map((d) => d.getBoundingClientRect());
    items.forEach((it, k) => { const r = rects[k];
      if (r.left < SAFE.x0 - 1 || r.right > SAFE.x1 + 1 || r.top < SAFE.y0 - 1 || r.bottom > SAFE.y1 + 1) add(`text "${it.text.slice(0, 28)}" outside safe area`, t, `${r.left.toFixed(0)},${r.top.toFixed(0)} ${r.right.toFixed(0)},${r.bottom.toFixed(0)}`);
      const lines = Math.round((r.height - 20) / (parseFloat(getComputedStyle(els[k]).lineHeight) || 40));
      if (it.kind === "caption" && lines > 2) add(`caption "${it.text}" > 2 lines`, t, "");
      if (it.kind === "label" && lines > 1) add(`label "${it.text}" wraps`, t, "");
      for (let j = k + 1; j < items.length; j++) { const q = rects[j];
        const ov = Math.max(0, Math.min(r.right, q.right) - Math.max(r.left, q.left)) * Math.max(0, Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top));
        if (ov > 40) add(`text overlap "${it.text.slice(0, 20)}" / "${items[j].text.slice(0, 20)}"`, t, `${ov.toFixed(0)}px²`); }
    });
  }
  return { frames: N, issues, essBoxes };
}
(window as any).runAudit = run;
