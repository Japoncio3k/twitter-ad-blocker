"use strict";

// Shared by the isolated content script and service worker. Each rule compares
// a single value for equality. No page-supplied selectors or code are stored.
const ClearfeedRules = (() => {
  const defaults = { posts: true, extras: true, learn: true, rules: [], ignored: [] };
  const key = rule => [rule.group, rule.type, rule.value].join(":");
  const reserved = /^(?:ad|adBadge|adLabel|promotedIndicator|promotedTweet|promotedTrend|promotedAccount)$/i;
  const adToken = /\b(?:ads?|advert(?:isement|ising)?|sponsor(?:ed|ship)?|promoted|paid (?:promotion|placement|partnership))\b/;
  const markerToken = /\b(?:badge|label|indicator|disclosure|tag|marker|attribution|placement)\b/;
  const unsafeToken = /\b(?:preference|preferences|settings|report|block|remove|manager|dismiss|hide|analytics|button|menu|user|avatar|video player)\b/;
  const adWord = /(?:^|\s)(?:ad|ads|advert(?:isement|ising)?|sponsor(?:ed|ship)?|promoted|boosted|paid|an[uú]ncio|publicidade|patrocinad[oa]|patrocínio|promovid[oa]|promocionad[oa]|impulsionad[oa]|paga|pago|sponsorisée?|gesponsert|werbung)(?:\s|$)/iu;
  const strongLabel = /^(?:(?:paid|sponsored|promoted|advertising) (?:post|promotion|advertisement|content|placement|listing|tweet|message|partnership)|(?:post|conteúdo|publicação|mensagem|publicidade|parceria|promoção) (?:patrocinad[oa]|promovid[oa]|impulsionad[oa]|pag[oa])|advertisement|advertising|werbung)$/iu;
  // Save only an attribute name. Its value might contain a tracking ID.
  const flags = ["data-is-ad", "data-promoted", "data-sponsored", "data-ad-id", "data-ad-slot"];

  function flag(node, name) {
    const value = node.getAttribute(name)?.trim();
    if (!value || /^(?:false|null|none|0)$/i.test(value)) return null;
    if (!name.startsWith("data-ad-") && !/^(?:true|1)$/i.test(value)) return null;
    return { type: "flag", value: name, automatic: true };
  }

  function marker(type, value) {
    if (!value || !/^[a-z][a-z0-9_.-]{2,63}$/i.test(value) || /\d{5}/.test(value) ||
        (type === "data-testid" && reserved.test(value))) return null;
    const parts = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ").toLowerCase();
    if (unsafeToken.test(parts)) return null;
    const ad = adToken.test(parts);
    if (!ad && !(/\b(?:campaign|promotion|boosted|promo)\b/.test(parts) && markerToken.test(parts))) return null;
    const automatic = ad && (markerToken.test(parts) || /\b(?:post|tweet|unit|banner|card)\b/.test(parts) ||
      /^(?:promoted|sponsored|advertisement)$/.test(parts));
    return { type, value, automatic, corroborated: ad };
  }

  function label(text) {
    if (text.length > 46 || !adWord.test(text)) return null;
    const value = text.toLowerCase().replace(/\s+/gu, " ");
    // Learn concise disclosure labels, never arbitrary sentences or handles.
    if (!/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+){0,4}$/u.test(value) ||
        /\b(?:by|from|de|por|via)\b/u.test(value)) return null;
    return { type: "label", value, automatic: strongLabel.test(value), corroborated: true };
  }

  function valid(rule) {
    if (!rule || !["posts", "extras"].includes(rule.group) || typeof rule.value !== "string") return false;
    if (rule.type === "single") return /^[a-f0-9]{16}$/.test(rule.value);
    if (rule.type === "flag") return flags.includes(rule.value);
    if (rule.type === "label") return label(rule.value)?.value === rule.value;
    return ["data-testid", "data-slot"].includes(rule.type) && !!marker(rule.type, rule.value);
  }

  return { defaults, key, marker, label, flag, flags, valid };
})();
