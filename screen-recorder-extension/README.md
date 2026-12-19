# Region Screen Recorder (Chrome extension)

Records your **entire screen, a window, or a tab**, or just a **region you select** of it,
with **toggleable system/tab audio and microphone**. Saves straight to a folder you choose
(for example `D:\Recordings`), asks each time, or uses your Downloads folder.

## Install (unpacked)
1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this `screen-recorder-extension` folder.
4. Pin the extension. `Alt+Shift+R` opens its menu.

## Use
1. Click the extension icon and pick:
   - **Full screen / window**: records everything you share.
   - **Select a region**: after you share, drag a box on the live preview (move it or resize it by the corners).
   - **Audio**: turn system/tab audio and the microphone on or off. While recording you can also mute or unmute each one.
   - **Format** (MP4 or WebM), **Quality**, and **Save to**.
2. Press **Start**. A recorder tab opens and Chrome's share picker appears. Choose *Entire screen*, a window, or a tab.
   For system audio, tick **"Also share system audio"** (entire screen) or **"Also share tab audio"** (tab).
   Single windows can't share audio.
3. Stop with **Stop** in the recorder tab or **Stop sharing** in Chrome's bar. You can pause and resume too.

## After recording: preview, save status, cutting
When you stop, the recorder tab comes back to the front with a preview of the recording.
- A badge says **✓ Saved** or **Not saved yet**, and a line says where the file went.
  For Downloads, **Show in folder** opens it in File Explorer.
- **To cut:** drag the red handles on the timeline (or press `[` / `]` to set the start or end at the playhead),
  press ▶ to preview the part you keep, then **✂ Cut & save**. The cut is saved as a separate `…_cut` file and
  the original stays as it was. **Undo cut** brings the original back.
  Cutting replays the part you keep, so it takes about as long as that part.
- Keys: `Space` play/pause, `←`/`→` jump 1 s (`Shift` for 5 s).

## Saving to your D: drive
Set **Save to → A folder I choose**. On the recorder page, click **Choose folder…** and pick a folder such as
`D:\Recordings`. When Chrome asks, choose **Allow on every visit**. After that, every recording saves
there automatically. Pick a folder rather than the drive root, because Chrome blocks some root and system folders.
