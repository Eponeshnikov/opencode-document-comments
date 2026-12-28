# Document Comments for OpenCode Desktop

[Русская инструкция](README.ru.md)

Select text, cells or a rectangular region in a document and add a comment to the current chat draft. The original file stays unchanged. The panel supports continuous scrolling, zoom, English and Russian, and optional Hex dictation.

## Install

```bash
opencode plugin add github:Eponeshnikov/opencode-document-comments
```

If GitHub shorthand asks for SSH credentials, use the public HTTPS URL instead.

```bash
opencode plugin add git+https://github.com/Eponeshnikov/opencode-document-comments.git
```

Restart OpenCode Desktop and choose **Enable**. Press **Ctrl+Alt+D** or choose **Document comments** in the **Open file** tab. Select a file in the project tree. If you already use a local checkout, keep just one entry for this plugin.

Tested on **Linux with OpenCode Desktop 2.6.7** (GUI contract 1.23). You need Git and Python 3.10+. There is no build step.

- **PDF and Excel** use PyMuPDF, Pillow and openpyxl. If missing, open a PDF or XLSX file and click **Download and install readers**. This creates a dedicated environment under `~/.local/share/opencode-document-comments/venv`. It uses uv or Python with venv and pip to download wheels from PyPI. With uv it can also download Python 3.12.
- **Word and PowerPoint** also require LibreOffice with Writer and Impress. Install Calc to preview older spreadsheets. Office layouts may vary with system fonts.
- **Plain text** works with Python alone. Use the rectangle button for a paged view.
- **Optional** features use Tesseract English and Russian language data for OCR and a configured `hex transcribe` command for voice comments.

![A rectangular selection with the comment field and Text or Screenshot controls](area.png)

## Review a document

| Action | How |
| --- | --- |
| Open a project file | Type `/doc report.docx` or ask your agent to open it in Document Comments. The tool is `tools.rune.open_document`. |
| Comment on a line | Enable the pointer icon, hover over a line and click. |
| Quote a precise range | Drag over text or cells, then press **Ctrl+Shift+X**. |
| Choose any area | Drag from a blank spot or use the dashed rectangle button to draw over text. Select **Text** or **Screenshot** at the bottom. |
| Dictate | Press **Ctrl+Shift+M** in the comment field to start and again to stop. |
| Save to the draft | Press **Enter** or click the arrow. Review the draft before sending it yourself. |
| Cancel | Press **Esc** or click a blank area. This discards the current comment. |

![A line outlined before clicking](hover.png)

## Privacy and permissions

The plugin uses `process` for local preview helpers, `microphone` for dictation, and `server-rpc` to stage screenshots with the local OpenCode service. Python helpers are bundled with the GUI. Path and document data are passed through standard input. No package installation happens until you request it.

**Text** adds a description, coordinates and any selected text to the draft. **Screenshot** sends the selected pixels as a PNG when you submit the message to your chosen model. Use an image-capable model. Pending crops are held in memory per workspace, up to 48 entries or 48 MiB of base64 data. Add the crop again if the service restarts or the cache evicts it before submission. Office previews are cached in a private runtime directory and cleaned up on later conversions.

Selections stay within one page. XLSX and XLSM previews show visible worksheets in blocks of 32 rows by 10 columns. The file limits are 3 MiB for text and 128 MiB for documents. Password-protected files are unsupported.

## Development

Edit the Python sources and run `python3 bundle.py` to refresh `gui/helpers.js`. Run `npm test` with Node.js, Python and the three reader packages installed. Both the GUI entry and the server entry in `package.json` are needed for screenshots.
