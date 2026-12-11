(function () {
  const initialStateNode = document.getElementById("initial-state");
  if (!initialStateNode) {
    return;
  }

  const initialState = JSON.parse(initialStateNode.textContent || "{}");
  const state = {
    tab: initialState.tab || "all",
    query: "",
    chats: initialState.chats || [],
    messageResults: [],
    counts: initialState.counts || { all: 0, groups: 0, archived: 0 },
    selectedChatId: initialState.selected_chat_id || null,
    messages: initialState.messages || [],
    nextBefore: initialState.next_before || null,
    loadingOlder: false,
    loadingChats: false,
    hasMoreChats: (initialState.chats || []).length >= 100,
    chatOffset: (initialState.chats || []).length,
    chatPageSize: 200,
    infoCache: {},
    expandedMessages: new Set(),
    messageRequestToken: 0,
  };

  const UI_LOCALE = "pt-BR";
  // static/ folder, resolved from this script so it also works under a GitHub Pages subpath.
  const STATIC_BASE = new URL("../", (document.currentScript && document.currentScript.src) || window.location.href);
  // In the static (GitHub Pages) build, static-mode.js answers /api requests inside the browser.
  const staticApi = typeof window.wlvStaticApi === "function" ? window.wlvStaticApi : null;
  const apiFetch = (url, options) => (staticApi ? staticApi(url, options) : fetch(url, options));
  const SIDEBAR_WIDTH_KEY = "whatsapp_viewer_sidebar_width";
  const THEME_STORAGE_KEY = "whatsapp_viewer_theme";

  const tabsContainer = document.getElementById("chat-tabs");
  const searchInput = document.getElementById("chat-search");
  const themeToggleButton = document.getElementById("theme-toggle");
  const chatListNode = document.getElementById("chat-list");
  const chatTitleNode = document.getElementById("chat-title");
  const chatHeaderAvatarNode = document.getElementById("chat-header-avatar");
  const chatBackButton = document.getElementById("chat-back-button");
  const chatContactButton = document.getElementById("chat-contact-button");
  const messagesNode = document.getElementById("messages");
  const chatPanel = document.querySelector(".chat-panel");
  const sidebarResizer = document.getElementById("sidebar-resizer");

  const infoModal = document.getElementById("info-modal");
  const infoCloseButton = document.getElementById("info-close-button");
  const infoTitle = document.getElementById("info-title");
  const infoTagline = document.getElementById("info-tagline");
  const infoNumber = document.getElementById("info-number");
  const infoType = document.getElementById("info-type");
  const infoUnread = document.getElementById("info-unread");
  const infoArchived = document.getElementById("info-archived");
  const infoMuted = document.getElementById("info-muted");
  const infoAvatar = document.getElementById("info-avatar");
  const infoMain = infoModal.querySelector(".info-main");
  const groupInfoNav = document.getElementById("group-info-nav");
  const infoViewInfo = document.getElementById("info-view-info");
  const infoViewMembers = document.getElementById("info-view-members");
  const groupSection = document.getElementById("group-info-section");
  const groupCreator = document.getElementById("group-creator");
  const groupOwner = document.getElementById("group-owner");
  const groupMemberCount = document.getElementById("group-member-count");
  const groupMemberCountSummary = document.getElementById("group-member-count-summary");
  const groupMembers = document.getElementById("group-members");
  const imageViewerModal = document.getElementById("image-viewer-modal");
  const imageViewerCloseButton = document.getElementById("image-viewer-close");
  const imageViewerImage = document.getElementById("image-viewer-image");
  const imageViewerCaption = document.getElementById("image-viewer-caption");
  const imageViewerVideo = document.getElementById("image-viewer-video");
  const imageViewerDate = document.getElementById("image-viewer-date");
  const imageViewerGoto = document.getElementById("image-viewer-goto");
  const imageViewerPrev = document.getElementById("image-viewer-prev");
  const imageViewerNext = document.getElementById("image-viewer-next");
  const chatMediaButton = document.getElementById("chat-media-button");
  const mediaPanel = document.getElementById("media-panel");
  const mediaPanelBody = document.getElementById("media-panel-body");
  const mediaPanelTabs = document.getElementById("media-panel-tabs");
  const mediaPanelClose = document.getElementById("media-panel-close");
  const infoMediaLink = document.getElementById("info-media-link");
  const scrollBottomButton = document.getElementById("scroll-bottom");
  const chatSearchButton = document.getElementById("chat-search-button");
  const chatDateButton = document.getElementById("chat-date-button");
  const chatSearchBar = document.getElementById("chat-search-bar");
  const chatSearchInput = document.getElementById("chat-search-input");
  const chatSearchCount = document.getElementById("chat-search-count");
  const chatSearchOlder = document.getElementById("chat-search-older");
  const chatSearchNewer = document.getElementById("chat-search-newer");
  const chatSearchClose = document.getElementById("chat-search-close");
  const chatDatePopover = document.getElementById("chat-date-popover");
  const chatDateInput = document.getElementById("chat-date-input");
  const chatDateCancel = document.getElementById("chat-date-cancel");

  const escapeHtml = (value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");

  // WhatsApp text formatting (bold/italic/strike/code, links, mentions) lives in text-format.js.
  const formatMessageText = (value, mentions = []) => window.wlvFormatMessageText(value, mentions);

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  const openMobileChatPanel = () => {
    if (window.innerWidth <= 980 && chatPanel) {
      chatPanel.classList.add("is-open");
    }
  };

  const closeMobileChatPanel = () => {
    if (chatPanel) {
      chatPanel.classList.remove("is-open");
    }
  };

  const formatDate = (value) => {
    if (!value) {
      return "";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return date.toLocaleString(UI_LOCALE, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  const formatShortDate = (value) => {
    if (!value) {
      return "";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayDifference = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86400000);
    if (dayDifference <= 0) {
      return date.toLocaleTimeString(UI_LOCALE, { hour: "numeric", minute: "2-digit" });
    }
    if (dayDifference === 1) {
      return "Ontem";
    }
    if (dayDifference < 7) {
      return date.toLocaleDateString(UI_LOCALE, { weekday: "long" });
    }
    return date.toLocaleDateString(UI_LOCALE, { year: "2-digit", month: "2-digit", day: "2-digit" });
  };

  const dayKey = (value) => {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) {
      return "";
    }
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  };

  const formatDayLabel = (value) => {
    const date = new Date(value);
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayDifference = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86400000);
    if (dayDifference === 0) {
      return "Hoje";
    }
    if (dayDifference === 1) {
      return "Ontem";
    }
    if (dayDifference > 1 && dayDifference < 7) {
      const weekday = date.toLocaleDateString(UI_LOCALE, { weekday: "long" });
      return weekday.charAt(0).toUpperCase() + weekday.slice(1);
    }
    return date.toLocaleDateString(UI_LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" });
  };

  const renderDaySeparator = (value) => `
    <div class="day-separator"><span>${escapeHtml(formatDayLabel(value))}</span></div>
  `;

  const initialsFromName = (name) => {
    const cleaned = (name || "")
      .trim()
      .replaceAll(/\s+/g, " ");
    if (!cleaned) {
      return "?";
    }
    const parts = cleaned.split(" ");
    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }
    return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
  };

  const hashColor = (text) => {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
      hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash % 360);
    return `hsl(${hue} 55% 42%)`;
  };

  const senderColorFromKey = (key) => {
    let hash = 0;
    for (let i = 0; i < key.length; i += 1) {
      hash = key.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash % 360);
    return `hsl(${hue} 72% 66%)`;
  };

  const avatarMarkup = (chat, sizeClass) => {
    const label = chat.chat_name || chat.contact_jid || "Desconhecido";
    if (chat.avatar && chat.avatar.available && chat.avatar.kind === "image") {
      return `<span class="avatar ${sizeClass}"><img src="${escapeHtml(chat.avatar.url)}" alt="${escapeHtml(label)}"></span>`;
    }
    const initials = initialsFromName(label);
    const color = hashColor(label);
    return `<span class="avatar ${sizeClass}" style="background:${escapeHtml(color)}">${escapeHtml(initials)}</span>`;
  };

  const memberAvatarMarkup = (member, sizeClass) => {
    const label = member.name || member.jid || "Desconhecido";
    if (member.avatar && member.avatar.available && member.avatar.kind === "image") {
      return `<span class="avatar ${sizeClass}"><img src="${escapeHtml(member.avatar.url)}" alt="${escapeHtml(label)}"></span>`;
    }
    const initials = initialsFromName(label);
    const color = hashColor(label);
    return `<span class="avatar ${sizeClass}" style="background:${escapeHtml(color)}">${escapeHtml(initials)}</span>`;
  };

  const senderAvatarMarkup = (message, senderLabel) => {
    const avatar = message.sender_avatar;
    if (avatar && avatar.available && avatar.kind === "image") {
      return `<span class="avatar avatar-xs"><img src="${escapeHtml(avatar.url)}" alt="${escapeHtml(senderLabel)}"></span>`;
    }
    const initials = initialsFromName(senderLabel);
    const color = hashColor(senderLabel);
    return `<span class="avatar avatar-xs" style="background:${escapeHtml(color)}">${escapeHtml(initials)}</span>`;
  };

  const memberPhoneLabel = (member) => {
    const explicitPhone = String(member.phone || "").trim();
    if (explicitPhone) {
      return explicitPhone;
    }
    const jid = String(member.jid || "").trim();
    if (!jid) {
      return "";
    }
    const normalizedJid = jid.toLowerCase();
    if (normalizedJid.endsWith("@lid")) {
      return "";
    }
    if (
      normalizedJid.includes("@") &&
      !(
        normalizedJid.endsWith("@s.whatsapp.net") ||
        normalizedJid.endsWith("@c.us")
      )
    ) {
      return "";
    }
    if (!normalizedJid.includes("@")) {
      return "";
    }
    const localPart = jid.includes("@") ? jid.split("@", 1)[0] : jid;
    const digits = localPart.replace(/\D/g, "");
    if (digits.length < 8) {
      return "";
    }
    return `+${digits}`;
  };

  const renderAvatarNode = (targetNode, chat, fallbackLabel) => {
    const label = fallbackLabel || chat.chat_name || chat.contact_jid || "Desconhecido";
    if (chat.avatar && chat.avatar.available && chat.avatar.kind === "image") {
      targetNode.innerHTML = `<img src="${escapeHtml(chat.avatar.url)}" alt="${escapeHtml(label)}">`;
      targetNode.style.background = "transparent";
      return;
    }
    targetNode.innerHTML = escapeHtml(initialsFromName(label));
    targetNode.style.background = hashColor(label);
  };

  const systemThemeQuery = window.matchMedia("(prefers-color-scheme: light)");

  const systemTheme = () => (systemThemeQuery.matches ? "light" : "dark");

  const storedTheme = () => {
    try {
      const value = window.localStorage.getItem(THEME_STORAGE_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (_error) {
      return null;
    }
  };

  const setStoredTheme = (themeName) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, themeName);
    } catch (_error) {}
  };

  const effectiveTheme = () => storedTheme() || systemTheme();

  const syncThemeToggle = (themeName) => {
    if (!themeToggleButton) {
      return;
    }
    const nextTheme = themeName === "dark" ? "light" : "dark";
    themeToggleButton.dataset.nextTheme = nextTheme;
    const label = nextTheme === "dark" ? "Mudar para o modo escuro" : "Mudar para o modo claro";
    themeToggleButton.setAttribute("aria-label", label);
    themeToggleButton.title = label;
  };

  const applyTheme = () => {
    const themeName = effectiveTheme();
    document.documentElement.dataset.theme = themeName;
    syncThemeToggle(themeName);
  };

  const setupThemeControls = () => {
    applyTheme();
    themeToggleButton?.addEventListener("click", () => {
      const nextTheme = effectiveTheme() === "dark" ? "light" : "dark";
      setStoredTheme(nextTheme);
      applyTheme();
    });
    if (typeof systemThemeQuery.addEventListener === "function") {
      systemThemeQuery.addEventListener("change", applyTheme);
      return;
    }
    systemThemeQuery.addListener(applyTheme);
  };

  const setTabCounts = () => {
    document.getElementById("count-all").textContent = String(state.counts.all || 0);
    document.getElementById("count-groups").textContent = String(state.counts.groups || 0);
    document.getElementById("count-archived").textContent = String(state.counts.archived || 0);
  };

  const syncTabUI = () => {
    tabsContainer.querySelectorAll(".tab").forEach((tabButton) => {
      tabButton.classList.toggle("is-active", tabButton.dataset.tab === state.tab);
    });
  };

  const updateUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", state.tab);
    if (state.selectedChatId) {
      url.searchParams.set("chat", String(state.selectedChatId));
    } else {
      url.searchParams.delete("chat");
    }
    window.history.replaceState({}, "", `${url.pathname}?${url.searchParams.toString()}`);
  };

  const isEmptyImportLibrary = () =>
    Boolean(initialState.import_enabled) && !state.query && !(state.counts.all || 0) && !(state.counts.archived || 0);

  const renderWelcome = () => `
    <div class="welcome">
      <h2>Veja suas conversas exportadas do WhatsApp</h2>
      <p>No WhatsApp, abra uma conversa → <em>Mais</em> → <em>Exportar conversa</em> e escolha aqui o arquivo <code>.zip</code>.</p>
      ${
        staticApi
          ? "<p>O arquivo é lido só no seu navegador: nada é enviado para a internet, e as conversas somem ao fechar a página.</p>"
          : ""
      }
      <button type="button" class="import-primary welcome-import" data-open-import="true">Importar conversa (.zip)</button>
    </div>
  `;

  const selectedChat = () =>
    [...state.chats, ...state.messageResults].find((chat) => chat.chat_id === state.selectedChatId);

  const renderChats = () => {
    if (!state.chats.length && !state.messageResults.length) {
      chatListNode.innerHTML = isEmptyImportLibrary()
        ? `<li class="empty-state">Nenhuma conversa ainda.
            <button type="button" class="import-primary welcome-import" data-open-import="true">Importar conversa (.zip)</button>
          </li>`
        : '<li class="empty-state">Nenhuma conversa encontrada.</li>';
      return;
    }

    const renderChatRow = (chat) => {
      const isSelected = chat.chat_id === state.selectedChatId;
      const badge = chat.unread_count > 0 ? `<span class="unread-badge">${chat.unread_count}</span>` : "";
      const pin = chat.is_pinned
        ? '<span class="pin-indicator" role="img" aria-label="Conversa fixada" title="Conversa fixada"></span>'
        : "";
      return `
          <li class="chat-row ${isSelected ? "is-selected" : ""}" data-chat-id="${chat.chat_id}">
            <div class="chat-row-main">
              ${avatarMarkup(chat, "avatar-sm")}
              <div class="chat-row-content">
                <div class="chat-topline">
                  <span class="chat-name">${escapeHtml(chat.chat_name)}</span>
                  <span class="chat-row-meta">
                    ${pin}
                    <span class="chat-time">${escapeHtml(formatShortDate(chat.last_message_date))}</span>
                  </span>
                </div>
                <div class="chat-bottomline">
                  <span class="chat-preview">${escapeHtml(chat.last_message_text || "")}</span>
                  ${badge}
                </div>
              </div>
            </div>
          </li>
        `;
    };

    const renderMessageResultRow = (result) => {
      const isSelected = result.chat_id === state.selectedChatId;
      const sender = result.sender_name ? `<span class="search-result-sender">${escapeHtml(result.sender_name)}: </span>` : "";
      return `
          <li class="chat-row search-result-row ${isSelected ? "is-selected" : ""}" data-chat-id="${result.chat_id}" data-message-id="${result.message_id}">
            <div class="chat-row-main">
              ${avatarMarkup(result, "avatar-sm")}
              <div class="search-result-content">
                <div class="chat-topline">
                  <span class="chat-name">${escapeHtml(result.chat_name)}</span>
                  <span class="chat-time">${escapeHtml(formatShortDate(result.message_date))}</span>
                </div>
                <div class="search-result-preview">${sender}${escapeHtml(result.snippet || "")}</div>
              </div>
            </div>
          </li>
        `;
    };

    const chatRows = state.chats.map(renderChatRow).join("");
    const messageRows = state.messageResults.map(renderMessageResultRow).join("");
    const resultRows = state.query
      ? `${messageRows ? '<li class="search-section-title">Mensagens</li>' : ""}${messageRows}${
          chatRows ? '<li class="search-section-title">Conversas</li>' : ""
        }${chatRows}`
      : chatRows;

    const loadingRow = state.loadingChats
      ? '<li class="empty-state">Carregando mais conversas...</li>'
      : state.hasMoreChats
        ? '<li class="empty-state">Role para carregar mais</li>'
        : "";
    chatListNode.innerHTML = `${resultRows}${loadingRow}`;
  };

  // WhatsApp-style voice note: play button, waveform bars (decorative, seeded by the file name),
  // draggable position, elapsed/total time and playback speed.
  const VOICE_BAR_COUNT = 40;
  const VOICE_SPEEDS = [1, 1.5, 2];

  const voiceBarHeights = (seed) => {
    let hash = 2166136261;
    for (const char of String(seed)) {
      hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    }
    const heights = [];
    for (let index = 0; index < VOICE_BAR_COUNT; index += 1) {
      hash = Math.imul(hash ^ (hash >>> 15), 2246822507) ^ index;
      const noise = ((hash >>> 0) % 1000) / 1000;
      const envelope = 0.55 + 0.45 * Math.sin((index / VOICE_BAR_COUNT) * Math.PI);
      heights.push(Math.round(18 + noise * envelope * 82));
    }
    return heights;
  };

  const formatAudioTime = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return "0:00";
    }
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };

  const renderVoiceNote = (media) => {
    const bars = voiceBarHeights(media.file_name || media.url)
      .map((height) => `<span class="voice-bar" style="height:${height}%"></span>`)
      .join("");
    return `
      <div class="media voice-note" data-audio-probe="${escapeHtml(media.url)}">
        <button type="button" class="voice-play" aria-label="Reproduzir áudio"></button>
        <div class="voice-body">
          <div class="voice-wave" role="slider" tabindex="0" aria-label="Posição do áudio" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            ${bars}
            <span class="voice-thumb"></span>
          </div>
          <div class="voice-meta">
            <span class="voice-time">0:00</span>
            <button type="button" class="voice-speed hidden" aria-label="Velocidade de reprodução">1×</button>
          </div>
        </div>
        <span class="voice-mic" aria-hidden="true"></span>
        <audio preload="none" data-src="${escapeHtml(media.url)}"></audio>
      </div>
    `;
  };

  const formatBytes = (bytes) => {
    if (!Number.isFinite(bytes) || bytes < 0) {
      return "";
    }
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    const units = ["kB", "MB", "GB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${value.toLocaleString(UI_LOCALE, { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[unit]}`;
  };

  const documentExtension = (fileName) => {
    const match = /\.([a-z0-9]{1,5})$/i.exec(fileName || "");
    return match ? match[1].toUpperCase() : "ARQ";
  };

  const isPdfMedia = (media) =>
    Boolean(media && media.available) &&
    (media.mime_type === "application/pdf" || /\.pdf$/i.test(media.file_name || ""));

  const documentMeta = (media, pages = null) =>
    [
      pages ? `${pages} ${pages === 1 ? "página" : "páginas"}` : "",
      documentExtension(media.file_name),
      formatBytes(media.file_size),
    ]
      .filter(Boolean)
      .join(" · ");

  // WhatsApp-style document bubble; PDFs get a first-page preview (filled in by attachPdfPreviews).
  const renderDocument = (media) => {
    const isPdf = isPdfMedia(media);
    const cached = isPdf ? pdfPreviewResults.get(media.url) : null;
    const preview = isPdf
      ? `<span class="doc-preview${cached ? " is-ready" : ""}" data-pdf-preview="${escapeHtml(media.url)}">${
          cached ? `<img src="${escapeHtml(cached.imageUrl)}" alt="">` : ""
        }</span>`
      : "";
    return `
      <div class="media">
        <a class="doc-card" href="${escapeHtml(media.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(
          media.file_name
        )}">
          ${preview}
          <span class="doc-info">
            <span class="doc-icon">${escapeHtml(documentExtension(media.file_name))}</span>
            <span class="doc-text">
              <span class="doc-name">${escapeHtml(media.file_name)}</span>
              <span class="doc-meta" data-doc-meta="${escapeHtml(media.url)}" data-doc-name="${escapeHtml(
                media.file_name
              )}" data-doc-size="${escapeHtml(String(media.file_size ?? ""))}">${escapeHtml(
                documentMeta(media, cached ? cached.pages : null)
              )}</span>
            </span>
          </span>
        </a>
      </div>
    `;
  };

  // PDF thumbnails with PDF.js (vendored, loaded on first use). Rendered when visible, two at a time.
  const PDF_THUMB_WIDTH = 320;
  const pdfPreviewResults = new Map(); // url -> { imageUrl, pages }
  const pdfPreviewJobs = new Map(); // url -> Promise<{ imageUrl, pages } | null>
  const pdfQueue = [];
  let pdfActive = 0;
  let pdfjsPromise = null;

  const loadPdfJs = () => {
    if (!pdfjsPromise) {
      const base = new URL("vendor/pdfjs/", STATIC_BASE);
      pdfjsPromise = import(new URL("pdf.min.mjs", base).href).then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.min.mjs", base).href;
        return { pdfjs, fontsUrl: new URL("standard_fonts/", base).href };
      });
    }
    return pdfjsPromise;
  };

  const renderPdfThumbnail = async (url) => {
    const { pdfjs, fontsUrl } = await loadPdfJs();
    const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const pdf = await pdfjs.getDocument({ data, standardFontDataUrl: fontsUrl, isEvalSupported: false }).promise;
    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: (PDF_THUMB_WIDTH * 2) / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.min(Math.ceil(viewport.height), Math.ceil(viewport.width * 1.5));
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
      return blob ? { imageUrl: URL.createObjectURL(blob), pages: pdf.numPages } : null;
    } finally {
      pdf.destroy();
    }
  };

  const pumpPdfQueue = () => {
    while (pdfActive < 2 && pdfQueue.length) {
      const { url, resolve } = pdfQueue.shift();
      pdfActive += 1;
      renderPdfThumbnail(url)
        .catch(() => null)
        .then((result) => {
          if (result) {
            pdfPreviewResults.set(url, result);
          }
          resolve(result);
        })
        .finally(() => {
          pdfActive -= 1;
          pumpPdfQueue();
        });
    }
  };

  const pdfPreview = (url) => {
    if (!pdfPreviewJobs.has(url)) {
      pdfPreviewJobs.set(
        url,
        new Promise((resolve) => {
          pdfQueue.push({ url, resolve });
          pumpPdfQueue();
        })
      );
    }
    return pdfPreviewJobs.get(url);
  };

  const fillPdfPreview = async (node) => {
    const url = node.dataset.pdfPreview;
    const result = await pdfPreview(url);
    if (!node.isConnected) {
      return;
    }
    if (!result) {
      node.classList.add("is-failed");
      return;
    }
    node.innerHTML = `<img src="${escapeHtml(result.imageUrl)}" alt="">`;
    node.classList.add("is-ready");
    const root = node.closest(".doc-card, .media-row");
    const meta = root ? root.querySelector("[data-doc-meta]") : null;
    if (meta && meta.dataset.docMeta === url) {
      const size = meta.dataset.docSize === "" ? Number.NaN : Number(meta.dataset.docSize);
      meta.textContent = documentMeta({ file_name: meta.dataset.docName || "", file_size: size }, result.pages);
    }
  };

  const pdfObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                pdfObserver.unobserve(entry.target);
                fillPdfPreview(entry.target);
              }
            });
          },
          { rootMargin: "300px" }
        )
      : null;

  const attachPdfPreviews = (root) => {
    root.querySelectorAll("[data-pdf-preview]:not(.is-ready):not(.is-failed)").forEach((node) => {
      if (pdfObserver) {
        pdfObserver.observe(node);
      } else {
        fillPdfPreview(node);
      }
    });
  };

  // Video posters and voice-note durations come from ONE reused, detached media element, one file at a time.
  // Browsers cap live media players (Chrome: ~75), so tiles never hold a <video> of their own.
  const mediaProbeJobs = new Map();
  const mediaProbeQueue = [];
  let mediaProbeElement = null;
  let mediaProbeBusy = false;

  const waitForMediaEvent = (element, eventName, timeoutMs = 10000) =>
    new Promise((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(timer);
        element.removeEventListener(eventName, onDone);
        element.removeEventListener("error", onError);
      };
      const onDone = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("media error"));
      };
      const timer = window.setTimeout(onError, timeoutMs);
      element.addEventListener(eventName, onDone);
      element.addEventListener("error", onError);
    });

  const captureVideoPoster = (video) =>
    new Promise((resolve) => {
      if (!video.videoWidth || !video.videoHeight) {
        resolve(null);
        return;
      }
      const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      try {
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), "image/jpeg", 0.8);
      } catch {
        resolve(null);
      }
    });

  const runMediaProbe = async ({ url, kind }) => {
    if (!mediaProbeElement) {
      mediaProbeElement = document.createElement("video");
      mediaProbeElement.muted = true;
      mediaProbeElement.playsInline = true;
    }
    const element = mediaProbeElement;
    element.preload = kind === "video" ? "auto" : "metadata";
    const loaded = waitForMediaEvent(element, "loadedmetadata");
    element.src = url;
    try {
      await loaded;
      const duration = Number.isFinite(element.duration) ? element.duration : null;
      if (kind !== "video") {
        return { duration };
      }
      const seeked = waitForMediaEvent(element, "seeked");
      element.currentTime = duration ? Math.min(0.1, duration / 2) : 0;
      await seeked;
      return { duration, posterUrl: await captureVideoPoster(element) };
    } catch {
      return null;
    } finally {
      element.removeAttribute("src");
      element.load();
    }
  };

  const pumpMediaProbes = async () => {
    if (mediaProbeBusy) {
      return;
    }
    mediaProbeBusy = true;
    while (mediaProbeQueue.length) {
      const job = mediaProbeQueue.shift();
      job.resolve(await runMediaProbe(job));
    }
    mediaProbeBusy = false;
  };

  const probeMedia = (url, kind) => {
    const key = `${kind}:${url}`;
    if (!mediaProbeJobs.has(key)) {
      mediaProbeJobs.set(
        key,
        new Promise((resolve) => {
          mediaProbeQueue.push({ url, kind, resolve });
          pumpMediaProbes();
        })
      );
    }
    return mediaProbeJobs.get(key);
  };

  const fillMediaProbe = async (node) => {
    if (node.dataset.videoPoster) {
      const result = await probeMedia(node.dataset.videoPoster, "video");
      if (!node.isConnected) {
        return;
      }
      if (result?.posterUrl) {
        node.innerHTML = `<img src="${escapeHtml(result.posterUrl)}" alt="">`;
        node.classList.add("is-ready");
      } else {
        node.classList.add("is-failed");
      }
      return;
    }
    const result = await probeMedia(node.dataset.audioProbe, "audio");
    if (node.isConnected && result?.duration) {
      node.dataset.duration = String(result.duration);
      node.classList.add("is-ready");
      updateVoiceNote(node);
    } else {
      node.classList.add("is-failed");
    }
  };

  const mediaProbeObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                mediaProbeObserver.unobserve(entry.target);
                fillMediaProbe(entry.target);
              }
            });
          },
          { rootMargin: "300px" }
        )
      : null;

  const attachMediaProbes = (root) => {
    root
      .querySelectorAll(
        "[data-video-poster]:not(.is-ready):not(.is-failed), [data-audio-probe]:not(.is-ready):not(.is-failed)"
      )
      .forEach((node) => {
        if (mediaProbeObserver) {
          mediaProbeObserver.observe(node);
        } else {
          fillMediaProbe(node);
        }
      });
  };

  const isVisualMedia = (media) => Boolean(media && media.available && (media.kind === "image" || media.kind === "video"));

  // Photo/video thumbnail inside a bubble; clicking opens the full-screen viewer.
  const renderVisualTile = (messageId, media, overlay = "") => {
    const preview =
      media.kind === "video"
        ? `<span class="media-visual-img video-poster" data-video-poster="${escapeHtml(media.url)}"></span>
           <span class="media-play" aria-hidden="true"></span>`
        : `<img class="media-visual-img" src="${escapeHtml(media.url)}" alt="${escapeHtml(media.file_name || "")}" loading="lazy">`;
    const label = media.kind === "video" ? "Abrir vídeo" : "Abrir foto";
    return `<button type="button" class="media-visual is-${media.kind}" data-viewer-id="${escapeHtml(
      String(messageId)
    )}" aria-label="${label}">${preview}${overlay}</button>`;
  };

  // Four or more photos/videos sent in a row become one album bubble (2×2 grid, "+N" on the last tile).
  const renderAlbum = (messages) => {
    const shown = messages.slice(0, 4);
    const extra = messages.length - shown.length;
    const tiles = shown
      .map((message, index) =>
        renderVisualTile(
          message.message_id,
          message.media,
          index === shown.length - 1 && extra > 0 ? `<span class="album-more">+${extra}</span>` : ""
        )
      )
      .join("");
    const anchors = messages
      .slice(1)
      .map((message) => `<span class="album-anchor" data-message-id="${escapeHtml(String(message.message_id))}"></span>`)
      .join("");
    return `<div class="media album">${tiles}${anchors}</div>`;
  };

  const renderMedia = (media, mediaHd, messageId) => {
    if (!media) {
      return "";
    }
    if (!media.available) {
      return `<div class="media"><a href="${escapeHtml(media.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        media.file_name
      )} (indisponível)</a></div>`;
    }
    if (media.kind === "image" || media.kind === "video") {
      return `<div class="media media-single">${renderVisualTile(messageId, media)}</div>`;
    }
    if (media.kind === "audio") {
      return renderVoiceNote(media);
    }
    return renderDocument(media);
  };

  const renderVCard = (vcard) => {
    if (!vcard) {
      return "";
    }
    const name = escapeHtml(vcard.name || "Contato");
    const title = vcard.title ? `<div class="vcard-subtitle">${escapeHtml(vcard.title)}</div>` : "";
    const organization = vcard.organization ? `<div class="vcard-subtitle">${escapeHtml(vcard.organization)}</div>` : "";
    const numbers = (vcard.numbers || [])
      .map((value) => {
        const normalizedHref = String(value).replace(/[^\d+]/g, "");
        return `<a class="vcard-number" href="tel:${escapeHtml(normalizedHref)}">${escapeHtml(value)}</a>`;
      })
      .join("");
    const emails = (vcard.emails || [])
      .map((value) => `<a class="vcard-email" href="mailto:${escapeHtml(value)}">${escapeHtml(value)}</a>`)
      .join("");
    return `
      <div class="vcard-message">
        <div class="vcard-label">Cartão de contato</div>
        <div class="vcard-name">${name}</div>
        ${title}
        ${organization}
        ${numbers}
        ${emails}
      </div>
    `;
  };

  const renderCallEvent = (callEvent) => {
    if (!callEvent) {
      return "";
    }
    const label = escapeHtml(callEvent.label || "Chamada de voz");
    return `<div class="message-placeholder is-call">${label}</div>`;
  };

  const renderPollEvent = (pollEvent) => {
    if (!pollEvent) {
      return "";
    }
    const title = escapeHtml(pollEvent.title || "Enquete");
    return `<div class="message-placeholder is-poll">Enquete: ${title}</div>`;
  };

  const renderReplyPreview = (replyTo) => {
    if (!replyTo) {
      return "";
    }
    const senderName = escapeHtml(replyTo.sender_name || "Desconhecido");
    const senderJid = String(replyTo.sender_jid || "").trim();
    const senderNameMarkup =
      senderJid && !replyTo.is_from_me
        ? `<button type="button" class="reply-sender sender-link" data-sender-jid="${escapeHtml(senderJid)}">${senderName}</button>`
        : `<div class="reply-sender">${senderName}</div>`;
    const rawReplyText = String(replyTo.text || "").trim();
    const replyText = rawReplyText
      ? formatMessageText(replyTo.text, replyTo.mentions || [])
      : '<span class="reply-text-muted">Mensagem</span>';
    const sourceUrl = String(replyTo.source_url || "").trim();
    const hasDistinctSourceUrl = sourceUrl && (!rawReplyText || !rawReplyText.includes(sourceUrl));
    const sourceUrlMarkup = sourceUrl
      ? hasDistinctSourceUrl
        ? `<a class="reply-link" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            sourceUrl
          )}</a>`
        : ""
      : "";
    const sideClass = replyTo.is_from_me ? "is-from-me" : "";
    return `
      <div class="reply-preview ${sideClass}">
        ${senderNameMarkup}
        <div class="reply-text">${replyText}</div>
        ${sourceUrlMarkup}
      </div>
    `;
  };

  const isEncryptionNotice = (text) => /criptografia de ponta a ponta|end-to-end encrypted/i.test(text || "");

  const renderSystemMessage = (message) => `
    <div class="message-row system" data-message-id="${escapeHtml(String(message.message_id))}">
      <div class="system-notice${isEncryptionNotice(message.text) ? " is-encryption" : ""}">${escapeHtml(message.text)}</div>
    </div>
  `;

  const placeholderForMessage = (message) => {
    if (message.text || message.media || message.vcard || message.call_event || message.poll_event) {
      return "";
    }
    if (message.message_type === 59) {
      const label = message.is_from_me ? "Você apagou esta mensagem" : "Esta mensagem foi apagada";
      return `<div class="message-placeholder is-deleted"><span class="deleted-icon" aria-hidden="true"></span>${label}</div>`;
    }
    if (message.message_type === 14) {
      return '<div class="message-placeholder is-call">Chamada de voz</div>';
    }
    if (message.message_type === 46) {
      return '<div class="message-placeholder is-poll">Enquete</div>';
    }
    return '<div class="message-placeholder">Mensagem não suportada.</div>';
  };

  const ALBUM_MIN_SIZE = 4;
  const ALBUM_MAX_GAP_MS = 3 * 60 * 1000;

  const canJoinAlbum = (message) =>
    isVisualMedia(message.media) && !message.text && !message.reply_to && message.message_type !== 10;

  // Group runs of consecutive photos/videos from the same sender (same day, minutes apart) into albums.
  const groupAlbums = (rows) => {
    const albums = new Map(); // first message id -> messages
    const albumMembers = new Set(); // ids rendered inside another bubble
    let run = [];
    const flush = () => {
      if (run.length >= ALBUM_MIN_SIZE) {
        albums.set(run[0].message_id, run);
        run.slice(1).forEach((message) => albumMembers.add(message.message_id));
      }
      run = [];
    };
    rows.forEach((message) => {
      const previous = run[run.length - 1];
      const sameAuthor =
        previous &&
        previous.is_from_me === message.is_from_me &&
        (previous.sender_key || previous.sender_name) === (message.sender_key || message.sender_name);
      const close =
        previous &&
        dayKey(previous.message_date) === dayKey(message.message_date) &&
        new Date(message.message_date) - new Date(previous.message_date) <= ALBUM_MAX_GAP_MS;
      if (!canJoinAlbum(message) || !sameAuthor || !close) {
        flush();
      }
      if (canJoinAlbum(message)) {
        run.push(message);
      }
    });
    flush();
    return { albums, albumMembers };
  };

  // Every photo/video loaded in the open chat, oldest first, for browsing in the viewer.
  const chatVisualItems = () =>
    [...state.messages]
      .reverse()
      .filter((message) => isVisualMedia(message.media))
      .map((message) => ({
        message_id: message.message_id,
        message_date: message.message_date,
        is_from_me: message.is_from_me,
        text: message.text,
        media:
          message.media.kind === "image" && message.media_hd && message.media_hd.available ? message.media_hd : message.media,
      }));

  // Floating "↓" button, shown when the newest messages are out of view.
  const syncScrollBottomButton = () => {
    if (!scrollBottomButton) {
      return;
    }
    const distance = messagesNode.scrollHeight - messagesNode.scrollTop - messagesNode.clientHeight;
    scrollBottomButton.classList.toggle("hidden", !state.selectedChatId || distance < 400);
  };

  const LONG_TEXT_CHARS = 900;
  const LONG_TEXT_LINES = 16;

  const isLongText = (text) =>
    Boolean(text) && (text.length > LONG_TEXT_CHARS || text.split("\n").length > LONG_TEXT_LINES);

  const isStickerMessage = (message) =>
    message.message_type === 15 && Boolean(message.media && message.media.available && message.media.kind === "image");

  const groupKeyOf = (message) =>
    message.is_from_me ? "me" : `in:${message.sender_key || message.sender_jid || message.sender_name || ""}`;

  // HTML for a contiguous, chronological slice of the conversation that starts at the top of what
  // is rendered (day separators, bubble tails and albums are computed within the slice).
  const renderMessagesHtml = (rows) => {
    const chat = selectedChat();
    const { albums, albumMembers } = groupAlbums(rows);
    let previousDay = null;
    let previousSenderKey = null;
    return rows
      .map((message) => {
        if (albumMembers.has(message.message_id)) {
          return ""; // Rendered inside the album bubble of the first photo.
        }
        const album = albums.get(message.message_id) || null;
        const currentDay = dayKey(message.message_date);
        const separator = currentDay && currentDay !== previousDay ? renderDaySeparator(message.message_date) : "";
        if (currentDay) {
          previousDay = currentDay;
        }
        if (message.message_type === 10 && message.text && !message.media) {
          previousSenderKey = null;
          return separator + renderSystemMessage(message);
        }
        // Consecutive messages from the same sender form one group, like in WhatsApp:
        // only the first bubble gets the tail, sender name and avatar.
        const groupKey = groupKeyOf(message);
        const isFirstInGroup = Boolean(separator) || groupKey !== previousSenderKey;
        previousSenderKey = groupKey;
        const directionClass = message.is_from_me ? "outgoing" : "incoming";
        const sender = message.sender_name || (chat ? chat.chat_name : "Desconhecido");
        const senderKey = String(message.sender_key || sender || "");
        const senderJid = String(message.sender_jid || "");
        const canOpenDirect =
          Boolean(chat && chat.is_group && !message.is_from_me && senderJid && !senderJid.toLowerCase().endsWith("@g.us"));
        const senderStyle =
          chat && chat.is_group && !message.is_from_me && senderKey
            ? ` style="color:${escapeHtml(senderColorFromKey(senderKey))}"`
            : "";
        const senderMarkup = canOpenDirect
          ? `<button type="button" class="sender sender-link"${senderStyle} data-sender-jid="${escapeHtml(senderJid)}">${escapeHtml(
              sender
            )}</button>`
          : `<div class="sender"${senderStyle}>${escapeHtml(sender)}</div>`;
        const isGroupIncoming = Boolean(chat && chat.is_group && !message.is_from_me);
        const showSenderAvatar = isGroupIncoming && isFirstInGroup;
        const senderAvatarMarkupHtml = !isGroupIncoming
          ? ""
          : !showSenderAvatar
          ? '<span class="message-sender-avatar is-spacer" aria-hidden="true"></span>'
          : canOpenDirect
            ? `<button type="button" class="message-sender-avatar is-clickable" data-sender-jid="${escapeHtml(
                senderJid
              )}" aria-label="${escapeHtml(`Abrir conversa com ${sender}`)}">${senderAvatarMarkup(message, sender)}</button>`
            : `<span class="message-sender-avatar">${senderAvatarMarkup(message, sender)}</span>`;
        const isLong = isLongText(message.text);
        const expanded = state.expandedMessages.has(message.message_id);
        const text = message.text
          ? `<div class="message-text${isLong && !expanded ? " is-collapsed" : ""}">${formatMessageText(
              message.text,
              message.mentions || []
            )}</div>${
              isLong && !expanded
                ? `<button type="button" class="read-more" data-read-more="${escapeHtml(String(message.message_id))}">Ler mais</button>`
                : ""
            }`
          : "";
        const reply = renderReplyPreview(message.reply_to);
        const sticker = isStickerMessage(message);
        const media = album
          ? renderAlbum(album)
          : sticker
            ? `<div class="media sticker"><img src="${escapeHtml(message.media.url)}" alt="Figurinha" loading="lazy"></div>`
            : renderMedia(message.media, message.media_hd, message.message_id);
        const isVisual = !sticker && (Boolean(album) || isVisualMedia(message.media));
        const vcard = renderVCard(message.vcard);
        const callEvent = renderCallEvent(message.call_event);
        const pollEvent = renderPollEvent(message.poll_event);
        const placeholder = placeholderForMessage(message);
        const textIsLast = Boolean((text || placeholder) && !vcard && !callEvent && !pollEvent && !(isLong && !expanded));
        const rowClasses = [
          "message-row",
          directionClass,
          isGroupIncoming ? "has-avatar" : "",
          isFirstInGroup ? "is-first" : "",
        ].join(" ");
        const metaOverlay = isVisual && !text && !vcard && !callEvent && !pollEvent && !placeholder;
        const bubbleClasses = [
          "message",
          directionClass,
          isFirstInGroup ? "has-tail" : "",
          textIsLast ? "meta-inline" : "",
          isVisual ? "is-visual" : "",
          metaOverlay ? "meta-overlay" : "",
          sticker ? "is-sticker" : "",
        ].join(" ");
        const lastMessage = album ? album[album.length - 1] : message;

        return `${separator}
          <div class="${rowClasses}" data-message-id="${escapeHtml(String(message.message_id))}">
            ${senderAvatarMarkupHtml}
            <article class="${bubbleClasses}">
              ${isGroupIncoming && isFirstInGroup ? senderMarkup : ""}
              ${reply}
              ${media}
              ${text}
              ${vcard}
              ${callEvent}
              ${pollEvent}
              ${placeholder}
              <div class="message-meta">${escapeHtml(formatDate(lastMessage.message_date))}</div>
            </article>
          </div>
        `;
      })
      .join("");
  };

  // Keep a playing voice note going across re-renders.
  const withAudioResumed = (render) => {
    const playingAudio = [...messagesNode.querySelectorAll(".voice-note audio")].find((audio) => !audio.paused);
    const resume = playingAudio
      ? { src: playingAudio.dataset.src, time: playingAudio.currentTime, rate: playingAudio.playbackRate }
      : null;
    render();
    if (!resume) {
      return;
    }
    const audio = [...messagesNode.querySelectorAll(".voice-note audio")].find(
      (node) => node.dataset.src === resume.src && node.paused
    );
    if (audio && audio !== playingAudio) {
      playingAudio.pause();
      releaseAudio(playingAudio);
      ensureAudioSource(audio);
      audio.currentTime = resume.time;
      audio.playbackRate = resume.rate;
      audio.play().catch(() => {});
    }
  };

  const afterMessagesRendered = () => {
    attachPdfPreviews(messagesNode);
    attachMediaProbes(messagesNode);
    applyChatSearchHighlights();
    window.requestAnimationFrame(syncScrollBottomButton);
  };

  const renderMessages = () => {
    const chat = selectedChat();
    chatTitleNode.textContent = chat ? chat.chat_name : "Selecione uma conversa";
    chatMediaButton?.classList.toggle("hidden", !chat);
    chatSearchButton?.classList.toggle("hidden", !chat);
    chatDateButton?.classList.toggle("hidden", !chat);
    if (chat && chatHeaderAvatarNode) {
      renderAvatarNode(chatHeaderAvatarNode, chat, chat.chat_name);
    } else if (chatHeaderAvatarNode) {
      chatHeaderAvatarNode.innerHTML = "?";
      chatHeaderAvatarNode.style.background = "";
    }

    if (!state.messages.length) {
      messagesNode.innerHTML =
        !chat && isEmptyImportLibrary()
          ? renderWelcome()
          : '<div class="empty-state">Nenhuma mensagem para exibir.</div>';
      return;
    }

    withAudioResumed(() => {
      messagesNode.innerHTML = renderMessagesHtml([...state.messages].reverse());
    });
    afterMessagesRendered();
  };

  // Insert an older page above what is rendered, re-rendering only the first group of the current
  // view (its tail, sender name, album or day separator may change), instead of the whole chat.
  const prependOlderMessages = (olderNewestFirst) => {
    const older = [...olderNewestFirst].reverse();
    const current = [...state.messages].reverse().slice(older.length);
    if (!older.length || !current.length || !messagesNode.querySelector(".message-row, .day-separator")) {
      renderMessages();
      return;
    }
    const first = current[0];
    const boundary = [];
    for (const message of current) {
      if (groupKeyOf(message) !== groupKeyOf(first) || dayKey(message.message_date) !== dayKey(first.message_date)) {
        break;
      }
      boundary.push(message);
    }
    const lastBoundary = boundary[boundary.length - 1];
    const lastNode = messagesNode.querySelector(`[data-message-id="${CSS.escape(String(lastBoundary.message_id))}"]`);
    const lastRow = lastNode ? lastNode.closest(".message-row, .message-row.system") || lastNode : null;
    if (!lastRow || lastRow.parentElement !== messagesNode) {
      renderMessages();
      return;
    }
    withAudioResumed(() => {
      while (messagesNode.firstChild && messagesNode.firstChild !== lastRow) {
        messagesNode.firstChild.remove();
      }
      lastRow.remove();
      messagesNode.insertAdjacentHTML("afterbegin", renderMessagesHtml([...older, ...boundary]));
    });
    afterMessagesRendered();
  };

  const scrollMessagesToBottom = ({ watchMedia = false } = {}) => {
    const applyBottom = () => {
      messagesNode.scrollTop = messagesNode.scrollHeight;
    };

    applyBottom();
    window.requestAnimationFrame(() => {
      applyBottom();
      window.requestAnimationFrame(applyBottom);
    });

    if (!watchMedia) {
      return;
    }

    messagesNode.querySelectorAll("img, video").forEach((mediaNode) => {
      if (mediaNode.dataset.bottomSyncBound === "1") {
        return;
      }
      mediaNode.dataset.bottomSyncBound = "1";
      const syncBottom = () => {
        window.requestAnimationFrame(applyBottom);
      };
      mediaNode.addEventListener("load", syncBottom, { once: true });
      mediaNode.addEventListener("loadeddata", syncBottom, { once: true });
      mediaNode.addEventListener("error", syncBottom, { once: true });
    });
  };

  const setInfoView = (viewName) => {
    const infoSelected = viewName === "info";
    infoViewInfo.classList.toggle("hidden", !infoSelected);
    infoViewMembers.classList.toggle("hidden", infoSelected);
    infoMain?.classList.toggle("is-members-view", !infoSelected);
    groupInfoNav.querySelectorAll(".info-nav-btn").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.infoView === viewName);
    });
  };

  const fetchChats = async ({ reset = true } = {}) => {
    if (state.loadingChats) {
      return;
    }
    state.loadingChats = true;
    if (reset) {
      state.chatOffset = 0;
      state.hasMoreChats = true;
    }

    const params = new URLSearchParams({
      tab: state.tab,
      limit: String(state.chatPageSize),
      offset: String(state.chatOffset),
    });
    if (state.query) {
      params.set("q", state.query);
    }
    const response = await apiFetch(`/api/chats?${params.toString()}`);
    if (!response.ok) {
      state.loadingChats = false;
      return;
    }
    const payload = await response.json();
    const incomingChats = payload.chats || [];
    const incomingMessageResults = payload.message_results || [];
    state.chats = reset ? incomingChats : [...state.chats, ...incomingChats];
    state.messageResults = state.query
      ? reset
        ? incomingMessageResults
        : [...state.messageResults, ...incomingMessageResults]
      : [];
    state.chatOffset = state.query ? state.messageResults.length : state.chats.length;
    state.hasMoreChats = state.query
      ? incomingMessageResults.length === state.chatPageSize
      : incomingChats.length === state.chatPageSize;
    state.counts = payload.counts || state.counts;

    if (![...state.chats, ...state.messageResults].find((chat) => chat.chat_id === state.selectedChatId)) {
      state.selectedChatId = null;
      await fetchMessages({ replaceCurrent: true, preservePosition: false });
    }

    setTabCounts();
    syncTabUI();
    renderChats();
    updateUrl();
    state.loadingChats = false;
  };

  const fetchMessages = async ({ replaceCurrent, preservePosition, limit = 100 }) => {
    const selectedChatId = state.selectedChatId;
    if (!selectedChatId) {
      state.messages = [];
      state.nextBefore = null;
      renderMessages();
      return;
    }
    if (!replaceCurrent && (!state.nextBefore || state.loadingOlder)) {
      return;
    }

    if (replaceCurrent && mediaPanelState.chatId && mediaPanelState.chatId !== selectedChatId) {
      closeMediaPanel();
    }
    if (replaceCurrent && chatSearch.chatId && chatSearch.chatId !== selectedChatId) {
      closeChatSearch();
    }
    if (replaceCurrent) {
      closeDatePopover();
    }

    const requestToken = state.messageRequestToken + 1;
    state.messageRequestToken = requestToken;

    const previousHeight = messagesNode.scrollHeight;
    const previousTop = messagesNode.scrollTop;
    if (!replaceCurrent) {
      state.loadingOlder = true;
    }

    const params = new URLSearchParams({ limit: String(limit) });
    if (!replaceCurrent && state.nextBefore) {
      params.set("before", state.nextBefore);
    }

    try {
      const response = await apiFetch(`/api/chats/${selectedChatId}/messages?${params.toString()}`);
      if (!response.ok) {
        return;
      }

      const payload = await response.json();
      if (requestToken !== state.messageRequestToken || selectedChatId !== state.selectedChatId) {
        return;
      }

      state.nextBefore = payload.next_before || null;
      if (replaceCurrent) {
        state.messages = payload.messages || [];
        state.expandedMessages.clear();
        renderMessages();
      } else {
        state.messages = [...state.messages, ...(payload.messages || [])];
        prependOlderMessages(payload.messages || []);
      }
      renderChats();
      updateUrl();

      if (replaceCurrent) {
        scrollMessagesToBottom({ watchMedia: true });
      } else if (preservePosition) {
        const newHeight = messagesNode.scrollHeight;
        messagesNode.scrollTop = newHeight - previousHeight + previousTop;
      }

      openMobileChatPanel();
    } finally {
      if (!replaceCurrent) {
        state.loadingOlder = false;
      }
    }
  };

  const openDirectChatForSender = async (senderJid) => {
    const normalizedJid = String(senderJid || "").trim();
    if (!normalizedJid) {
      return;
    }

    const response = await apiFetch(`/api/direct-chat?jid=${encodeURIComponent(normalizedJid)}`);
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    const targetChatId = Number.parseInt(String(payload.chat_id || ""), 10);
    if (Number.isNaN(targetChatId)) {
      return;
    }

    const targetTab = payload.tab || "all";
    if (targetTab !== state.tab) {
      state.tab = targetTab;
      state.selectedChatId = null;
      state.messages = [];
      state.nextBefore = null;
      await fetchChats({ reset: true });
    }

    if (payload.chat && !state.chats.find((chatItem) => chatItem.chat_id === targetChatId)) {
      state.chats = [payload.chat, ...state.chats];
      state.chatOffset = state.chats.length;
    }

    state.selectedChatId = targetChatId;
    renderChats();
    await fetchMessages({ replaceCurrent: true, preservePosition: false });
  };

  const closeInfoModal = () => {
    if (document.activeElement instanceof HTMLElement && infoModal.contains(document.activeElement)) {
      chatContactButton?.focus();
    }
    infoModal.classList.add("hidden");
    infoModal.setAttribute("aria-hidden", "true");
  };

  // Full-screen viewer for photos and videos. Opened from a bubble (single item) or from the
  // media panel (browsable list with "Mostrar na conversa").
  const viewerState = { items: [], index: 0, fromPanel: false };

  const renderViewer = () => {
    const item = viewerState.items[viewerState.index];
    if (!item) {
      return;
    }
    const media = item.media || {};
    const isVideo = media.kind === "video";
    imageViewerVideo.pause();
    imageViewerImage.classList.toggle("hidden", isVideo);
    imageViewerVideo.classList.toggle("hidden", !isVideo);
    if (isVideo) {
      imageViewerImage.src = "";
      imageViewerVideo.src = media.url;
    } else {
      imageViewerVideo.removeAttribute("src");
      imageViewerVideo.load();
      imageViewerImage.src = media.url;
      imageViewerImage.alt = media.file_name || "Imagem da mensagem";
    }
    imageViewerCaption.textContent = item.text || media.file_name || "";
    const who = item.is_from_me ? "Você" : "";
    const when = item.message_date ? formatDate(item.message_date) : "";
    imageViewerDate.textContent = [who, when].filter(Boolean).join(" · ");
    imageViewerGoto.classList.toggle("hidden", !viewerState.fromPanel || !item.message_id);
    const browsable = viewerState.items.length > 1;
    imageViewerPrev.classList.toggle("hidden", !browsable || viewerState.index === 0);
    imageViewerNext.classList.toggle("hidden", !browsable || viewerState.index === viewerState.items.length - 1);
  };

  const openMediaViewer = (items, index, { fromPanel = false } = {}) => {
    viewerState.items = items;
    viewerState.index = index;
    viewerState.fromPanel = fromPanel;
    renderViewer();
    imageViewerModal.classList.remove("hidden");
    imageViewerModal.setAttribute("aria-hidden", "false");
    imageViewerCloseButton.focus();
  };

  const stepViewer = (delta) => {
    const nextIndex = viewerState.index + delta;
    if (nextIndex < 0 || nextIndex >= viewerState.items.length) {
      return;
    }
    viewerState.index = nextIndex;
    renderViewer();
  };

  const isImageViewerOpen = () => !imageViewerModal.classList.contains("hidden");

  const closeImageViewer = () => {
    if (document.activeElement instanceof HTMLElement && imageViewerModal.contains(document.activeElement)) {
      chatContactButton?.focus({ preventScroll: true });
    }
    imageViewerModal.classList.add("hidden");
    imageViewerModal.setAttribute("aria-hidden", "true");
    imageViewerImage.src = "";
    imageViewerVideo.pause();
    imageViewerVideo.removeAttribute("src");
    imageViewerVideo.load();
  };

  // "Mostrar na conversa": load older pages until the message is rendered, then highlight it.
  // Status pill shown over the conversation while "Mostrar na conversa" loads older pages.
  const jumpStatus = document.createElement("div");
  jumpStatus.className = "jump-status hidden";
  jumpStatus.setAttribute("role", "status");
  jumpStatus.setAttribute("aria-live", "polite");
  chatPanel?.append(jumpStatus);
  let jumpToken = 0;
  let jumpLoading = false;
  let jumpStatusTimer = null;

  const showJumpStatus = (text, { spinner = true } = {}) => {
    jumpStatus.innerHTML = `${spinner ? '<span class="jump-spinner" aria-hidden="true"></span>' : ""}<span>${escapeHtml(text)}</span>`;
    jumpStatus.classList.remove("hidden");
  };

  const hideJumpStatus = () => {
    window.clearTimeout(jumpStatusTimer);
    jumpStatus.classList.add("hidden");
  };

  const showNotice = (text, duration = 5000) => {
    window.clearTimeout(jumpStatusTimer);
    showJumpStatus(text, { spinner: false });
    jumpStatusTimer = window.setTimeout(hideJumpStatus, duration);
  };

  // Keep a jumped-to message centred while photos/videos above it finish loading (they change
  // height once loaded). Ends after a few seconds or as soon as the user scrolls or clicks.
  const messageAnchor = { row: null, timer: null };

  const releaseAnchor = () => {
    messageAnchor.row = null;
    window.clearTimeout(messageAnchor.timer);
  };

  const recenterAnchor = () => {
    if (messageAnchor.row && messageAnchor.row.isConnected) {
      messageAnchor.row.scrollIntoView({ block: "center" });
    }
  };

  const anchorMessage = (row) => {
    releaseAnchor();
    messageAnchor.row = row;
    recenterAnchor();
    window.requestAnimationFrame(recenterAnchor);
    messageAnchor.timer = window.setTimeout(releaseAnchor, 4000);
  };

  // Media "load" events do not bubble, so listen in the capture phase.
  ["load", "loadedmetadata", "error"].forEach((eventName) => {
    messagesNode.addEventListener(eventName, () => messageAnchor.row && recenterAnchor(), true);
  });
  ["wheel", "touchstart", "pointerdown", "keydown"].forEach((eventName) => {
    messagesNode.addEventListener(eventName, releaseAnchor, { passive: true });
  });

  const jumpToMessage = async (messageId) => {
    const token = ++jumpToken;
    const isCurrent = () => token === jumpToken;
    const isLoaded = () => state.messages.some((message) => message.message_id === messageId);
    const chatId = state.selectedChatId;
    const loadingText = () =>
      `Carregando mensagens… (${state.messages.length.toLocaleString(UI_LOCALE)} carregadas)`;

    window.clearTimeout(jumpStatusTimer);
    // Only show the indicator when the search takes a moment, so quick jumps do not flicker.
    jumpStatusTimer = window.setTimeout(() => isCurrent() && showJumpStatus(loadingText()), 250);
    releaseAnchor();
    jumpLoading = true;
    try {
      while (!isLoaded() && state.nextBefore && chatId === state.selectedChatId && isCurrent()) {
        if (state.loadingOlder) {
          await new Promise((resolve) => window.setTimeout(resolve, 50));
          continue;
        }
        const cursorBefore = state.nextBefore;
        await fetchMessages({ replaceCurrent: false, preservePosition: true, limit: 200 });
        if (state.nextBefore === cursorBefore) {
          break; // The page failed to load; stop instead of retrying forever.
        }
        if (!jumpStatus.classList.contains("hidden")) {
          showJumpStatus(loadingText());
        }
      }
    } finally {
      if (isCurrent()) {
        jumpLoading = false;
        hideJumpStatus();
      }
    }
    if (!isCurrent() || chatId !== state.selectedChatId) {
      return;
    }

    const target = messagesNode.querySelector(`[data-message-id="${CSS.escape(String(messageId))}"]`);
    const row = target ? target.closest(".message-row") || target : null;
    if (!row) {
      showJumpStatus("Não foi possível encontrar esta mensagem na conversa.", { spinner: false });
      jumpStatusTimer = window.setTimeout(hideJumpStatus, 3000);
      return;
    }
    anchorMessage(row);
    row.classList.remove("is-highlighted");
    void row.offsetWidth; // Restart the highlight animation.
    row.classList.add("is-highlighted");
    window.setTimeout(() => row.classList.remove("is-highlighted"), 2200);
  };

  // Search inside the open chat: ↑ older / ↓ newer result, matches highlighted.
  const chatSearch = { chatId: null, query: "", ids: [], index: -1, token: 0, timer: null };

  const foldText = (value) =>
    value
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();

  const clearChatSearchHighlights = () => {
    messagesNode.querySelectorAll("mark.chat-search-mark").forEach((mark) => {
      const parent = mark.parentNode;
      mark.replaceWith(document.createTextNode(mark.textContent || ""));
      parent?.normalize();
    });
    messagesNode.querySelectorAll(".is-search-current").forEach((row) => row.classList.remove("is-search-current"));
  };

  const highlightTextNode = (node, needle) => {
    const text = node.nodeValue || "";
    let folded = "";
    const origin = []; // folded index -> original index
    for (let index = 0; index < text.length; index += 1) {
      const part = foldText(text[index]);
      folded += part;
      for (let k = 0; k < part.length; k += 1) {
        origin.push(index);
      }
    }
    const ranges = [];
    let from = folded.indexOf(needle);
    while (from >= 0 && needle) {
      ranges.push([origin[from], origin[from + needle.length - 1] + 1]);
      from = folded.indexOf(needle, from + needle.length);
    }
    if (!ranges.length) {
      return;
    }
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    ranges.forEach(([start, end]) => {
      fragment.append(text.slice(cursor, start));
      const mark = document.createElement("mark");
      mark.className = "chat-search-mark";
      mark.textContent = text.slice(start, end);
      fragment.append(mark);
      cursor = end;
    });
    fragment.append(text.slice(cursor));
    node.replaceWith(fragment);
  };

  const applyChatSearchHighlights = () => {
    clearChatSearchHighlights();
    const needle = chatSearch.chatId === state.selectedChatId ? foldText(chatSearch.query.trim()) : "";
    if (!needle) {
      return;
    }
    messagesNode.querySelectorAll(".message-text").forEach((container) => {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) {
        nodes.push(walker.currentNode);
      }
      nodes.forEach((node) => highlightTextNode(node, needle));
    });
    const currentId = chatSearch.ids[chatSearch.index];
    if (currentId !== undefined) {
      const target = messagesNode.querySelector(`[data-message-id="${CSS.escape(String(currentId))}"]`);
      target?.closest(".message-row")?.classList.add("is-search-current");
    }
  };

  const syncChatSearchUi = () => {
    const total = chatSearch.ids.length;
    if (!chatSearch.query.trim()) {
      chatSearchCount.textContent = "";
    } else if (!total) {
      chatSearchCount.textContent = "Nenhum resultado";
    } else {
      chatSearchCount.textContent = `${chatSearch.index + 1} de ${total.toLocaleString(UI_LOCALE)}`;
    }
    chatSearchOlder.disabled = !total || chatSearch.index >= total - 1;
    chatSearchNewer.disabled = !total || chatSearch.index <= 0;
  };

  const goToSearchResult = async (index) => {
    if (index < 0 || index >= chatSearch.ids.length) {
      return;
    }
    chatSearch.index = index;
    syncChatSearchUi();
    await jumpToMessage(chatSearch.ids[index]);
    applyChatSearchHighlights();
  };

  const runChatSearch = async () => {
    const token = ++chatSearch.token;
    const query = chatSearchInput.value;
    chatSearch.query = query;
    chatSearch.chatId = state.selectedChatId;
    if (query.trim().length < 2) {
      chatSearch.ids = [];
      chatSearch.index = -1;
      syncChatSearchUi();
      applyChatSearchHighlights();
      return;
    }
    const response = await apiFetch(
      `/api/chats/${state.selectedChatId}/search?${new URLSearchParams({ q: query.trim() }).toString()}`
    );
    const payload = response.ok ? await response.json() : { message_ids: [] };
    if (token !== chatSearch.token) {
      return;
    }
    chatSearch.ids = payload.message_ids || [];
    chatSearch.index = chatSearch.ids.length ? 0 : -1;
    syncChatSearchUi();
    if (chatSearch.ids.length) {
      await goToSearchResult(0);
    } else {
      applyChatSearchHighlights();
    }
  };

  const openChatSearch = () => {
    if (!state.selectedChatId) {
      return;
    }
    closeDatePopover();
    chatSearch.chatId = state.selectedChatId;
    chatSearchBar.classList.remove("hidden");
    chatPanel?.classList.add("has-search-bar");
    chatSearchInput.focus();
    chatSearchInput.select();
    syncChatSearchUi();
  };

  const closeChatSearch = () => {
    window.clearTimeout(chatSearch.timer);
    chatSearch.token += 1;
    Object.assign(chatSearch, { chatId: null, query: "", ids: [], index: -1 });
    chatSearchInput.value = "";
    chatSearchBar.classList.add("hidden");
    chatPanel?.classList.remove("has-search-bar");
    clearChatSearchHighlights();
  };

  const isChatSearchOpen = () => !chatSearchBar.classList.contains("hidden");

  // Go to date: first message on (or after) the chosen day, in the browser's timezone.
  const toDateInputValue = (value) => {
    const date = new Date(value);
    const pad = (number) => String(number).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };

  const openDatePopover = async () => {
    if (!state.selectedChatId) {
      return;
    }
    chatDatePopover.classList.remove("hidden");
    const response = await apiFetch(`/api/chats/${state.selectedChatId}/dates`);
    if (response.ok) {
      const payload = await response.json();
      chatDateInput.min = payload.first_date ? toDateInputValue(payload.first_date) : "";
      chatDateInput.max = payload.last_date ? toDateInputValue(payload.last_date) : "";
      if (!chatDateInput.value || chatDateInput.value < chatDateInput.min || chatDateInput.value > chatDateInput.max) {
        chatDateInput.value = chatDateInput.max;
      }
    }
    chatDateInput.focus();
  };

  const closeDatePopover = () => chatDatePopover.classList.add("hidden");

  const isDatePopoverOpen = () => !chatDatePopover.classList.contains("hidden");

  const goToDate = async (dateValue) => {
    const [year, month, day] = dateValue.split("-").map(Number);
    if (!year || !month || !day) {
      return;
    }
    const startOfDay = new Date(year, month - 1, day);
    const response = await apiFetch(
      `/api/chats/${state.selectedChatId}/locate?${new URLSearchParams({ at: startOfDay.toISOString() }).toString()}`
    );
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    closeDatePopover();
    await jumpToMessage(payload.message_id);
    const found = state.messages.find((message) => message.message_id === payload.message_id);
    if (found && dayKey(found.message_date) !== dayKey(startOfDay)) {
      const shown = new Date(found.message_date).toLocaleDateString(UI_LOCALE);
      showNotice(
        payload.on_or_after
          ? `Nenhuma mensagem em ${startOfDay.toLocaleDateString(UI_LOCALE)}. Mostrando o próximo dia com mensagens (${shown}).`
          : `Não há mensagens a partir de ${startOfDay.toLocaleDateString(UI_LOCALE)}. Mostrando a última mensagem (${shown}).`
      );
    }
  };

  // Media panel ("Mídia, links e docs").
  const MEDIA_PAGE_SIZE = 60;
  const mediaPanelState = { chatId: null, kind: "media", items: [], hasMore: false, loading: false, token: 0 };
  const isWideLayout = () => window.matchMedia("(min-width: 1200px)").matches;

  const formatMonth = (value) => {
    const label = new Date(value).toLocaleDateString(UI_LOCALE, { month: "long", year: "numeric" });
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  const fileExtension = (name) => {
    const match = /\.([a-z0-9]{1,5})$/i.exec(name || "");
    return match ? match[1].toUpperCase() : "ARQ";
  };

  const gotoButton = (item) =>
    `<button type="button" class="media-goto" data-goto-message="${escapeHtml(String(item.message_id))}">Mostrar na conversa</button>`;

  const renderMediaGrid = () => {
    let lastMonth = "";
    let html = "";
    let tiles = "";
    const flush = () => {
      if (tiles) {
        html += `<div class="media-grid">${tiles}</div>`;
        tiles = "";
      }
    };
    mediaPanelState.items.forEach((item, index) => {
      const month = item.message_date ? formatMonth(item.message_date) : "";
      if (month !== lastMonth) {
        flush();
        html += `<h3 class="media-month">${escapeHtml(month)}</h3>`;
        lastMonth = month;
      }
      const media = item.media || {};
      const preview = !media.available
        ? `<span class="media-tile-missing">${escapeHtml(media.file_name || "Indisponível")}</span>`
        : media.kind === "video"
          ? `<span class="video-poster" data-video-poster="${escapeHtml(media.url)}"></span><span class="media-tile-play" aria-hidden="true">▶</span>`
          : `<img src="${escapeHtml(media.url)}" alt="${escapeHtml(media.file_name || "")}" loading="lazy">`;
      tiles += `<button type="button" class="media-tile" data-media-index="${index}" ${media.available ? "" : "disabled"}>${preview}</button>`;
    });
    flush();
    return html;
  };

  const renderMediaList = () =>
    mediaPanelState.items
      .map((item) => {
        const date = item.message_date ? formatDate(item.message_date) : "";
        if (mediaPanelState.kind === "links") {
          return `
            <div class="media-row">
              <span class="media-row-icon is-link" aria-hidden="true">🔗</span>
              <div class="media-row-main">
                <a class="media-row-title" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.url)}</a>
                <span class="media-row-meta">${escapeHtml(date)}</span>
              </div>
              ${gotoButton(item)}
            </div>
          `;
        }
        const media = item.media || {};
        const title = media.available
          ? `<a class="media-row-title" href="${escapeHtml(media.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(media.file_name)}</a>`
          : `<span class="media-row-title">${escapeHtml(media.file_name || "Arquivo")} (indisponível)</span>`;
        const cached = isPdfMedia(media) ? pdfPreviewResults.get(media.url) : null;
        const icon = isPdfMedia(media)
          ? `<span class="media-row-icon doc-thumb${cached ? " is-ready" : ""}" data-pdf-preview="${escapeHtml(media.url)}" aria-hidden="true">${
              cached ? `<img src="${escapeHtml(cached.imageUrl)}" alt="">` : "PDF"
            }</span>`
          : `<span class="media-row-icon" aria-hidden="true">${escapeHtml(fileExtension(media.file_name))}</span>`;
        return `
          <div class="media-row">
            ${icon}
            <div class="media-row-main">
              ${title}
              <span class="media-row-meta">${escapeHtml(
                [documentMeta(media, cached ? cached.pages : null), date].filter(Boolean).join(" · ")
              )}</span>
            </div>
            ${gotoButton(item)}
          </div>
        `;
      })
      .join("");

  const EMPTY_MEDIA_TEXT = { media: "Nenhuma foto ou vídeo", docs: "Nenhum documento", links: "Nenhum link" };

  const renderMediaPanel = () => {
    mediaPanelTabs.querySelectorAll(".media-panel-tab").forEach((tab) => {
      const isActive = tab.dataset.mediaKind === mediaPanelState.kind;
      tab.classList.toggle("is-active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    if (!mediaPanelState.items.length) {
      mediaPanelBody.innerHTML = `<div class="empty-state">${
        mediaPanelState.loading ? "Carregando…" : EMPTY_MEDIA_TEXT[mediaPanelState.kind]
      }</div>`;
      return;
    }
    mediaPanelBody.innerHTML = mediaPanelState.kind === "media" ? renderMediaGrid() : `<div class="media-list">${renderMediaList()}</div>`;
    attachPdfPreviews(mediaPanelBody);
    attachMediaProbes(mediaPanelBody);
  };

  const loadMediaPage = async ({ reset }) => {
    const chatId = mediaPanelState.chatId;
    if (!chatId || (!reset && (!mediaPanelState.hasMore || mediaPanelState.loading))) {
      return;
    }
    const token = ++mediaPanelState.token;
    if (reset) {
      mediaPanelState.items = [];
      mediaPanelState.hasMore = false;
    }
    mediaPanelState.loading = true;
    renderMediaPanel();
    const params = new URLSearchParams({
      kind: mediaPanelState.kind,
      limit: String(MEDIA_PAGE_SIZE),
      offset: String(mediaPanelState.items.length),
    });
    try {
      const response = await apiFetch(`/api/chats/${chatId}/media?${params.toString()}`);
      const payload = response.ok ? await response.json() : { items: [], has_more: false };
      if (token !== mediaPanelState.token) {
        return;
      }
      mediaPanelState.items = [...mediaPanelState.items, ...(payload.items || [])];
      mediaPanelState.hasMore = Boolean(payload.has_more);
    } finally {
      if (token === mediaPanelState.token) {
        mediaPanelState.loading = false;
        renderMediaPanel();
      }
    }
  };

  const openMediaPanel = async (kind = "media") => {
    if (!state.selectedChatId) {
      return;
    }
    const isSameChat = mediaPanelState.chatId === state.selectedChatId;
    const isSameKind = mediaPanelState.kind === kind;
    mediaPanelState.chatId = state.selectedChatId;
    mediaPanelState.kind = kind;
    mediaPanel.classList.remove("hidden");
    chatPanel?.classList.add("has-media-panel");
    if (!isSameChat || !isSameKind || !mediaPanelState.items.length) {
      await loadMediaPage({ reset: true });
    } else {
      renderMediaPanel();
    }
  };

  const closeMediaPanel = () => {
    mediaPanelState.chatId = null;
    mediaPanelState.items = [];
    mediaPanelState.token += 1;
    mediaPanel.classList.add("hidden");
    chatPanel?.classList.remove("has-media-panel");
    mediaPanelBody.innerHTML = "";
  };

  const isMediaPanelOpen = () => !mediaPanel.classList.contains("hidden");

  const goToMessageFromMedia = async (messageId) => {
    closeImageViewer();
    if (!isWideLayout()) {
      closeMediaPanel();
    }
    await jumpToMessage(messageId);
  };

  const renderInfoModal = (info) => {
    infoTitle.textContent = info.chat_name || "Conversa";
    infoTagline.textContent = info.is_group ? "Conversa em grupo" : "Conversa individual";
    const numberText = info.is_group ? "" : info.contact_number || "";
    infoNumber.textContent = numberText;
    infoNumber.classList.toggle("hidden", !numberText);
    infoType.textContent = info.is_group ? "Grupo" : "Individual";
    infoUnread.textContent = String(info.unread_count || 0);
    infoArchived.textContent = info.is_archived ? "Sim" : "Não";
    infoMuted.textContent = info.muted_until ? formatDate(info.muted_until) : "Não silenciada";
    const infoModalContent = infoModal.querySelector(".info-modal-content");
    infoModalContent?.classList.toggle("is-direct", !info.is_group);

    const titleForAvatar = info.chat_name || info.contact_jid || "Conversa";
    renderAvatarNode(infoAvatar, info, titleForAvatar);

    if (!info.group) {
      groupInfoNav.classList.add("hidden");
      groupSection.classList.add("hidden");
      groupMembers.innerHTML = "";
      groupMemberCountSummary.textContent = "";
      setInfoView("info");
      return;
    }

    groupInfoNav.classList.remove("hidden");
    groupSection.classList.remove("hidden");
    groupCreator.textContent = info.group.creator_jid || "Desconhecido";
    groupOwner.textContent = info.group.owner_jid || "Desconhecido";
    groupMemberCount.textContent = String(info.group.member_count || 0);
    groupMemberCountSummary.textContent = `${String(info.group.member_count || 0)} membros`;
    groupMembers.innerHTML = (info.group.members || [])
      .map((member) => {
        const admin = member.is_admin ? "Admin" : "";
        const phone = memberPhoneLabel(member);
        return `
          <li class="group-member-row">
            <div class="group-member-main">
              ${memberAvatarMarkup(member, "avatar-sm")}
              <div>
                <div class="group-member-name">${escapeHtml(member.name || "Desconhecido")}</div>
                ${phone ? `<div class="member-phone">${escapeHtml(phone)}</div>` : ""}
              </div>
            </div>
            <div class="group-member-right">
              <span class="group-member-role">${escapeHtml(admin)}</span>
              <span class="group-member-chevron">›</span>
            </div>
          </li>
        `;
      })
      .join("");
    setInfoView("members");
  };

  const openInfoModal = async () => {
    if (!state.selectedChatId) {
      return;
    }
    const cacheKey = String(state.selectedChatId);
    if (!state.infoCache[cacheKey]) {
      const response = await apiFetch(`/api/chats/${state.selectedChatId}/info`);
      if (!response.ok) {
        return;
      }
      state.infoCache[cacheKey] = await response.json();
    }
    renderInfoModal(state.infoCache[cacheKey]);
    infoModal.classList.remove("hidden");
    infoModal.setAttribute("aria-hidden", "false");
    infoCloseButton.focus();
  };

  const setupResizer = () => {
    const storedWidth = Number.parseInt(window.localStorage.getItem(SIDEBAR_WIDTH_KEY) || "", 10);
    if (!Number.isNaN(storedWidth)) {
      document.documentElement.style.setProperty("--sidebar-width", `${clamp(storedWidth, 280, 640)}px`);
    }

    sidebarResizer.addEventListener("pointerdown", (event) => {
      if (window.innerWidth <= 980) {
        return;
      }
      event.preventDefault();
      document.body.classList.add("is-resizing");

      const onMove = (moveEvent) => {
        const maxWidth = Math.max(420, window.innerWidth - 320);
        const nextWidth = clamp(moveEvent.clientX, 280, Math.min(640, maxWidth));
        document.documentElement.style.setProperty("--sidebar-width", `${nextWidth}px`);
      };

      const onUp = () => {
        document.body.classList.remove("is-resizing");
        const computedWidth = Number.parseInt(
          getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width"),
          10
        );
        if (!Number.isNaN(computedWidth)) {
          window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(computedWidth));
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  };

  tabsContainer.addEventListener("click", async (event) => {
    const target = event.target.closest(".tab");
    if (!target) {
      return;
    }
    const nextTab = target.dataset.tab;
    if (!nextTab || nextTab === state.tab) {
      return;
    }
    state.tab = nextTab;
    state.selectedChatId = null;
    state.messages = [];
    state.nextBefore = null;
    closeMobileChatPanel();
    await fetchChats({ reset: true });
  });

  chatListNode.addEventListener("click", async (event) => {
    const target = event.target.closest(".chat-row");
    if (!target) {
      return;
    }
    const chatId = Number.parseInt(target.dataset.chatId || "", 10);
    if (Number.isNaN(chatId)) {
      return;
    }
    if (chatId === state.selectedChatId) {
      openMobileChatPanel();
      return;
    }
    state.selectedChatId = chatId;
    await fetchMessages({ replaceCurrent: true, preservePosition: false });
  });

  messagesNode.addEventListener("scroll", syncScrollBottomButton, { passive: true });
  scrollBottomButton?.addEventListener("click", () => {
    releaseAnchor();
    messagesNode.scrollTo({ top: messagesNode.scrollHeight, behavior: "smooth" });
  });

  messagesNode.addEventListener("scroll", async () => {
    // While a jumped-to message is anchored, loading older pages would move it away.
    if (messagesNode.scrollTop > 80 || !state.nextBefore || state.loadingOlder || messageAnchor.row || jumpLoading) {
      return;
    }
    await fetchMessages({ replaceCurrent: false, preservePosition: true });
  });

  const voiceNoteOf = (node) => (node instanceof Element ? node.closest(".voice-note") : null);

  // A voice note only becomes a media player while it is being listened to.
  const ensureAudioSource = (audio) => {
    if (!audio.getAttribute("src") && audio.dataset.src) {
      audio.preload = "auto";
      audio.src = audio.dataset.src;
    }
  };

  const releaseAudio = (audio) => {
    if (audio.getAttribute("src")) {
      audio.removeAttribute("src");
      audio.load();
    }
  };

  const voiceDuration = (note, audio) => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      return audio.duration;
    }
    const known = Number(note.dataset.duration);
    return Number.isFinite(known) && known > 0 ? known : 0;
  };

  const updateVoiceNote = (note) => {
    const audio = note.querySelector("audio");
    const duration = voiceDuration(note, audio);
    const progress = duration ? Math.min(1, audio.currentTime / duration) : 0;
    const playedBars = Math.round(progress * VOICE_BAR_COUNT);
    note.querySelectorAll(".voice-bar").forEach((bar, index) => bar.classList.toggle("is-played", index < playedBars));
    note.style.setProperty("--voice-progress", String(progress));
    note.querySelector(".voice-wave").setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    const started = audio.currentTime > 0 || !audio.paused;
    note.querySelector(".voice-time").textContent = formatAudioTime(started ? audio.currentTime : duration);
    note.classList.toggle("is-playing", !audio.paused);
    note.classList.toggle("is-started", started);
    note.querySelector(".voice-play").setAttribute("aria-label", audio.paused ? "Reproduzir áudio" : "Pausar áudio");
    const speedButton = note.querySelector(".voice-speed");
    speedButton.classList.toggle("hidden", !started);
    speedButton.textContent = `${String(audio.playbackRate).replace(".", ",")}×`;
  };

  ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "ended", "ratechange"].forEach((eventName) => {
    messagesNode.addEventListener(
      eventName,
      (event) => {
        const note = voiceNoteOf(event.target);
        if (!note) {
          return;
        }
        if (eventName === "loadedmetadata" && Number.isFinite(event.target.duration)) {
          note.dataset.duration = String(event.target.duration);
        }
        if (eventName === "play") {
          messagesNode.querySelectorAll(".voice-note audio").forEach((audio) => audio !== event.target && audio.pause());
        }
        if (eventName === "ended") {
          releaseAudio(event.target);
        }
        updateVoiceNote(note);
      },
      true
    );
  });

  const seekVoiceNote = (note, clientX) => {
    const audio = note.querySelector("audio");
    const wave = note.querySelector(".voice-wave");
    const rect = wave.getBoundingClientRect();
    if (!rect.width) {
      return;
    }
    if (!Number.isFinite(audio.duration)) {
      ensureAudioSource(audio);
      audio.addEventListener("loadedmetadata", () => seekVoiceNote(note, clientX), { once: true });
      return;
    }
    audio.currentTime = clamp((clientX - rect.left) / rect.width, 0, 1) * audio.duration;
    updateVoiceNote(note);
  };

  messagesNode.addEventListener("pointerdown", (event) => {
    const wave = event.target instanceof Element ? event.target.closest(".voice-wave") : null;
    if (!wave) {
      return;
    }
    const note = voiceNoteOf(wave);
    wave.setPointerCapture(event.pointerId);
    seekVoiceNote(note, event.clientX);
    const onMove = (moveEvent) => seekVoiceNote(note, moveEvent.clientX);
    const onUp = () => {
      wave.removeEventListener("pointermove", onMove);
      wave.removeEventListener("pointerup", onUp);
      wave.removeEventListener("pointercancel", onUp);
    };
    wave.addEventListener("pointermove", onMove);
    wave.addEventListener("pointerup", onUp);
    wave.addEventListener("pointercancel", onUp);
  });

  messagesNode.addEventListener("keydown", (event) => {
    const wave = event.target instanceof Element ? event.target.closest(".voice-wave") : null;
    if (!wave || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault();
    const audio = voiceNoteOf(wave).querySelector("audio");
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = clamp(audio.currentTime + (event.key === "ArrowLeft" ? -5 : 5), 0, audio.duration);
    }
  });

  messagesNode.addEventListener("click", (event) => {
    const readMore = event.target instanceof Element ? event.target.closest("[data-read-more]") : null;
    if (!readMore) {
      return;
    }
    const messageId = Number(readMore.dataset.readMore);
    state.expandedMessages.add(messageId);
    const bubble = readMore.closest(".message");
    bubble?.querySelector(".message-text.is-collapsed")?.classList.remove("is-collapsed");
    if (bubble && !bubble.querySelector(".vcard-message, .message-placeholder")) {
      bubble.classList.add("meta-inline");
    }
    readMore.remove();
  });

  messagesNode.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest(".voice-play, .voice-speed") : null;
    if (!button) {
      return;
    }
    const audio = voiceNoteOf(button).querySelector("audio");
    if (button.classList.contains("voice-play")) {
      if (audio.paused) {
        ensureAudioSource(audio);
        audio.play().catch(() => {});
      } else {
        audio.pause();
      }
      return;
    }
    const nextSpeed = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(audio.playbackRate) + 1) % VOICE_SPEEDS.length] || 1;
    audio.playbackRate = nextSpeed;
  });

  messagesNode.addEventListener("click", async (event) => {
    const senderLink = event.target.closest(".sender-link, .mention-link, .message-sender-avatar.is-clickable");
    if (senderLink) {
      const senderJid = senderLink.dataset.senderJid || "";
      await openDirectChatForSender(senderJid);
      return;
    }

    const target = event.target.closest(".media-visual");
    if (!target) {
      return;
    }
    const items = chatVisualItems();
    const index = items.findIndex((item) => String(item.message_id) === target.dataset.viewerId);
    if (index >= 0) {
      openMediaViewer(items, index);
    }
  });

  chatListNode.addEventListener("scroll", async () => {
    if (!state.hasMoreChats || state.loadingChats) {
      return;
    }
    const threshold = 120;
    const distanceFromBottom = chatListNode.scrollHeight - chatListNode.scrollTop - chatListNode.clientHeight;
    if (distanceFromBottom <= threshold) {
      await fetchChats({ reset: false });
    }
  });

  chatContactButton.addEventListener("click", openInfoModal);
  chatBackButton?.addEventListener("click", closeMobileChatPanel);
  groupInfoNav.addEventListener("click", (event) => {
    const target = event.target.closest(".info-nav-btn");
    if (!target) {
      return;
    }
    const viewName = target.dataset.infoView;
    if (!viewName) {
      return;
    }
    setInfoView(viewName);
  });
  infoCloseButton.addEventListener("click", closeInfoModal);
  imageViewerCloseButton.addEventListener("click", closeImageViewer);
  imageViewerPrev.addEventListener("click", () => stepViewer(-1));
  imageViewerNext.addEventListener("click", () => stepViewer(1));
  imageViewerGoto.addEventListener("click", () => {
    const item = viewerState.items[viewerState.index];
    if (item && item.message_id) {
      goToMessageFromMedia(item.message_id);
    }
  });
  chatMediaButton?.addEventListener("click", () => (isMediaPanelOpen() ? closeMediaPanel() : openMediaPanel("media")));
  mediaPanelClose.addEventListener("click", closeMediaPanel);
  chatSearchButton?.addEventListener("click", () => (isChatSearchOpen() ? closeChatSearch() : openChatSearch()));
  chatSearchClose.addEventListener("click", closeChatSearch);
  chatSearchInput.addEventListener("input", () => {
    window.clearTimeout(chatSearch.timer);
    chatSearch.timer = window.setTimeout(runChatSearch, 300);
  });
  chatSearchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      goToSearchResult(chatSearch.index + (event.shiftKey ? -1 : 1));
    }
  });
  chatSearchOlder.addEventListener("click", () => goToSearchResult(chatSearch.index + 1));
  chatSearchNewer.addEventListener("click", () => goToSearchResult(chatSearch.index - 1));
  chatDateButton?.addEventListener("click", () => (isDatePopoverOpen() ? closeDatePopover() : openDatePopover()));
  chatDateCancel.addEventListener("click", closeDatePopover);
  chatDatePopover.addEventListener("submit", (event) => {
    event.preventDefault();
    goToDate(chatDateInput.value);
  });
  infoMediaLink?.addEventListener("click", () => {
    closeInfoModal();
    openMediaPanel("media");
  });
  mediaPanelTabs.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest(".media-panel-tab") : null;
    if (tab && tab.dataset.mediaKind && tab.dataset.mediaKind !== mediaPanelState.kind) {
      openMediaPanel(tab.dataset.mediaKind);
    }
  });
  mediaPanelBody.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    const goto = event.target.closest("[data-goto-message]");
    if (goto) {
      goToMessageFromMedia(Number(goto.dataset.gotoMessage));
      return;
    }
    const tile = event.target.closest(".media-tile");
    if (tile && !tile.disabled) {
      const visualItems = mediaPanelState.items.filter((item) => item.media && item.media.available);
      const clicked = mediaPanelState.items[Number(tile.dataset.mediaIndex)];
      openMediaViewer(visualItems, Math.max(0, visualItems.indexOf(clicked)), { fromPanel: true });
    }
  });
  mediaPanelBody.addEventListener("scroll", () => {
    const distanceFromBottom = mediaPanelBody.scrollHeight - mediaPanelBody.scrollTop - mediaPanelBody.clientHeight;
    if (distanceFromBottom <= 200) {
      loadMediaPage({ reset: false });
    }
  });
  infoModal.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.dataset.closeModal === "true") {
      closeInfoModal();
    }
  });
  imageViewerModal.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.dataset.closeImageViewer === "true") {
      closeImageViewer();
    }
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (isImageViewerOpen()) {
        closeImageViewer();
      } else if (!infoModal.classList.contains("hidden")) {
        closeInfoModal();
      } else if (isDatePopoverOpen()) {
        closeDatePopover();
      } else if (isChatSearchOpen()) {
        closeChatSearch();
      } else if (isMediaPanelOpen()) {
        closeMediaPanel();
      }
      return;
    }
    if (isImageViewerOpen() && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      stepViewer(event.key === "ArrowLeft" ? -1 : 1);
    }
  });

  let searchTimer = null;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(async () => {
      state.query = searchInput.value.trim();
      await fetchChats({ reset: true });
    }, 220);
  });

  const setupImportDialog = () => {
    const importButton = document.getElementById("import-button");
    const importDialog = document.getElementById("import-dialog");
    const importForm = document.getElementById("import-form");
    if (!importButton || !importDialog || !importForm) {
      return;
    }
    const statusNode = document.getElementById("import-status");
    const submitButton = document.getElementById("import-submit");
    const cancelButton = document.getElementById("import-cancel");
    const meInput = document.getElementById("import-me");
    const ME_STORAGE_KEY = "whatsapp_viewer_import_me";
    const IMPORT_CHUNK_BYTES = 8 * 1024 * 1024;

    const setStatus = (text, isError = false) => {
      statusNode.textContent = text;
      statusNode.classList.toggle("is-error", isError);
    };

    // The owner is detected on import; the last name identified as "me" is sent as a hint only,
    // so a different chat never fails because of a stale name.
    const storedMe = () => {
      try {
        return window.localStorage.getItem(ME_STORAGE_KEY) || "";
      } catch (_error) {
        return "";
      }
    };

    importButton.addEventListener("click", () => {
      setStatus("");
      importDialog.showModal();
    });
    cancelButton.addEventListener("click", () => importDialog.close());

    const finishImport = async (payload) => {
      if (payload.me_name) {
        try {
          window.localStorage.setItem(ME_STORAGE_KEY, payload.me_name);
        } catch (_error) {
          // Ignore storage failures.
        }
      }
      setStatus(`${payload.message_count} mensagens importadas de “${payload.chat_name}”.`);
      document.querySelector(".error-banner")?.remove();
      importForm.reset();
      importDialog.close();
      state.query = "";
      searchInput.value = "";
      state.tab = payload.is_group ? "groups" : "all";
      state.selectedChatId = payload.chat_id;
      await fetchChats({ reset: true });
      await fetchMessages({ replaceCurrent: true, preservePosition: false });
      if (payload.me_detected) {
        showNotice(`Suas mensagens: ${payload.me_name} (identificado automaticamente).`);
      } else if (!payload.me_name) {
        showNotice(
          "Não deu para identificar quem é você nesta conversa. Importe de novo informando seu nome para mostrar suas mensagens à direita.",
          8000
        );
      }
    };

    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("[data-open-import]")) {
        importButton.click();
      }
    });

    importForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const formData = new FormData(importForm);
      const file = formData.get("file");
      if (!(file instanceof File) || !file.name) {
        setStatus("Escolha um arquivo .zip exportado do WhatsApp.", true);
        return;
      }
      submitButton.disabled = true;
      let uploadId = null;
      try {
        const failure = async (response) => {
          const body = await response.json().catch(() => ({}));
          return new Error(body.error || `Falha na importação (HTTP ${response.status}).`);
        };

        if (staticApi) {
          setStatus("Lendo o arquivo…");
          formData.set("me", meInput.value.trim());
          if (storedMe()) {
            formData.set("known_me", storedMe());
          }
          const response = await apiFetch("/api/import", { method: "POST", body: formData });
          if (!response.ok) {
            throw await failure(response);
          }
          await finishImport(await response.json());
          return;
        }

        // Send the zip in chunks: proxies such as Codespaces port forwarding reject large request bodies (HTTP 413).
        const startResponse = await fetch("/api/import/uploads", { method: "POST" });
        if (!startResponse.ok) {
          throw await failure(startResponse);
        }
        const start = await startResponse.json();
        uploadId = start.upload_id;
        const chunkSize = Math.min(IMPORT_CHUNK_BYTES, start.chunk_max_bytes || IMPORT_CHUNK_BYTES);
        for (let offset = 0; offset < file.size; offset += chunkSize) {
          setStatus(`Enviando… ${Math.floor((offset / file.size) * 100)}%`);
          const chunkResponse = await fetch(`/api/import/uploads/${uploadId}?offset=${offset}`, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: file.slice(offset, offset + chunkSize),
          });
          if (!chunkResponse.ok) {
            throw await failure(chunkResponse);
          }
        }

        setStatus("Importando…");
        const completeData = new FormData();
        completeData.set("filename", file.name);
        completeData.set("me", meInput.value.trim());
        if (storedMe()) {
          completeData.set("known_me", storedMe());
        }
        completeData.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone || "");
        const response = await fetch(`/api/import/uploads/${uploadId}/complete`, {
          method: "POST",
          body: completeData,
        });
        uploadId = null; // The server deletes the upload once it tries to import it.
        if (!response.ok) {
          throw await failure(response);
        }
        await finishImport(await response.json());
      } catch (error) {
        const message = error instanceof TypeError && !staticApi
          ? "Falha na importação. Verifique se o visualizador ainda está em execução."
          : error.message;
        setStatus(message, true);
        if (uploadId) {
          fetch(`/api/import/uploads/${uploadId}`, { method: "DELETE" }).catch(() => {});
        }
      } finally {
        submitButton.disabled = false;
      }
    });
  };

  setupThemeControls();
  setupImportDialog();
  setupResizer();
  setTabCounts();
  syncTabUI();
  renderChats();
  renderMessages();
  if (state.selectedChatId) {
    scrollMessagesToBottom({ watchMedia: true });
    openMobileChatPanel();
  }
  updateUrl();
})();
