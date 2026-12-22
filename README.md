# Local Knowledge Agent

A support assistant that answers from your own documents. Add PDFs, Word files, web pages or notes, then ask questions in the control panel, put a chat button on your website, or open the chat in the Chrome side panel.

It runs on your computer. Answers come from Google Gemini or from a local model in [Ollama](https://ollama.com); with Ollama, documents and questions never leave the machine. Data is kept in a single SQLite file, and there is nothing to install besides Node.js.

![The test chat: a question about returning a helmet, the answer, and the five passages it was based on with their sections and scores](docs/screenshots/chat.png)

## Quick start

Requires [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/adev-labs/local-knowledge-agent.git
cd local-knowledge-agent
npm install
npm start
```

The control panel opens at http://localhost:3000. If the port is taken, the next free one is used and printed. On Windows you can double-click `start.cmd` instead: it installs the dependencies on the first run and starts the server.

A **Get started** list on the first page walks through the setup:

1. Open **Settings** and choose who writes the answers and who searches the documents:
   - **Gemini**: paste a free API key from [Google AI Studio](https://aistudio.google.com/apikey) and press **Check**. The model lists come from the API.
   - **Ollama**: [install Ollama](https://ollama.com/download), then download a chat model and a search model from the list in Settings (for example `qwen3:4b` and `bge-m3`).
2. Add documents, or press **Add the example** to load the handbook of a fictional bike shop.
3. Ask questions in **Test chat**. Each answer shows the passages it was based on.

The dots next to the model names in the sidebar turn green when the models are ready; hover over them to see what is missing.

## Features

- **Documents**: PDF, DOCX, HTML, Markdown and plain text (UTF-8 or UTF-16) up to 20 MB, or text pasted into the panel. Indexing runs in the background with progress, and failed documents can be retried.
- **Section-aware search**: documents are split along their headings (Markdown, numbered and capitalised headings in any language, also in PDFs). Search combines embedding similarity with a boost for sections the question names, then takes passages from several sections so that rules and their exceptions arrive together. Follow-up questions are searched together with the previous question, and the number of passages per answer is adjustable.
- **Smart splitting** (optional): the chat model groups text by topic. Its output is accepted only when it is a verbatim copy of the source that covers at least 90 % of it; otherwise the fast splitter is used, so the model can never rewrite your documents.
- **Two providers, mixed freely**: Gemini for answers and Ollama for search, or any other combination. Changing the search model marks the affected documents for re-indexing.
- **Ollama management**: start Ollama, download models from a short list or by name (including GGUF files from Hugging Face), and delete them, all from Settings.
- **Website widget**: one script tag adds a chat button to any site, or an iframe embeds the chat in a page. Title, greeting, suggested questions, colors and the side of the screen are configurable, with a live preview.
- **Conversations**: questions asked through the widget are grouped by visitor and saved with the passages the answers used. Sorting by the weakest match brings up the questions your documents do not cover, and everything can be exported as CSV.
- **Editable instructions**: the system prompt is yours to change, with a reset to the default.

| | |
|---|---|
| ![Knowledge base with three indexed documents: a PDF, a text file and a Markdown handbook](docs/screenshots/knowledge.png) | ![Settings: Ollama for answers and search, installed models and models to download](docs/screenshots/settings.png) |
| ![Widget settings with suggested questions, colors and a live preview](docs/screenshots/widget-settings.png) | ![Conversations sorted by the weakest match, with a question the documents do not cover on top](docs/screenshots/conversations.png) |

## Website widget

![The chat widget open on a shop website, answering a suggested question](docs/screenshots/widget.png)

Open **Website widget** to set the title, greeting, suggested questions and colors and to copy the embed code:

```html
<script src="https://assistant.example.com/widget.js" defer></script>
```

The server listens only on this computer, so visitors need a public address that leads to it, such as a tunnel ([Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), [ngrok](https://ngrok.com)) or a reverse proxy:

```bash
cloudflared tunnel --url http://localhost:3000
```

Enter that address under **Public address** so the embed code uses it. Under **Allowed sites**, list the sites that may show the widget; other sites cannot embed it. If the server is not running, the chat button simply does not appear on the site.

## Chrome extension

The `extension` folder is a Chrome side panel with the same chat.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Click the extension icon. The panel connects to `http://127.0.0.1:3000`; use the gear button to change the address.

## Security

The control panel can change settings, read conversations and spend API quota, so it answers only to a browser on the same computer. A request is refused unless it comes from a loopback address, names `localhost` or `127.0.0.1` as its host, carries no proxy headers, and is not sent by another website. Requests that arrive through a tunnel are refused even though the tunnel itself connects locally.

Only the widget is public: its page, its script and two endpoints, `/api/widget/config` and `/api/widget/chat`. The chat endpoint answers only from the knowledge base, accepts messages of up to 4,000 characters and allows 20 messages per minute from each visitor. Visitors see a neutral message when something fails; the details stay in the server log. The widget page may be framed only by the allowed sites, when they are set.

The Gemini key is stored in the local database and is never sent back to the browser in full. It can also be supplied as the `GEMINI_API_KEY` environment variable.

## Configuration

Environment variables:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port of the server. |
| `HOST` | `127.0.0.1` | Address to listen on. With `0.0.0.0` the widget is reachable from the network; the control panel stays local. |
| `DATA_DIR` | `./data` | Folder for the database. |
| `GEMINI_API_KEY` | | Gemini key, used when none is saved in Settings. |
| `OPEN_BROWSER` | `1` | Set to `0` to not open the browser on start. |

On Windows (PowerShell): `$env:PORT="8080"; npm start`. If the port is reserved by Windows, the next free one is used.

Everything the app stores is in `data/knowledge.db`: documents, their chunks and vectors, settings and conversations. Delete the folder to start over.

## How it works

```
document ─► extract text ─► split into sections ─► chunks ─► embeddings ─► SQLite
                                                                             │
question ─► embedding ─► score chunks (similarity + section match) ─► pick from top sections
                                                                             │
                                          system prompt + passages + history ─► streamed answer
```

| Path | Contents |
|---|---|
| `src/rag/` | Text extraction, section detection, chunking, ingestion queue, search |
| `src/ai/` | Gemini and Ollama clients behind one interface, Ollama process control |
| `src/routes/` | HTTP API for documents, settings, chat and the widget |
| `src/security.js` | Local-only access, security headers, rate limiting |
| `public/admin/` | Control panel (plain ES modules, no build step) |
| `public/widget/` | Widget chat page; `public/widget.js` is the embed script |
| `extension/` | Chrome side panel |

## Development

```bash
npm test
```

The tests cover text extraction, splitting, search scoring, settings validation, the access rules, the panel API and the whole path from upload to answer, with a fake model in place of Gemini and Ollama. They run on Linux, macOS and Windows in CI. There are no native dependencies to build, so `npm install` works the same on every platform, including Windows on ARM.

## License

[MIT](LICENSE)
