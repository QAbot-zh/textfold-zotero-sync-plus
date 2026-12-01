# TextFold to Zotero Plus

English · [简体中文](README.zh-CN.md)

TextFold to Zotero Plus transfers your highlights, comments, and questions from [TextFold](https://github.com/chenxiachan/textfold) to [Zotero](https://www.zotero.org/). It creates a native PDF highlight when it can locate the selected text with confidence. Otherwise, it saves a child note under the Zotero reference.

This independently maintained derivative is based on [TextFold to Zotero v1.1.0 by Jakende](https://github.com/Jakende/textfold-zotero-sync/releases/tag/v1.1.0) and preserves the upstream Git history.

## What Plus adds

| Feature | What you can do |
| --- | --- |
| Localized interface | Use the add-on in Simplified Chinese, English, or German. It follows Zotero's interface language and falls back to English for other languages. |
| More reliable Zotero links | Transfer notes for papers linked in TextFold's library index, including online papers whose individual metadata does not contain the Zotero item. Ambiguous links are reported. |
| Import TextFold papers from outside Zotero | Import papers added to TextFold from arXiv, web links, or local files into a Zotero collection in batches. Browse or search nested collections, or link a paper to its existing Zotero item. |
| More precise PDF highlights | Locate short terms using their source context. A partial selection that cannot be reliably matched in the PDF is saved as a child note on first import. This includes translations whose wording cannot be matched to the original. |
| Tag colors | Group keywords in different languages under one color, edit them as removable chips, and choose the default highlight color. Tags at the end of the note determine its color. |
| Import status | See how many notes were processed and inspect conflicts in the settings pane. |

## How it works

```mermaid
flowchart LR
    accTitle: From a TextFold note to Zotero
    read["Highlight, comment, or ask in TextFold"] --> link{"Zotero item linked?"}
    link -->|Yes| locate{"Selection found in the matching PDF?"}
    link -->|No| choose["Choose a collection or link an existing item"]
    choose --> locate
    locate -->|Yes| highlight["Zotero PDF highlight"]
    locate -->|No| note["Child note under the Zotero item"]
```

## Install

The add-on targets **Zotero Desktop 10.0.x** on Windows and macOS. The upstream compatibility baseline is **TextFold 0.10.57**. The same XPI works on both platforms.

1. [Build the XPI](#build-and-test), then open **Tools → Plugins** in Zotero.
2. Drag the `TextFold-Zotero-Sync-Plus-*.xpi` built in `dist/` into the Plugins window.
3. Open **Tools → TextFold → Zotero → Settings and status…**.

Plus uses its own add-on ID and keeps the existing transfer data under `textfold-zotero-sync` in the Zotero profile. When switching from the upstream add-on or an earlier local build with the upstream ID, disable that add-on first. Plus can reuse the prior settings and note mappings from the same Zotero profile. For an installed copy of Plus, open **Tools → Plugins** and choose **Check for Updates** from the gear menu.

## Sync a paper already linked to Zotero

1. Open a paper through TextFold's Zotero library picker. Highlight a passage, write a comment, or ask a question.
2. In Zotero, click **Tools → TextFold → Zotero → Transfer now**. Check the PDF reader or expand the reference to see its child notes.
3. To sync in the background, enable **Transfer automatically** in the add-on settings.

## Import TextFold papers from outside Zotero

1. Go to **Settings and status → Unlinked TextFold papers → Find papers**. Select the papers to import.
2. Open **Target collection**. Expand the tree or search by name. The selected path stays visible so you can confirm the location. If a writable collection was already selected in Zotero, Plus suggests it.
3. Click **Add to collection**. A new reference requires a specific writable collection. If a single item in the target library matches the DOI, arXiv ID, or source URL, Plus reuses it and keeps its existing collections. A new reference includes the local PDF when available and permitted by the library.
4. For a paper Zotero already contains, you can select one TextFold paper and click **Link to an existing item…** to choose the reference directly. Its collections are preserved.

Plus starts transferring notes after import. Subsequent transfers follow the saved reference even if you reorganize its collections.

## Configure tag colors

In **Tag colors**, select **Add color rule**, enter a keyword such as `方法` or `method`, and press Enter. Paste several keywords separated by commas or spaces to add them together. Click a swatch and **Save**. The **Default color** applies when no rule matches, including highlights with no comment.

<img src="docs/assets/zotero-settings.png" width="780" alt="Zotero settings showing grouped tag color rules, the default highlight color, and sync controls">

In TextFold, put tags at the end of the note, either after a space on the last line or on a separate final line:

```text
Compare the observation windows in the ablation.
#method #repro
```

The first trailing tag with a color rule sets the PDF highlight color. All recognized hashtags, including inline ones, remain in the Zotero comment and are also synced as searchable Zotero tags.

```mermaid
flowchart LR
    accTitle: How a TextFold hashtag sets a Zotero highlight color
    note["TextFold comment"] --> match{"Any trailing hashtag matches a color rule?"}
    match -->|Yes| rule["Use the first matching tag's color"]
    match -->|No| fallback["Use the default highlight color"]
    note --> tags["Keep hashtags in the comment<br/>and sync them as Zotero tags"]
```

## Data and sync behavior

- The add-on reads your local TextFold data. You can select the folder that contains `papers` in the settings. Defaults include `%LOCALAPPDATA%\TextFold` on Windows and `~/Library/Application Support/TextFold` on macOS. It also accepts `TEXTFOLD_DATA`.
- Repeated transfers update the same Zotero item. Local edits are protected and reported as conflicts. Items deleted in Zotero stay deleted. Removing a note in TextFold leaves its Zotero copy in place.
- Native PDF annotations are stored by Zotero. Zotero's PDF export can embed them in a copy of the PDF. The plugin makes no AI requests. Any Zotero cloud sync follows your Zotero settings.

## Build and test

From the repository root, using Python 3.9+ and Node.js 22 for tests:

```sh
python build.py
node --test core.test.cjs platform.test.cjs
```

The XPI is written to `dist/`. GitHub Actions builds the XPI for verification and runs a Windows Zotero integration test in a disposable profile. To publish a GitHub Release, build and upload the XPI, then register its version, download link, and SHA-256 in [`updates.json`](updates.json).

## Credits and license

Original add-on by **[Jakende](https://github.com/Jakende)**. Plus modifications are maintained by **[QAbot-zh](https://github.com/QAbot-zh)**. The PDF location code draws on [LLM-for-Zotero](https://github.com/yilewang/llm-for-zotero) by Yile Wang and contributors.

Distributed under [GNU AGPL v3](LICENSE). See [NOTICE](NOTICE) for attribution and modification details.
