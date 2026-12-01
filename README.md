# Arf

A quiet place for linked thoughts.

Arf is a desktop Markdown notebook for research and writing. Keep a paper open beside your draft, link related notes with `[[wikilinks]]`, and explore those connections in a graph. Notes live in a folder you choose.

[Download for Windows, macOS or Linux](https://github.com/tunabirgun/arf/releases/latest) · [User guide](https://tunabirgun.com/arf) · [Watch the film](https://www.youtube.com/watch?v=wfY2Gz6dfq0) · [Changelog](CHANGELOG.md)

![Arf note, references and graph](screenshot.png)

## Get started

1. Install Arf and choose a vault folder. Choose an empty folder to start fresh.
2. Select **New**, give your note a title, and write. Switch to **Read** to see formatted text, code and LaTeX equations.
3. Type `[[Project ideas]]` in Write mode. Follow the link in Read mode to open or create that note. Press **Ctrl+K** (**⌘K** on macOS) to search your vault.

Already have notes or references? Open **Settings → Import and export** to import Markdown files, a folder such as an Obsidian vault, a ZIP archive, or references in BibTeX, RIS or CSL-JSON. The Library lets you read a PDF or EPUB beside a note and insert citations as you write.

## Data and network use

Related-note suggestions are optional. Under **Settings → Connection suggestions**, choose a model to download from Hugging Face. Arf runs it on your device and verifies the runtime downloaded from jsDelivr against hashes recorded at build time. Reference searches and document retrieval contact their respective sources. If you put your vault in a third-party sync folder, that provider synchronizes its contents. The model cards describe the English and multilingual options. [ArfLLM](https://huggingface.co/tunabirgun/ArfLLM) · [ArfLLM_Multi](https://huggingface.co/tunabirgun/ArfLLM_Multi)

Use **Export .arf** for an Arf backup with notes, folders, Library records and reader highlights. Version 3.0.1 also includes attached reference files from the desktop vault. Earlier backups can contain just the file paths, so keep the original attachments when migrating. **Export as ZIP** produces Markdown and reference files for other tools. [Backup and sync guide](https://tunabirgun.com/arf/data)

## Build from source

Use Node.js 24 (pinned in `.nvmrc`), a current stable Rust toolchain and the build dependencies for your platform. Windows builds use the MSVC C++ toolchain. [Tauri prerequisites](https://tauri.app/start/prerequisites/)

```bash
npm ci
npm run tauri dev     # development build
npm run tauri build   # installers in src-tauri/target/release/bundle/
npm test              # unit tests
npx playwright install chromium
npm run test:e2e      # end-to-end tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development, [SECURITY.md](SECURITY.md) for vulnerability reports and release verification, and [ROADMAP.md](ROADMAP.md) for planned work.

## License

[MIT](LICENSE) © Tuna Birgün
