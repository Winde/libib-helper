# RPG Scanner (Libib Helper)

Expo/React Native Android client that scans RPG book barcodes and writes them into a Libib collection. When Libib has no record for an ISBN, the app enriches it from third-party RPG/hobby retailers instead of dead-ending.

## Flow

1. Scan an EAN-13/UPC/QR code.
2. Try Libib's `/app/add-item/` endpoint.
3. If Libib has no record, search the exact ISBN on the web, prefer RPG/hobby retailers, and read the product page.
4. Pre-fill a review form with title, creators, publisher, date, ISBN, description, price, tags, group and **cover art**.
5. On confirm, select the active collection, create the item through Libib's manual-entry endpoint, and upload the cover through `/app/upload-cover-image/`.

The review step exists to correct bad enrichment (the web is not a catalog). It is not a blank manual form: everything found is filled in before you see it.

## Run on a phone (no build)

1. Install **Expo Go** from the Play Store.
2. Put the phone on the same Wi-Fi as the dev machine.
3. From this folder:

   ```bash
   npx.cmd expo start --lan
   ```

4. In Expo Go choose **Enter URL manually** and open:

   ```
   exp://192.168.1.98:8081
   ```

If the phone cannot connect, allow Node.js through the Windows firewall for private networks, or use `npx.cmd expo start --tunnel`.

## Build an installable APK

```bash
npx.cmd eas-cli login
npx.cmd eas-cli build -p android --profile preview
```

EAS builds in the cloud and returns an APK link/QR. No local Android SDK is needed.

### From a tag (GitHub Actions)

Push a `vX.Y.Z` tag and the `Android APK` workflow builds `rpg-scanner-vX.Y.Z.apk`, uploads it as an artifact, and attaches it to the GitHub release. The in-app updater uses that release.

## Auto update

Standalone APKs read GitHub's releases Atom feed (not the rate-limited REST API) on launch. When a newer `vX.Y.Z` release has an `.apk` asset, the scanner shows an update banner. The scanner top bar also has an **Updates** action with explicit feedback: checking, up to date, update available, or the error. **What's new** shows the release notes for every version newer than the installed one. Install downloads the APK and opens Android's package installer; the user confirms the install. Android cannot silently replace a sideloaded APK.

Requirements:

- The repository and releases must be **public**; a private repo returns 404 without a token.
- `REQUEST_INSTALL_PACKAGES` is declared in `app.json`.
- Bump `expo.version` and `expo.android.versionCode` for each release. The installer requires a higher `versionCode`.
- The GitHub Actions workflow attaches the APK to the tag's release.

## Build for Play Store

```bash
npx.cmd eas-cli build -p android --profile production
```

Upload the resulting `.aab` to Play Console → Internal testing.

## Test cases

- `9780786970100` — standard cover, already in the test collection → **duplicate**.
- `9780786970117` — the alt-cover edition used during development. It is already in **RPG Test** from the API probe, so delete it in Libib first if you want to exercise the enrichment flow again.
- Any RPG ISBN Libib does not know → third-party lookup → pre-filled review → add with cover.

## Tags

Tags are lowercased, trimmed and deduplicated before they are sent to Libib. A language tag (`english`, `spanish`, `french`, …) is added only when the source explicitly declares the item language (for example, JSON-LD `inLanguage`). There is no collection-language fallback: if the source is unsure, the item is left untagged and the review form starts with no language selected. You can add or clear a language manually.

## Release notes

The `Android APK` workflow builds the release body from commit subjects between the previous tag and the new tag. `feat:`, `fix:` and other commit subjects become the release notes; no separate changelog file is needed.

## Legacy ISBN-10 labels

Older RPGs may use Code 39/93/128/Codabar barcodes carrying a 10-digit ISBN instead of an EAN-13. The scanner reads those, validates the ISBN-10, converts it to ISBN-13, and then uses Libib or third-party enrichment. Example: `84-88966-49-0` → `978-84-88966-49-0`.

Spanish ISBNs (`978-84`) are looked up directly on `todostuslibros.com` before the general web search, which gives the right cover and `inLanguage: spa`. If a label's barcode encodes only the publisher's internal reference, the printed ISBN still has to be typed; OCR of the printed label is the next fallback.

## Notes

- The third-party lookup is best-effort: it searches the web, prefers RPG/hobby shops, and extracts Open Graph/JSON-LD data. Retailer pages change, and the review form is the safety net.
- No backend: the phone talks to `libib.com` directly and keeps the session on-device.
- Navigation is a single conditional flow for now. Move the screens into Expo Router before adding more of them.

## Files

- `src/libib.ts` — login, libraries, add-item, manual entry, cover upload
- `src/enrichment.ts` — ISBN → web search → RPG retailer product page → metadata/cover
- `src/isbn.ts` — ISBN/UPC normalization and checksums
- `src/lookup.ts` — Open Library / Google Books helper (kept for future work)
- `src/storage.ts` — SecureStore + AsyncStorage
- `App.tsx` — login, collection picker, scanner, review form
- `tools/libib_probe.py`, `tools/libib_add.py`, `tools/libib_cover.py` — Python probes used to reverse-engineer the API
