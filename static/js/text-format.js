/*
 * Message text formatting shared by the viewer (browser) and the JS tests (Node).
 *
 * Renders WhatsApp markup — *negrito*, _itálico_, ~riscado~, `código` and ```monoespaçado``` — plus
 * links and @mentions, escaping everything else. Markers only count at word boundaries, so text
 * like "2*3*4" or snake_case stays as typed. Links, mentions and code are held aside as
 * placeholders first, so formatting never breaks a URL that contains "_" or "*".
 */
(function (root) {
  "use strict";

  const escapeHtml = (value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Boundaries are checked on escaped text, where quotes became entities ending in ";".
  const OPEN = String.raw`(^|[\s.,!?;:()\[\]{}>-])`;
  const CLOSE = String.raw`(?=$|[\s.,!?;:()\[\]{}<&-])`;

  const inlinePattern = (marker) => {
    const m = escapeRegExp(marker);
    return new RegExp(`${OPEN}${m}(?![\\s${m}])([^\\n]*?[^\\s${m}])${m}${CLOSE}`, "gmu");
  };

  const STYLES = [
    [inlinePattern("*"), "strong"],
    [inlinePattern("_"), "em"],
    [inlinePattern("~"), "s"],
  ];

  // Private-use characters delimit placeholders (stripped from the input first).
  const PLACEHOLDER = /(\d+)/g;
  const TOKEN_PATTERN = /(```[\s\S]+?```|`[^`\n]+`|https?:\/\/[^\s<]+|www\.[^\s<]+|@[\p{L}\p{N}_]{2,32})/giu;

  const formatMessageText = (value, mentions = []) => {
    const source = String(value || "").replace(/[]/g, "");
    if (!source) {
      return "";
    }

    const mentionMap = new Map(
      (mentions || [])
        .map((mention) => [
          String(mention.token || ""),
          { label: String(mention.label || "").trim(), jid: String(mention.jid || "").trim() },
        ])
        .filter(([token]) => token)
    );

    const pieces = [];
    const hold = (html) => `${pieces.push(html) - 1}`;

    const withPlaceholders = source.replace(TOKEN_PATTERN, (token) => {
      if (token.startsWith("```")) {
        return hold(`<code class="wa-mono">${escapeHtml(token.slice(3, -3).replace(/^\n|\n$/g, ""))}</code>`);
      }
      if (token.startsWith("`")) {
        return hold(`<code class="wa-code">${escapeHtml(token.slice(1, -1))}</code>`);
      }
      if (token.startsWith("@")) {
        const mention = mentionMap.get(token);
        const label = mention?.label || token.slice(1);
        return hold(
          mention?.jid
            ? `<button type="button" class="mention-link message-mention" data-sender-jid="${escapeHtml(
                mention.jid
              )}">@${escapeHtml(label)}</button>`
            : `<span class="message-mention">@${escapeHtml(label)}</span>`
        );
      }
      let url = token;
      let trailing = "";
      while (/[),.!?;:*_~]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      if (!url) {
        return token;
      }
      const href = url.toLowerCase().startsWith("www.") ? `https://${url}` : url;
      return (
        hold(
          `<a class="message-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`
        ) + trailing
      );
    });

    let output = escapeHtml(withPlaceholders);
    for (const [pattern, tag] of STYLES) {
      output = output.replace(pattern, (_match, before, inner) => `${before}<${tag}>${inner}</${tag}>`);
    }
    return output.replace(PLACEHOLDER, (_match, index) => pieces[Number(index)] ?? "");
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { formatMessageText };
  } else {
    root.wlvFormatMessageText = formatMessageText;
  }
})(typeof window !== "undefined" ? window : globalThis);
