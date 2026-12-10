# Noted performance preview

The local preview runs on http://127.0.0.1:4793/?notes=1 from the `perf/noted-browser` worktree. On this machine its notes, component registry, media and new history live in `~/.local/share/openresearch/noted-performance/state`. It started with a copy of the existing notes. Edits in the preview stay in that copy. Chat and project API calls use the usual local backend on 4791.

The systemd user unit is named `noted-perf-4793.service`. It is a transient unit for the current user session. To start the same preview manually when the unit is absent, run these commands from this worktree's `ui/` directory with Node and the locked dependencies installed.

```sh
pnpm exec vite build --configLoader runner
ORX_NOTES_STATE_DIR="$HOME/.local/share/openresearch/noted-performance/state" \
  pnpm exec vite preview --configLoader runner --host 127.0.0.1 --port 4793 --strictPort
```

## Repeat the benchmarks

Run from the repository root with the UI and e2e dependencies installed. The Playwright benchmark uses Chromium; set `CHROME_BIN` to use a local Chrome executable. Its note, embedded paper pages and overview responses are fixtures. It intercepts writes and requires a working local project API. Run each candidate against the same baseline in alternating order.

```sh
node e2e/bench-noted-reader.mjs http://127.0.0.1:4793 --check
git show bc12d9ce:ui/src/notes/notesIndex.ts > /tmp/noted-baseline-index.ts
node --experimental-strip-types --expose-gc ui/scripts/bench-notes-index.mjs \
  /tmp/noted-baseline-index.ts ui/src/notes/notesIndex.ts
```

## First comparison against bc12d9ce

The browser fixture opens eight separate paper-list widgets at 1220 × 780, waits for the first reader, and samples requests after one second. It then scrolls to the last reader and switches to Notes and back. Each column below gives the median of three runs with a fresh browser context and the production UI bundle.

| Measurement | Baseline | Performance branch |
| --- | ---: | ---: |
| Distinct paper pages loaded in first viewport | 8 | 1 |
| Distinct paper overviews requested in first viewport | 8 | 1 |
| Navigation to first fixture reader ready | 2518 ms | 2201 ms |
| Last reader, Notes and back | 324 ms | 341 ms |
| Extra reader navigations on tab round trip | 0 | 0 |

All six runs loaded the last reader when scrolled into view. The browser measurements include Playwright action timing and use a local fixture. They do not measure external alphaXiv transfer time, CPU or peak memory.

The index benchmark uses Node 22, 1,500 synthetic notes, 20 paragraphs per note and 1,510 links. It checks equality of outgoing links, backlinks and other index data before timing. An ordinary edit rebuilds the index with the previous index supplied. Median / p95 over 90 edits went from 75.44 / 84.82 ms to 3.20 / 4.61 ms. A cold build over 48 iterations went from 79.68 / 103.52 ms to 8.00 / 22.18 ms. For the control without links, the edit median went from 0.34 to 0.30 ms. These measurements cover index construction only.
