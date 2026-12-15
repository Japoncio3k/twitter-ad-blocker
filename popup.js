"use strict";

const switches = document.querySelectorAll('input[role="switch"]');
const statusText = document.querySelector('[role="status"]');

async function start() {
  const settings = await chrome.storage.local.get({ posts: true, extras: true });
  for (const control of switches) {
    control.checked = settings[control.id];
    control.disabled = false;
    control.addEventListener("change", async () => {
      control.disabled = true;
      try {
        await chrome.storage.local.set({ [control.id]: control.checked });
        statusText.textContent = "Settings stay on this device";
      } catch {
        control.checked = !control.checked;
        statusText.textContent = "Couldn’t save this change. Try again.";
      } finally {
        control.disabled = false;
      }
    });
  }
}

start().catch(() => {
  statusText.textContent = "Couldn’t read settings. Reopen Clearfeed.";
});
