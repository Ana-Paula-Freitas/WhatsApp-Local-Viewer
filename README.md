# WhatsApp Local Viewer

**English** · [Português (Brasil)](README.pt-BR.md)

Browse your WhatsApp chats from the macOS app directly in your browser — no uploads, no cloud, no third-party servers. Everything runs locally on your machine.

It reads WhatsApp's SQLite databases in **read-only mode** and serves a WhatsApp Web-like interface at `localhost`. Your data never leaves your device.

---

## 📸 Screenshots

<table>
  <tr>
    <th>Light</th>
    <th>Dark</th>
  </tr>
  <tr>
    <td><img src="https://github.com/user-attachments/assets/3cd0c72d-ff97-451d-9224-5fab83ed4ef1" /></td>
    <td><img src="https://github.com/user-attachments/assets/0fca4fb5-7149-44d4-b9c3-c39252354655" /></td>
  </tr>
  <tr>
    <td><img src="https://github.com/user-attachments/assets/7cbf9bed-5469-4426-8682-74ad797166ae" /></td>
    <td><img src="https://github.com/user-attachments/assets/5aa643d2-2a98-461a-a2ab-3c467c4d68d2" /></td>
  </tr>
  <tr>
    <td><img src="https://github.com/user-attachments/assets/d057f98f-7d46-41ba-a2b1-4676fd06cce2" /></td>
    <td><img src="https://github.com/user-attachments/assets/7c0e9bc2-4a3c-43c6-adab-fd9e39730571" /></td>
  </tr>
</table>

Mobile

<img width="430" height="932" src="https://github.com/user-attachments/assets/2765b840-6e8b-46c2-a919-1b7f997ce33b" />

---

## ✨ Features

- Browse chats across `All`, `Groups`, and `Archived` tabs with search and infinite scroll
- View messages with full media support: images, videos, audio, documents, polls, and contact cards
- Replied/quoted messages, @mentions, call events, and group sender labels all rendered correctly
- Contact and group info modals with member lists and avatars
- 🌙 Light/dark theme (follows system preference), responsive on mobile, resizable sidebar on desktop

---

## 📂 Data source

Point `--whatsapp-dir` at any directory that contains a `ChatStorage.sqlite` file. This can be:

- **macOS app** — the live data directory used by WhatsApp for Mac (no copying needed):
  ```
  ~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared
  ```
- **iOS backup** — extracted from an iPhone backup (e.g. via iMazing or similar):
  ```
  ~/Desktop/WhatsApp-iOS-Export
  ```
- **Android backup** — extracted from an Android backup or file transfer:
  ```
  ~/Desktop/WhatsApp-Android-Export
  ```

The app looks for these files inside that directory:

| File | Purpose |
|------|---------|
| `ChatStorage.sqlite` | All chats and messages (required) |
| `ContactsV2.sqlite` | Resolves phone numbers to display names |
| `Message/Media/…`, `Media/Profile/…` | Images, videos, and avatars |

---

## 📥 Importing exported chats (.zip, Portuguese – Brazil)

You can also browse chats exported with WhatsApp's **Mais → Exportar conversa** (with or without media), as long as
WhatsApp was set to **Portuguese (Brazil)** when exporting. Both Android (`Conversa do WhatsApp com Fulano.txt`) and
iPhone (`_chat.txt`) exports are supported.

Imported chats live in their own **import library** folder, never in a real WhatsApp data directory:

```bash
# From the browser: start the viewer on an empty (or new) folder and use the upload button next to the theme toggle
uv run app.py --whatsapp-dir ./imported-chats

# Or from the command line (several zips at once)
uv run chat_import.py "Conversa do WhatsApp com Fulano.zip" --library-dir ./imported-chats --me "Your Name"
```

- `--me` / *Your name in the chat* (optional): your display name as it appears in the export, so your messages show on
  the right. Usually it is detected automatically — from messages you deleted (*Você apagou esta mensagem*), from the
  other person's name in direct chats, or from chats imported before — so you only need it when detection fails.
- Times are interpreted in your timezone (the browser's timezone for uploads; `--timezone America/Sao_Paulo` on the CLI).
- Re-importing the same chat replaces the previous copy (useful for updated exports).
- Group chats are detected automatically (more than two participants or group notices such as *criou o grupo*).

The import library contains a `ChatStorage.sqlite` with the same layout the viewer reads, plus the extracted media under
`Message/Media/Imported/`. Uploads are disabled when `--whatsapp-dir` points to a real WhatsApp directory.

---

## 🌐 Browser-only version (GitHub Pages)

The same viewer also ships as a static site that needs no server and no installation: open the page, pick an exported
chat `.zip`, and read it. The zip is opened **inside your browser** — nothing is uploaded, nothing is stored, and the
chats are gone when you close the tab (import the zip again next time).

- Only exported chats (`.zip`) are supported here; reading WhatsApp's data folders needs the local app.
- Very large exports (many videos) use more browser memory.

**Publish it:** in the repository go to **Settings → Pages → Build and deployment** and choose **GitHub Actions** as the
source. Every push to `main` then runs the tests and publishes the site with
[`.github/workflows/pages.yml`](.github/workflows/pages.yml), at `https://<user>.github.io/<repository>/`.

**Try it locally:**

```bash
make serve-site   # builds ./_site and serves it at http://127.0.0.1:8000
```

---

## 🔒 Read-only guarantee

This app only reads your WhatsApp data — it never modifies anything (the only writes are zip imports into a separate
import library folder):

- SQLite is opened with `mode=ro`
- No `INSERT`, `UPDATE`, or `DELETE` queries are executed
- No files in your data directory are modified
- All processing happens locally; nothing is sent over the network

---

## 🚀 Run

**1. Install dependencies**

```bash
make setup
```

**2. Start the viewer**

```bash
# WhatsApp for Mac data (default directory)
uv run app.py

# Any other data directory, or an import library for exported .zip chats
uv run app.py --whatsapp-dir ./imported-chats
```

Use `--host` and `--port` to change where the server listens (default `127.0.0.1:5000`).

**3. Open in your browser**

```
http://127.0.0.1:5000
```

On GitHub Codespaces, open the forwarded port 5000 from the **Ports** tab instead.
