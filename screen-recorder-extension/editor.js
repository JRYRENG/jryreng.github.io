"use strict";
// Preview player + simple cutter for a finished recording.
// Cutting replays the chosen part and records it again, so it takes about as long as the part you keep.

const Editor = (() => {
  const el = (id) => document.getElementById(id);
  const video = el("result");
  const bar = el("trimBar");
  let url = null;
  let duration = 0, start = 0, end = 0;
  let token = 0;          // bumps on every load, so stale async work (thumbnails) stops
  let rafId = 0;
  let exporting = null;   // { cancel() }

  const fmt = (s) => {
    s = Math.max(0, s || 0);
    const m = Math.floor(s / 60), sec = s - m * 60;
    return `${String(m).padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0")}`;
  };
  const once = (target, ev, timeout = 0) => new Promise((resolve) => {
    let t;
    const f = () => { clearTimeout(t); target.removeEventListener(ev, f); resolve(true); };
    target.addEventListener(ev, f);
    if (timeout) t = setTimeout(() => { target.removeEventListener(ev, f); resolve(false); }, timeout);
  });

  // Chrome's WebM recordings have no duration in the header; seeking far ahead makes Chrome work it out.
  async function resolveDuration(v, hintMs) {
    if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
    v.currentTime = 1e101;
    await once(v, "durationchange", 3000);
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (hintMs || 0) / 1000;
    v.currentTime = 0;
    await once(v, "seeked", 2000);
    return d;
  }

  async function load(newUrl, hintMs) {
    const my = ++token;
    url = newUrl;
    video.pause();
    video.src = url;
    await once(video, "loadedmetadata");
    if (my !== token) return duration;
    duration = await resolveDuration(video, hintMs);
    start = 0; end = duration;
    render();
    buildThumbs(my);
    return duration;
  }

  function unload() {
    token++;
    video.pause();
    video.removeAttribute("src");
    video.load();
    el("thumbs").innerHTML = "";
  }

  // ------------------------------------------------------------ rendering

  const pct = (t) => (duration ? (t / duration) * 100 : 0);

  function render() {
    el("trimSel").style.left = pct(start) + "%";
    el("trimSel").style.width = (pct(end) - pct(start)) + "%";
    el("shadeL").style.left = "0"; el("shadeL").style.width = pct(start) + "%";
    el("shadeR").style.left = pct(end) + "%"; el("shadeR").style.width = (100 - pct(end)) + "%";
    el("playhead").style.left = pct(video.currentTime) + "%";
    el("timeNow").textContent = fmt(video.currentTime);
    const trimmed = start > 0.05 || end < duration - 0.05;
    el("trimTimes").textContent = trimmed
      ? `Keep ${fmt(start)}–${fmt(end)} (${fmt(end - start)})`
      : `/ ${fmt(duration)}. Drag the red handles to cut`;
    el("btnApplyCut").disabled = !trimmed || !!exporting;
    el("btnResetTrim").disabled = !trimmed;
    el("btnPlay").textContent = video.paused ? "▶" : "❚❚";
  }

  async function buildThumbs(my) {
    const box = el("thumbs");
    box.innerHTML = "";
    const v = document.createElement("video");
    v.muted = true; v.preload = "auto"; v.src = url;
    await once(v, "loadedmetadata", 5000);
    if (my !== token || !v.videoWidth || !duration) return;
    const h = bar.clientHeight || 56;
    const w = Math.max(40, Math.round(h * v.videoWidth / v.videoHeight));
    const n = Math.max(1, Math.min(24, Math.ceil(bar.clientWidth / w)));
    const canvases = [];
    for (let i = 0; i < n; i++) {
      const c = document.createElement("canvas");
      c.width = w * 2; c.height = h * 2;
      box.appendChild(c);
      canvases.push(c);
    }
    for (let i = 0; i < n; i++) {
      if (my !== token) return;
      v.currentTime = Math.min(duration - 0.05, ((i + 0.5) / n) * duration);
      if (!(await once(v, "seeked", 3000))) continue;
      canvases[i].getContext("2d").drawImage(v, 0, 0, canvases[i].width, canvases[i].height);
    }
    v.removeAttribute("src");
  }

  // ------------------------------------------------------------ playback

  function loop() {
    if (!video.paused && video.currentTime >= end - 0.01) {
      video.pause();
      video.currentTime = end;
    }
    render();
    if (!video.paused) rafId = requestAnimationFrame(loop);
  }

  function togglePlay() {
    if (!duration || exporting) return;
    if (video.paused) {
      if (video.currentTime < start || video.currentTime >= end - 0.05) video.currentTime = start;
      video.play();
    } else {
      video.pause();
    }
  }

  video.addEventListener("play", () => { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(loop); });
  video.addEventListener("pause", render);
  video.addEventListener("seeked", render);
  video.addEventListener("click", togglePlay);

  // ------------------------------------------------------------ trim bar interaction

  let drag = null;
  const timeAt = (clientX) => {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration;
  };

  bar.addEventListener("pointerdown", (e) => {
    if (!duration || exporting) return;
    const handle = e.target.dataset && e.target.dataset.handle;
    drag = handle || "seek";
    bar.setPointerCapture(e.pointerId);
    video.pause();
    move(e);
  });
  bar.addEventListener("pointermove", (e) => { if (drag) move(e); });
  bar.addEventListener("pointerup", () => { drag = null; });

  function move(e) {
    const t = timeAt(e.clientX);
    if (drag === "start") start = Math.min(t, end - 0.1);
    else if (drag === "end") end = Math.max(t, start + 0.1);
    video.currentTime = drag === "seek" ? t : drag === "start" ? start : end;
    render();
  }

  el("btnPlay").addEventListener("click", togglePlay);
  el("btnSetStart").addEventListener("click", () => { start = Math.min(video.currentTime, end - 0.1); render(); });
  el("btnSetEnd").addEventListener("click", () => { end = Math.max(video.currentTime, start + 0.1); render(); });
  el("btnResetTrim").addEventListener("click", () => { start = 0; end = duration; render(); });

  document.addEventListener("keydown", (e) => {
    if (el("stepDone").hidden || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === " ") { e.preventDefault(); togglePlay(); }
    else if (e.key === "[") el("btnSetStart").click();
    else if (e.key === "]") el("btnSetEnd").click();
    else if (e.key === "ArrowLeft") { video.currentTime = Math.max(0, video.currentTime - (e.shiftKey ? 5 : 1)); }
    else if (e.key === "ArrowRight") { video.currentTime = Math.min(duration, video.currentTime + (e.shiftKey ? 5 : 1)); }
  });
  window.addEventListener("resize", () => { if (!el("stepDone").hidden && duration) buildThumbs(token); });

  // ------------------------------------------------------------ export the kept part

  async function exportRange(from, to, { mimeType, videoBitsPerSecond, hasAudio }) {
    video.pause();
    const v = document.createElement("video");
    v.src = url; v.playsInline = true;
    v.style.cssText = "position:fixed;left:-10000px;top:0;width:4px;height:4px;";
    document.body.appendChild(v);

    const progress = el("exportProgress");
    const setProgress = (f) => {
      el("exportBar").style.width = Math.round(f * 100) + "%";
      el("exportText").textContent = `Cutting… ${Math.round(f * 100)}% (takes about ${Math.ceil(to - from)} s)`;
    };
    progress.hidden = false;
    setProgress(0);

    let audioCtx = null, rec = null, stopped = false, timerId = 0;
    const cleanup = () => {
      clearInterval(timerId);
      v.pause(); v.removeAttribute("src"); v.remove();
      if (audioCtx) audioCtx.close().catch(() => {});
      progress.hidden = true;
      exporting = null;
      render();
    };

    return new Promise(async (resolve, reject) => {
      exporting = {
        cancel() {
          stopped = true;
          if (rec && rec.state !== "inactive") { rec.onstop = null; rec.stop(); }
          cleanup();
          const err = new Error("Cancelled"); err.name = "AbortError";
          reject(err);
        }
      };
      render();
      try {
        await once(v, "loadedmetadata");
        v.currentTime = from;
        await once(v, "seeked", 5000);

        const cap = v.captureStream();
        if (!cap.getVideoTracks().length) await once(cap, "addtrack", 2000);
        const tracks = [...cap.getVideoTracks()];
        if (hasAudio) {
          // Route the audio into the recording only (you won't hear it while it exports).
          audioCtx = new AudioContext();
          const dest = audioCtx.createMediaStreamDestination();
          audioCtx.createMediaElementSource(v).connect(dest);
          tracks.push(dest.stream.getAudioTracks()[0]);
        }
        const chunks = [];
        rec = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond, audioBitsPerSecond: 160000 });
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
          cleanup();
          resolve(blob);
        };

        const check = () => {
          if (stopped) return;
          setProgress(Math.min(1, (v.currentTime - from) / (to - from)));
          if (v.currentTime >= to || v.ended) {
            stopped = true;
            v.pause();
            rec.stop();
          }
        };
        v.addEventListener("timeupdate", check);
        timerId = setInterval(check, 30);
        rec.start(500);
        await v.play();
      } catch (err) {
        if (!stopped) { stopped = true; cleanup(); reject(err); }
      }
    });
  }

  el("btnCancelExport").addEventListener("click", () => exporting && exporting.cancel());

  return {
    load,
    unload,
    range: () => ({ start, end, duration }),
    exportRange
  };
})();
