// Settings shared by the popup and the recorder page.
const DEFAULT_SETTINGS = {
  mode: "full",        // "full" | "region"
  systemAudio: true,   // tab / system audio from the shared surface
  mic: false,          // microphone
  format: "webm",      // "webm" | "mp4"
  quality: "high",     // "medium" | "high" | "max"
  saveTarget: "folder",// "folder" (a folder you pick once, e.g. D:\\Recordings) | "ask" | "downloads"
  autoSave: true       // save automatically as soon as recording stops
};

function loadSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get("settings", (res) => {
      // First run: prefer MP4 (plays everywhere, seekable) when this Chrome can record it.
      const firstRun = res.settings ? {} : (mp4Supported() ? { format: "mp4" } : {});
      resolve({ ...DEFAULT_SETTINGS, ...firstRun, ...(res.settings || {}) });
    });
  });
}

function saveSettings(settings) {
  return new Promise((resolve) => chrome.storage.local.set({ settings }, resolve));
}

function mp4Supported() {
  return typeof MediaRecorder !== "undefined" &&
    MediaRecorder.isTypeSupported("video/mp4");
}
