# GitHub Pages deployment

The complete original site is assembled by the Deploy Pocket Doom workflow.
The WebAssembly engine and images are stored as base64 in `deploy/encoded/`,
and the Freedoom WAD is downloaded from the official Freedoom 0.13.0 release.
Every file is verified against `deploy/manifest.json`.

To reconstruct the site locally:

```sh
python3 deploy/assemble.py /tmp/pocket-doom-site
```
