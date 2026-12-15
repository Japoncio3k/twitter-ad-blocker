(() => {
  "use strict";

  const post = 'article, [role="article"], [data-testid="tweet"], [data-testid="promotedTweet"]';
  const extra = '[data-testid="trend"], [data-testid="UserCell"], [data-testid="promotedTrend"], [data-testid="promotedAccount"]';
  const item = post + ", " + extra;
  const cell = '[data-testid="cellInnerDiv"]';
  const placement = '[data-testid="placementTracking"]';
  const mark = "data-clearfeed-ad";
  const candidate = [item, cell, placement, 'main li', '[role="main"] li', "[" + mark + "]"].join(", ");
  let settings = ClearfeedRules.defaults;
  let saved = new Set();
  let ignored = new Set();
  let hasSingles = false;
  const pending = new Set();
  const markers = ["data-testid", "data-slot", ...ClearfeedRules.flags].map(attr => "[" + attr + "]").join(",");

  // Ad links and badges are part of the interface. Never classify a post by
  // words in its body, the author's name, a quoted post or a video player.
  const author = '[data-testid="User-Name"], [data-testid="UserName"]';
  const postContent = [
    '[data-testid="tweetText"]', '[data-testid="quoteTweet"]',
    '[data-testid="videoPlayer"]', '[data-testid="videoComponent"]',
    '[contenteditable="true"]', 'blockquote'
  ].join(", ");
  const userContent = author + ", " + postContent;
  const content = [
    userContent, '[data-testid="card.layoutLarge.detail"]', '[role="link"] [lang]', 'p'
  ].join(", ");
  const adSignals = [
    '[data-testid="ad"]', '[data-testid="adBadge"]', '[data-testid="adLabel"]',
    '[data-testid="promotedIndicator"]', '[data-testid="promotedTweet"]',
    '[data-testid="promotedTrend"]', '[data-testid="promotedAccount"]',
    'a[href*="?twclid=" i]', 'a[href*="&twclid=" i]',
    'a[href*="/how-twitter-ads-work"]', 'a[href*="/how-x-ads-work"]',
    'svg path[d$="10H8.996V8h7v7z"]'
  ].join(", ");
  const badge = /^(?:Ad|Promoted(?: post)?|Sponsored|Anúncio|Publicidade|Promovid[oa]|Patrocinad[oa]|Anuncio|Promocionad[oa]|Publicidad|Publicité|Sponsorisé|Anzeige|Gesponsert|Pubblicità|Sponsorizzato|Reclame|Advertentie|Reklam|Реклама|広告|プロモーション|广告|廣告|광고|إعلان)$/iu;
  const byAdvertiser = /^(?:Promoted by|Sponsored by|Promovid[oa] por|Patrocinad[oa] por|Promocionad[oa] por|Anúncio de)\s+\S/iu;

  // The line below a promoted preview can be inside the destination link.
  // Require a complete attribution and hostname to distinguish it from a
  // normal source line such as "De example.com" or a story headline.
  const sourcePrefix = /(?:an[úu]ncio\s*de|ad\s*(?:by|from))/iu;
  const sourceLabel = new RegExp(
    "^" + sourcePrefix.source + "\\s*(?:https?://)?(?:[\\p{L}\\p{N}-]+\\.)+[\\p{L}]{2,63}/?$", "iu"
  );
  function cleanLabel(text) {
    return text.normalize("NFC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "").trim();
  }

  function hasSourceText(node) {
    if (sourceLabel.test(cleanLabel(node.textContent))) return true;
    // A call-to-action button and the attribution can share a parent.
    if (!node.childElementCount) return false;
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && sourceLabel.test(cleanLabel(child.data))) return true;
    }
    return false;
  }

  function hasAdSource(box) {
    // Only inspect combined text in previews containing an attribution prefix.
    // X can split the label and domain across sibling spans.
    const checkText = sourcePrefix.test(cleanLabel(box.textContent));
    const selector = checkText ? "*" : "[aria-label]";
    for (const node of box.querySelectorAll(selector)) {
      const label = node.getAttribute("aria-label");
      if (!(label && sourceLabel.test(cleanLabel(label))) && !(checkText && hasSourceText(node))) continue;
      if (node.closest(userContent) || node.querySelector(userContent)) continue;
      if (node.closest('p, [lang]:not(html)') &&
          !node.closest('a, [role="link"], [data-testid^="card."]')) continue;
      return true;
    }
    return false;
  }

  const postMenu = '[data-testid="caret"], [aria-haspopup="menu"], [aria-label="Mais"], [aria-label="More"]';
  const outsideHeader = postContent + ', a, p, [lang]:not(html), [data-testid^="card."], [role="menu"]';

  function inPostHeader(node, card) {
    // The badge can share a row with the display name. Only accept text
    // after the account handle there, never the display name itself.
    const names = node.closest(author);
    if (names) {
      for (const handle of names.querySelectorAll('a, span, [dir="ltr"]')) {
        if (/^@\w+$/u.test(handle.textContent.trim()) &&
            (handle.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) return true;
      }
      return false;
    }
    if (node.closest('header, [data-testid="socialContext"]')) return true;

    // Newer video posts can have no tweet test IDs. Look for a standalone
    // badge before the overflow menu or alongside the handle in a compact row.
    const menu = card.querySelector(postMenu);
    if (menu) return menu.contains(node) || Boolean(node.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING);
    for (let row = node; row && row !== card; row = row.parentElement) {
      if (row.querySelector('p, video, [lang], [data-testid="tweetText"]')) break;
      if (/@\w+/u.test(row.textContent)) return true;
    }
    return false;
  }

  function hasAdLabel(card, cues) {
    const hasBody = card.querySelector('[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-testid="videoPlayer"]');
    function matches(node, value, accessible = false) {
      if (!value) return false;
      const label = cleanLabel(value);
      const known = badge.test(label) || byAdvertiser.test(label);
      const cue = known ? null : ClearfeedRules.label(label);
      if (!known && !cue) return false;
      if (node.closest(outsideHeader)) return false;
      const header = inPostHeader(node, card);
      if (node.closest(author) && !header) return false;
      if (known && (accessible || hasBody || header || card.matches(extra) || card.matches('[data-testid="tweet"]'))) return true;
      // Explicit disclosure areas can move out of the post header. Allow
      // users to teach a familiar badge in an unfamiliar position, too.
      const disclosure = node.closest('footer, [data-testid*="disclosure" i], [data-slot*="badge" i]');
      if ((header || disclosure || accessible) && !node.closest('time, [role="button"], button')) {
        const signal = cue || ClearfeedRules.label(label);
        if (signal) cues.push(signal);
      }
      return false;
    }

    if (badge.test(cleanLabel(card.getAttribute("aria-label") || ""))) return true;
    for (const node of card.querySelectorAll("[aria-label], [title]")) {
      if (matches(node, node.getAttribute("aria-label"), true) ||
          matches(node, node.getAttribute("title"), true)) return true;
    }

    // Inspect text independently of aria-label. The visible word can be in
    // a plain div, between controls, or split across several inline elements.
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const node = text.parentElement;
      if (matches(node, text.data)) return true;
      const group = node.parentElement;
      if (node === group?.firstElementChild && node.nextElementSibling && node.matches("span") &&
          !group.querySelector(outsideHeader + ", " + author) && matches(group, group.textContent)) return true;
    }
    return false;
  }

  function hasAdMarkup(box, card) {
    if (box.matches(adSignals) || card.matches(adSignals)) return true;
    for (const signal of box.querySelectorAll(adSignals)) {
      if (!signal.closest(content)) return true;
    }

    // X also uses placementTracking INSIDE ordinary video posts. Only
    // consider an outer placement enclosing the post, never the player.
    const wrapper = card.parentElement?.closest(placement);
    if (wrapper && !wrapper.closest(item) &&
        (!card.querySelector("time") || wrapper.querySelector('[data-testid$="-impression-pixel"]') ||
         wrapper.matches('[data-testid="cellInnerDiv"] > div > div > [data-testid="placementTracking"]'))) {
      return true;
    }
    return false;
  }

  // Only keep a small local fingerprint for a post with no reusable marker.
  // Prefer the post's own ID. Exclude quoted posts, timestamps and counters.
  function fingerprint(card) {
    const link = Array.from(card.querySelectorAll('a[href*="/status/"]')).find(node =>
      /(^|\.)(x|twitter)\.com$/i.test(node.hostname) &&
      !node.closest(postContent + ', [data-testid^="card."]'));
    const id = link?.pathname?.match(/\/status\/(\d+)/)?.[1];
    let identity = id && "status:" + id;
    if (!identity) {
      const body = card.querySelector('[data-testid="tweetText"], p, [lang]:not(html)');
      const media = card.querySelector('video[poster], [data-testid="tweetPhoto"] img, [data-testid="card.wrapper"] a[href]');
      const asset = media?.poster || media?.currentSrc || media?.src || media?.href || "";
      const profile = card.querySelector(author + ', a[href^="/"]');
      const name = profile?.textContent.match(/@\w+/u)?.[0] || profile?.textContent || "";
      const parts = [];
      const text = document.createTreeWalker(body || card, NodeFilter.SHOW_TEXT);
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        if (!node.parentElement.closest(author + ', header, time, button, [role="group"], [data-testid="quoteTweet"]')) {
          parts.push(node.data);
        }
      }
      const copy = cleanLabel(parts.join(" ")).replace(/\s+/gu, " ");
      if (!asset && (!copy || copy === name.trim() || /^@\w+$/u.test(copy))) return null;
      identity = [name, copy, asset.split("?")[0]].join("\n");
    }
    // FNV-1a is used for equality only. No post text or URLs go into storage.
    let hash = 14695981039346656037n;
    for (let i = 0; i < identity.length; i++) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(identity.charCodeAt(i))) * 1099511628211n);
    }
    return hash.toString(16).padStart(16, "0");
  }

  function analyze(box, card) {
    const group = card.matches(extra) ? "extras" : "posts";
    const cues = [];
    const excluded = userContent + ', p, [role="menu"], [lang]:not(html)';
    for (const node of [box, ...box.querySelectorAll(markers)]) {
      for (const flag of ClearfeedRules.flags) {
        if (!node.hasAttribute(flag)) continue;
        const cue = ClearfeedRules.flag(node, flag);
        if (cue && !node.closest(excluded)) cues.push(cue);
      }
      for (const type of ["data-testid", "data-slot"]) {
        const cue = ClearfeedRules.marker(type, node.getAttribute(type));
        if (!cue || node.closest(excluded)) continue;
        // A new campaign label becomes reusable when it directly identifies
        // a known ad. A generic container anywhere in the post isn't evidence.
        if (badge.test(cleanLabel(node.textContent))) cue.corroborated = true;
        cues.push(cue);
      }
    }
    const builtIn = hasAdLabel(card, cues) || hasAdMarkup(box, card) ||
      (group === "posts" && hasAdSource(box));
    return { group, builtIn, cues: cues.map(cue => ({ ...cue, group })) };
  }

  function discover(cue) {
    const key = ClearfeedRules.key(cue);
    if (pending.has(key) || settings.rules.length >= 200) return;
    pending.add(key);
    chrome.runtime.sendMessage({ action: "save", rule: cue, auto: true })
      .catch(() => {}).finally(() => pending.delete(key));
  }

  function shouldHide(box, card) {
    if (!settings[card.matches(extra) ? "extras" : "posts"]) return false;
    const { group, builtIn, cues } = analyze(box, card);
    if (cues.some(cue => saved.has(ClearfeedRules.key(cue)))) return true;
    if (hasSingles && saved.has(ClearfeedRules.key({ group, type: "single", value: fingerprint(card) }))) return true;
    if (settings.learn && settings[group] && !cues.some(cue => ignored.has(ClearfeedRules.key(cue)))) {
      const cue = cues.find(cue => cue.automatic || (builtIn && cue.corroborated));
      if (cue) discover(cue);
    }
    return builtIn;
  }

  // Work on a whole timeline row when possible so a hidden ad leaves no gap.
  function scopeFor(node) {
    let scope = node.closest(candidate);
    if (!scope) return null;
    for (let parent = scope.parentElement?.closest(candidate); parent; parent = parent.parentElement?.closest(candidate)) {
      scope = parent;
    }
    return scope.parentElement?.matches("li") ? scope.parentElement : scope;
  }

  function cardsIn(scope) {
    return scope.matches(item) ? [scope] :
      Array.from(scope.querySelectorAll(item)).filter(card => !card.parentElement.closest(item));
  }

  function inspect(scope) {
    const cards = cardsIn(scope);
    const matches = new Map();
    // Some feed layouts render the preview directly inside a list row.
    if (!cards.length && shouldHide(scope, scope)) matches.set(scope, "post");
    for (const card of cards) {
      // A thread or a recommendation module can hold several independent items.
      const target = cards.length === 1 ? scope : card;
      if (shouldHide(target, card)) matches.set(target, card.matches(extra) ? "extra" : "post");
    }
    if (!matches.has(scope)) scope.removeAttribute(mark);
    for (const old of scope.querySelectorAll("[" + mark + "]")) {
      if (!matches.has(old)) old.removeAttribute(mark);
    }
    for (const [target, kind] of matches) {
      if (target.getAttribute(mark) !== kind) target.setAttribute(mark, kind);
    }
  }

  let notice;
  function notify(message, undoId) {
    notice?.remove();
    const host = document.createElement("div");
    notice = host;
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;bottom:24px;left:50%;transform:translateX(-50%);width:max-content;max-width:90vw";
    const root = host.attachShadow({ mode: "closed" });
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:18px;border-radius:14px;padding:14px 18px;background:#103d39;color:#fff;box-shadow:0 4px 24px #0003;font:14px/1.45 system-ui,sans-serif";
    bar.setAttribute("role", "status");
    bar.textContent = message;
    if (undoId) {
      const undo = document.createElement("button");
      undo.textContent = "Undo";
      undo.style.cssText = "border:0;background:none;cursor:pointer;font:600 14px system-ui;color:#9aefcf;padding:4px";
      undo.addEventListener("click", async event => {
        if (!event.isTrusted) return;
        undo.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({ action: "forget", id: undoId });
          notify(result.ok ? "Filter removed." : result.error);
        } catch {
          notify("Open Clearfeed to remove this filter.");
        }
      });
      bar.append(undo);
    }
    root.append(bar);
    document.documentElement.append(host);
    setTimeout(() => host.remove(), undoId ? 10000 : 5000);
  }

  // The browser's menu callback identifies the tab, not the DOM element.
  // Remember only the most recent trusted right-click in this document.
  let selection;
  window.addEventListener("contextmenu", event => {
    if (!event.isTrusted) return;
    selection = null;
    const element = event.target;
    if (!(element instanceof Element) || element.closest('[contenteditable="true"], input, textarea')) return;
    const scope = scopeFor(element);
    if (!scope) return;
    const cards = cardsIn(scope);
    const card = cards.find(node => node.contains(element)) ||
      (cards.length === 1 ? cards[0] : null) ||
      (!cards.length && scope.querySelector('video, img, [data-testid="tweetText"], a[href*="/status/"]') ? scope : null);
    if (card) selection = { card, fingerprint: fingerprint(card), when: Date.now() };
  }, true);

  async function blockSelected() {
    const selected = selection;
    selection = null;
    if (!selected) return notify("Right-click inside a post, trend or suggested account.");
    const { card } = selected;
    const scope = scopeFor(card);
    if (!scope || !card.isConnected || Date.now() - selected.when > 90000 ||
        selected.fingerprint !== fingerprint(card)) {
      return notify("That post changed. Right-click it again.");
    }
    const { group, cues } = analyze(cardsIn(scope).length > 1 ? card : scope, card);
    if (!settings[group]) return notify("Turn on " + (group === "posts" ? "Promoted posts" : "Other ads") + " in Clearfeed first.");
    const rule = cues.find(cue => cue.automatic) || cues.find(cue => cue.type === "label") || cues[0] ||
      { group, type: "single", value: selected.fingerprint };
    if (!rule.value) return notify("No stable post or ad marker found. Try again after it loads.");
    const result = await chrome.runtime.sendMessage({ action: "save", rule });
    if (!result.ok) return notify(result.error);
    notify(rule.type === "single" ? "Only this item hidden. No shared ad marker found." :
      "Filter saved. Similar ads will be hidden.", result.id);
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.action !== "block" || sender.id !== chrome.runtime.id) return;
    blockSelected().then(() => reply(true), () => {
      notify("Couldn’t save the filter. Refresh this tab and try again.");
      reply(false);
    });
    return true;
  });

  // MutationObserver batches insertions. Revisit only changed rows, including
  // when a virtualized cell is reused for an ordinary post or a badge is removed.
  function collect(node, dirty) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const scope = scopeFor(node);
    if (scope) dirty.add(scope);
    else for (const child of node.querySelectorAll(candidate)) dirty.add(scopeFor(child));
  }

  const observer = new MutationObserver(records => {
    const dirty = new Set();
    for (const record of records) {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      const scope = target && scopeFor(target);
      if (scope) dirty.add(scope);
      else for (const node of record.addedNodes) collect(node, dirty);
    }
    for (const scope of dirty) if (scope.isConnected) inspect(scope);
  });

  function apply(next) {
    settings = next;
    saved = new Set(settings.rules.map(ClearfeedRules.key));
    ignored = new Set(settings.ignored);
    hasSingles = settings.rules.some(rule => rule.type === "single");
    const html = document.documentElement;
    html.toggleAttribute("data-clearfeed-show-posts", !settings.posts);
    html.toggleAttribute("data-clearfeed-show-extras", !settings.extras);
    observer.disconnect();
    if (!settings.posts && !settings.extras) return;
    observer.observe(document, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: ["data-testid", "data-slot", ...ClearfeedRules.flags, "href", "aria-label", "title", "aria-haspopup", "poster", "lang"]
    });
    const dirty = new Set();
    collect(html, dirty);
    dirty.forEach(inspect);
  }

  const load = () => chrome.storage.local.get(ClearfeedRules.defaults).then(apply);
  chrome.storage.local.onChanged.addListener(load);
  load();
})();
