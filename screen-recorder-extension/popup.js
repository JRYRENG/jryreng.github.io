(async () => {
  const s = await loadSettings();
  const $ = (id) => document.getElementById(id);

  if (!mp4Supported()) {
    const opt = $("format").querySelector('option[value="mp4"]');
    opt.disabled = true;
    opt.textContent = "MP4 (needs newer Chrome)";
    if (s.format === "mp4") s.format = "webm";
  }

  document.querySelector(`input[name=mode][value=${s.mode}]`).checked = true;
  $("systemAudio").checked = s.systemAudio;
  $("mic").checked = s.mic;
  $("format").value = s.format;
  $("quality").value = s.quality;
  $("saveTarget").value = s.saveTarget;
  $("autoSave").checked = s.autoSave;

  const folder = await FolderStore.get();
  const updateNote = () => {
    $("folderNote").textContent = $("saveTarget").value !== "folder" ? "" :
      folder ? `Current folder: "${folder.name}". Change it on the recorder page.`
             : "You'll choose the folder (e.g. D:\\Recordings) on the recorder page.";
  };
  updateNote();
  $("saveTarget").addEventListener("change", updateNote);

  const read = () => ({
    mode: document.querySelector("input[name=mode]:checked").value,
    systemAudio: $("systemAudio").checked,
    mic: $("mic").checked,
    format: $("format").value,
    quality: $("quality").value,
    saveTarget: $("saveTarget").value,
    autoSave: $("autoSave").checked
  });

  document.body.addEventListener("change", () => saveSettings(read()));

  $("start").addEventListener("click", async () => {
    await saveSettings(read());
    await chrome.tabs.create({ url: chrome.runtime.getURL("recorder.html") });
    window.close();
  });
})();
