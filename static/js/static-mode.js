/*
 * Static (GitHub Pages) mode: everything runs in the browser.
 *
 * Exported WhatsApp chats (.zip) are read locally with a small zip reader, parsed with a port of
 * `chat_import.py`, and kept only in memory. `window.wlvStaticApi(url, options)` answers the same
 * `/api/...` requests the Flask server handles, so `app.js` renders both modes with the same code.
 * Nothing is uploaded and nothing is stored: closing the tab discards every imported chat.
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------------------------------------
  // Zip reader (central directory + stored/deflated entries, Zip64 aware).
  // ---------------------------------------------------------------------------------------------

  const EOCD_SIGNATURE = 0x06054b50;
  const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
  const ZIP64_EOCD_SIGNATURE = 0x06064b50;
  const CENTRAL_SIGNATURE = 0x02014b50;
  const LOCAL_SIGNATURE = 0x04034b50;
  const MAX_EOCD_SEARCH = 22 + 0xffff;

  class ChatImportError extends Error {}

  const readBytes = async (blob, start, end) => new DataView(await blob.slice(start, end).arrayBuffer());

  const uint64 = (view, offset) => Number(view.getBigUint64(offset, true));

  const readZipEntries = async (blob) => {
    const tailStart = Math.max(0, blob.size - MAX_EOCD_SEARCH);
    const tail = await readBytes(blob, tailStart, blob.size);
    let eocd = -1;
    for (let index = tail.byteLength - 22; index >= 0; index -= 1) {
      if (tail.getUint32(index, true) === EOCD_SIGNATURE) {
        eocd = index;
        break;
      }
    }
    if (eocd < 0) {
      throw new ChatImportError("O arquivo enviado não é um .zip válido.");
    }

    let entryCount = tail.getUint16(eocd + 10, true);
    let directorySize = tail.getUint32(eocd + 12, true);
    let directoryOffset = tail.getUint32(eocd + 16, true);
    const locator = eocd - 20;
    if (locator >= 0 && tail.getUint32(locator, true) === ZIP64_LOCATOR_SIGNATURE) {
      const zip64Offset = uint64(tail, locator + 8);
      const zip64 = await readBytes(blob, zip64Offset, zip64Offset + 56);
      if (zip64.getUint32(0, true) === ZIP64_EOCD_SIGNATURE) {
        entryCount = uint64(zip64, 32);
        directorySize = uint64(zip64, 40);
        directoryOffset = uint64(zip64, 48);
      }
    }

    const directory = await readBytes(blob, directoryOffset, directoryOffset + directorySize);
    const decoder = new TextDecoder("utf-8");
    const entries = [];
    let cursor = 0;
    for (let index = 0; index < entryCount && cursor + 46 <= directory.byteLength; index += 1) {
      if (directory.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
        throw new ChatImportError("O arquivo .zip está corrompido.");
      }
      const flags = directory.getUint16(cursor + 8, true);
      const method = directory.getUint16(cursor + 10, true);
      let compressedSize = directory.getUint32(cursor + 20, true);
      let size = directory.getUint32(cursor + 24, true);
      const nameLength = directory.getUint16(cursor + 28, true);
      const extraLength = directory.getUint16(cursor + 30, true);
      const commentLength = directory.getUint16(cursor + 32, true);
      let localOffset = directory.getUint32(cursor + 42, true);
      const nameBytes = new Uint8Array(directory.buffer, directory.byteOffset + cursor + 46, nameLength);
      const name = decoder.decode(nameBytes).replaceAll("\\", "/");

      // Zip64 extended information replaces the 0xFFFFFFFF placeholders, in this order.
      let extra = cursor + 46 + nameLength;
      const extraEnd = extra + extraLength;
      while (extra + 4 <= extraEnd) {
        const headerId = directory.getUint16(extra, true);
        const dataSize = directory.getUint16(extra + 2, true);
        if (headerId === 0x0001) {
          let field = extra + 4;
          if (size === 0xffffffff) {
            size = uint64(directory, field);
            field += 8;
          }
          if (compressedSize === 0xffffffff) {
            compressedSize = uint64(directory, field);
            field += 8;
          }
          if (localOffset === 0xffffffff) {
            localOffset = uint64(directory, field);
          }
        }
        extra += 4 + dataSize;
      }

      entries.push({
        name,
        size,
        compressedSize,
        method,
        encrypted: Boolean(flags & 0x1),
        localOffset,
        isDirectory: name.endsWith("/"),
      });
      cursor = extraEnd + commentLength;
    }
    return entries;
  };

  const entryBlob = async (zipBlob, entry, type = "") => {
    if (entry.encrypted) {
      throw new ChatImportError(`Anexo protegido por senha: ${entry.name}`);
    }
    const header = await readBytes(zipBlob, entry.localOffset, entry.localOffset + 30);
    if (header.getUint32(0, true) !== LOCAL_SIGNATURE) {
      throw new ChatImportError("O arquivo .zip está corrompido.");
    }
    const dataStart = entry.localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const raw = zipBlob.slice(dataStart, dataStart + entry.compressedSize);
    if (entry.method === 0) {
      return raw.slice(0, raw.size, type);
    }
    if (entry.method === 8) {
      const stream = raw.stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const inflated = await new Response(stream).blob();
      return inflated.slice(0, inflated.size, type);
    }
    throw new ChatImportError(`Formato de compressão não suportado no .zip (${entry.name}).`);
  };

  // ---------------------------------------------------------------------------------------------
  // Export parser (port of chat_import.py).
  // ---------------------------------------------------------------------------------------------

  const MESSAGE_TYPE_TEXT = 0;
  const MESSAGE_TYPE_IMAGE = 1;
  const MESSAGE_TYPE_VIDEO = 2;
  const MESSAGE_TYPE_AUDIO = 3;
  const MESSAGE_TYPE_CONTACT = 4;
  const MESSAGE_TYPE_DOCUMENT = 8;
  const MESSAGE_TYPE_SYSTEM = 10;
  const MESSAGE_TYPE_STICKER = 15;
  const MESSAGE_TYPE_DELETED = 59;
  const MESSAGE_STATUS_READ = 8;

  const DIRECTIONAL_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
  const DATE = String.raw`(?<day>\d{1,2})/(?<month>\d{1,2})/(?<year>\d{2,4})`;
  const TIME = String.raw`(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2}))?(?:\s*(?<ampm>[ap]\.?\s?m\.?))?`;
  const ANDROID_LINE_PATTERN = new RegExp(String.raw`^${DATE},?\s+${TIME}\s+[-–]\s+(?<body>.*)$`, "iu");
  const IOS_LINE_PATTERN = new RegExp(String.raw`^\[${DATE},?\s+${TIME}\]\s+(?<body>.*)$`, "iu");
  const SENDER_PATTERN = /^(?<sender>[^:]{1,120}?):\s?(?<text>[\s\S]*)$/u;
  const PAGE_COUNT = String.raw`(?:\s*•\s*\d+\s+p[áa]ginas?)?`;
  const ANDROID_ATTACHMENT_PATTERN = new RegExp(
    String.raw`^(?<name>[^\n/\\]+?\.[A-Za-z0-9]{1,6})${PAGE_COUNT}\s+\(arquivo anexado\)$`,
    "iu"
  );
  // iOS documents put the title and page count before the tag: "a.pdf • 1 página <anexado: 0001-a.pdf>".
  const IOS_ATTACHMENT_PATTERN = /^(?<before>.*?)\s*<anexado:\s*(?<name>[^>\n/\\]+)>$/iu;
  const DOCUMENT_LABEL_PATTERN = new RegExp(String.raw`^[^\n]*\.[A-Za-z0-9]{1,6}${PAGE_COUNT}$`, "iu");
  const EDITED_SUFFIX_PATTERN = /\s*<(?:esta )?mensagem (?:foi )?editada>\s*$/iu;
  const LINE_BREAK_PATTERN = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;

  const DELETED_TEXTS = new Set([
    "mensagem apagada",
    "esta mensagem foi apagada",
    "esta mensagem foi apagada.",
    "você apagou esta mensagem",
    "você apagou esta mensagem.",
    "essa mensagem foi apagada",
    "essa mensagem foi apagada.",
  ]);

  // Shown in the owner's own export when they deleted one of their messages.
  const OWN_DELETED_TEXTS = new Set(["você apagou esta mensagem", "você apagou esta mensagem."]);

  const GROUP_SYSTEM_HINTS = [
    "criou o grupo",
    "criou este grupo",
    "adicionou",
    "saiu",
    "removeu",
    "entrou usando o link",
    "mudou o nome do grupo",
    "mudou a descrição do grupo",
    "mudou a imagem do grupo",
    "apagou a imagem do grupo",
    "agora é admin",
    "não é mais admin",
  ];

  const SYSTEM_TEXT_HINTS = [
    "criptografia de ponta a ponta",
    "mensagens temporárias",
    "código de segurança",
    "mudou para um novo número",
    "mudou o número de telefone",
  ];

  const TXT_NAME_PREFIXES = ["conversa do whatsapp com ", "conversa do whatsapp - ", "whatsapp chat with ", "whatsapp chat - "];

  const EXTENSION_MESSAGE_TYPES = {
    ".jpg": MESSAGE_TYPE_IMAGE,
    ".jpeg": MESSAGE_TYPE_IMAGE,
    ".png": MESSAGE_TYPE_IMAGE,
    ".gif": MESSAGE_TYPE_IMAGE,
    ".heic": MESSAGE_TYPE_IMAGE,
    ".mp4": MESSAGE_TYPE_VIDEO,
    ".mov": MESSAGE_TYPE_VIDEO,
    ".3gp": MESSAGE_TYPE_VIDEO,
    ".opus": MESSAGE_TYPE_AUDIO,
    ".ogg": MESSAGE_TYPE_AUDIO,
    ".m4a": MESSAGE_TYPE_AUDIO,
    ".mp3": MESSAGE_TYPE_AUDIO,
    ".aac": MESSAGE_TYPE_AUDIO,
    ".webp": MESSAGE_TYPE_STICKER,
    ".vcf": MESSAGE_TYPE_CONTACT,
  };

  const MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".heic": "image/heic",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".3gp": "video/3gpp",
    ".opus": "audio/ogg",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".aac": "audio/aac",
    ".pdf": "application/pdf",
    ".vcf": "text/vcard",
    ".txt": "text/plain",
  };

  const WORD_CHAR = String.raw`[\p{L}\p{N}_]`;
  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hintPatterns = (hints) =>
    hints.map((hint) => new RegExp(`(?<!${WORD_CHAR})${escapeRegExp(hint)}(?!${WORD_CHAR})`, "u"));
  const GROUP_HINT_PATTERNS = hintPatterns(GROUP_SYSTEM_HINTS);
  const SYSTEM_HINT_PATTERNS = hintPatterns(SYSTEM_TEXT_HINTS);

  const containsHint = (value, patterns) => {
    const lowered = value.toLowerCase();
    return patterns.some((pattern) => pattern.test(lowered));
  };

  const baseName = (path) => path.replaceAll("\\", "/").split("/").pop() || "";

  const extensionOf = (name) => {
    const base = baseName(name);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(dot).toLowerCase() : "";
  };

  const stemOf = (name) => {
    const base = baseName(name);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(0, dot) : base;
  };

  const stripNewlines = (value) => value.replace(/^\n+|\n+$/g, "");

  const looksLikeSystem = (sender, text, title) => {
    if (containsHint(sender, GROUP_HINT_PATTERNS) || sender.split(/\s+/).filter(Boolean).length > 8) {
      return true;
    }
    if (containsHint(text, SYSTEM_HINT_PATTERNS)) {
      return true;
    }
    return sender === title && containsHint(text, GROUP_HINT_PATTERNS);
  };

  const headerDate = (groups) => {
    let year = Number(groups.year);
    if (year < 100) {
      year += 2000;
    }
    let hour = Number(groups.hour);
    const ampm = (groups.ampm || "").toLowerCase().replace(/[.\s]/g, "");
    if (ampm === "pm" && hour < 12) {
      hour += 12;
    } else if (ampm === "am" && hour === 12) {
      hour = 0;
    }
    // Local time of the browser, like the server uses the browser's timezone for uploads.
    return new Date(year, Number(groups.month) - 1, Number(groups.day), hour, Number(groups.minute), Number(groups.second || 0));
  };

  const splitAttachment = (text) => {
    const newline = text.indexOf("\n");
    const firstLine = newline >= 0 ? text.slice(0, newline) : text;
    const rest = newline >= 0 ? text.slice(newline + 1) : "";
    const stripped = firstLine.trim();
    for (const pattern of [IOS_ATTACHMENT_PATTERN, ANDROID_ATTACHMENT_PATTERN]) {
      const match = pattern.exec(stripped);
      if (match) {
        let before = (match.groups.before || "").trim();
        if (DOCUMENT_LABEL_PATTERN.test(before)) {
          before = ""; // Document title/page count repeated by the export, not a caption.
        }
        return [match.groups.name.trim(), [before, rest.trim()].filter(Boolean).join("\n")];
      }
    }
    return [null, text];
  };

  const chatTitleFromFilename = (fileName) => {
    const stem = stemOf(fileName).trim();
    const lowered = stem.toLowerCase();
    for (const prefix of TXT_NAME_PREFIXES) {
      if (lowered.startsWith(prefix)) {
        return stem.slice(prefix.length).trim() || stem;
      }
    }
    return stem;
  };

  const parseChatText = (content, title) => {
    const messages = [];
    let current = null;
    let buffer = [];

    const flush = () => {
      if (current === null) {
        return;
      }
      const fullBody = stripNewlines([current.body, ...buffer].join("\n"));
      const senderMatch = SENDER_PATTERN.exec(fullBody);
      let sender = null;
      let text = fullBody;
      if (senderMatch && !senderMatch.groups.sender.includes("\n")) {
        sender = senderMatch.groups.sender.trim();
        text = senderMatch.groups.text;
        if (looksLikeSystem(sender, text, title)) {
          if (sender !== title) {
            text = fullBody;
          }
          sender = null;
        }
      }
      text = text.replace(EDITED_SUFFIX_PATTERN, "").trim();
      let attachment = null;
      if (sender !== null) {
        [attachment, text] = splitAttachment(text);
      }
      messages.push({ date: current.date, sender, text, attachment });
    };

    for (const rawLine of content.split(LINE_BREAK_PATTERN)) {
      const line = rawLine.replace(DIRECTIONAL_MARKS, "");
      const header = IOS_LINE_PATTERN.exec(line) || ANDROID_LINE_PATTERN.exec(line);
      if (header === null) {
        if (current !== null) {
          buffer.push(line);
        }
        continue;
      }
      flush();
      current = { date: headerDate(header.groups), body: header.groups.body };
      buffer = [];
    }
    flush();
    const senders = [...new Set(messages.map((message) => message.sender).filter(Boolean))];
    return { title, messages, senders };
  };

  const decodeText = (bytes) => {
    const view = new Uint8Array(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(view);
    } catch (_error) {
      // Fall through to UTF-16 / Windows-1252.
    }
    try {
      const bigEndian = view[0] === 0xfe && view[1] === 0xff;
      return new TextDecoder(bigEndian ? "utf-16be" : "utf-16le", { fatal: true }).decode(view);
    } catch (_error) {
      return new TextDecoder("windows-1252").decode(view);
    }
  };

  const findChatTranscript = (entries) => {
    const candidates = entries.filter(
      (entry) =>
        !entry.isDirectory &&
        entry.name.toLowerCase().endsWith(".txt") &&
        !baseName(entry.name).startsWith(".") &&
        !entry.name.toLowerCase().includes("__macosx")
    );
    if (!candidates.length) {
      throw new ChatImportError("O arquivo .zip não contém o .txt da conversa exportada.");
    }
    const rank = (entry) => {
      const name = baseName(entry.name).toLowerCase();
      const isChatName = name === "_chat.txt" || TXT_NAME_PREFIXES.some((prefix) => name.startsWith(prefix));
      return isChatName ? 0 : 1;
    };
    return [...candidates].sort((a, b) => rank(a) - rank(b) || b.size - a.size)[0];
  };

  const mediaIndex = (entries, transcript) => {
    const index = new Map();
    for (const entry of entries) {
      if (entry.isDirectory || entry === transcript || entry.name.toLowerCase().includes("__macosx")) {
        continue;
      }
      const name = baseName(entry.name);
      if (name && !name.startsWith(".")) {
        if (!index.has(name)) {
          index.set(name, entry);
        }
        if (!index.has(name.toLowerCase())) {
          index.set(name.toLowerCase(), entry);
        }
      }
    }
    return index;
  };

  const isGroupChat = (parsed, me) => {
    if (parsed.senders.filter((sender) => sender !== me).length > 1) {
      return true;
    }
    return parsed.messages.some((message) => message.sender === null && containsHint(message.text, GROUP_HINT_PATTERNS));
  };

  // Guess which participant exported the chat (port of chat_import.detect_owner).
  const detectOwner = (parsed, knownNames = [], otherChatSenders = []) => {
    const { senders, messages, title } = parsed;
    for (const message of messages) {
      if (message.sender && OWN_DELETED_TEXTS.has(message.text.trim().toLowerCase())) {
        return message.sender;
      }
    }
    const looksDirect = !messages.some((message) => message.sender === null && containsHint(message.text, GROUP_HINT_PATTERNS));
    if (looksDirect && senders.includes(title)) {
      const others = senders.filter((sender) => sender !== title);
      if (others.length === 1) {
        return others[0];
      }
    }
    if (looksDirect && senders.length === 1 && senders[0] !== title && title) {
      return senders[0];
    }
    const knownSet = new Set(knownNames);
    const known = senders.filter((sender) => knownSet.has(sender));
    if (known.length === 1) {
      return known[0];
    }
    const otherSets = [...otherChatSenders].map((names) => new Set(names));
    const scores = senders
      .map((sender) => [otherSets.filter((names) => names.has(sender)).length, sender])
      .sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : -1));
    if (scores.length && scores[0][0] >= 2 && (scores.length === 1 || scores[0][0] > scores[1][0])) {
      return scores[0][1];
    }
    return null;
  };

  const messageType = (message, hasMedia) => {
    if (message.sender === null) {
      return MESSAGE_TYPE_SYSTEM;
    }
    if (DELETED_TEXTS.has(message.text.trim().toLowerCase()) && !message.attachment) {
      return MESSAGE_TYPE_DELETED;
    }
    if (hasMedia && message.attachment) {
      return EXTENSION_MESSAGE_TYPES[extensionOf(message.attachment)] ?? MESSAGE_TYPE_DOCUMENT;
    }
    return MESSAGE_TYPE_TEXT;
  };

  const slug = (value) => {
    const ascii = value.normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
    return (
      ascii
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase()
        .slice(0, 40) || "chat"
    );
  };

  // Stable, non-cryptographic hash for synthetic identifiers (FNV-1a, 40 bits as hex).
  const shortHash = (value) => {
    let hash = 0xcbf29ce484222325n;
    for (const byte of new TextEncoder().encode(value)) {
      hash ^= BigInt(byte);
      hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return (hash & 0xffffffffffn).toString(16).padStart(10, "0");
  };

  const phoneDigits = (name) => {
    if (!/^[+\d\s().-]{8,}$/.test(name)) {
      return "";
    }
    const digits = name.replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15 ? digits : "";
  };

  const participantJid = (name) => {
    const digits = phoneDigits(name);
    return digits ? `${digits}@s.whatsapp.net` : `importado-${slug(name)}-${shortHash(name)}@s.whatsapp.net`;
  };

  const numberFromJid = (jid) => {
    const match = /^(\d{8,15})@s\.whatsapp\.net$/.exec(jid || "");
    return match ? `+${match[1]}` : "";
  };

  const parseVCard = (rawText) => {
    const parsed = { name: "", numbers: [], emails: [], organization: "", title: "" };
    const lines = [];
    for (const line of rawText.replace(/\r\n?/g, "\n").split("\n")) {
      if (lines.length && (line.startsWith(" ") || line.startsWith("\t"))) {
        lines[lines.length - 1] += line.trim();
      } else {
        lines.push(line);
      }
    }
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon < 0) {
        continue;
      }
      const field = line.slice(0, colon).split(";", 1)[0].trim().toUpperCase();
      const value = line
        .slice(colon + 1)
        .trim()
        .replaceAll("\\n", "\n")
        .replaceAll("\\;", ";")
        .replaceAll("\\,", ",");
      if (!value) {
        continue;
      }
      if (field === "FN" && !parsed.name) {
        parsed.name = value;
      } else if (field === "N" && !parsed.name) {
        parsed.name = value.split(";").filter(Boolean).join(" ").trim();
      } else if (field === "TEL" && !parsed.numbers.includes(value)) {
        parsed.numbers.push(value);
      } else if (field === "EMAIL" && !parsed.emails.includes(value)) {
        parsed.emails.push(value);
      } else if (field === "ORG" && !parsed.organization) {
        parsed.organization = value.replace(/;+$/, "");
      } else if (field === "TITLE" && !parsed.title) {
        parsed.title = value;
      }
    }
    return { ...parsed, name: parsed.name || "Contato" };
  };

  // ---------------------------------------------------------------------------------------------
  // In-memory library (chats live only while the page is open).
  // ---------------------------------------------------------------------------------------------

  const createLibrary = () => {
    const chats = new Map(); // chat_id -> chat record
    const sourceKeys = new Map(); // source key -> chat_id
    let nextChatId = 1;
    let nextMessageId = 1;

    const releaseChat = (chat) => {
      for (const url of chat.objectUrls) {
        URL.revokeObjectURL(url);
      }
    };

    const importZip = async (file, { me = "", sourceName = "", knownNames = [] } = {}) => {
      let meName = me.trim() || null;
      const entries = await readZipEntries(file);
      const transcript = findChatTranscript(entries);
      let titleSource = baseName(transcript.name);
      if (titleSource.toLowerCase() === "_chat.txt" && sourceName) {
        titleSource = baseName(sourceName);
      }
      const title = chatTitleFromFilename(titleSource) || "Conversa importada";
      const transcriptBlob = await entryBlob(file, transcript);
      const parsed = parseChatText(decodeText(await transcriptBlob.arrayBuffer()), title);
      if (!parsed.messages.length) {
        throw new ChatImportError(
          "Nenhuma mensagem reconhecida. Verifique se a conversa foi exportada com o WhatsApp em português."
        );
      }
      if (meName && !parsed.senders.includes(meName)) {
        const participants = parsed.senders.join(", ") || "nenhum";
        throw new ChatImportError(`'${meName}' não aparece nesta conversa. Participantes encontrados: ${participants}.`);
      }
      let meDetected = false;
      if (meName === null) {
        const others = [...chats.values()].filter((chat) => chat.chat_name !== parsed.title);
        const known = [...knownNames, ...others.map((chat) => chat.me_name).filter(Boolean)];
        meName = detectOwner(parsed, known, others.map((chat) => chat.senders));
        meDetected = meName !== null;
      }

      const isGroup = isGroupChat(parsed, meName);
      const sourceKey = `${isGroup ? "group" : "direct"}:${parsed.title}`;
      const previousId = sourceKeys.get(sourceKey) ?? null;
      const chatId = previousId ?? nextChatId++;
      const chatJid = isGroup
        ? `importado-${shortHash(sourceKey)}@g.us`
        : participantJid(parsed.senders.find((sender) => sender !== meName) || parsed.title);
      const meJid = meName ? participantJid(meName) : null;
      const index = mediaIndex(entries, transcript);
      const usedEntries = new Set();
      const messages = [];

      for (const parsedMessage of parsed.messages) {
        let text = parsedMessage.text;
        let mediaEntry = null;
        if (parsedMessage.attachment) {
          mediaEntry = index.get(parsedMessage.attachment) || index.get(parsedMessage.attachment.toLowerCase()) || null;
          if (mediaEntry === null && !text) {
            text = `${parsedMessage.attachment} (anexo não incluído na exportação)`;
          }
        }
        const type = messageType({ ...parsedMessage, text }, Boolean(mediaEntry));
        const isFromMe = Boolean(meName && parsedMessage.sender === meName);
        let senderJid = null;
        if (parsedMessage.sender !== null) {
          senderJid = isFromMe ? meJid : isGroup ? participantJid(parsedMessage.sender) : chatJid;
        }
        let vcard = null;
        if (mediaEntry && type === MESSAGE_TYPE_CONTACT) {
          const vcardBlob = await entryBlob(file, mediaEntry);
          vcard = parseVCard(decodeText(await vcardBlob.arrayBuffer()));
        }
        if (mediaEntry) {
          usedEntries.add(mediaEntry);
        }
        messages.push({
          message_id: nextMessageId++,
          chat_id: chatId,
          date: parsedMessage.date,
          is_from_me: isFromMe,
          message_type: type,
          text: type === MESSAGE_TYPE_DELETED ? "" : text,
          sender: parsedMessage.sender,
          sender_name: isFromMe ? "Você" : parsedMessage.sender || "",
          sender_jid: senderJid,
          attachment: parsedMessage.attachment,
          media_entry: type === MESSAGE_TYPE_CONTACT ? null : mediaEntry,
          vcard,
        });
      }

      const previews = messages.filter((message) => message.message_type !== MESSAGE_TYPE_SYSTEM);
      const last = previews[previews.length - 1] || null;
      if (previousId !== null) {
        releaseChat(chats.get(previousId));
      }
      chats.set(chatId, {
        chat_id: chatId,
        chat_name: parsed.title,
        contact_jid: chatJid,
        is_group: isGroup,
        last_message_date: (last || messages[messages.length - 1]).date,
        last_message_text: last ? last.text || last.attachment || "" : "",
        members: isGroup
          ? parsed.senders.filter((sender) => sender !== meName).map((sender) => ({ name: sender, jid: participantJid(sender) }))
          : [],
        messages,
        me_name: meName,
        senders: parsed.senders,
        zip: file,
        mediaUrls: new Map(),
        objectUrls: [],
      });
      sourceKeys.set(sourceKey, chatId);
      return {
        chat_id: chatId,
        chat_name: parsed.title,
        is_group: isGroup,
        message_count: parsed.messages.length,
        media_count: usedEntries.size,
        replaced_existing: previousId !== null,
        me_name: meName,
        me_detected: meDetected,
      };
    };

    const sortedChats = () =>
      [...chats.values()].sort((a, b) => b.last_message_date - a.last_message_date || b.chat_id - a.chat_id);

    return { chats, importZip, sortedChats };
  };

  // ---------------------------------------------------------------------------------------------
  // JSON payloads shaped like the Flask API.
  // ---------------------------------------------------------------------------------------------

  const normalizeSearch = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();

  const serializeChat = (chat) => ({
    avatar: null,
    avatar_path: null,
    chat_id: chat.chat_id,
    chat_name: chat.chat_name,
    contact_jid: chat.contact_jid,
    is_archived: false,
    is_group: chat.is_group,
    is_pinned: false,
    last_message_date: chat.last_message_date.toISOString(),
    last_message_text: chat.last_message_text,
    unread_count: 0,
  });

  const mediaPayload = async (chat, message) => {
    const entry = message.media_entry;
    if (!entry) {
      return null;
    }
    const fileName = baseName(message.attachment || entry.name);
    const mimeType = MIME_TYPES[extensionOf(fileName)] || "application/octet-stream";
    const kind = ["image", "video", "audio"].find((prefix) => mimeType.startsWith(`${prefix}/`)) || "document";
    let url = chat.mediaUrls.get(entry);
    let available = true;
    if (!url) {
      try {
        url = URL.createObjectURL(await entryBlob(chat.zip, entry, mimeType));
        chat.mediaUrls.set(entry, url);
        chat.objectUrls.push(url);
      } catch (_error) {
        url = "#";
        available = false;
      }
    }
    return { available, file_name: fileName, file_size: entry.size, kind, mime_type: mimeType, raw_path: entry.name, url };
  };

  const serializeMessage = async (chat, message) => ({
    call_event: null,
    chat_id: chat.chat_id,
    is_from_me: message.is_from_me,
    media: await mediaPayload(chat, message),
    media_hd: null,
    mentions: [],
    message_date: message.date.toISOString(),
    message_id: message.message_id,
    message_status: MESSAGE_STATUS_READ,
    message_type: message.message_type,
    poll_event: null,
    reply_to: null,
    sender_avatar: null,
    sender_jid: message.sender_jid,
    sender_key: message.sender_jid,
    sender_name: message.sender_name,
    text: message.text,
    vcard: message.vcard,
  });

  const jsonResponse = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  const intParam = (params, name, fallback) => {
    const value = Number.parseInt(params.get(name) || "", 10);
    return Number.isNaN(value) ? fallback : value;
  };

  const createApi = (library) => {
    const listChats = (params) => {
      const tab = params.get("tab") || "all";
      if (!["all", "groups", "archived"].includes(tab)) {
        return jsonResponse({ error: "Aba inválida. Valores permitidos: all, groups, archived." }, 400);
      }
      const query = (params.get("q") || "").trim();
      const limit = intParam(params, "limit", 100);
      const offset = intParam(params, "offset", 0);
      const all = library.sortedChats();
      const inTab = all.filter((chat) => (tab === "groups" ? chat.is_group : tab === "all"));
      const counts = { all: all.length, groups: all.filter((chat) => chat.is_group).length, archived: 0 };
      if (!query) {
        return jsonResponse({ chats: inTab.slice(offset, offset + limit).map(serializeChat), counts, message_results: [], q: "", tab });
      }
      const needle = normalizeSearch(query);
      const chats = inTab.filter((chat) => normalizeSearch(chat.chat_name).includes(needle));
      const results = [];
      for (const chat of inTab) {
        for (const message of chat.messages) {
          if (message.message_type !== MESSAGE_TYPE_SYSTEM && message.text && normalizeSearch(message.text).includes(needle)) {
            results.push({ chat, message });
          }
        }
      }
      results.sort((a, b) => b.message.date - a.message.date || b.message.message_id - a.message.message_id);
      const messageResults = results.slice(offset, offset + limit).map(({ chat, message }) => ({
        avatar: null,
        chat_id: chat.chat_id,
        chat_name: chat.chat_name,
        contact_jid: chat.contact_jid,
        is_group: chat.is_group,
        message_date: message.date.toISOString(),
        message_id: message.message_id,
        sender_name: message.is_from_me ? "Você" : chat.is_group ? message.sender_name : "",
        snippet: message.text,
      }));
      return jsonResponse({ chats: offset ? [] : chats.map(serializeChat), counts, message_results: messageResults, q: query, tab });
    };

    const listMessages = async (chat, params) => {
      const limit = Math.max(1, intParam(params, "limit", 100));
      const before = params.get("before");
      const end = before === null ? chat.messages.length : Number.parseInt(before, 10);
      if (Number.isNaN(end) || end < 0 || end > chat.messages.length) {
        return jsonResponse({ error: "Cursor de paginação inválido." }, 400);
      }
      const start = Math.max(0, end - limit);
      const page = chat.messages.slice(start, end).reverse();
      return jsonResponse({
        chat_id: chat.chat_id,
        messages: await Promise.all(page.map((message) => serializeMessage(chat, message))),
        next_before: start > 0 ? String(start) : null,
      });
    };

    const chatInfo = (chat) => {
      const contactNumber = chat.is_group ? "" : numberFromJid(chat.contact_jid);
      return jsonResponse({
        ...serializeChat(chat),
        contact_identifier: chat.contact_jid.split("@")[0],
        contact_number: contactNumber,
        group: chat.is_group
          ? {
              creator_jid: "",
              member_count: chat.members.length,
              members: [...chat.members]
                .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
                .map((member) => ({
                  avatar: null,
                  avatar_path: null,
                  is_active: true,
                  is_admin: false,
                  jid: member.jid,
                  name: member.name,
                  phone: numberFromJid(member.jid),
                })),
              owner_jid: "",
              source_jid: chat.contact_jid,
            }
          : null,
        muted_until: null,
      });
    };

    const URL_PATTERN = /https?:\/\/[^\s"'<>]+/giu;

    const listMedia = async (chat, params) => {
      const kind = params.get("kind") || "media";
      if (!["media", "docs", "links"].includes(kind)) {
        return jsonResponse({ error: "Tipo inválido. Valores permitidos: media, docs, links." }, 400);
      }
      const limit = Math.min(200, Math.max(1, intParam(params, "limit", 60)));
      const offset = Math.max(0, intParam(params, "offset", 0));
      const base = (message) => ({
        message_id: message.message_id,
        message_date: message.date.toISOString(),
        is_from_me: message.is_from_me,
        text: message.text,
      });
      const newestFirst = [...chat.messages].reverse();
      const items = [];
      if (kind === "links") {
        for (const message of newestFirst) {
          for (const match of (message.text || "").matchAll(URL_PATTERN)) {
            items.push({ ...base(message), url: match[0], media: null });
          }
        }
      } else {
        for (const message of newestFirst) {
          if (!message.media_entry) {
            continue;
          }
          const mimeType = MIME_TYPES[extensionOf(message.attachment || message.media_entry.name)] || "";
          const isVisual = mimeType.startsWith("image/") || mimeType.startsWith("video/");
          if ((kind === "media") === isVisual) {
            items.push({ message, item: { ...base(message), url: null } });
          }
        }
      }
      const page = items.slice(offset, offset + limit);
      const serialized =
        kind === "links"
          ? page
          : await Promise.all(page.map(async ({ message, item }) => ({ ...item, media: await mediaPayload(chat, message) })));
      return jsonResponse({ chat_id: chat.chat_id, kind, items: serialized, has_more: offset + limit < items.length });
    };

    const searchChat = (chat, params) => {
      const query = (params.get("q") || "").trim();
      const needle = normalizeSearch(query);
      const ids = [];
      if (needle) {
        for (let index = chat.messages.length - 1; index >= 0 && ids.length < 1000; index -= 1) {
          const message = chat.messages[index];
          if (message.message_type !== MESSAGE_TYPE_SYSTEM && message.text && normalizeSearch(message.text).includes(needle)) {
            ids.push(message.message_id);
          }
        }
      }
      return jsonResponse({ chat_id: chat.chat_id, q: query, message_ids: ids });
    };

    const chatDates = (chat) =>
      jsonResponse({
        chat_id: chat.chat_id,
        first_date: chat.messages.length ? chat.messages[0].date.toISOString() : null,
        last_date: chat.messages.length ? chat.messages[chat.messages.length - 1].date.toISOString() : null,
      });

    const locateMessage = (chat, params) => {
      const moment = new Date(params.get("at") || "");
      if (Number.isNaN(moment.getTime())) {
        return jsonResponse({ error: "Data inválida. Use o formato ISO, ex.: 2024-03-05T00:00:00-03:00." }, 400);
      }
      if (!chat.messages.length) {
        return jsonResponse({ error: "Esta conversa não tem mensagens." }, 404);
      }
      const found = chat.messages.find((message) => message.date >= moment);
      const message = found || chat.messages[chat.messages.length - 1];
      return jsonResponse({ chat_id: chat.chat_id, message_id: message.message_id, on_or_after: Boolean(found) });
    };

    const directChat = (params) => {
      const jid = (params.get("jid") || "").trim();
      if (!jid) {
        return jsonResponse({ error: "Parâmetro jid ausente." }, 400);
      }
      const chat = library.sortedChats().find((item) => !item.is_group && item.contact_jid === jid);
      if (!chat) {
        return jsonResponse({ error: "Conversa individual não encontrada." }, 404);
      }
      return jsonResponse({ chat_id: chat.chat_id, tab: "all", chat: serializeChat(chat) });
    };

    const importChat = async (body) => {
      const file = body instanceof FormData ? body.get("file") : null;
      if (!(file instanceof Blob) || !file.size) {
        return jsonResponse({ error: "Escolha um arquivo .zip exportado do WhatsApp." }, 400);
      }
      try {
        const result = await library.importZip(file, {
          me: String(body.get("me") || ""),
          sourceName: file.name || "",
          knownNames: body.getAll("known_me").map(String).filter(Boolean),
        });
        return jsonResponse(result);
      } catch (error) {
        if (error instanceof ChatImportError) {
          return jsonResponse({ error: error.message }, 400);
        }
        console.error(error);
        return jsonResponse({ error: "Não foi possível ler este arquivo .zip." }, 400);
      }
    };

    return async (input, options = {}) => {
      const url = new URL(String(input), "http://static.invalid");
      const method = (options.method || "GET").toUpperCase();
      const params = url.searchParams;
      const path = url.pathname;
      if (method === "POST" && path === "/api/import") {
        return importChat(options.body);
      }
      if (method === "GET" && path === "/api/chats") {
        return listChats(params);
      }
      if (method === "GET" && path === "/api/direct-chat") {
        return directChat(params);
      }
      const chatMatch = /^\/api\/chats\/(\d+)\/(messages|info|media|search|dates|locate)$/.exec(path);
      if (method === "GET" && chatMatch) {
        const chat = library.chats.get(Number(chatMatch[1]));
        if (!chat) {
          return jsonResponse({ error: "Conversa não encontrada." }, 404);
        }
        const handlers = {
          messages: () => listMessages(chat, params),
          info: () => chatInfo(chat),
          media: () => listMedia(chat, params),
          search: () => searchChat(chat, params),
          dates: () => chatDates(chat),
          locate: () => locateMessage(chat, params),
        };
        return handlers[chatMatch[2]]();
      }
      return jsonResponse({ error: "Não disponível na versão do navegador." }, 404);
    };
  };

  const exported = {
    ChatImportError,
    readZipEntries,
    entryBlob,
    parseChatText,
    chatTitleFromFilename,
    participantJid,
    parseVCard,
    detectOwner,
    createLibrary,
    createApi,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.wlvStaticApi = createApi(createLibrary());
  }
})(typeof window !== "undefined" ? window : globalThis);
