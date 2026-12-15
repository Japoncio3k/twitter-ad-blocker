"use strict";
importScripts("rules.js");

const menuId = "clearfeed-block";
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: menuId,
    title: "Block ads like this",
    contexts: ["page", "selection", "link", "image", "video", "audio"],
    documentUrlPatterns: chrome.runtime.getManifest().content_scripts[0].matches
  });
});

function onMenuClick(info, tab) {
  if (info.menuItemId !== menuId || tab?.id == null || info.frameId) return;
  // A tab might have navigated or been closed while its menu was open.
  return chrome.tabs.sendMessage(tab.id, { action: "block" }, { frameId: 0 }).catch(() => {});
}
chrome.contextMenus.onClicked.addListener(onMenuClick);

// Serialize writes from all tabs and the popup so a simultaneous discovery
// cannot overwrite an undo, create a duplicate, or lose a second filter.
async function update(message) {
  const settings = await chrome.storage.local.get(ClearfeedRules.defaults);
  const { rules, ignored } = settings;
  if (message.action === "forget") {
    const removed = rules.find(rule => rule.id === message.id);
    if (!removed) return { ok: true };
    const key = ClearfeedRules.key(removed);
    // An automatic filter must stay forgotten when the same ad reappears.
    if (removed.type !== "single" && !ignored.includes(key)) ignored.push(key);
    await chrome.storage.local.set({ rules: rules.filter(rule => rule !== removed), ignored });
    return { ok: true };
  }

  if (!ClearfeedRules.valid(message.rule)) return { error: "Unrecognized filter." };
  const { group, type, value } = message.rule;
  const key = ClearfeedRules.key(message.rule);
  if (!settings[group]) return { error: "Turn on this filter category in Clearfeed first." };
  if (message.auto && (!settings.learn || ignored.includes(key) || type === "single")) return { skipped: true };
  const found = rules.find(rule => ClearfeedRules.key(rule) === key);
  if (found) return { ok: true, id: found.id };
  if (rules.length >= 200) return { error: "Filter list full. Remove a saved filter in Clearfeed." };

  const rule = { id: crypto.randomUUID(), group, type, value, auto: !!message.auto, created: Date.now() };
  await chrome.storage.local.set({ rules: [rule, ...rules], ignored: ignored.filter(item => item !== key) });
  return { ok: true, id: rule.id };
}

let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !["save", "forget"].includes(message?.action)) return;
  queue = queue.then(() => update(message)).then(reply, () => reply({ error: "Couldn’t update saved filters." }));
  return true;
});
