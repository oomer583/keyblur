# Third-party code

keyblur is built on open-source packages. The full license text of each one is in its own package under `app/node_modules/<name>/LICENSE`, and Electron's installed copy also ships the Chromium license list. Licenses below were read from each package's `package.json` on 28 December 2026.

## Direct dependencies and tools

- **Electron** 45.8.2 - MIT - app shell (includes Chromium and Node.js, each with their own licenses)
- **tesseract.js** 5.1.1 - Apache-2.0 - local OCR
- **@tesseract.js-data/eng** 1.0.0 - MIT (package metadata; the English language data inside is Tesseract's `eng.traineddata`, whose own license was not re-checked here) - English OCR language data
- **sharp** 0.33.5 - Apache-2.0 - image cropping and blurring
  - **libvips** (prebuilt inside the `@img/sharp-libvips-*` packages) - **LGPL-3.0-or-later**. keyblur uses it unmodified, as a separate shared library loaded by sharp, so this license applies to that library and does not change the license of keyblur's own code (this is the author's reading, not legal advice).
- **electron-screenshots** and **react-screenshots** - Copyright (c) 2019 nashaofu - https://github.com/nashaofu/screenshots - MIT - region selector
- **node-screenshots** 0.2.10 - Apache-2.0 - window list

keyblur never uses the clipboard or save defaults of the screenshot packages: the selected image always goes through keyblur's local secret scan first.

## Other packages

The rest of the dependency tree (transitive packages) is made up almost entirely of MIT, ISC, Apache-2.0 and BSD licensed packages. There is no GPL or AGPL package in it as of 28 December 2026 (checked by reading every installed package's license field).
