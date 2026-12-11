from __future__ import annotations

import io
import re
import sqlite3
import tempfile
import unittest
import zipfile
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import UTC
from pathlib import Path
from zoneinfo import ZoneInfo

from app import create_app
from chat_import import (
    IMPORT_LIBRARY_MARKER,
    ChatImportError,
    can_import_into,
    chat_title_from_filename,
    import_chat_zip,
    parse_chat_text,
    participant_jid,
)

SAO_PAULO = ZoneInfo("America/Sao_Paulo")

ANDROID_DIRECT = """\
05/03/2024 09:15 - As mensagens e ligações são protegidas com a criptografia de ponta a ponta.
05/03/2024 09:16 - Ana: Bom dia! Tudo bem?
05/03/2024 09:17 - Bruno: Tudo ótimo
e com você?
05/03/2024 09:18 - Bruno: IMG-20240305-WA0001.jpg (arquivo anexado)
Olha essa foto
05/03/2024 09:19 - Ana: <Mídia oculta>
05/03/2024 09:20 - Bruno: Mensagem apagada
05/03/2024 09:21 - Ana: Vou chegar às 10:30 <Mensagem editada>
"""

IOS_GROUP = """\
‎[12/01/24, 18:00:01] Família: ‎As mensagens e ligações são protegidas com a criptografia de ponta a ponta.
‎[12/01/24, 18:00:02] Família: ‎Ana criou o grupo "Família"
[12/01/24, 18:01:00] Ana: Oi, pessoal!
[12/01/24, 18:02:30] Carlos: ‎<anexado: 00000003-PHOTO-2024-01-12-18-02-30.jpg>
[12/01/24, 18:03:00] +55 11 98765-4321: Chegando
[12/01/24, 18:04:00] Saiury: Oi
‎[12/01/24, 18:05:00] Carlos: ‎Esta mensagem foi apagada.
"""


def _expect_equal(actual: object, expected: object) -> None:
    if actual != expected:
        raise AssertionError(f"Expected {expected!r}, got {actual!r}")


def _expect_true(condition: object, message: str = "Expected condition to be true") -> None:
    if not condition:
        raise AssertionError(message)


@contextmanager
def _expect_raises(error_type: type[BaseException], pattern: str = "") -> Iterator[None]:
    try:
        yield
    except error_type as error:
        if not re.search(pattern, str(error)):
            raise AssertionError(f"{error!r} does not match {pattern!r}") from error
        return
    raise AssertionError(f"{error_type.__name__} not raised")


def _build_zip(entries: dict[str, str | bytes]) -> io.BytesIO:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in entries.items():
            archive.writestr(name, content)
    buffer.seek(0)
    return buffer


def _rows(library: Path, sql: str, params: tuple[object, ...] = ()) -> list[sqlite3.Row]:
    with closing(sqlite3.connect(library / "ChatStorage.sqlite")) as connection:
        connection.row_factory = sqlite3.Row
        return connection.execute(sql, params).fetchall()


class ParseChatTextTest(unittest.TestCase):
    def test_android_lines_multiline_and_attachments(self) -> None:
        chat = parse_chat_text(ANDROID_DIRECT, "Bruno", SAO_PAULO)
        _expect_equal(len(chat.messages), 7)
        _expect_equal(chat.messages[0].sender, None)
        _expect_equal(chat.messages[2].text, "Tudo ótimo\ne com você?")
        _expect_equal(chat.messages[3].attachment, "IMG-20240305-WA0001.jpg")
        _expect_equal(chat.messages[3].text, "Olha essa foto")
        _expect_equal(chat.messages[6].text, "Vou chegar às 10:30")
        _expect_equal(chat.senders, ["Ana", "Bruno"])

    def test_timestamps_use_given_timezone(self) -> None:
        chat = parse_chat_text(ANDROID_DIRECT, "Bruno", SAO_PAULO)
        _expect_equal(chat.messages[1].timestamp.astimezone(UTC).hour, 12)

    def test_ios_group_name_system_lines_and_two_digit_year(self) -> None:
        chat = parse_chat_text(IOS_GROUP, "Família", SAO_PAULO)
        _expect_equal(chat.messages[0].sender, None)
        _expect_equal(chat.messages[1].sender, None)
        _expect_equal(chat.messages[1].text, 'Ana criou o grupo "Família"')
        _expect_equal(chat.messages[2].timestamp.year, 2024)
        _expect_equal(chat.messages[3].attachment, "00000003-PHOTO-2024-01-12-18-02-30.jpg")
        _expect_equal(chat.senders, ["Ana", "Carlos", "+55 11 98765-4321", "Saiury"])

    def test_title_from_filename(self) -> None:
        _expect_equal(chat_title_from_filename("Conversa do WhatsApp com Bruno Silva.txt"), "Bruno Silva")
        _expect_equal(chat_title_from_filename("Conversa do WhatsApp com Família.zip"), "Família")

    def test_phone_named_participant_gets_real_jid(self) -> None:
        _expect_equal(participant_jid("+55 11 98765-4321"), "5511987654321@s.whatsapp.net")
        _expect_true(participant_jid("Ana").startswith("importado-ana-"))


class ImportChatZipTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.library = Path(self.temp_dir.name) / "library"

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def _import_android(self, me: str | None = "Ana") -> None:
        archive = _build_zip(
            {
                "Conversa do WhatsApp com Bruno.txt": ANDROID_DIRECT,
                "IMG-20240305-WA0001.jpg": b"\xff\xd8fakejpeg",
            }
        )
        self.result = import_chat_zip(archive, self.library, me=me, timezone_name="America/Sao_Paulo")

    def test_direct_chat_import(self) -> None:
        self._import_android()
        _expect_true(not self.result.is_group)
        _expect_equal(self.result.chat_name, "Bruno")
        _expect_equal(self.result.media_count, 1)
        _expect_true((self.library / IMPORT_LIBRARY_MARKER).is_file())

        messages = _rows(
            self.library,
            "SELECT m.*, mi.ZMEDIALOCALPATH AS media FROM ZWAMESSAGE m "
            "LEFT JOIN ZWAMEDIAITEM mi ON mi.Z_PK = m.ZMEDIAITEM ORDER BY m.Z_PK",
        )
        _expect_equal([row["ZMESSAGETYPE"] for row in messages], [10, 0, 0, 1, 0, 59, 0])
        _expect_equal([row["ZISFROMME"] for row in messages], [0, 1, 0, 0, 1, 0, 1])
        media_path = str(messages[3]["media"])
        _expect_true(media_path.startswith("Media/Imported/"))
        _expect_equal((self.library / "Message" / media_path).read_bytes(), b"\xff\xd8fakejpeg")

    def test_reimport_replaces_chat_and_media(self) -> None:
        self._import_android()
        self._import_android()
        _expect_true(self.result.replaced_existing)
        _expect_equal(len(_rows(self.library, "SELECT * FROM ZWACHATSESSION")), 1)
        _expect_equal(len(_rows(self.library, "SELECT * FROM ZWAMESSAGE")), 7)
        _expect_equal(len(_rows(self.library, "SELECT * FROM ZWAMEDIAITEM")), 1)

    def test_unknown_me_lists_participants(self) -> None:
        with _expect_raises(ChatImportError, "Participantes encontrados: Ana, Bruno"):
            self._import_android(me="Zé")

    def test_group_import_with_ios_zip(self) -> None:
        archive = _build_zip(
            {
                "_chat.txt": IOS_GROUP,
                "00000003-PHOTO-2024-01-12-18-02-30.jpg": b"jpeg",
            }
        )
        result = import_chat_zip(
            archive,
            self.library,
            me="Ana",
            timezone_name="America/Sao_Paulo",
            source_name="Conversa do WhatsApp com Família.zip",
        )
        _expect_true(result.is_group)
        _expect_equal(result.chat_name, "Família")
        members = [row["ZCONTACTNAME"] for row in _rows(self.library, "SELECT * FROM ZWAGROUPMEMBER ORDER BY Z_PK")]
        _expect_equal(members, ["Carlos", "+55 11 98765-4321", "Saiury"])
        chat = _rows(self.library, "SELECT * FROM ZWACHATSESSION")[0]
        _expect_true(str(chat["ZCONTACTJID"]).endswith("@g.us"))

    def test_zip_without_transcript_is_rejected(self) -> None:
        with _expect_raises(ChatImportError, "não contém"):
            import_chat_zip(_build_zip({"foto.jpg": b"x"}), self.library)

    def test_attachment_path_traversal_is_neutralized(self) -> None:
        transcript = "05/03/2024 09:18 - Bruno: evil.jpg (arquivo anexado)\n"
        archive = _build_zip({"Conversa do WhatsApp com Bruno.txt": transcript, "../../evil.jpg": b"x"})
        import_chat_zip(archive, self.library, me=None, timezone_name="UTC")
        _expect_true(not (Path(self.temp_dir.name) / "evil.jpg").exists())
        _expect_equal(len(list((self.library / "Message" / "Media" / "Imported").glob("*/evil.jpg"))), 1)

    def test_real_whatsapp_directory_is_protected(self) -> None:
        real_dir = Path(self.temp_dir.name) / "real"
        real_dir.mkdir()
        (real_dir / "ChatStorage.sqlite").write_bytes(b"")
        _expect_true(not can_import_into(real_dir))
        with _expect_raises(ChatImportError):
            import_chat_zip(_build_zip({"a.txt": ANDROID_DIRECT}), real_dir)


class ImportRouteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.library = Path(self.temp_dir.name) / "library"
        self.uploads = Path(self.temp_dir.name) / "uploads"
        self.client = create_app(
            {"WHATSAPP_DIR": str(self.library), "IMPORT_UPLOAD_DIR": str(self.uploads), "TESTING": True}
        ).test_client()

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_upload_then_browse_imported_chat(self) -> None:
        archive = _build_zip(
            {
                "Conversa do WhatsApp com Bruno.txt": ANDROID_DIRECT,
                "IMG-20240305-WA0001.jpg": b"\xff\xd8fakejpeg",
            }
        )
        response = self.client.post(
            "/api/import",
            data={
                "file": (archive, "Conversa do WhatsApp com Bruno.zip"),
                "me": "Ana",
                "timezone": "America/Sao_Paulo",
            },
            content_type="multipart/form-data",
        )
        _expect_equal((response.status_code, response.get_json()["chat_name"]), (200, "Bruno"))
        chat_id = response.get_json()["chat_id"]

        chats = self.client.get("/api/chats?tab=all").get_json()["chats"]
        _expect_equal([chat["chat_name"] for chat in chats], ["Bruno"])
        _expect_equal(chats[0]["last_message_text"], "Vou chegar às 10:30")

        messages = self.client.get(f"/api/chats/{chat_id}/messages").get_json()["messages"]
        image = next(message for message in messages if message["media"])
        _expect_equal(image["media"]["kind"], "image")
        _expect_true(image["media"]["available"])
        media_response = self.client.get(image["media"]["url"])
        _expect_equal(media_response.data, b"\xff\xd8fakejpeg")
        media_response.close()

        results = self.client.get("/api/chats?tab=all&q=foto").get_json()["message_results"]
        _expect_equal([result["snippet"] for result in results], ["Olha essa foto"])
        _expect_equal(self.client.get(f"/api/chats/{chat_id}/info").status_code, 200)

    def test_chunked_upload_imports_chat_and_removes_temp_file(self) -> None:
        payload = _build_zip({"Conversa do WhatsApp com Bruno.txt": ANDROID_DIRECT}).getvalue()
        start = self.client.post("/api/import/uploads")
        _expect_equal(start.status_code, 201)
        upload_id = start.get_json()["upload_id"]
        half = len(payload) // 2
        for offset, chunk in ((0, payload[:half]), (half, payload[half:])):
            response = self.client.put(f"/api/import/uploads/{upload_id}?offset={offset}", data=chunk)
            _expect_equal(response.get_json()["received"], offset + len(chunk))

        response = self.client.post(
            f"/api/import/uploads/{upload_id}/complete",
            data={"filename": "Conversa do WhatsApp com Bruno.zip", "me": "Ana", "timezone": "America/Sao_Paulo"},
        )
        _expect_equal((response.status_code, response.get_json()["chat_name"]), (200, "Bruno"))
        _expect_equal(list(self.uploads.iterdir()), [])

    def test_chunk_with_wrong_offset_is_rejected(self) -> None:
        upload_id = self.client.post("/api/import/uploads").get_json()["upload_id"]
        response = self.client.put(f"/api/import/uploads/{upload_id}?offset=10", data=b"abc")
        _expect_equal((response.status_code, response.get_json()["received"]), (409, 0))

    def test_unknown_or_invalid_upload_id_returns_404(self) -> None:
        _expect_equal(self.client.put("/api/import/uploads/../../etc?offset=0", data=b"x").status_code, 404)
        _expect_equal(self.client.post(f"/api/import/uploads/{'0' * 32}/complete").status_code, 404)

    def test_complete_with_invalid_zip_reports_error_and_cleans_up(self) -> None:
        upload_id = self.client.post("/api/import/uploads").get_json()["upload_id"]
        self.client.put(f"/api/import/uploads/{upload_id}?offset=0", data=b"not a zip")
        response = self.client.post(f"/api/import/uploads/{upload_id}/complete", data={"filename": "x.zip"})
        _expect_equal(response.status_code, 400)
        _expect_equal(list(self.uploads.iterdir()), [])

    def test_cancel_deletes_upload(self) -> None:
        upload_id = self.client.post("/api/import/uploads").get_json()["upload_id"]
        _expect_equal(self.client.delete(f"/api/import/uploads/{upload_id}").status_code, 204)
        _expect_equal(list(self.uploads.iterdir()), [])

    def test_index_shows_import_button(self) -> None:
        _expect_true(b'id="import-button"' in self.client.get("/").data)

    def test_upload_rejected_for_real_whatsapp_dir(self) -> None:
        real_dir = Path(self.temp_dir.name) / "real"
        real_dir.mkdir()
        (real_dir / "ChatStorage.sqlite").write_bytes(b"")
        client = create_app({"WHATSAPP_DIR": str(real_dir), "TESTING": True}).test_client()
        response = client.post(
            "/api/import",
            data={"file": (_build_zip({"a.txt": ANDROID_DIRECT}), "a.zip")},
            content_type="multipart/form-data",
        )
        _expect_equal(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
