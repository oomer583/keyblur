# 🔒 keyblur

Take a screenshot, and keyblur hides the secrets in it (API keys, tokens, passwords, database URLs) **before** the image reaches your clipboard or your disk. Everything runs on your computer. Nothing is uploaded: the app blocks every web request, and an Electron net-log of a full run (`--log-net-log`) shows zero network requests.

**Status: v0.2 (`tools` branch), the redaction engine and the capture tools work on Windows. It is not a finished product** (see [Known limits](#-known-limits)).

> **This is the `tools` branch.** It was created on **28 December 2026** (details below). [`main`](https://github.com/oomer583/keyblur/tree/main) keeps the earlier v0.1 until this branch is merged.

## ✨ What it does
1. Press **Ctrl+Shift+K** (or **PrintScreen**, if Windows does not keep it for the Snipping Tool), or click **New** in the preview. A small capture bar appears at the top of the screen, like the Snipping Tool's:
   - **Rectangle** (default): drag over the area you want, press the ✓.
   - **Window**: hover a window, it lights up, click it. You get that window **as it looks on screen**, so a window in front of it stays visible.
   - **Full screen**, and **✕** to cancel (also Esc).
2. keyblur captures the screen itself, *before* the bar or the selector appear. The raw screenshot is never written to disk or to the clipboard. While it scans, the clipboard holds only a short placeholder text.
3. Local OCR reads the **clean** capture (never your drawings), rules find the secrets, and a preview opens with every hidden region marked.
4. In the preview you can draw with the **pen**, **highlighter** and **eraser**, **crop**, and **undo / redo**. Drawings sit in their own layer above the blur: the eraser only removes strokes and can never uncover a hidden region. The "Captured by Keyblur" mark is added last and cannot be drawn over or cropped away.
5. **Ctrl+V** pastes the fully redacted image. **Save** asks for a project name (Enter = use it, Esc = skip naming) and writes `2026-12-27 14-58 project topic.png` to `Pictures/keyblur/<project>/` (one folder per project, can be switched off in the "…" menu). Only the project name is remembered, never the image. A delay of 3, 5 or 10 seconds can be set next to **New**.

Hover a region and an eye icon appears: click it to show or hide that one region. The clipboard always stays fully hidden, a saved file shows the regions as you left them.

## 🗓️ 28 December 2026: what was built today
All of this was built and tested on **28 December 2026**, on the [`tools` branch](https://github.com/oomer583/keyblur/tree/tools) (17 commits, [see the list](https://github.com/oomer583/keyblur/commits/tools)).

**Capture**
- **Area selection (Rectangle).** Reuses the open-source selection overlay from [electron-screenshots](https://github.com/nashaofu/screenshots) (MIT). Its own OK and Save buttons are cancelled, so the raw image never reaches the clipboard or the disk: every selection goes through keyblur's scan first. The library's preload crashed inside Electron's sandbox (`Buffer is not defined`), so keyblur patches it at start-up.
- **Scan the clean picture.** A test showed that a drawn arrow over a secret hid it from OCR (0 regions found instead of 2). Now the clean screen is captured *before* the overlay opens, that clean crop is scanned, and the regions are blurred on whatever you drew.
- **Capture bar** like the Snipping Tool's: Rectangle / **Window** / Full screen / ✕, shown before the capture.
- **Window mode:** hover a window, it lights up, click it. The picture is that window's rectangle cut from the clean screen, so windows in front of it stay visible.
- **Delay** of 3, 5 or 10 seconds.

**Preview and editing**
- Preview window laid out like the Snipping Tool: top bar with New, delay, pen, highlighter, eraser, crop, undo / redo, save, copy.
- Drawing sits in its own layer **above** the blur. The eraser only removes strokes and can never uncover a hidden region. The "Captured by Keyblur" mark is added last and cannot be drawn over or cropped away.
- **One folder per project** in `Pictures/keyblur/` (can be switched off), app icon (a placeholder), plain dark background.

**Detector fixes** (found on real screens)
- Two ordinary words glued by OCR (`Loglar1yapistirirken`) were hidden as a "key". Fixed.
- A secret in a URL path on a private host (`https://box.ngrok-free.app/mcp/<uuid>`) was missed in 163 of 200 tries. Fixed. Chat-app links and code-host repo names stay visible on purpose.
- Real-screen check: a screenshot of a connector settings page with a private server address came out with the secret part fully hidden.

**Tests added:** `--selecttest`, `--edittest`, `--bartest` (Electron), `glued_words_test.js`, more cases in `url_test.js`.

**Not verified yet:** window order and edge size of Window mode on a real desktop, and the Windows notification after a capture. Both are listed under [Known limits](#-known-limits).

## 🧱 The blur cannot be undone
A normal blur or pixelation keeps information that tools like Depix and Unredacter can recover. keyblur throws the secret's pixels away and draws **made-up blurred text** that does not depend on the secret at all. The tests check this directly: scrambling the pixels under a block gives a byte-identical result.

## 🚀 Quick start
Needs Node.js 22 or newer.

```
git clone https://github.com/oomer583/keyblur
cd keyblur/app
npm install
npx electron .
```

Then press PrintScreen. The tray icon has "Capture now" and "Quit".

## 🔍 What it finds
Provider keys (GitHub, OpenAI, Anthropic, AWS, Google, Slack, Stripe), JWTs, bearer tokens, private keys, `NAME=value` secrets, "my password is …" and "my secrets are A and B" sentences (also in Turkish), passwords inside database URLs, long random-looking strings, and card numbers. Words around a secret stay readable, for example `my password is` and `GITHUB_TOKEN=`.

It handles dark and light themes, coloured chat bubbles, selected rows, secrets that wrap onto a second line, and small text.

## 📊 How well does it work?
- Synthetic benchmark (`node app/test/parity.js <folder>`): 82 of 82 secrets covered, 4 of 50 decoys hidden by mistake, about 1.1 s per image on a 2-core sandbox. These numbers were measured before the 28 December detector fixes (see below) and have not been re-measured.
- Leak test (`app/test/redact_test.js`) on real screenshots from one Windows 11 PC (Chrome, WhatsApp Web light and dark at two zoom levels, Telegram, VS Code, Notepad, PowerShell, Discord, plus 125% and 150% scaled copies): no readable piece of any fake secret is left, nothing outside the blocks changes, and the blocks do not depend on the secret.

**28 December fixes found on a real screen:** two ordinary words that OCR glued together (`Loglar1yapistirirken`) were hidden as a "key", and a secret in a URL path on a private host (`https://box.ngrok-free.app/mcp/<uuid>`) was missed. Both are fixed and have regression tests (`glued_words_test.js`, `url_test.js`).

**Be careful with these numbers:** the detector was tuned on the same images that score it, and every new kind of screen has found new misses so far. Treat the results as "works on the screens we tried", not as a guarantee.

## ⚠️ Known limits
- Tested only on Windows 11, one PC, screens captured at 1920×1080 (125% display scaling). macOS and Linux are untested.
- Window mode was tested with simulated windows. Its window order and edge size on a real Windows 11 desktop are still being verified. A browser **tab** cannot be captured on its own, only the whole browser window (use Rectangle for a tab).
- No free-form capture and no video, only Rectangle, Window and Full screen.
- Invite links (for example a Discord server invite) are not treated as secrets and stay visible. Hide them by hand if they matter.
- The Windows notification after a capture does not appear on every PC (the preview still opens and the taskbar icon flashes).
- No installer yet, and the app is not code-signed.
- Plain-letter secrets with no digit or symbol are not detected as such (a password like `correcthorse`).
- A label next to a secret can still lose its last letter on some screens.
- The agent filter's reading-quality gate is a heuristic. A blurry image that OCR still reads with confidence passes it.
- Scanning takes a few seconds, longer on busy screens.
- The detector was built from fake secrets only. It can miss real formats we have not seen.
- **Always look at the preview before you share an image.**

## 🧰 Extra: command line and MCP server
The same engine runs without the window. The main flow (PrintScreen) already hides secrets before anything is copied, so this part is for images keyblur did not capture itself: old screenshots, shots from other tools or a phone, or a folder of files to clean up. Both run **locally** on your own computer, there is no server.

**Command line** (inside `app/`):
```
node src/cli.js screenshot.png -o safe.png     # prints one JSON line, exit code 0 = redacted, 3 = needs user review
```

**MCP server** (stdio, local only). One tool, `redact_image(path, user_confirmed?)`:
```
claude mcp add keyblur -- node /full/path/to/keyblur/app/src/mcp.js
```
or add `{"mcpServers":{"keyblur":{"command":"node","args":["/full/path/to/keyblur/app/src/mcp.js"]}}}` to your MCP client's config.

- It returns the redacted PNG plus a short report: how many regions, which kinds of secret (never the text), how well the OCR could read the image.
- If **nothing** is found, the image is returned as it is, with `secretsFound: 0`. The agent decides.
- If the OCR cannot read the image reliably (blurred, tiny text, heavy compression), status is `needs_user_review` and **no image is returned**. The agent is told to ask you. Only after you agree does it call again with `user_confirmed=true`.
- The raw image is never returned. Only png, jpg, webp, bmp and gif files up to 25 MB, given as an absolute path.

**Honest limits of this mode:** the tool cannot stop an agent from setting `user_confirmed=true` without asking you, and it cannot stop an agent from opening the raw file directly. It protects the images that go through it. The reading-quality gate was calibrated on about 34 real screenshots and a few blurred or shrunken copies, not on a large set.

## 🧪 Tests
```
node app/test/parity.js <folder with png files>     # detection benchmark
FAKES=<file> node app/test/redact_test.js a.png b.png  # leak, independence and reveal tests
npx electron . --no-sandbox --selftest in.png out.png  # inside app/: Electron end-to-end check
node app/test/names_test.js                            # file naming rules
node app/test/url_test.js                              # plain repo/page URLs stay visible, URLs with secrets are hidden
node app/test/glued_words_test.js                      # plain words glued by OCR are not mistaken for a key
node app/test/mcp_test.js good.png blurred.png fakes.txt  # MCP server end to end (reading-quality gate, rejected paths)
npx electron . --no-sandbox --uitest in.png            # inside app/: drives the naming popup with real key events (needs a display, e.g. xvfb-run)
npx electron . --no-sandbox --selecttest in.png        # area selection: nothing raw reaches the clipboard or disk
npx electron . --no-sandbox --edittest in.png          # pen / eraser / undo / crop, blur never uncovered, watermark survives
npx electron . --no-sandbox --bartest in.png           # capture bar, window picker, full screen, cancel
```
`KEYBLUR_RAW_DIR=<folder>` saves the raw capture for testing. **Test mode only, use fake secrets.** `KEYBLUR_NO_WATERMARK=1` turns the mark off.

## 🤖 AI use disclosure
Built with AI assistance (Claude, by Anthropic) for the 12 Days of AI hackathon.
- **Author (oomer583):** the idea, the requirements, every design decision (local-only, own capture, clipboard always hidden, labels stay visible, non-reversible blur, the "engine is done" test criteria), and all testing on a real PC: he collected the real screenshots, ran every build and reported every miss.
- **Claude wrote** most of the code in `app/`, `bench/` and `testdata/`, working from the author's requirements and test results.
- **Open-source code reused (disclosed):** the area-selection overlay comes from the MIT-licensed [electron-screenshots](https://github.com/nashaofu/screenshots) (and `react-screenshots`), window positions come from the Apache-2.0 `node-screenshots`. keyblur never uses their clipboard or save defaults: every selection goes through keyblur's own scan first. See [THIRD_PARTY.md](THIRD_PARTY.md).
- All test secrets are fake. The fake keys in `app/test/redact_test.js` are random fixtures, not real keys.

Everything in this repository was created on or after 26 December 2026. Nothing was copied from an earlier project. Not related to [omsenjalia/keyblur](https://github.com/omsenjalia/keyblur) (a video blur tool).

## 🧩 Built with
[Electron](https://www.electronjs.org/), [electron-screenshots](https://github.com/nashaofu/screenshots) (MIT, area selection), [node-screenshots](https://github.com/nashaofu/node-screenshots) (Apache-2.0, window list), [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) with the English language data, [sharp](https://sharp.pixelplumbing.com/). The `bench/` baseline uses Python, Tesseract, OpenCV, NumPy and Pillow.

## 📄 License
To be decided by the author.
