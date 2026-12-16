# allinone

A grab bag of small tools I vibecode for my own day-to-day use. Nothing here
is meant to be a polished product: each tool exists because it scratched an
itch, and it stays as long as it's useful.

## Tools

| Tool | What it does | Status |
| ---- | ------------ | ------ |
| [`semester-tracker`](tools/semester-tracker) | Cozy semester tracker: weekly grid per module, Vornote/final grades, stats and forecasts. Offline PWA, data in localStorage | working |


<!-- Add a row per tool, e.g.:
| [`tool-name`](tools/tool-name) | One-line description | working / wip / abandoned |
-->

## Layout

Each tool lives in its own folder with its own short README covering what it
does and how to run it. Shared bits (if any ever show up) go in a common
folder instead of being copy-pasted around.

## Building and deploying

Tools are static pages without a build step. On every push to `main` that touches
`tools/`, [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs each
tool's `npm test` (if it has one) and publishes the `tools/` folder to GitHub Pages,
so a tool ends up at `https://<user>.github.io/<repo>/<tool>/`. One-time setup:
**Settings → Pages → Source: GitHub Actions**.

## License

[MIT](LICENSE)
