# keyblur

Finds secrets (API keys, tokens, passwords, card numbers) in screenshots and blurs them. Runs locally, nothing is uploaded.

**Status: day 1 of a hackathon project. Nothing here is a finished product.**

## Where things stand (2026-12-26)
A first baseline works: local OCR (Tesseract) plus pattern rules, scored on a synthetic test set.
See `bench/results.txt`. The numbers are optimistic: the rules were tuned on the same set that scores them, and the images are clean, computer-drawn screenshots. Real screenshots have not been tested yet.

## AI use disclosure
This project is built with AI assistance (Claude, by Anthropic).
- **Author (oomer583):** the idea, the requirements, the design decisions, the project direction, the plan and all decisions about what to keep or cut.
- **Claude wrote** the first versions of `testdata/gen.py` (the synthetic test-image generator) and `bench/bench.py` (the OCR + pattern baseline), working from the author's requirements.
- All test secrets are fake. See `testdata/README.md`.

Everything in this repository was created on or after 26 December 2026. Nothing was copied from an earlier project.

Not related to [omsenjalia/keyblur](https://github.com/omsenjalia/keyblur) (a video blur tool).

## Layout
- `testdata/` synthetic screenshots with fake secrets, plus `ground_truth.csv` (where every secret and decoy is). `gen.py` regenerates them.
- `bench/` baseline benchmark: `pip install -r bench/requirements.txt`, install Tesseract, then `python bench/bench.py`.

## Third-party
- [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) (Apache-2.0)
- Python: pytesseract, OpenCV, NumPy, Pillow

## License
To be decided by the author.
