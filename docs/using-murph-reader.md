# Using Murph Reader

## Open a document
Drop a file onto the page, or tap **Choose a file**. It reads **PDF**, **Word (.docx)**, **Markdown (.md)** and **text (.txt)**.
- Big PDFs (hundreds of pages) open in a few seconds, and the page stays usable while they load.
- Scanned PDFs (pictures of pages) have no text to read. Run them through a text-recognition (OCR) tool first.
- Old Word (.doc) and RTF files: save them as .docx or PDF first.

Everything you open stays in **Recent** on that device. Reopen a document to carry on exactly where you stopped, with the same voice and speed.

## Listen
| Control | Keyboard |
|---|---|
| Play / pause | **Space** |
| Previous / next sentence | **← / →** |
| Previous / next paragraph | **Shift + ← / →** |
| Faster / slower (0.5× to 3×, in steps of 0.1) | **+ / −** |
| Search in the document | **/** |
| Voice commands on / off | **M** |
| Close the side panel | **Esc** |

- **Click any sentence** to read from there.
- The sentence being read is highlighted, the word is marked, and the page scrolls to follow. If you scroll away, it waits a few seconds before following again.
- The bar at the bottom shows how far through you are and how long is left at your current speed.
- **Sleep** pauses the reading after 5 to 90 minutes.
- **⬇ MP3** saves the whole narration as one MP3 file.

## Voice commands (🎙)
Tap 🎙 once. It keeps listening until you tap it again. **While it's reading, start with "Reader"** so it doesn't mistake the book for a command, for example: *"Reader, pause."* When it's paused, plain commands work.

| Say | It does |
|---|---|
| pause · stop | pauses |
| resume · play · continue | carries on |
| faster · slower · speed 1.5 | changes speed |
| next · back · previous | moves a sentence |
| next paragraph · previous paragraph | moves a paragraph |
| go to page 12 · go to section 3 | jumps |
| read from the beginning | starts over |
| what page am I on | tells you the page (or section) and how far through you are |
| add note *your words…* | saves a note on the current sentence |
| highlight that | highlights the current sentence |
| remind me in 10 minutes *to stretch* | sets a reminder |
| remind me tomorrow at 9 *to call Dana* | sets a reminder |
| summarize this section | Qwen writes a short summary in the side panel |

Phrasing doesn't have to be exact. Anything the app doesn't recognise goes to Qwen on your server, which works out what you meant, for example *"Reader, hush for a sec."*

## Notes, highlights and reminders
- **Select text** to get a bar with four highlight colours, **✎ Note**, and **▶ Read from here**.
- **☰ Panel** shows **Contents**, **Notes** (edit, delete, jump to), **Highlights** (jump to, remove), **Reminders** and **Summary**.
- Export notes and highlights as **Markdown** or **text** from the Notes or Highlights tab.
- Reminders pop up while the app is open, and also as a browser notification if you allowed them. To be reminded when the app is closed, tap **.ics** to add the reminder to your calendar.

## Settings (⚙)
- **Voice:** *Murph voices* are the natural voices from your server, free and unlimited. *This device's voices* work offline. The app switches to these by itself if it can't reach the server, and tells you.
- **Reading:** text size, line spacing, and light, sepia or dark theme.
- **Voice commands:** when the wake word is needed, and whether Qwen may interpret looser phrasing.
- The number of characters spoken this session is shown for interest; there is no charge.

## Privacy
Your documents and notes stay in the browser on your device. The server (your own R7625) only sees the sentence it is reading, the short clip after you speak a command, and a section you ask it to summarize. Nothing is sent to any outside company.
