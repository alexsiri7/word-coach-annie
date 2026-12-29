# PR #2146: browser check of Settings, "Deadline calendar feed"

Taken against a production build (`next start`, Node 22) on a throwaway local Postgres, signed in as a test
user. Every URL and token shown is from that database. Desktop is 1280×720, mobile 390×844.

| State | Desktop | Mobile |
|---|---|---|
| Normal, after Copy | ![](normal-copied-desktop.png) | ![](normal-copied-mobile.png) |
| Token no configured key decrypts | ![](could-not-show-desktop.png) | ![](could-not-show-mobile.png) |
| Regenerate, confirm | ![](confirm-desktop.png) | ![](confirm-mobile.png) |
| Regenerate, request answered 500 | ![](after-failed-regenerate-desktop.png) | ![](after-failed-regenerate-mobile.png) |
| Regenerate, request delayed 4 s | ![](during-slow-regenerate-desktop.png) | ![](during-slow-regenerate-mobile.png) |
| Regenerate, done | ![](after-regenerate-desktop.png) | ![](after-regenerate-mobile.png) |

Observed at both widths:

- The copied text equals the shown URL, the URL is the same after a reload, and it answers 200.
- With a different `ENCRYPTION_KEY`, the message, "Try again" and "Regenerate" show. After regenerating, the
  new URL answers 200 and the previous one 404.
- The confirm dialog closes as soon as it is confirmed, so a slow request shows no progress and a failed one
  shows no error. The dialog and `use-calendar-feed.ts` behaved this way for the existing Regenerate button;
  this PR does not change it.

The `settings page` screenshot test fails on the host used for this check on all three projects. The
desktop images, compared by eye, have the same size and layout and differ in font kerning and in the port
inside the URL, so the committed snapshots are unchanged.
