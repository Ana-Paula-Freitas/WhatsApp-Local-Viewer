"""Import WhatsApp "Exportar conversa" zip files (pt-BR) into a viewer-compatible library.

The importer builds a small `ChatStorage.sqlite` that mirrors the subset of the WhatsApp
Core Data schema read by the viewer, so imported chats reuse the regular read-only code paths.
Imports never touch a real WhatsApp data directory: they only write into a library directory
marked with `IMPORT_LIBRARY_MARKER`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import tempfile
import unicodedata
import zipfile
from collections.abc import Iterable
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime, tzinfo
from pathlib import Path, PurePosixPath
from typing import IO
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from utils import APPLE_EPOCH_OFFSET

IMPORT_LIBRARY_MARKER = ".whatsapp-local-viewer-imports"
CHAT_DB_NAME = "ChatStorage.sqlite"
MEDIA_ROOT = PurePosixPath("Message/Media/Imported")
MAX_MEDIA_FILE_BYTES = 2 * 1024 * 1024 * 1024
MAX_TOTAL_UNCOMPRESSED_BYTES = 20 * 1024 * 1024 * 1024

MESSAGE_TYPE_TEXT = 0
MESSAGE_TYPE_IMAGE = 1
MESSAGE_TYPE_VIDEO = 2
MESSAGE_TYPE_AUDIO = 3
MESSAGE_TYPE_CONTACT = 4
MESSAGE_TYPE_DOCUMENT = 8
MESSAGE_TYPE_SYSTEM = 10
MESSAGE_TYPE_STICKER = 15
MESSAGE_TYPE_DELETED = 59
MESSAGE_STATUS_READ = 8

SCHEMA = """
CREATE TABLE IF NOT EXISTS ZWACHATSESSION (
    Z_PK INTEGER PRIMARY KEY,
    ZCONTACTJID TEXT,
    ZCONTACTIDENTIFIER TEXT,
    ZPARTNERNAME TEXT,
    ZARCHIVED INTEGER DEFAULT 0,
    ZSESSIONTYPE INTEGER DEFAULT 0,
    ZUNREADCOUNT INTEGER DEFAULT 0,
    ZLASTMESSAGEDATE REAL,
    ZLASTMESSAGETEXT TEXT
);
CREATE TABLE IF NOT EXISTS ZWAMESSAGE (
    Z_PK INTEGER PRIMARY KEY,
    ZCHATSESSION INTEGER,
    ZMESSAGEDATE REAL,
    ZISFROMME INTEGER DEFAULT 0,
    ZMESSAGETYPE INTEGER DEFAULT 0,
    ZMESSAGESTATUS INTEGER DEFAULT 0,
    ZTEXT TEXT,
    ZFROMJID TEXT,
    ZGROUPMEMBER INTEGER,
    ZMEDIAITEM INTEGER,
    ZPARENTMESSAGE INTEGER
);
CREATE INDEX IF NOT EXISTS ZWAMESSAGE_CHAT_DATE ON ZWAMESSAGE (ZCHATSESSION, ZMESSAGEDATE, Z_PK);
CREATE TABLE IF NOT EXISTS ZWAMEDIAITEM (
    Z_PK INTEGER PRIMARY KEY,
    ZMEDIALOCALPATH TEXT,
    ZFILESIZE INTEGER,
    ZMETADATA BLOB,
    ZVCARDNAME TEXT,
    ZVCARDSTRING TEXT
);
CREATE TABLE IF NOT EXISTS ZWAGROUPMEMBER (
    Z_PK INTEGER PRIMARY KEY,
    ZCHATSESSION INTEGER,
    ZMEMBERJID TEXT,
    ZCONTACTNAME TEXT,
    ZFIRSTNAME TEXT,
    ZISADMIN INTEGER DEFAULT 0,
    ZISACTIVE INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS ZWAGROUPINFO (
    Z_PK INTEGER PRIMARY KEY,
    ZCHATSESSION INTEGER,
    ZCREATORJID TEXT,
    ZOWNERJID TEXT,
    ZSOURCEJID TEXT,
    ZPICTUREPATH TEXT
);
CREATE TABLE IF NOT EXISTS ZWAPROFILEPUSHNAME (
    Z_PK INTEGER PRIMARY KEY,
    ZJID TEXT,
    ZPUSHNAME TEXT
);
CREATE TABLE IF NOT EXISTS ZWAPROFILEPICTUREITEM (
    Z_PK INTEGER PRIMARY KEY,
    ZJID TEXT,
    ZPATH TEXT
);
CREATE TABLE IF NOT EXISTS ZWACHATPUSHCONFIG (
    Z_PK INTEGER PRIMARY KEY,
    ZJID TEXT,
    ZMUTEDUNTIL REAL
);
CREATE TABLE IF NOT EXISTS WLV_IMPORTED_CHAT (
    CHAT_PK INTEGER PRIMARY KEY,
    SOURCE_KEY TEXT UNIQUE NOT NULL,
    SOURCE_FILE TEXT,
    MEDIA_DIR TEXT,
    IMPORTED_AT TEXT,
    ME_NAME TEXT,
    SENDERS TEXT
);
"""

# Columns added after the first release; created on older libraries by `ensure_library`.
IMPORTED_CHAT_EXTRA_COLUMNS = {"ME_NAME": "TEXT", "SENDERS": "TEXT"}

# Android: "31/12/2023 23:59 - Nome: texto"; iOS: "[31/12/2023 23:59:59] Nome: texto".
_DIRECTIONAL_MARKS = "‎‏‪‫‬‭‮⁦⁧⁨⁩﻿"
_DATE = r"(?P<day>\d{1,2})/(?P<month>\d{1,2})/(?P<year>\d{2,4})"
_TIME = r"(?P<hour>\d{1,2}):(?P<minute>\d{2})(?::(?P<second>\d{2}))?(?:\s*(?P<ampm>[ap]\.?\s?m\.?))?"
ANDROID_LINE_PATTERN = re.compile(rf"^{_DATE},?\s+{_TIME}\s+[-–]\s+(?P<body>.*)$", re.IGNORECASE)
IOS_LINE_PATTERN = re.compile(rf"^\[{_DATE},?\s+{_TIME}\]\s+(?P<body>.*)$", re.IGNORECASE)
SENDER_PATTERN = re.compile(r"^(?P<sender>[^:]{1,120}?):\s?(?P<text>.*)$", re.DOTALL)

_PAGE_COUNT = r"(?:\s*•\s*\d+\s+p[áa]ginas?)?"
ANDROID_ATTACHMENT_PATTERN = re.compile(
    rf"^(?P<name>[^\n/\\]+?\.[A-Za-z0-9]{{1,6}}){_PAGE_COUNT}\s+\(arquivo anexado\)$", re.IGNORECASE
)
# iOS documents put the title and page count before the tag: "a.pdf • 1 página <anexado: 0001-a.pdf>".
IOS_ATTACHMENT_PATTERN = re.compile(r"^(?P<before>.*?)\s*<anexado:\s*(?P<name>[^>\n/\\]+)>$", re.IGNORECASE)
DOCUMENT_LABEL_PATTERN = re.compile(rf"^[^\n]*\.[A-Za-z0-9]{{1,6}}{_PAGE_COUNT}$", re.IGNORECASE)
EDITED_SUFFIX_PATTERN = re.compile(r"\s*<(?:esta )?mensagem (?:foi )?editada>\s*$", re.IGNORECASE)

DELETED_TEXTS = {
    "mensagem apagada",
    "esta mensagem foi apagada",
    "esta mensagem foi apagada.",
    "você apagou esta mensagem",
    "você apagou esta mensagem.",
    "essa mensagem foi apagada",
    "essa mensagem foi apagada.",
}

# Shown in the owner's own export when they deleted one of their messages.
OWN_DELETED_TEXTS = {"você apagou esta mensagem", "você apagou esta mensagem."}

GROUP_SYSTEM_HINTS = (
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
)

SYSTEM_TEXT_HINTS = (
    "criptografia de ponta a ponta",
    "mensagens temporárias",
    "código de segurança",
    "mudou para um novo número",
    "mudou o número de telefone",
)

TXT_NAME_PREFIXES = (
    "conversa do whatsapp com ",
    "conversa do whatsapp - ",
    "whatsapp chat with ",
    "whatsapp chat - ",
)

EXTENSION_MESSAGE_TYPES = {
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
}


class ChatImportError(ValueError):
    """Raised when a zip file cannot be imported as a WhatsApp chat export."""


@dataclass
class ParsedMessage:
    """One message parsed from the export text."""

    timestamp: datetime
    sender: str | None
    text: str
    attachment: str | None = None


@dataclass
class ParsedChat:
    """A whole chat parsed from the export text."""

    title: str
    messages: list[ParsedMessage] = field(default_factory=list)

    @property
    def senders(self) -> list[str]:
        """Return distinct sender names in first-seen order."""
        return list(dict.fromkeys(message.sender for message in self.messages if message.sender))


@dataclass(frozen=True)
class ImportResult:
    """Summary returned after importing one chat."""

    chat_id: int
    chat_name: str
    is_group: bool
    message_count: int
    media_count: int
    replaced_existing: bool
    me_name: str | None = None
    me_detected: bool = False

    def to_dict(self) -> dict[str, str | int | bool | None]:
        """Convert the import result into JSON-ready dict form."""
        return {
            "chat_id": self.chat_id,
            "chat_name": self.chat_name,
            "is_group": self.is_group,
            "message_count": self.message_count,
            "media_count": self.media_count,
            "replaced_existing": self.replaced_existing,
            "me_name": self.me_name,
            "me_detected": self.me_detected,
        }


def _clean_line(raw_line: str) -> str:
    """Strip invisible bidi marks WhatsApp inserts around names and attachments."""
    return raw_line.translate({ord(mark): None for mark in _DIRECTIONAL_MARKS}).rstrip("\r")


def _match_header(line: str) -> re.Match[str] | None:
    """Match the timestamp header of a new message line."""
    return IOS_LINE_PATTERN.match(line) or ANDROID_LINE_PATTERN.match(line)


def _header_datetime(match: re.Match[str], zone: tzinfo) -> datetime:
    """Build an aware datetime from a matched message header."""
    year = int(match["year"])
    if year < 100:
        year += 2000
    hour = int(match["hour"])
    ampm = (match["ampm"] or "").lower().replace(".", "").replace(" ", "")
    if ampm == "pm" and hour < 12:
        hour += 12
    elif ampm == "am" and hour == 12:
        hour = 0
    return datetime(
        year,
        int(match["month"]),
        int(match["day"]),
        hour,
        int(match["minute"]),
        int(match["second"] or 0),
        tzinfo=zone,
    )


def _split_attachment(text: str) -> tuple[str | None, str]:
    """Split an attachment reference from the message text (caption is kept)."""
    first_line, _, rest = text.partition("\n")
    stripped = first_line.strip()
    for pattern in (IOS_ATTACHMENT_PATTERN, ANDROID_ATTACHMENT_PATTERN):
        attachment_match = pattern.match(stripped)
        if attachment_match:
            groups = attachment_match.groupdict()
            before = (groups.get("before") or "").strip()
            if DOCUMENT_LABEL_PATTERN.match(before):
                before = ""  # Document title/page count repeated by the export, not a caption.
            caption = "\n".join(part for part in (before, rest.strip()) if part)
            return attachment_match["name"].strip(), caption
    return None, text


def _contains_hint(value: str, hints: tuple[str, ...]) -> bool:
    """Return whether any hint phrase appears in `value` as whole words."""
    lowered = value.lower()
    return any(re.search(rf"(?<!\w){re.escape(hint)}(?!\w)", lowered) for hint in hints)


def _looks_like_system(sender: str, text: str, title: str) -> bool:
    """Detect system notices that happen to contain ':' or use the chat name as sender (iOS)."""
    if _contains_hint(sender, GROUP_SYSTEM_HINTS) or len(sender.split()) > 8:
        return True
    if _contains_hint(text, SYSTEM_TEXT_HINTS):
        return True
    return sender == title and _contains_hint(text, GROUP_SYSTEM_HINTS)


def chat_title_from_filename(file_name: str) -> str:
    """Derive the chat title from the export file name (e.g. 'Conversa do WhatsApp com Ana.txt')."""
    stem = PurePosixPath(file_name).stem.strip()
    lowered = stem.lower()
    for prefix in TXT_NAME_PREFIXES:
        if lowered.startswith(prefix):
            return stem[len(prefix) :].strip() or stem
    return stem


def parse_chat_text(content: str, title: str, zone: tzinfo) -> ParsedChat:
    """Parse the text of a pt-BR WhatsApp export into messages."""
    chat = ParsedChat(title=title)
    current: tuple[datetime, str] | None = None
    buffer: list[str] = []

    def flush() -> None:
        if current is None:
            return
        timestamp, body = current
        full_body = "\n".join([body, *buffer]).strip("\n")
        sender_match = SENDER_PATTERN.match(full_body)
        sender: str | None = None
        text = full_body
        if sender_match and "\n" not in sender_match["sender"]:
            sender = sender_match["sender"].strip()
            text = sender_match["text"]
            if _looks_like_system(sender, text, title):
                sender, text = None, full_body if sender != title else text
        text = EDITED_SUFFIX_PATTERN.sub("", text).strip()
        attachment: str | None = None
        if sender is not None:
            attachment, text = _split_attachment(text)
        chat.messages.append(ParsedMessage(timestamp=timestamp, sender=sender, text=text, attachment=attachment))

    for raw_line in content.splitlines():
        line = _clean_line(raw_line)
        header = _match_header(line)
        if header is None:
            if current is not None:
                buffer.append(line)
            continue
        flush()
        current = (_header_datetime(header, zone), header["body"])
        buffer = []
    flush()
    return chat


def _slug(value: str) -> str:
    """Return an ASCII slug safe for file and JID names."""
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", normalized).strip("-").lower()
    return slug[:40] or "chat"


def _short_hash(value: str) -> str:
    """Return a short stable hash for synthetic identifiers."""
    return hashlib.sha1(value.encode("utf-8"), usedforsecurity=False).hexdigest()[:10]


def _phone_digits(name: str) -> str:
    """Return phone digits when a sender name is just a phone number."""
    if not re.fullmatch(r"[+\d\s().-]{8,}", name):
        return ""
    digits = re.sub(r"\D", "", name)
    return digits if 8 <= len(digits) <= 15 else ""


def participant_jid(name: str) -> str:
    """Build a JID for an export participant (real number when the name is a phone number)."""
    digits = _phone_digits(name)
    if digits:
        return f"{digits}@s.whatsapp.net"
    return f"importado-{_slug(name)}-{_short_hash(name)}@s.whatsapp.net"


def to_coredata(value: datetime) -> float:
    """Convert an aware datetime into a Core Data timestamp."""
    return value.timestamp() - APPLE_EPOCH_OFFSET


def resolve_zone(timezone_name: str | None) -> tzinfo:
    """Resolve an IANA timezone name, falling back to the machine's local zone."""
    if timezone_name:
        try:
            return ZoneInfo(timezone_name)
        except ZoneInfoNotFoundError, ValueError:
            pass
    local_zone = datetime.now().astimezone().tzinfo
    if local_zone is None:
        raise ChatImportError("Não foi possível determinar o fuso horário local.")
    return local_zone


def is_import_library(directory: Path) -> bool:
    """Return whether a directory is an import library created by this module."""
    return (directory / IMPORT_LIBRARY_MARKER).is_file()


def can_import_into(directory: Path) -> bool:
    """Return whether imports may write into `directory` without touching real WhatsApp data."""
    if is_import_library(directory):
        return True
    if not directory.exists():
        return True
    return directory.is_dir() and not (directory / CHAT_DB_NAME).exists() and not any(directory.iterdir())


def ensure_library(directory: Path) -> Path:
    """Create the import library (marker + schema) when needed and return the database path."""
    if not can_import_into(directory):
        raise ChatImportError(
            f"{directory} não é uma biblioteca de importações. Use uma pasta vazia para conversas importadas."
        )
    directory.mkdir(parents=True, exist_ok=True)
    (directory / IMPORT_LIBRARY_MARKER).touch()
    database_path = directory / CHAT_DB_NAME
    with closing(sqlite3.connect(database_path)) as connection:
        connection.executescript(SCHEMA)
        existing = {row[1] for row in connection.execute("PRAGMA table_info(WLV_IMPORTED_CHAT)")}
        for column, column_type in IMPORTED_CHAT_EXTRA_COLUMNS.items():
            if column not in existing:
                connection.execute(f"ALTER TABLE WLV_IMPORTED_CHAT ADD COLUMN {column} {column_type}")
        connection.commit()
    return database_path


def detect_owner(
    chat: ParsedChat,
    known_names: Iterable[str] = (),
    other_chat_senders: Iterable[Iterable[str]] = (),
) -> str | None:
    """Guess which participant exported the chat (the "me" side), or None when unsure.

    Evidence, strongest first: the owner's own deleted messages ("Você apagou esta mensagem");
    a direct chat named after the other person; a name already known to be the owner; the only
    participant shared with most previously imported chats.
    """
    senders = chat.senders
    for message in chat.messages:
        if message.sender and message.text.strip().lower() in OWN_DELETED_TEXTS:
            return message.sender

    looks_direct = not any(
        message.sender is None and _contains_hint(message.text, GROUP_SYSTEM_HINTS) for message in chat.messages
    )
    if looks_direct and chat.title in senders:
        others = [sender for sender in senders if sender != chat.title]
        if len(others) == 1:
            return others[0]
    if looks_direct and len(senders) == 1 and senders[0] != chat.title and chat.title:
        return senders[0]

    known = [sender for sender in senders if sender in set(known_names)]
    if len(known) == 1:
        return known[0]

    other_sets = [set(names) for names in other_chat_senders]
    scores = sorted(((sum(sender in names for names in other_sets), sender) for sender in senders), reverse=True)
    if scores and scores[0][0] >= 2 and (len(scores) == 1 or scores[0][0] > scores[1][0]):
        return scores[0][1]
    return None


def _library_owner_hints(connection: sqlite3.Connection, skip_title: str) -> tuple[set[str], list[list[str]]]:
    """Return owner names and participant lists of other chats already in the library."""
    known: set[str] = set()
    others: list[list[str]] = []
    rows = connection.execute(
        "SELECT ME_NAME, SENDERS FROM WLV_IMPORTED_CHAT WHERE substr(SOURCE_KEY, instr(SOURCE_KEY, ':') + 1) <> ?",
        [skip_title],
    ).fetchall()
    for me_name, senders in rows:
        if me_name:
            known.add(str(me_name))
        try:
            parsed = json.loads(senders) if senders else []
        except ValueError:
            parsed = []
        if isinstance(parsed, list):
            others.append([str(name) for name in parsed])
    return known, others


def _find_chat_txt(archive: zipfile.ZipFile) -> zipfile.ZipInfo:
    """Locate the chat transcript inside the export zip."""
    candidates = [
        info
        for info in archive.infolist()
        if not info.is_dir()
        and info.filename.lower().endswith(".txt")
        and not PurePosixPath(info.filename).name.startswith(".")
        and "__macosx" not in info.filename.lower()
    ]
    if not candidates:
        raise ChatImportError("O arquivo .zip não contém o .txt da conversa exportada.")

    def rank(info: zipfile.ZipInfo) -> tuple[int, int]:
        name = PurePosixPath(info.filename).name.lower()
        is_chat_name = name == "_chat.txt" or name.startswith(TXT_NAME_PREFIXES)
        return (0 if is_chat_name else 1, -info.file_size)

    return sorted(candidates, key=rank)[0]


def _decode_text(raw: bytes) -> str:
    """Decode the transcript (UTF-8 with optional BOM, falling back to UTF-16 / cp1252)."""
    for encoding in ("utf-8-sig", "utf-16"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("cp1252", errors="replace")


def _media_index(archive: zipfile.ZipFile, transcript: zipfile.ZipInfo) -> dict[str, zipfile.ZipInfo]:
    """Index zip members by base name for attachment lookup."""
    index: dict[str, zipfile.ZipInfo] = {}
    total_size = 0
    for info in archive.infolist():
        if info.is_dir() or info is transcript or "__macosx" in info.filename.lower():
            continue
        total_size += info.file_size
        base_name = PurePosixPath(info.filename.replace("\\", "/")).name
        if base_name and not base_name.startswith("."):
            index.setdefault(base_name, info)
            index.setdefault(base_name.lower(), info)
    if total_size > MAX_TOTAL_UNCOMPRESSED_BYTES:
        raise ChatImportError("O arquivo .zip é grande demais para importar.")
    return index


def _safe_file_name(name: str) -> str:
    """Return a file name without path components or control characters."""
    base_name = PurePosixPath(name.replace("\\", "/")).name
    cleaned = "".join(char for char in base_name if char.isprintable() and char not in '<>:"|?*')
    return cleaned.strip(" .") or "anexo"


def _extract_member(archive: zipfile.ZipFile, info: zipfile.ZipInfo, target: Path) -> int:
    """Stream one zip member to disk (size-capped) and return bytes written."""
    if info.file_size > MAX_MEDIA_FILE_BYTES:
        raise ChatImportError(f"Anexo grande demais: {info.filename}")
    written = 0
    with archive.open(info) as source, target.open("wb") as destination:
        while chunk := source.read(1024 * 1024):
            written += len(chunk)
            if written > MAX_MEDIA_FILE_BYTES:
                raise ChatImportError(f"Anexo grande demais: {info.filename}")
            destination.write(chunk)
    return written


def _is_group_chat(chat: ParsedChat, me: str | None) -> bool:
    """Guess whether the export is a group chat."""
    others = [sender for sender in chat.senders if sender != me]
    if len(others) > 1:
        return True
    for message in chat.messages:
        if message.sender is None and _contains_hint(message.text, GROUP_SYSTEM_HINTS):
            return True
    return False


def _message_type(message: ParsedMessage, media_path: str | None) -> int:
    """Map a parsed message to a WhatsApp message type."""
    if message.sender is None:
        return MESSAGE_TYPE_SYSTEM
    if message.text.strip().lower() in DELETED_TEXTS and not message.attachment:
        return MESSAGE_TYPE_DELETED
    if media_path and message.attachment:
        return EXTENSION_MESSAGE_TYPES.get(PurePosixPath(message.attachment).suffix.lower(), MESSAGE_TYPE_DOCUMENT)
    return MESSAGE_TYPE_TEXT


def _delete_existing_chat(connection: sqlite3.Connection, source_key: str) -> int | None:
    """Remove rows from a previous import of the same chat so re-imports replace it."""
    row = connection.execute("SELECT CHAT_PK FROM WLV_IMPORTED_CHAT WHERE SOURCE_KEY = ?", [source_key]).fetchone()
    if row is None:
        return None
    chat_pk = int(row[0])
    connection.execute(
        "DELETE FROM ZWAMEDIAITEM WHERE Z_PK IN (SELECT ZMEDIAITEM FROM ZWAMESSAGE WHERE ZCHATSESSION = ?)", [chat_pk]
    )
    connection.execute("DELETE FROM ZWAMESSAGE WHERE ZCHATSESSION = ?", [chat_pk])
    connection.execute("DELETE FROM ZWAGROUPMEMBER WHERE ZCHATSESSION = ?", [chat_pk])
    connection.execute("DELETE FROM ZWAGROUPINFO WHERE ZCHATSESSION = ?", [chat_pk])
    connection.execute("DELETE FROM ZWACHATSESSION WHERE Z_PK = ?", [chat_pk])
    connection.execute("DELETE FROM WLV_IMPORTED_CHAT WHERE CHAT_PK = ?", [chat_pk])
    return chat_pk


@dataclass
class _ChatWriter:
    """Writes one parsed chat into the library database and media folder."""

    connection: sqlite3.Connection
    archive: zipfile.ZipFile
    media_index: dict[str, zipfile.ZipInfo]
    staging_dir: Path
    media_rel_dir: PurePosixPath
    chat_jid: str
    me_name: str | None
    is_group: bool
    chat_pk: int = 0
    media_count: int = 0
    member_pks: dict[str, int] = field(default_factory=dict)
    extracted: dict[str, str] = field(default_factory=dict)

    def insert_chat(self, chat_pk: int | None, title: str, senders: list[str]) -> None:
        """Insert the chat session (reusing the old primary key on re-import) and group members."""
        cursor = self.connection.execute(
            "INSERT INTO ZWACHATSESSION (Z_PK, ZCONTACTJID, ZCONTACTIDENTIFIER, ZPARTNERNAME, ZSESSIONTYPE) "
            "VALUES (?, ?, ?, ?, ?)",
            [chat_pk, self.chat_jid, self.chat_jid, title, 1 if self.is_group else 0],
        )
        self.chat_pk = int(cursor.lastrowid or 0)
        if not self.is_group:
            return
        for sender in senders:
            if sender == self.me_name:
                continue
            member_cursor = self.connection.execute(
                "INSERT INTO ZWAGROUPMEMBER (ZCHATSESSION, ZMEMBERJID, ZCONTACTNAME) VALUES (?, ?, ?)",
                [self.chat_pk, participant_jid(sender), sender],
            )
            self.member_pks[sender] = int(member_cursor.lastrowid or 0)
        self.connection.execute(
            "INSERT INTO ZWAGROUPINFO (ZCHATSESSION, ZCREATORJID, ZOWNERJID, ZSOURCEJID) VALUES (?, '', '', ?)",
            [self.chat_pk, self.chat_jid],
        )

    def _store_attachment(self, message: ParsedMessage) -> int | None:
        """Extract a message attachment and insert its media row; return the media primary key."""
        if not message.attachment:
            return None
        info = self.media_index.get(message.attachment) or self.media_index.get(message.attachment.lower())
        if info is None:
            if not message.text:
                message.text = f"{message.attachment} (anexo não incluído na exportação)"
            return None
        if info.filename not in self.extracted:
            file_name = _safe_file_name(message.attachment)
            _extract_member(self.archive, info, self.staging_dir / file_name)
            self.extracted[info.filename] = file_name
            self.media_count += 1
        file_name = self.extracted[info.filename]
        is_vcard = file_name.lower().endswith(".vcf")
        cursor = self.connection.execute(
            "INSERT INTO ZWAMEDIAITEM (ZMEDIALOCALPATH, ZFILESIZE, ZVCARDNAME, ZVCARDSTRING) VALUES (?, NULL, ?, ?)",
            [
                # Stored without the leading "Message/" like real WhatsApp rows. File size stays NULL so the
                # viewer's preview/HD image merging heuristic never merges distinct imported photos.
                str(PurePosixPath(*self.media_rel_dir.parts[1:]) / file_name),
                PurePosixPath(file_name).stem if is_vcard else None,
                _decode_text(self.archive.read(info)) if is_vcard else None,
            ],
        )
        return int(cursor.lastrowid or 0)

    def insert_message(self, message: ParsedMessage) -> tuple[float, str] | None:
        """Insert one message; return `(date, preview)` unless it is a system notice."""
        media_pk = self._store_attachment(message)
        message_type = _message_type(message, "media" if media_pk else None)
        is_from_me = bool(self.me_name and message.sender == self.me_name)
        text = "" if message_type == MESSAGE_TYPE_DELETED else message.text
        if message.sender is None:
            from_jid = None
        elif is_from_me:
            from_jid = participant_jid(self.me_name or "") if self.me_name else None
        else:
            from_jid = participant_jid(message.sender) if self.is_group else self.chat_jid
        message_date = to_coredata(message.timestamp)
        self.connection.execute(
            "INSERT INTO ZWAMESSAGE (ZCHATSESSION, ZMESSAGEDATE, ZISFROMME, ZMESSAGETYPE, ZMESSAGESTATUS, "
            "ZTEXT, ZFROMJID, ZGROUPMEMBER, ZMEDIAITEM) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                self.chat_pk,
                message_date,
                1 if is_from_me else 0,
                message_type,
                MESSAGE_STATUS_READ,
                text,
                from_jid,
                None if is_from_me else self.member_pks.get(message.sender or ""),
                media_pk,
            ],
        )
        if message_type == MESSAGE_TYPE_SYSTEM:
            return None
        return message_date, text or (message.attachment or "")


def _read_export(archive: zipfile.ZipFile, source_name: str | None, zone: tzinfo) -> tuple[ParsedChat, zipfile.ZipInfo]:
    """Find and parse the transcript inside an export zip."""
    transcript = _find_chat_txt(archive)
    title_source = PurePosixPath(transcript.filename).name
    if title_source.lower() == "_chat.txt" and source_name:
        title_source = PurePosixPath(source_name).name
    title = chat_title_from_filename(title_source) or "Conversa importada"
    parsed = parse_chat_text(_decode_text(archive.read(transcript)), title, zone)
    if not parsed.messages:
        raise ChatImportError(
            "Nenhuma mensagem reconhecida. Verifique se a conversa foi exportada com o WhatsApp em português."
        )
    return parsed, transcript


def _replace_media_dir(staging_dir: Path, final_dir: Path) -> None:
    """Swap the freshly extracted media folder into place after the database commit."""
    if final_dir.exists():
        shutil.rmtree(final_dir)
    staging_dir.rename(final_dir)


def import_chat_zip(
    zip_source: str | Path | IO[bytes],
    library_dir: Path,
    *,
    me: str | None = None,
    timezone_name: str | None = None,
    source_name: str | None = None,
    known_names: Iterable[str] = (),
) -> ImportResult:
    """Import one exported chat zip into the library and return a summary.

    `me` is the export owner's display name as it appears in the transcript; messages from that
    sender are shown as outgoing. When it is empty the owner is detected (see `detect_owner`), also
    using `known_names` (names the user was identified as before). Re-importing a chat with the
    same title replaces the old copy.
    """
    zone = resolve_zone(timezone_name)
    database_path = ensure_library(library_dir)
    me_name = (me or "").strip() or None

    try:
        archive = zipfile.ZipFile(zip_source)
    except zipfile.BadZipFile as error:
        raise ChatImportError("O arquivo enviado não é um .zip válido.") from error

    with archive:
        parsed, transcript = _read_export(archive, source_name, zone)
        if me_name and me_name not in parsed.senders:
            participants = ", ".join(parsed.senders) or "nenhum"
            raise ChatImportError(f"'{me_name}' não aparece nesta conversa. Participantes encontrados: {participants}.")

        me_detected = False
        if me_name is None:
            with closing(sqlite3.connect(database_path)) as connection:
                library_known, other_senders = _library_owner_hints(connection, parsed.title)
            me_name = detect_owner(parsed, {*known_names, *library_known}, other_senders)
            me_detected = me_name is not None

        is_group = _is_group_chat(parsed, me_name)
        source_key = f"{'group' if is_group else 'direct'}:{parsed.title}"
        media_rel_dir = MEDIA_ROOT / f"{_slug(parsed.title)}-{_short_hash(source_key)}"
        final_media_dir = library_dir / media_rel_dir
        final_media_dir.parent.mkdir(parents=True, exist_ok=True)
        staging_dir = Path(tempfile.mkdtemp(prefix=".staging-", dir=final_media_dir.parent))
        chat_jid = (
            f"importado-{_short_hash(source_key)}@g.us"
            if is_group
            else participant_jid(next((s for s in parsed.senders if s != me_name), parsed.title))
        )

        try:
            with closing(sqlite3.connect(database_path)) as connection:
                connection.execute("BEGIN")
                try:
                    previous_pk = _delete_existing_chat(connection, source_key)
                    writer = _ChatWriter(
                        connection=connection,
                        archive=archive,
                        media_index=_media_index(archive, transcript),
                        staging_dir=staging_dir,
                        media_rel_dir=media_rel_dir,
                        chat_jid=chat_jid,
                        me_name=me_name,
                        is_group=is_group,
                    )
                    writer.insert_chat(previous_pk, parsed.title, parsed.senders)
                    previews = [preview for message in parsed.messages if (preview := writer.insert_message(message))]
                    last_date, last_text = (
                        previews[-1] if previews else (to_coredata(parsed.messages[-1].timestamp), "")
                    )
                    connection.execute(
                        "UPDATE ZWACHATSESSION SET ZLASTMESSAGEDATE = ?, ZLASTMESSAGETEXT = ? WHERE Z_PK = ?",
                        [last_date, last_text, writer.chat_pk],
                    )
                    connection.execute(
                        "INSERT INTO WLV_IMPORTED_CHAT "
                        "(CHAT_PK, SOURCE_KEY, SOURCE_FILE, MEDIA_DIR, IMPORTED_AT, ME_NAME, SENDERS) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)",
                        [
                            writer.chat_pk,
                            source_key,
                            source_name or "",
                            str(media_rel_dir),
                            datetime.now().astimezone().isoformat(),
                            me_name,
                            json.dumps(parsed.senders, ensure_ascii=False),
                        ],
                    )
                    connection.commit()
                except BaseException:
                    connection.rollback()
                    raise
            _replace_media_dir(staging_dir, final_media_dir)
        finally:
            shutil.rmtree(staging_dir, ignore_errors=True)

    return ImportResult(
        chat_id=writer.chat_pk,
        chat_name=parsed.title,
        is_group=is_group,
        message_count=len(parsed.messages),
        media_count=writer.media_count,
        replaced_existing=previous_pk is not None,
        me_name=me_name,
        me_detected=me_detected,
    )


def main(argv: list[str] | None = None) -> int:
    """CLI entry point: import one or more exported chat zips into a library directory."""
    parser = argparse.ArgumentParser(
        description="Importa conversas exportadas do WhatsApp (.zip, exportadas em português)."
    )
    parser.add_argument("zips", nargs="+", type=Path, help="Arquivos .zip gerados por 'Exportar conversa' no WhatsApp.")
    parser.add_argument(
        "--library-dir",
        type=Path,
        default=Path("imported-chats"),
        help="Pasta da biblioteca de importações (padrão: ./imported-chats).",
    )
    parser.add_argument(
        "--me", help="Seu nome como aparece na conversa (suas mensagens ficam à direita). Padrão: detectar."
    )
    parser.add_argument("--timezone", help="Fuso horário da exportação, ex.: America/Sao_Paulo (padrão: local).")
    args = parser.parse_args(argv)

    exit_code = 0
    for zip_path in args.zips:
        try:
            result = import_chat_zip(
                zip_path, args.library_dir, me=args.me, timezone_name=args.timezone, source_name=zip_path.name
            )
        except (ChatImportError, OSError) as error:
            print(f"✗ {zip_path}: {error}")
            exit_code = 1
            continue
        verb = "substituíd" if result.replaced_existing else "importad"
        kind, action = ("grupo", f"{verb}o") if result.is_group else ("conversa", f"{verb}a")
        print(f"✓ {kind} '{result.chat_name}' {action}: {result.message_count} mensagens, {result.media_count} anexos")
        if result.me_detected:
            print(f"  suas mensagens: {result.me_name} (detectado automaticamente)")
        elif not result.me_name:
            print("  não foi possível identificar quem é você; use --me para indicar seu nome")
    print(f"\nPara visualizar: uv run app.py --whatsapp-dir {args.library_dir}")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
