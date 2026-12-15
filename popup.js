"use strict";

const switches = document.querySelectorAll('input[role="switch"]');
const statusText = document.querySelector('[role="status"]');
const list = document.querySelector("#filters");

function render(rules) {
  document.querySelector("#count").textContent = rules.length;
  list.replaceChildren();
  if (!rules.length) {
    const empty = document.createElement("li");
    empty.textContent = "No filters saved yet.";
    list.append(empty);
  }
  for (const rule of rules) {
    const row = document.createElement("li");
    const text = document.createElement("span");
    const origin = document.createElement("small");
    const remove = document.createElement("button");
    const type = rule.type === "label" ? "Label" : "Marker";
    const title = rule.type === "single" ? "Single item · " + rule.value.slice(0, 6) : type + " · " + rule.value;
    text.textContent = title;
    const date = new Date(rule.created).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
    origin.textContent = [rule.auto ? "Automatic" : "Manual", rule.group === "posts" ? "Posts" : "Other ads", date].join(" · ");
    text.append(origin);
    remove.textContent = "Undo";
    remove.setAttribute("aria-label", "Undo " + title);
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ action: "forget", id: rule.id });
        if (!result.ok) throw new Error();
        statusText.textContent = "Filter removed";
      } catch {
        remove.disabled = false;
        statusText.textContent = "Couldn’t remove the filter. Try again.";
      }
    });
    row.append(text, remove);
    list.append(row);
  }
}

async function start() {
  const settings = await chrome.storage.local.get({ posts: true, extras: true, learn: true, rules: [] });
  render(settings.rules);
  chrome.storage.local.onChanged.addListener(changes => {
    if (changes.rules) render(changes.rules.newValue || []);
    for (const control of switches) {
      if (changes[control.id]) control.checked = changes[control.id].newValue !== false;
    }
  });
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
