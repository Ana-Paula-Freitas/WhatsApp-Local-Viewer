# WhatsApp Local Viewer

**Português (Brasil)** · [English](README.en.md)

Navegue pelas suas conversas do WhatsApp do app para macOS direto no navegador — sem uploads, sem nuvem, sem servidores de terceiros. Tudo roda localmente na sua máquina.

O app lê os bancos SQLite do WhatsApp em **modo somente leitura** e serve uma interface parecida com o WhatsApp Web em `localhost`. Seus dados nunca saem do seu dispositivo.

---

## 📸 Capturas de tela

<table>
  <tr>
    <th>Claro</th>
    <th>Escuro</th>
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

Celular

<img width="430" height="932" src="https://github.com/user-attachments/assets/2765b840-6e8b-46c2-a919-1b7f997ce33b" />

---

## ✨ Recursos

- Navegue pelas conversas nas abas `Todas`, `Grupos` e `Arquivadas`, com busca e rolagem infinita
- Veja mensagens com suporte completo a mídia: imagens, vídeos, áudios, documentos, enquetes e cartões de contato
- Respostas/citações, @menções, chamadas e nomes de remetentes em grupos exibidos corretamente
- Janelas de informações de contatos e grupos, com lista de membros e fotos
- 🌙 Tema claro/escuro (segue a preferência do sistema), layout responsivo no celular e barra lateral redimensionável no computador

---

## 📂 Fonte dos dados

Aponte `--whatsapp-dir` para qualquer pasta que contenha um arquivo `ChatStorage.sqlite`. Pode ser:

- **App para macOS** — a pasta de dados usada pelo WhatsApp para Mac (não precisa copiar nada):
  ```
  ~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared
  ```
- **Backup do iOS** — extraído de um backup do iPhone (por exemplo, com o iMazing ou similar):
  ```
  ~/Desktop/WhatsApp-iOS-Export
  ```
- **Backup do Android** — extraído de um backup do Android ou de uma transferência de arquivos:
  ```
  ~/Desktop/WhatsApp-Android-Export
  ```

O app procura estes arquivos dentro da pasta:

| Arquivo | Para que serve |
|---------|----------------|
| `ChatStorage.sqlite` | Todas as conversas e mensagens (obrigatório) |
| `ContactsV2.sqlite` | Converte números de telefone em nomes de contatos |
| `Message/Media/…`, `Media/Profile/…` | Imagens, vídeos e fotos de perfil |

---

## 📥 Importar conversas exportadas (.zip, português do Brasil)

Você também pode ver conversas exportadas pelo WhatsApp em **Mais → Exportar conversa** (com ou sem mídia), desde que o
WhatsApp estivesse em **português (Brasil)** na hora de exportar. Exportações do Android
(`Conversa do WhatsApp com Fulano.txt`) e do iPhone (`_chat.txt`) são suportadas.

As conversas importadas ficam em uma pasta própria, a **biblioteca de importações**, nunca em uma pasta de dados real do
WhatsApp:

```bash
# Pelo navegador: inicie o visualizador em uma pasta vazia (ou nova) e use o botão de importar ao lado do botão de tema
uv run app.py --whatsapp-dir ./imported-chats

# Ou pela linha de comando (vários zips de uma vez)
uv run chat_import.py "Conversa do WhatsApp com Fulano.zip" --library-dir ./imported-chats --me "Seu Nome"
```

- `--me` / *Seu nome na conversa* (opcional): o seu nome como aparece na exportação, para que as suas mensagens apareçam
  à direita. Normalmente ele é identificado automaticamente — por mensagens que você apagou (*Você apagou esta
  mensagem*), pelo nome da outra pessoa em conversas individuais ou por conversas importadas antes — então só é
  preciso informar quando a identificação falhar.
- Os horários são interpretados no seu fuso horário (o fuso do navegador nos uploads; `--timezone America/Sao_Paulo` na
  linha de comando).
- Importar a mesma conversa de novo substitui a cópia anterior (útil para exportações atualizadas).
- Conversas em grupo são detectadas automaticamente (mais de dois participantes ou avisos como *criou o grupo*).

A biblioteca de importações contém um `ChatStorage.sqlite` no mesmo formato que o visualizador lê, além das mídias
extraídas em `Message/Media/Imported/`. O upload fica desativado quando `--whatsapp-dir` aponta para uma pasta real do
WhatsApp.

---

## 🌐 Versão no navegador (GitHub Pages)

O mesmo visualizador também existe como um site estático, que não precisa de servidor nem de instalação: abra a página,
escolha o `.zip` de uma conversa exportada e pronto. O zip é aberto **dentro do seu navegador** — nada é enviado, nada
fica guardado, e as conversas somem ao fechar a aba (na próxima vez, importe o zip de novo).

- Aqui só funcionam conversas exportadas (`.zip`); ler as pastas de dados do WhatsApp exige o app local.
- Exportações muito grandes (com muitos vídeos) usam mais memória do navegador.

**Para publicar:** no repositório, vá em **Settings → Pages → Build and deployment** e escolha **GitHub Actions** como
origem (*Source*). A partir daí, cada push na `main` roda os testes e publica o site com
[`.github/workflows/pages.yml`](.github/workflows/pages.yml), em `https://<usuario>.github.io/<repositorio>/`.

**Para testar no seu computador:**

```bash
make serve-site   # gera ./_site e abre em http://127.0.0.1:8000
```

---

## 🔒 Garantia de somente leitura

Este app apenas lê os seus dados do WhatsApp — ele nunca altera nada (a única escrita é a importação de zips para uma
biblioteca de importações separada):

- O SQLite é aberto com `mode=ro`
- Nenhuma consulta `INSERT`, `UPDATE` ou `DELETE` é executada
- Nenhum arquivo da sua pasta de dados é alterado
- Todo o processamento acontece localmente; nada é enviado pela rede

---

## 🚀 Como executar

**1. Instale as dependências**

```bash
make setup
```

**2. Inicie o visualizador**

```bash
# Dados do WhatsApp para Mac (pasta padrão)
uv run app.py

# Qualquer outra pasta de dados, ou uma biblioteca de importações para conversas exportadas em .zip
uv run app.py --whatsapp-dir ./imported-chats
```

Use `--host` e `--port` para mudar onde o servidor escuta (padrão `127.0.0.1:5000`).

**3. Abra no navegador**

```
http://127.0.0.1:5000
```

No GitHub Codespaces, abra a porta 5000 encaminhada pela aba **Portas (Ports)**.
