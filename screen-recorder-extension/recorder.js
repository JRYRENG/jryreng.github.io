"use strict";

const $ = (id) => document.getElementById(id);
const steps = ["stepPick", "stepRegion", "stepRecording", "stepDone"];

let settings;
let displayStream = null;   // from getDisplayMedia
let micStream = null;       // from getUserMedia
let audioCtx = null;
let sysGain = null, micGain = null;
let recorder = null;
let chunks = [];
let mimeType = "";
let current = null;        // { blob, url, name, saved, savedMsg, downloadId, isCut }
let original = null;       // the uncut recording, kept so a cut can be undone
let exportOpts = { videoBitsPerSecond: 8e6, hasAudio: true };
let saveFolder = null;     // FileSystemDirectoryHandle chosen by the user
let selection = null;       // {x, y, w, h} as fractions (0..1) of the shared surface, or null = everything
let cropPipeline = null;    // { abort: AbortController }
let timer = { started: 0, accumulated: 0, handle: 0 };
let resultMeta = "";

// ---------------------------------------------------------------- helpers

function showStep(id) {
  steps.forEach((s) => ($(s).hidden = s !== id));
}

function setStatus(text, cls = "") {
  const el = $("status");
  el.textContent = text;
  el.className = "status " + cls;
}

function fmtTime(ms) {
  const t = Math.floor(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const mm = String(m).padStart(2, "0"), ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function fmtBytes(b) {
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + " MB";
  return (b / 1024 / 1024 / 1024).toFixed(2) + " GB";
}

function even(n) {
  return Math.max(2, Math.floor(n / 2) * 2);
}

function pickMimeType(format) {
  const candidates = format === "mp4"
    ? ["video/mp4;codecs=avc1.640034,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2",
       "video/mp4;codecs=avc1,opus", "video/mp4"]
    : ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const all = candidates.concat(["video/webm;codecs=vp9,opus", "video/webm"]);
  return all.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function stopTracks(stream) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
}

function cleanupStreams() {
  if (cropPipeline) { cropPipeline.abort.abort(); cropPipeline = null; }
  stopTracks(displayStream); displayStream = null;
  stopTracks(micStream); micStream = null;
  if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  sysGain = micGain = null;
  $("preview").srcObject = null;
}

// ---------------------------------------------------------------- step 1: pick

async function initSettingsUI() {
  settings = await loadSettings();
  $("optRegion").checked = settings.mode === "region";
  $("optSystemAudio").checked = settings.systemAudio;
  $("optMic").checked = settings.mic;
  const update = () => {
    settings.mode = $("optRegion").checked ? "region" : "full";
    settings.systemAudio = $("optSystemAudio").checked;
    settings.mic = $("optMic").checked;
    saveSettings(settings);
  };
  ["optRegion", "optSystemAudio", "optMic"].forEach((id) => $(id).addEventListener("change", update));

  $("optSaveTarget").value = settings.saveTarget;
  $("optAutoSave").checked = settings.autoSave;
  saveFolder = await FolderStore.get();
  const updateSave = () => {
    settings.saveTarget = $("optSaveTarget").value;
    settings.autoSave = $("optAutoSave").checked;
    saveSettings(settings);
    refreshSaveUI();
  };
  $("optSaveTarget").addEventListener("change", updateSave);
  $("optAutoSave").addEventListener("change", updateSave);
  refreshSaveUI();
}

function refreshSaveUI() {
  const isFolder = settings.saveTarget === "folder";
  $("btnChooseFolder").hidden = !isFolder;
  $("folderName").textContent = isFolder ? (saveFolder ? `📁 ${saveFolder.name}` : "No folder chosen yet") : "";
  $("btnChooseFolder").textContent = saveFolder ? "Change folder…" : "Choose folder…";
  const label = { folder: saveFolder ? `Save to "${saveFolder.name}"` : "Save to folder…", ask: "Save…", downloads: "Download" };
  $("btnDownload").textContent = label[settings.saveTarget];
  if (current) renderSaveState();
}

async function chooseFolder() {
  if (!window.showDirectoryPicker) {
    alert("This version of Chrome can't save to a chosen folder. Use the Downloads folder instead.");
    return null;
  }
  try {
    const handle = await showDirectoryPicker({ id: "recordings", mode: "readwrite", startIn: saveFolder || "videos" });
    saveFolder = handle;
    await FolderStore.set(handle);
    refreshSaveUI();
    return handle;
  } catch (err) {
    if (err.name !== "AbortError") alert("Couldn't use that folder: " + err.message);
    return null;
  }
}

async function pickSource(opts = {}) {
  $("pickError").hidden = true;
  cleanupStreams();
  const fps = settings.quality === "max" ? 60 : 30;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: fps, max: fps } },
      audio: settings.systemAudio ? { suppressLocalAudioPlayback: false } : false,
      systemAudio: settings.systemAudio ? "include" : "exclude",
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
      monitorTypeSurfaces: "include"
    });
  } catch (err) {
    displayStream = null;
    if (!opts.silent && err.name !== "NotAllowedError" && err.name !== "AbortError") {
      showPickError("Could not start screen capture: " + err.message);
    } else {
      setStatus("Ready");
    }
    return;
  }

  if (settings.mic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }
      });
    } catch (err) {
      micStream = null;
      showPickError("Microphone unavailable (" + err.message + "). Recording without mic. " +
        "Allow the microphone for this extension in Chrome's site settings to use it.");
    }
  }

  const vTrack = displayStream.getVideoTracks()[0];
  vTrack.addEventListener("ended", onSharingEnded);

  if (settings.systemAudio && displayStream.getAudioTracks().length === 0) {
    showPickError("No system audio was shared. In Chrome's picker, tick \"Also share audio\". " +
      "(Single windows can't share audio; pick a tab or the entire screen instead.)");
  }

  if (settings.mode === "region") {
    enterRegionStep();
  } else {
    selection = null;
    startRecording();
  }
}

function showPickError(msg) {
  $("pickError").textContent = msg;
  $("pickError").hidden = false;
}

function onSharingEnded() {
  if (recorder && recorder.state !== "inactive") {
    stopRecording();
  } else if (!$("stepRegion").hidden) {
    cleanupStreams();
    showStep("stepPick");
    setStatus("Sharing stopped");
  }
}

// ---------------------------------------------------------------- step 2: region selection

const overlay = $("overlay");
const ctx = overlay.getContext("2d");
const preview = $("preview");
let drag = null; // { kind: "new"|"move"|"nw"|"ne"|"sw"|"se", start: {x,y}, orig: selection }

function enterRegionStep() {
  selection = null;
  showStep("stepRegion");
  setStatus("Select a region");
  preview.srcObject = displayStream;
  preview.onloadedmetadata = () => { resizeOverlay(); drawOverlay(); };
  preview.onresize = () => { resizeOverlay(); drawOverlay(); };
}

// Area (in CSS px, relative to the stage) where the video content is drawn (object-fit: contain).
function contentRect() {
  const W = overlay.clientWidth, H = overlay.clientHeight;
  const vw = preview.videoWidth || 16, vh = preview.videoHeight || 9;
  const scale = Math.min(W / vw, H / vh);
  const w = vw * scale, h = vh * scale;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h, scale };
}

function resizeOverlay() {
  const dpr = window.devicePixelRatio || 1;
  overlay.width = Math.round(overlay.clientWidth * dpr);
  overlay.height = Math.round(overlay.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function selToPx(sel) {
  const c = contentRect();
  return { x: c.x + sel.x * c.w, y: c.y + sel.y * c.h, w: sel.w * c.w, h: sel.h * c.h };
}

function pointToFrac(px, py) {
  const c = contentRect();
  return {
    x: Math.min(1, Math.max(0, (px - c.x) / c.w)),
    y: Math.min(1, Math.max(0, (py - c.y) / c.h))
  };
}

function drawOverlay() {
  const W = overlay.clientWidth, H = overlay.clientHeight;
  ctx.clearRect(0, 0, W, H);
  updateSelInfo();
  if (!selection) return;
  const r = selToPx(selection);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.fill("evenodd");
  ctx.strokeStyle = "#e53935";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.setLineDash([]);
  ctx.fillStyle = "#fff";
  for (const [hx, hy] of corners(r)) {
    ctx.fillRect(hx - 5, hy - 5, 10, 10);
    ctx.strokeRect(hx - 5, hy - 5, 10, 10);
  }
}

function corners(r) {
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
}

function updateSelInfo() {
  const vw = preview.videoWidth, vh = preview.videoHeight;
  if (!selection) {
    $("selInfo").textContent = vw ? `No selection: whole surface (${vw} × ${vh})` : "No selection: whole surface";
  } else {
    $("selInfo").textContent = `Selection: ${even(selection.w * vw)} × ${even(selection.h * vh)} px`;
  }
}

function hitTest(px, py) {
  if (!selection) return "new";
  const r = selToPx(selection);
  const names = ["nw", "ne", "sw", "se"];
  const cs = corners(r);
  for (let i = 0; i < 4; i++) {
    if (Math.abs(px - cs[i][0]) <= 9 && Math.abs(py - cs[i][1]) <= 9) return names[i];
  }
  if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) return "move";
  return "new";
}

const cursors = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", move: "move", new: "crosshair" };

overlay.addEventListener("pointerdown", (e) => {
  const p = { x: e.offsetX, y: e.offsetY };
  const kind = hitTest(p.x, p.y);
  drag = { kind, start: pointToFrac(p.x, p.y), orig: selection && { ...selection } };
  overlay.setPointerCapture(e.pointerId);
});

overlay.addEventListener("pointermove", (e) => {
  const px = e.offsetX, py = e.offsetY;
  if (!drag) { overlay.style.cursor = cursors[hitTest(px, py)]; return; }
  const f = pointToFrac(px, py);
  const s = drag.start, o = drag.orig;
  if (drag.kind === "new") {
    selection = { x: Math.min(s.x, f.x), y: Math.min(s.y, f.y), w: Math.abs(f.x - s.x), h: Math.abs(f.y - s.y) };
  } else if (drag.kind === "move") {
    const dx = f.x - s.x, dy = f.y - s.y;
    selection = {
      ...o,
      x: Math.min(1 - o.w, Math.max(0, o.x + dx)),
      y: Math.min(1 - o.h, Math.max(0, o.y + dy))
    };
  } else {
    // Resize: keep the opposite corner fixed.
    let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    if (drag.kind.includes("n")) y1 = f.y; else y2 = f.y;
    if (drag.kind.includes("w")) x1 = f.x; else x2 = f.x;
    selection = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }
  drawOverlay();
});

overlay.addEventListener("pointerup", () => {
  drag = null;
  // Ignore accidental clicks / tiny boxes.
  if (selection && (selection.w * preview.videoWidth < 16 || selection.h * preview.videoHeight < 16)) {
    selection = null;
  }
  drawOverlay();
});

window.addEventListener("resize", () => {
  if (!$("stepRegion").hidden) { resizeOverlay(); drawOverlay(); }
});

// ---------------------------------------------------------------- step 3: recording

// Crops every frame of the shared video to the selection without a canvas, so it keeps
// running at full frame rate when this tab is in the background.
function buildCroppedTrack(sourceTrack, sel) {
  if (typeof MediaStreamTrackProcessor === "undefined" || typeof MediaStreamTrackGenerator === "undefined") {
    throw new Error("This version of Chrome doesn't support region cropping (needs MediaStreamTrackProcessor).");
  }
  const processor = new MediaStreamTrackProcessor({ track: sourceTrack });
  const generator = new MediaStreamTrackGenerator({ kind: "video" });
  const abort = new AbortController();
  let fixedSize = null; // keep output size constant even if the source is resized

  const transformer = new TransformStream({
    transform(frame, controller) {
      try {
        // Work in display pixels, then map to coded pixels (visibleRect) for the crop.
        const dw = frame.displayWidth, dh = frame.displayHeight;
        const vr = frame.visibleRect;
        const sx = vr.width / dw, sy = vr.height / dh;
        if (!fixedSize) fixedSize = { w: even(sel.w * dw), h: even(sel.h * dh) };
        const w = Math.min(fixedSize.w, even(dw));
        const h = Math.min(fixedSize.h, even(dh));
        const x = Math.max(0, Math.min(even(sel.x * dw), dw - w));
        const y = Math.max(0, Math.min(even(sel.y * dh), dh - h));
        const rect = {
          x: vr.x + even(x * sx) * (x > 0 ? 1 : 0),
          y: vr.y + even(y * sy) * (y > 0 ? 1 : 0),
          width: Math.min(even(w * sx), vr.width),
          height: Math.min(even(h * sy), vr.height)
        };
        controller.enqueue(new VideoFrame(frame, { visibleRect: rect, displayWidth: w, displayHeight: h }));
      } catch (e) {
        console.warn("Crop failed for a frame", e);
      } finally {
        frame.close();
      }
    }
  });

  processor.readable
    .pipeThrough(transformer, { signal: abort.signal })
    .pipeTo(generator.writable, { signal: abort.signal })
    .catch(() => {});

  cropPipeline = { abort };
  return generator;
}

function buildAudioTrack() {
  const sysTracks = displayStream.getAudioTracks();
  const micTracks = micStream ? micStream.getAudioTracks() : [];
  if (!sysTracks.length && !micTracks.length) return null;

  audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  if (sysTracks.length) {
    sysGain = audioCtx.createGain();
    audioCtx.createMediaStreamSource(new MediaStream(sysTracks)).connect(sysGain).connect(dest);
  }
  if (micTracks.length) {
    micGain = audioCtx.createGain();
    audioCtx.createMediaStreamSource(new MediaStream(micTracks)).connect(micGain).connect(dest);
  }
  return dest.stream.getAudioTracks()[0];
}

function startRecording() {
  const srcVideo = displayStream.getVideoTracks()[0];
  const srcSettings = srcVideo.getSettings();
  let videoTrack = srcVideo;
  let outW = srcSettings.width, outH = srcSettings.height;

  try {
    if (selection) {
      videoTrack = buildCroppedTrack(srcVideo, selection);
      outW = even(selection.w * (preview.videoWidth || srcSettings.width));
      outH = even(selection.h * (preview.videoHeight || srcSettings.height));
    }
  } catch (err) {
    alert(err.message);
    cleanupStreams();
    showStep("stepPick");
    return;
  }

  const audioTrack = buildAudioTrack();
  const tracks = [videoTrack];
  if (audioTrack) tracks.push(audioTrack);
  const stream = new MediaStream(tracks);

  const fps = srcSettings.frameRate || 30;
  const factor = { medium: 0.07, high: 0.12, max: 0.2 }[settings.quality] || 0.12;
  const videoBitsPerSecond = Math.round(Math.min(40e6, Math.max(1.5e6, outW * outH * fps * factor)));

  mimeType = pickMimeType(settings.format);
  exportOpts = { videoBitsPerSecond, hasAudio: !!audioTrack };
  chunks = [];
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond, audioBitsPerSecond: 160000 });
  } catch (err) {
    alert("Could not start the recorder: " + err.message);
    cleanupStreams();
    showStep("stepPick");
    return;
  }
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = finishRecording;
  recorder.onerror = (e) => { console.error(e); stopRecording(); };
  recorder.start(1000);

  // UI
  $("btnMuteSys").hidden = !sysGain;
  $("btnMuteMic").hidden = !micGain;
  setMuteLabel($("btnMuteSys"), "System audio", true);
  setMuteLabel($("btnMuteMic"), "Mic", true);
  $("btnPause").textContent = "Pause";
  $("recLabel").textContent = "Recording";
  const audioDesc = [sysGain && "system audio", micGain && "mic"].filter(Boolean).join(" + ") || "no audio";
  resultMeta = `${outW} × ${outH} · ${mimeType.split(";")[0].split("/")[1].toUpperCase()} · ${audioDesc}`;
  $("recInfo").textContent = resultMeta;
  showStep("stepRecording");
  setStatus("Recording", "live");

  timer = { started: performance.now(), accumulated: 0, handle: setInterval(tick, 250) };
  tick();
}

function elapsed() {
  return timer.accumulated + (timer.started ? performance.now() - timer.started : 0);
}

function tick() {
  const t = fmtTime(elapsed());
  $("timer").textContent = t;
  document.title = (recorder && recorder.state === "recording" ? "● " : "❚❚ ") + t + " · Screen Recorder";
}

function togglePause() {
  if (!recorder) return;
  if (recorder.state === "recording") {
    recorder.pause();
    timer.accumulated += performance.now() - timer.started;
    timer.started = 0;
    $("btnPause").textContent = "Resume";
    $("recLabel").textContent = "Paused";
    setStatus("Paused", "paused");
    document.body.classList.add("is-paused");
  } else if (recorder.state === "paused") {
    recorder.resume();
    timer.started = performance.now();
    $("btnPause").textContent = "Pause";
    $("recLabel").textContent = "Recording";
    setStatus("Recording", "live");
    document.body.classList.remove("is-paused");
  }
  tick();
}

function setMuteLabel(btn, name, on) {
  btn.textContent = `${name}: ${on ? "on" : "muted"}`;
  btn.classList.toggle("off", !on);
}

function toggleGain(gain, btn, name) {
  if (!gain) return;
  const on = gain.gain.value === 0;
  gain.gain.value = on ? 1 : 0;
  setMuteLabel(btn, name, on);
}

function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

function finishRecording() {
  clearInterval(timer.handle);
  const duration = elapsed();
  timer.started = 0;
  document.body.classList.remove("is-paused");
  cleanupStreams();

  const blob = new Blob(chunks, { type: mimeType.split(";")[0] || "video/webm" });
  chunks = [];
  recorder = null;

  if (original && original !== current) URL.revokeObjectURL(original.url);
  if (current) URL.revokeObjectURL(current.url);
  original = null;
  setResult(blob, makeFileName(), duration);

  showStep("stepDone");
  bringTabToFront();

  if (settings.autoSave && settings.saveTarget !== "ask") save({ auto: true });
}

// Show a recording (or a cut of it) in the preview + editor.
function setResult(blob, name, durationHintMs, { isCut = false } = {}) {
  current = { blob, url: URL.createObjectURL(blob), name, saved: false, savedMsg: "", downloadId: null, isCut };
  $("doneTitle").textContent = isCut ? "Cut version" : "Recording finished";
  $("btnUndoCut").hidden = !original;
  refreshSaveUI();
  renderSaveState();
  Editor.load(current.url, durationHintMs).then((dur) => {
    $("resultInfo").textContent = `${fmtTime(Math.round(dur) * 1000)} · ${fmtBytes(blob.size)} · ${resultMeta}`;
  });
  $("resultInfo").textContent = `${fmtBytes(blob.size)} · ${resultMeta}`;
  document.title = "Recording finished · Screen Recorder";
}

function bringTabToFront() {
  try {
    chrome.tabs.getCurrent((tab) => {
      if (!tab) return;
      chrome.tabs.update(tab.id, { active: true });
      chrome.windows.update(tab.windowId, { focused: true });
    });
  } catch (_) { /* not critical */ }
}

function makeFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const ext = mimeType.startsWith("video/mp4") ? "mp4" : "webm";
  return `screen-recording_${stamp}.${ext}`;
}

// ---------------------------------------------------------------- saving

function markSaved(msg) {
  current.saved = true;
  current.savedMsg = msg;
  renderSaveState();
}

function showSaveProblem(msg) {
  current.saved = false;
  current.savedMsg = msg;
  renderSaveState();
}

function renderSaveState() {
  const badge = $("saveBadge"), el = $("saveStatus");
  if (!current) return;
  if (current.saved) {
    badge.textContent = "✓ Saved";
    badge.className = "badge ok";
    setStatus("Saved", "done");
  } else {
    badge.textContent = "Not saved yet";
    badge.className = "badge warn";
    setStatus("Not saved", "paused");
  }
  const msg = current.savedMsg ||
    (settings.saveTarget === "ask" ? "Click Save to choose where to save this recording." : "Click Save to keep this recording.");
  $("saveStatusText").textContent = msg;
  el.className = "save-status " + (current.saved ? "ok" : "warn");
  el.hidden = false;
  $("btnShowFile").hidden = !(current.saved && current.downloadId != null);
}

function downloadToDownloads() {
  const cur = current;
  const done = (id) => {
    cur.downloadId = id ?? null;
    if (cur === current) markSaved(`Saved to your Downloads folder as ${cur.name}`);
  };
  if (chrome.downloads) {
    chrome.downloads.download({ url: cur.url, filename: cur.name, saveAs: false }, (id) => {
      if (chrome.runtime.lastError || id == null) {
        showSaveProblem("Download failed: " + (chrome.runtime.lastError?.message || "unknown error"));
      } else done(id);
    });
  } else {
    const a = document.createElement("a");
    a.href = cur.url;
    a.download = cur.name;
    a.click();
    done(null);
  }
}

async function writeToHandle(fileHandle, blob) {
  const w = await fileHandle.createWritable();
  await w.write(blob);
  await w.close();
}

async function saveToFolder({ auto }) {
  const cur = current;
  let folder = saveFolder;
  if (!folder) {
    if (auto) { showSaveProblem("Not saved yet: no folder chosen. Click Save to pick one (e.g. D:\\Recordings)."); return; }
    folder = await chooseFolder();
    if (!folder) return;
  }
  let perm = await folder.queryPermission({ mode: "readwrite" });
  if (perm !== "granted") {
    try { perm = await folder.requestPermission({ mode: "readwrite" }); } catch (_) { /* needs a click */ }
  }
  if (perm !== "granted") {
    showSaveProblem(`Not saved yet: Chrome needs your OK to write to "${folder.name}". Click Save to allow it.`);
    return;
  }
  try {
    const fh = await folder.getFileHandle(cur.name, { create: true });
    await writeToHandle(fh, cur.blob);
    if (cur === current) markSaved(`Saved to 📁 ${folder.name} as ${cur.name}`);
  } catch (err) {
    showSaveProblem(`Couldn't save to "${folder.name}": ${err.message}. Try choosing the folder again.`);
  }
}

async function saveAs() {
  if (!window.showSaveFilePicker) { downloadToDownloads(); return; }
  const cur = current;
  const ext = cur.name.split(".").pop();
  try {
    const fh = await showSaveFilePicker({
      suggestedName: cur.name,
      startIn: saveFolder || "videos",
      types: [{ description: "Video", accept: { [cur.blob.type]: ["." + ext] } }]
    });
    await writeToHandle(fh, cur.blob);
    if (cur === current) { cur.downloadId = null; markSaved(`Saved as ${fh.name}`); }
  } catch (err) {
    if (err.name !== "AbortError") showSaveProblem("Couldn't save: " + err.message);
  }
}

async function save({ auto = false } = {}) {
  if (!current) return;
  if (settings.saveTarget === "folder") return saveToFolder({ auto });
  if (settings.saveTarget === "ask") return saveAs();
  return downloadToDownloads();
}

// ---------------------------------------------------------------- cutting

async function applyCut() {
  const { start, end, duration } = Editor.range();
  if (end - start < 0.2) { alert("The selected part is too short."); return; }
  if (start < 0.05 && end > duration - 0.05) { alert("Drag the start or end handle first to choose the part to keep."); return; }

  const base = (original || current);
  $("btnApplyCut").disabled = true;
  $("btnNew").disabled = $("btnUndoCut").disabled = true;
  try {
    const blob = await Editor.exportRange(start, end, {
      mimeType, videoBitsPerSecond: exportOpts.videoBitsPerSecond, hasAudio: exportOpts.hasAudio
    });
    if (!original) original = current; else URL.revokeObjectURL(current.url);
    const name = base.name.replace(/(\.\w+)$/, "_cut$1");
    setResult(blob, name, (end - start) * 1000, { isCut: true });
    if (settings.autoSave && settings.saveTarget !== "ask") save({ auto: true });
  } catch (err) {
    if (err.name !== "AbortError") alert("Cutting failed: " + err.message);
  } finally {
    $("btnNew").disabled = $("btnUndoCut").disabled = false;
  }
}

function undoCut() {
  if (!original) return;
  URL.revokeObjectURL(current.url);
  const orig = original;
  original = null;
  current = orig;
  $("doneTitle").textContent = "Recording finished";
  $("btnUndoCut").hidden = true;
  refreshSaveUI();
  renderSaveState();
  Editor.load(current.url).then((dur) => {
    $("resultInfo").textContent = `${fmtTime(Math.round(dur) * 1000)} · ${fmtBytes(current.blob.size)} · ${resultMeta}`;
  });
}

// ---------------------------------------------------------------- wiring

$("btnPick").addEventListener("click", () => pickSource());
$("btnClearSel").addEventListener("click", () => { selection = null; drawOverlay(); });
$("btnCancel").addEventListener("click", () => { cleanupStreams(); showStep("stepPick"); setStatus("Ready"); });
$("btnRecord").addEventListener("click", startRecording);
$("btnPause").addEventListener("click", togglePause);
$("btnStop").addEventListener("click", stopRecording);
$("btnMuteSys").addEventListener("click", () => toggleGain(sysGain, $("btnMuteSys"), "System audio"));
$("btnMuteMic").addEventListener("click", () => toggleGain(micGain, $("btnMuteMic"), "Mic"));
$("btnDownload").addEventListener("click", () => save());
$("btnSaveAs").addEventListener("click", saveAs);
$("btnChooseFolder").addEventListener("click", chooseFolder);
$("btnShowFile").addEventListener("click", () => { if (current?.downloadId != null) chrome.downloads.show(current.downloadId); });
$("btnApplyCut").addEventListener("click", applyCut);
$("btnUndoCut").addEventListener("click", undoCut);
$("btnNew").addEventListener("click", () => {
  if (current && !current.saved && !confirm("This recording isn't saved. Start a new one anyway?")) return;
  Editor.unload();
  showStep("stepPick");
  setStatus("Ready");
  document.title = "Screen Recorder";
});

window.addEventListener("beforeunload", (e) => {
  const recording = recorder && recorder.state !== "inactive";
  const unsaved = current && !current.saved && !$("stepDone").hidden;
  if (recording || unsaved) { e.preventDefault(); e.returnValue = ""; }
});

(async () => {
  await initSettingsUI();
  showStep("stepPick");
  // Open Chrome's picker straight away; if Chrome wants a click first, the button is there.
  pickSource({ silent: true });
})();
