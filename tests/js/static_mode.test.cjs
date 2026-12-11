// Tests for static/js/static-mode.js (browser-only viewer). Run with: node --test tests/js/
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");

const staticMode = require(path.join(__dirname, "..", "..", "static", "js", "static-mode.js"));

const ANDROID_DIRECT = `05/03/2024 09:15 - As mensagens e ligações são protegidas com a criptografia de ponta a ponta.
05/03/2024 09:16 - Ana: Bom dia! Tudo bem?
05/03/2024 09:17 - Bruno: Tudo ótimo
e com você?
05/03/2024 09:18 - Bruno: IMG-20240305-WA0001.jpg (arquivo anexado)
Olha essa foto
05/03/2024 09:19 - Ana: <Mídia oculta>
05/03/2024 09:20 - Bruno: Mensagem apagada
05/03/2024 09:21 - Ana: Vou chegar às 10:30 <Mensagem editada>
`;

const IOS_GROUP = `‎[12/01/24, 18:00:01] Família: ‎As mensagens e ligações são protegidas com a criptografia de ponta a ponta.
‎[12/01/24, 18:00:02] Família: ‎Ana criou o grupo "Família"
[12/01/24, 18:01:00] Ana: Oi, pessoal!
[12/01/24, 18:02:30] Carlos: ‎<anexado: 00000003-PHOTO-2024-01-12-18-02-30.jpg>
[12/01/24, 18:03:00] +55 11 98765-4321: Chegando
[12/01/24, 18:04:00] Saiury: Oi
‎[12/01/24, 18:05:00] Carlos: ‎Esta mensagem foi apagada.
`;

// Minimal zip writer: each entry is stored or deflated, so both reader paths are exercised.
const buildZip = (entries) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content, deflate] of entries) {
    const data = Buffer.from(content);
    const payload = deflate ? zlib.deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name, "utf8");
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, payload);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + payload.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
};

const zipFile = (fileName, entries) => new File([buildZip(entries)], fileName, { type: "application/zip" });

const importForm = (file, me = "") => {
  const form = new FormData();
  form.set("file", file);
  form.set("me", me);
  return form;
};

const newApi = () => staticMode.createApi(staticMode.createLibrary());

const bruno = () =>
  zipFile("Conversa do WhatsApp com Bruno.zip", [
    ["Conversa do WhatsApp com Bruno.txt", ANDROID_DIRECT, true],
    ["IMG-20240305-WA0001.jpg", Buffer.from([0xff, 0xd8, 0x66, 0x61, 0x6b, 0x65]), false],
  ]);

test("parseChatText splits Android messages, attachments, system notices and edits", () => {
  const parsed = staticMode.parseChatText(ANDROID_DIRECT, "Bruno");
  assert.deepEqual(parsed.senders, ["Ana", "Bruno"]);
  assert.equal(parsed.messages.length, 7);
  assert.equal(parsed.messages[0].sender, null);
  assert.equal(parsed.messages[2].text, "Tudo ótimo\ne com você?");
  assert.equal(parsed.messages[3].attachment, "IMG-20240305-WA0001.jpg");
  assert.equal(parsed.messages[3].text, "Olha essa foto");
  assert.equal(parsed.messages[6].text, "Vou chegar às 10:30");
  const date = parsed.messages[1].date;
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()], [2024, 2, 5, 9, 16]);
});

test("parseChatText handles iOS group exports with bidi marks", () => {
  const parsed = staticMode.parseChatText(IOS_GROUP, "Família");
  assert.deepEqual(parsed.senders, ["Ana", "Carlos", "+55 11 98765-4321", "Saiury"]);
  assert.equal(parsed.messages[1].sender, null);
  assert.equal(parsed.messages[1].text, 'Ana criou o grupo "Família"');
  assert.equal(parsed.messages[3].attachment, "00000003-PHOTO-2024-01-12-18-02-30.jpg");
});

test("chat titles and participant ids follow the Python importer", () => {
  assert.equal(staticMode.chatTitleFromFilename("Conversa do WhatsApp com Ana Maria.txt"), "Ana Maria");
  assert.equal(staticMode.chatTitleFromFilename("Família.zip"), "Família");
  assert.equal(staticMode.participantJid("+55 11 98765-4321"), "5511987654321@s.whatsapp.net");
  assert.match(staticMode.participantJid("Bruno"), /^importado-bruno-[0-9a-f]{10}@s\.whatsapp\.net$/);
});

test("importing a zip serves chats, messages, media, search and info like the Flask API", async () => {
  const api = newApi();
  const imported = await (await api("/api/import", { method: "POST", body: importForm(bruno(), "Ana") })).json();
  assert.deepEqual(imported, {
    chat_id: 1,
    chat_name: "Bruno",
    is_group: false,
    message_count: 7,
    media_count: 1,
    replaced_existing: false,
    me_name: "Ana",
    me_detected: false,
  });

  const chats = await (await api("/api/chats?tab=all&limit=200&offset=0")).json();
  assert.deepEqual(chats.counts, { all: 1, groups: 0, archived: 0 });
  assert.equal(chats.chats[0].last_message_text, "Vou chegar às 10:30");

  const page = await (await api("/api/chats/1/messages?limit=100")).json();
  assert.equal(page.next_before, null);
  assert.equal(page.messages[0].text, "Vou chegar às 10:30");
  assert.equal(page.messages[0].is_from_me, true);
  const image = page.messages.find((message) => message.media);
  assert.equal(image.media.kind, "image");
  assert.equal(image.media.mime_type, "image/jpeg");
  assert.equal(image.message_type, 1);
  assert.match(image.media.url, /^blob:/);
  const deleted = page.messages.find((message) => message.message_type === 59);
  assert.equal(deleted.text, "");
  const system = page.messages.find((message) => message.message_type === 10);
  assert.match(system.text, /criptografia/);

  const search = await (await api("/api/chats?tab=all&q=FOTO")).json();
  assert.deepEqual(
    search.message_results.map((result) => result.snippet),
    ["Olha essa foto"]
  );

  const info = await (await api("/api/chats/1/info")).json();
  assert.equal(info.group, null);
  assert.equal(info.chat_name, "Bruno");
  assert.equal((await api("/api/chats/99/messages")).status, 404);
});

test("message pages are newest first with a cursor for older messages", async () => {
  const api = newApi();
  await api("/api/import", { method: "POST", body: importForm(bruno()) });
  const first = await (await api("/api/chats/1/messages?limit=3")).json();
  assert.equal(first.messages.length, 3);
  const older = await (await api(`/api/chats/1/messages?limit=3&before=${first.next_before}`)).json();
  assert.ok(older.messages[0].message_id < first.messages[2].message_id);
});

test("group imports expose members and resolve direct chats", async () => {
  const api = newApi();
  const group = zipFile("Família.zip", [["_chat.txt", IOS_GROUP, true]]);
  const imported = await (await api("/api/import", { method: "POST", body: importForm(group, "Ana") })).json();
  assert.equal(imported.is_group, true);
  assert.equal(imported.chat_name, "Família");

  const info = await (await api(`/api/chats/${imported.chat_id}/info`)).json();
  assert.deepEqual(
    info.group.members.map((member) => member.name),
    ["+55 11 98765-4321", "Carlos", "Saiury"]
  );
  assert.equal(info.group.members[0].phone, "+5511987654321");

  const missing = zipFile("Conversa do WhatsApp com Carlos.zip", [["Conversa do WhatsApp com Carlos.txt", "", false]]);
  assert.equal((await api("/api/import", { method: "POST", body: importForm(missing) })).status, 400);

  const groups = await (await api("/api/chats?tab=groups")).json();
  assert.deepEqual(groups.counts, { all: 1, groups: 1, archived: 0 });
});

test("re-importing the same chat replaces it instead of duplicating", async () => {
  const api = newApi();
  await api("/api/import", { method: "POST", body: importForm(bruno()) });
  const again = await (await api("/api/import", { method: "POST", body: importForm(bruno()) })).json();
  assert.equal(again.chat_id, 1);
  assert.equal(again.replaced_existing, true);
  const chats = await (await api("/api/chats?tab=all")).json();
  assert.equal(chats.chats.length, 1);
});

test("import errors are reported as 400 with a message", async () => {
  const api = newApi();
  const notZip = new File([Buffer.from("not a zip")], "x.zip");
  const notZipResponse = await api("/api/import", { method: "POST", body: importForm(notZip) });
  assert.equal(notZipResponse.status, 400);
  assert.match((await notZipResponse.json()).error, /não é um \.zip válido/);

  const wrongMe = await api("/api/import", { method: "POST", body: importForm(bruno(), "Zé") });
  assert.equal(wrongMe.status, 400);
  assert.match((await wrongMe.json()).error, /Participantes encontrados: Ana, Bruno/);

  const noTxt = zipFile("x.zip", [["foto.jpg", "x", false]]);
  assert.match((await (await api("/api/import", { method: "POST", body: importForm(noTxt) })).json()).error, /não contém o \.txt/);
});

test("contact cards become vCards", async () => {
  const api = newApi();
  const vcard = "BEGIN:VCARD\nVERSION:3.0\nFN:Maria Souza\nTEL;type=CELL:+55 11 91234-5678\nEND:VCARD\n";
  const text = "05/03/2024 09:16 - Bruno: Maria Souza.vcf (arquivo anexado)\n05/03/2024 09:17 - Ana: Valeu\n";
  const file = zipFile("Conversa do WhatsApp com Bruno.zip", [
    ["Conversa do WhatsApp com Bruno.txt", text, true],
    ["Maria Souza.vcf", vcard, true],
  ]);
  await api("/api/import", { method: "POST", body: importForm(file, "Ana") });
  const page = await (await api("/api/chats/1/messages")).json();
  const card = page.messages.find((message) => message.vcard);
  assert.equal(card.message_type, 4);
  assert.equal(card.media, null);
  assert.deepEqual(card.vcard.numbers, ["+55 11 91234-5678"]);
  assert.equal(card.vcard.name, "Maria Souza");
});

test("media panel endpoint lists photos, documents and links newest first", async () => {
  const api = newApi();
  const text = [
    "05/03/2024 09:16 - Bruno: IMG-1.jpg (arquivo anexado)",
    "05/03/2024 09:17 - Bruno: VID-1.mp4 (arquivo anexado)",
    "05/03/2024 09:18 - Bruno: Relatorio.pdf (arquivo anexado)",
    "05/03/2024 09:19 - Ana: Veja https://exemplo.com/a",
  ].join("\n");
  const file = zipFile("Conversa do WhatsApp com Bruno.zip", [
    ["Conversa do WhatsApp com Bruno.txt", text, true],
    ["IMG-1.jpg", "jpg", false],
    ["VID-1.mp4", "mp4", true],
    ["Relatorio.pdf", "%PDF", false],
  ]);
  await api("/api/import", { method: "POST", body: importForm(file, "Ana") });

  const media = await (await api("/api/chats/1/media?kind=media")).json();
  assert.deepEqual(
    media.items.map((item) => [item.media.file_name, item.media.kind]),
    [["VID-1.mp4", "video"], ["IMG-1.jpg", "image"]]
  );
  assert.match(media.items[0].media.url, /^blob:/);
  assert.equal(media.has_more, false);

  const docs = await (await api("/api/chats/1/media?kind=docs")).json();
  assert.deepEqual(docs.items.map((item) => item.media.file_name), ["Relatorio.pdf"]);

  const links = await (await api("/api/chats/1/media?kind=links")).json();
  assert.deepEqual(links.items.map((item) => item.url), ["https://exemplo.com/a"]);
  assert.equal(links.items[0].is_from_me, true);

  const page = await (await api("/api/chats/1/media?kind=media&limit=1")).json();
  assert.equal(page.has_more, true);
  assert.equal((await api("/api/chats/1/media?kind=nope")).status, 400);
});

test("detectOwner follows the same evidence as the Python importer", () => {
  const direct = staticMode.parseChatText(ANDROID_DIRECT, "Bruno");
  assert.equal(staticMode.detectOwner(direct), "Ana");
  const group = staticMode.parseChatText(IOS_GROUP, "Família");
  assert.equal(staticMode.detectOwner(group), null);
  assert.equal(staticMode.detectOwner(group, ["Ana"]), "Ana");
  assert.equal(staticMode.detectOwner(group, [], [["Ana", "Bruno"], ["Ana", "Saiury"], ["Carlos", "Dani"]]), "Ana");
  const deleted = staticMode.parseChatText("05/03/2024 09:16 - Carla: Oi\n05/03/2024 09:17 - Ana: Você apagou esta mensagem\n", "Grupo");
  assert.equal(staticMode.detectOwner(deleted), "Ana");
});

test("imports without a name detect the owner and reuse it for later groups", async () => {
  const api = newApi();
  const direct = await (await api("/api/import", { method: "POST", body: importForm(bruno()) })).json();
  assert.deepEqual([direct.me_name, direct.me_detected], ["Ana", true]);
  const page = await (await api(`/api/chats/${direct.chat_id}/messages`)).json();
  assert.equal(page.messages[0].is_from_me, true);

  const group = zipFile("Família.zip", [["_chat.txt", IOS_GROUP, true]]);
  const imported = await (await api("/api/import", { method: "POST", body: importForm(group) })).json();
  assert.deepEqual([imported.me_name, imported.me_detected], ["Ana", true]);

  const fresh = newApi();
  const hinted = importForm(zipFile("Família.zip", [["_chat.txt", IOS_GROUP, true]]));
  hinted.set("known_me", "Ana");
  const withHint = await (await fresh("/api/import", { method: "POST", body: hinted })).json();
  assert.equal(withHint.me_name, "Ana");
  const unknown = await (await newApi()("/api/import", { method: "POST", body: importForm(group) })).json();
  assert.deepEqual([unknown.me_name, unknown.me_detected], [null, false]);
});

test("iOS document lines (name • N páginas <anexado: …>) become PDF documents", async () => {
  const text =
    "[12/08/26, 18:58:41] Ana: \u200ecomprovante2026-08-12_185841.pdf • 1 página \u200e<anexado: 00000024-comprovante2026-08-12_185841.pdf>\n" +
    "[12/08/26, 19:00:00] Bruno: Olha só <anexado: 00000026-PHOTO-2026-08-12.jpg>\n";
  const parsed = staticMode.parseChatText(text, "Bruno");
  assert.deepEqual(
    parsed.messages.map((message) => [message.attachment, message.text]),
    [
      ["00000024-comprovante2026-08-12_185841.pdf", ""],
      ["00000026-PHOTO-2026-08-12.jpg", "Olha só"],
    ]
  );

  const api = newApi();
  const file = zipFile("Conversa do WhatsApp com Bruno.zip", [
    ["_chat.txt", text, true],
    ["00000024-comprovante2026-08-12_185841.pdf", "%PDF-1.4 fake", false],
  ]);
  await api("/api/import", { method: "POST", body: importForm(file, "Ana") });
  const page = await (await api("/api/chats/1/messages")).json();
  const documentMessage = page.messages.find((message) => message.media);
  assert.equal(documentMessage.message_type, 8);
  assert.equal(documentMessage.text, "");
  assert.equal(documentMessage.media.mime_type, "application/pdf");
  assert.equal(documentMessage.media.file_size, 13);
});

test("search, dates and locate work inside one chat", async () => {
  const api = newApi();
  const transcript =
    "05/03/2024 09:16 - Bruno: Bom dia, vamos à reunião?\n" +
    "05/03/2024 09:17 - Ana: Sim, a REUNIAO é às 10h\n" +
    "07/03/2024 18:00 - Bruno: Obrigado pela reunião\n";
  const file = zipFile("Conversa do WhatsApp com Bruno.zip", [["Conversa do WhatsApp com Bruno.txt", transcript, true]]);
  const { chat_id: chatId } = await (await api("/api/import", { method: "POST", body: importForm(file, "Ana") })).json();
  const { messages } = await (await api(`/api/chats/${chatId}/messages?limit=100`)).json();
  const byText = Object.fromEntries(messages.map((message) => [message.text, message]));
  const first = byText["Bom dia, vamos à reunião?"];
  const last = byText["Obrigado pela reunião"];

  const search = await (await api(`/api/chats/${chatId}/search?q=Reuniao`)).json();
  assert.equal(search.message_ids.length, 3);
  assert.equal(search.message_ids[0], last.message_id);
  assert.equal(search.message_ids[2], first.message_id);
  assert.deepEqual((await (await api(`/api/chats/${chatId}/search?q=obrigado`)).json()).message_ids, [last.message_id]);

  const dates = await (await api(`/api/chats/${chatId}/dates`)).json();
  assert.equal(dates.first_date, first.message_date);
  assert.equal(dates.last_date, last.message_date);

  const locate = async (at) => {
    const payload = await (await api(`/api/chats/${chatId}/locate?at=${encodeURIComponent(at)}`)).json();
    return { message_id: payload.message_id, on_or_after: payload.on_or_after };
  };
  assert.deepEqual(await locate("2000-01-01T00:00:00Z"), { message_id: first.message_id, on_or_after: true });
  assert.deepEqual(await locate(last.message_date), { message_id: last.message_id, on_or_after: true });
  assert.deepEqual(await locate("2099-01-01T00:00:00Z"), { message_id: last.message_id, on_or_after: false });
  assert.equal((await api(`/api/chats/${chatId}/locate?at=ontem`)).status, 400);
  assert.equal((await api("/api/chats/99/search?q=oi")).status, 404);
});
