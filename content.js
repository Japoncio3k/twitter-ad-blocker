(() => {
  "use strict";

  const post = 'article, [role="article"], [data-testid="tweet"], [data-testid="promotedTweet"]';
  const extra = '[data-testid="trend"], [data-testid="UserCell"], [data-testid="promotedTrend"], [data-testid="promotedAccount"]';
  const item = post + ", " + extra;
  const cell = '[data-testid="cellInnerDiv"]';
  const placement = '[data-testid="placementTracking"]';
  const mark = "data-clearfeed-ad";
  const candidate = [item, cell, placement, 'main li', '[role="main"] li', "[" + mark + "]"].join(", ");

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

  function hasAdLabel(card) {
    const hasBody = card.querySelector('[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-testid="videoPlayer"]');
    function matches(node, value, accessible = false) {
      if (!value) return false;
      const label = cleanLabel(value);
      if (!badge.test(label) && !byAdvertiser.test(label)) return false;
      if (node.closest(outsideHeader)) return false;
      if (node.closest(author)) return inPostHeader(node, card);
      return accessible || hasBody || card.matches(extra) || card.matches('[data-testid="tweet"]') ||
        inPostHeader(node, card);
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

  function isAd(box, card) {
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
    return hasAdLabel(card) || (card.matches(post) && hasAdSource(box));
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

  function inspect(scope) {
    const cards = scope.matches(item) ? [scope] :
      Array.from(scope.querySelectorAll(item)).filter(card => !card.parentElement.closest(item));
    const matches = new Map();
    // Some feed layouts render the preview directly inside a list row.
    if (!cards.length && (hasAdLabel(scope) || hasAdSource(scope))) matches.set(scope, "post");
    for (const card of cards) {
      // A thread or a recommendation module can hold several independent items.
      const target = cards.length === 1 ? scope : card;
      if (isAd(target, card)) matches.set(target, card.matches(extra) ? "extra" : "post");
    }
    if (!matches.has(scope)) scope.removeAttribute(mark);
    for (const old of scope.querySelectorAll("[" + mark + "]")) {
      if (!matches.has(old)) old.removeAttribute(mark);
    }
    for (const [target, kind] of matches) {
      if (target.getAttribute(mark) !== kind) target.setAttribute(mark, kind);
    }
  }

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

  function apply(settings) {
    const html = document.documentElement;
    html.toggleAttribute("data-clearfeed-show-posts", !settings.posts);
    html.toggleAttribute("data-clearfeed-show-extras", !settings.extras);
    observer.disconnect();
    if (!settings.posts && !settings.extras) return;
    observer.observe(document, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: ["data-testid", "href", "aria-label", "title", "aria-haspopup"]
    });
    const dirty = new Set();
    collect(html, dirty);
    dirty.forEach(inspect);
  }

  const load = () => chrome.storage.local.get({ posts: true, extras: true }).then(apply);
  chrome.storage.local.onChanged.addListener(load);
  load();
})();
