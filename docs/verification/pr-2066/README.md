# PR #2066: browser and screenshot checks

Compared a production build of `main` (206e43c1) with this branch merged with it, on one machine,
against a throwaway local database. No production data was touched.

## Browser check of the four editors

`browser-check.log` is the script's output on this branch: edit, stale save, failed save (503), rate
limit (429), leaving with an unsaved edit, and Play while an autosave waits its turn. The output on
`main` was identical, line for line. The dev site and the export route were stood in for.

Behaviour the log shows that is the same on `main` and recorded as separate work: the puzzle editor
overwrites a copy changed elsewhere, only the room editor retries a 429, and the room editor drops an
edit made just before leaving.

## Screenshot tests (`e2e/visual.spec.ts`)

`main` and this branch each gave 85 passed and 41 failed, with the same set of failures. The committed
images do not match this machine's rendering, and some tests time out on both. So the criterion
"pass without updated images" could not be shown here; what is shown is that the branch adds no failure.

Images of the failing tests, this branch against `main`, pixel by pixel:

```
29 images compared, 24 identical, 5 differ
  visual-Visual-regression-–-7e2d0-tor-with-a-hotspot-selected-dark-desktop/room-editor-actual.png: 8 px, max 1/255
  visual-Visual-regression-–-7e2d0-tor-with-a-hotspot-selected-desktop/room-editor-actual.png: 21 px, max 2/255
  visual-Visual-regression-–-Annie-settings-page-dark-desktop/settings-actual.png: 183 px, max 203/255
  visual-Visual-regression-–-Annie-settings-page-desktop/settings-actual.png: 187 px, max 226/255
  visual-Visual-regression-–-Annie-settings-page-mobile/settings-actual.png: 187 px, max 226/255
```

The settings differences are the server's port number, printed on that page. The room editor differences
are antialiasing (at most 2 of 255).
