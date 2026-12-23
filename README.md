# Context Bridge

[Open Context Bridge](https://context-bridge-web.vercel.app/) · Try the built-in example without an API key or credits.

Turn a long conversation into a prompt for a new AI chat. Context Bridge keeps decisions, proposed ideas, work already reported and next steps separate.

## Web edition

1. Paste a chat, drop a UTF-8 text or Markdown file, or choose **Try an example**.
2. Select **Hand off**. The app prepares the prompt and tries to copy it to your clipboard. If copying is blocked, use **Copy handoff** or select the text yourself.
3. Paste the prompt into the next AI chat or use **Download .txt** to take it with you. The adjacent menu also offers Markdown and YAML.

The built-in Trailhead Tracker example works without a model request. Changing the example makes it a regular live request. The web edition asks the model for short notes and checks for matching source excerpts before exporting them. Line references point to the input. These checks do not establish that an AI interpretation is correct. Review important decisions before acting.

### Data and requests

Files are read in the browser. On handoff, the server forwards text to Gemma 4 31B on Ollama Cloud via the existing MetaForge gateway. The hosted projects share a quota of 100 calls per UTC day and 12 per minute. No owner key is distributed here. For your own deployment, configure your own model gateway and quota in `web/server/bridge.mjs`.

The optional OpenAI choice sends your text and personal key through the server directly to GPT-5.4 mini. Personal keys stay in tab memory until reload or switching to Gemma. The app makes no fallback calls to a different provider. Avoid pasting confidential data. Provider and hosting policies apply.

Long chats are split into parts of up to 23,000 UTF-16 units. Each part uses one model call. Completed parts stay in memory for a retry if interrupted. Newer parts come first within each category. Earlier decisions may have changed, especially across part boundaries. YAML includes short source excerpts. The app keeps no account or chat database. Starting over cannot erase downloads or the system clipboard.

### Run or test the web app

Use Node.js 22. There are no runtime packages to install.

```sh
cd web
node --test tests/*.test.mjs
node local.mjs
```

Open http://127.0.0.1:4382. The local web server still uses cloud providers for custom chats. For Vercel use the `web` root directory with the Other preset. The supplied configuration serves static assets from `public` and exposes one POST route at `/api/bridge`.

## Original Streamlit edition

The original six-stage workflow remains available for local research and detailed exports. Its pipeline builds an evidence ledger, drafts a continuity capsule, audits it against the source, then produces the two-part bridge pack and YAML state. It supports a bundled demo, your own OpenAI-compatible endpoint, local Ollama and an optional owner-configured provider. The original prompts and sample outputs are in `app/`.

From the repository root, create and activate a Python virtual environment, then run the following commands.

```sh
python -m pip install -r requirements.txt
python -m streamlit run app.py
python -m pytest -q
```

For private transcripts, use the local Streamlit edition with an Ollama model running on your own device. Keep all secrets outside version control. The included Geist webfont is covered by the SIL Open Font License in `web/public/OFL.txt`.
