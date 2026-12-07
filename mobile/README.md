# Libib Scanner (Libib Helper)

Expo/React Native Android client that scans barcodes and writes items into a Libib collection. Collections choose their own lookup adapters and item type: RPG books use the ISBN/RPG enrichment pipeline, while tabletop games use UPC lookup through GameUPC, optional BoardGameGeek data and board game shops.

## Flow

1. Scan an EAN-13/UPC/QR code.
2. Try Libib's `/app/add-item/` endpoint with the collection's item type (`book` or `boardgame`).
3. If Libib has no record, run the collection's enabled adapters in order. Stop as soon as the merged result is complete; otherwise fill missing fields from later adapters of the same item type. Later sources never overwrite a stronger field, except to replace a placeholder cover or boilerplate description.
4. Pre-fill a review form with the fields for that item type, including cover art:
   - books: title, creators, publisher, date, ISBN, pages, description, price, tags, group;
   - board games: title, creators/designers, publisher, date, UPC/EAN, players, play time, age group, description, price, tags, group.
5. On confirm, select the active collection, create the item through Libib's manual-entry endpoint, and upload the cover through `/app/upload-cover-image/`.

The review step exists to correct bad enrichment (the web is not a catalog). It is not a blank manual form: everything found is filled in before you see it.

## Collection shelves

Tap **Shelf** in the scanner top bar. The app reads `/app/get-items/` one 50-item page at a time and appends the next page as you scroll, so opening a shelf costs one request instead of the whole collection.

- **Shelves** — cover art grouped into letter, creator, published-year or recently-added shelves, with a library-style wooden plank under each row.
- **Index** — a compact, scannable list with small covers, publisher/year and language badges.

Because pages arrive in the order Libib returns them, the arrange chips ask the server for a new first page instead of regrouping locally. Only the server-supported keys are offered: **Title**, **Creator**, **Published** (oldest first) and **Recent** (newest first). Local-only dimensions such as publisher, language, type and tag would produce incomplete shelves while paging, so they are not offered. The shelf shows how many of the collection's items are loaded.

Covers browsed once are saved on the device for the offline shelf and backups. The saved file remembers the Libib URL it came from, so when Libib serves a different cover URL the old file is ignored and replaced automatically. Libib sometimes rewrites a cover at the same URL; the **↻** button in the shelf top bar reloads the collection and versions the cover URLs so the platform image caches cannot keep showing the old bitmap. The same **↻ Refresh cover** action on an item card refreshes just that cover. Covers with no image get a generated cloth-bound cover using the title, creator and item type. Tapping a cover or row opens its card with publisher, language, year, series, identifiers, tags, description and notes. Tap the cover on that card to open the cover chooser: it asks the collection's adapters for every image they can find, previews each with the same auto-crop, and accepts an image from the photo library or the camera before uploading it back to Libib. When the automatic crop cuts into a cover (for example a white panel that merges with the product-shot background), **Crop** opens a draggable crop box over the original image; the result is uploaded instead of the automatic crop.

## Lookup adapters

Adapters are enabled and ordered **per collection**. Open **Adapters** on a collection or tap **Lookup** in the scanner top bar.

- `rpg` — `src/adapters/rpg.ts`, wraps the existing enrichment pipeline in `src/enrichment.ts`. It accepts ISBN-10/ISBN-13, uses the Spanish ISBN shortcut, Open Library, Goodreads, Amazon product art and RPG retailers, and merges candidates by source quality.
- `tabletop` — `src/adapters/tabletop.ts`. It accepts UPC-A and non-ISBN EAN-13, resolves the UPC through GameUPC and Go-UPC, optionally enriches from BoardGameGeek with a token, and falls back to board game retailers. GameUPC suggestions below 80% confidence are not trusted blindly: a direct Go-UPC record or an exact-barcode shop page wins, and a low-confidence candidate is used only when it is at least 50% and clearly ahead of the runner-up (twice its confidence). Such a match pre-fills the review form with a confidence caveat.

The ordered list is stored in AsyncStorage under `libib.adapters.v1`, keyed by Libib collection id. A collection with no stored list gets a suggestion based on its title (`board game` / `tabletop` → tabletop, otherwise RPG). API keys live in SecureStore under `libib.api-keys.v1`.

The adapter contract is in `src/adapters/types.ts`; the registry and the precedence point are in `src/adapters/index.ts` (`resolveWithAdapters`). Adapters return a collection-neutral `AdapterItem` plus `defaults` (tags, group, notes), so the precedence/merge layer never has to know about Libib forms.

### Quality merge and cost

Providers differ in completeness, not just precedence, so `resolveWithAdapters` treats the first usable result as the **anchor** and later adapters as **gap fillers**:

- The first enabled adapter that returns a title owns `itemType` and `defaults`. Adapters of a different item type are skipped, so an RPG book never inherits board-game fields or tags.
- The loop stops early when the merged item has a title, a real cover, a non-boilerplate description, and core identity fields (creators/publisher for books; players/play time/age for games).
- Missing fields are filled from later adapters. Existing values are kept, except that a placeholder cover (`fachada`, `logo`, `pixel_gris`, …) or a short/boilerplate description can be replaced by a better one.
- Language is only taken when a provider states it; there is still no collection-language fallback.
- The review form lists every contributing source, and the Libib notes record the anchor plus any additional sources.
- Cover candidates are kept alongside the chosen URL for both pipelines: the tabletop adapter collects them from its providers, and `src/enrichment.ts` collects the primary cover from each ISBN/web provider. RPG lookups also query the preferred shops directly (`src/adapters/shopSearch.ts`): PrestaShop AJAX search returns the product reference and full-size cover even when the rendered page says "no products", which keeps old Spanish RPG covers available without depending on a search engine ranking the right shop first. After the review form is visible, `src/coverScore.ts` compares a few candidates and `src/coverAnalysis.ts` scores the silhouette: flat, rectangular art beats a 3D box render, product photo or banner, and its white padding is cropped. Landscape board-game fronts (up to about 1.8:1) count as covers rather than banners. BoardGameGeek's per-edition images and GameUPC's edition image URLs join the pool, so the flat front of the scanned printing can beat the game's representative 3D box. A transparent PNG/WebP cut-out is scored conservatively and saved as PNG instead of being flattened to black and discarded. `todostuslibros`' `marcadas` images are CEGAL placeholders and are rejected, and shop chrome/placeholder images are skipped. The same scored crops appear in a strip below the proposed cover before adding an item, so the best-looking one can be chosen by hand. Provider-specific URL rules (for example Devir's `-frontflat`) live in `src/adapters/retailerCovers.ts`; the generic candidate helpers in `src/adapters/covers.ts` do not know shop naming conventions.

Cost is controlled inside the RPG pipeline (`src/enrichment.ts`): one direct provider, Open Library and a handful of direct shop searches run in parallel; Goodreads is tried when that result lacks a retailer-quality cover or core fields, the web search runs only if Goodreads still cannot supply one, and Amazon's flat product scan is added when the candidate pool is thin. Page fetches and timeouts are bounded. Results are cached for ~30 days when complete and ~24 hours when incomplete, so repeat scans spend no requests; the current cache prefix (v7) invalidates results produced before the direct shop search and manual-crop changes. Opening the cover chooser clears that ISBN's cached enrichment first, so a fresh "find covers" always re-asks the providers.

### Board game keys

- **GameUPC** works with its public test key; a personal key can be pasted in the same dialog.
- **Go-UPC** needs no key and is the fallback that identifies Spanish EANs such as Devir's *Quest* (`8436607941569`).
- **BoardGameGeek** requires a registered application token (`https://boardgamegeek.com/applications`). With a token the adapter fills designers, publishers, player count, play time, minimum age and the high-resolution per-edition box art. Without it, GameUPC/Go-UPC still supply title, year, cover and description where available, and shops can supply description/price.


## Run on a phone (development build)

The shelf renders its books with `@shopify/react-native-skia`, a native module
that Expo Go does not bundle. Use a development build or the preview APK from a
release instead of Expo Go:

1. Install the preview APK from the latest GitHub release, or run
   `npx.cmd expo run:android` with an Android SDK on this machine.
2. Put the phone on the same Wi-Fi as the dev machine and start Metro with
   `npx.cmd expo start --dev-client`.
3. Open the installed app.

If the phone cannot connect, allow Node.js through the Windows firewall for
private networks, or use `npx.cmd expo start --tunnel`.

## Tests

```bash
npm test                 # unit + component tests
npm run test:watch       # rerun while editing
npm run test:coverage    # coverage report with the configured thresholds
npm run verify           # typecheck + lint + coverage; what a release runs
```

The suite covers the pure logic (ISBN/UPC normalization and checksums, tags, adapter
precedence and quality merging, enrichment/caching, Open Library lookup, storage,
the updater and the Libib request/response contract) plus integration tests that
render the real screens and exercise login, collection selection, scanner,
unknown-barcode review, manual entry, cover upload and expired sessions. Network
and native modules are mocked at the boundary, so no credentials or device are
needed.

Coverage thresholds live in `jest.config.js` and are enforced by
`npm run test:coverage`.

## Build an installable APK

```bash
npx.cmd eas-cli login
npx.cmd eas-cli build -p android --profile preview
```

EAS builds in the cloud and returns an APK link/QR. No local Android SDK is needed.

### From a tag (GitHub Actions)

Push a `vX.Y.Z` tag and the `Android APK` workflow builds `rpg-scanner-vX.Y.Z.apk`, uploads it as an artifact, and attaches it to the GitHub release. The in-app updater uses that release.

The workflow does not run the test suite. Releases are cut locally instead, and
the release step refuses to create a tag unless `verify` passes:

```bash
npm run release -- patch    # or minor, major, or an explicit 1.6.0
git push
git push origin v1.6.0
```

`release` requires a clean working tree, runs `npm run verify` (typecheck, lint
and tests with coverage thresholds), then bumps `package.json`, `expo.version`
and `expo.android.versionCode`, commits `chore: release X.Y.Z`, and creates the
tag. A failing check stops it before any commit or tag exists.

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
- `019962194719` (Gloomhaven), `029877030712` (Catan), `111111111117` (Splendor) — GameUPC test UPCs with verified BGG matches.
- `8436607941569` (Quest, Devir) — GameUPC suggests the wrong game at 47%; Go-UPC must win and produce *Quest* with Devir as publisher.
- `8436017222593` (Carcassonne) — GameUPC identifies it; without a BGG token or barcode API, metadata may be partial.
- `8415001033018` (No Time for Heroes) — GameUPC matches at 93%; without a BGG token, title/year/cover still fill.
- `222222222224` (Tiny Towns) — GameUPC suggests a match with lower confidence; the review form should show the caveat in Notes.
- `628942124853` (Vampire: The Masquerade – CHAPTERS: Exclusive Miniatures) — GameUPC is not "verified" but ranks the right game first at 66% against a 17% runner-up; the clear-leader rule pre-fills the title and notes the confidence.
- `333333333331` — GameUPC and Go-UPC miss; without a retailer hit the app should fall back to manual entry rather than accept an unrelated search result.
- `XPLVTMDEL000000000` (Teburu: Vampire: The Masquerade – Milan Uprising, Deluxe box) — a factory-internal Code 128 label, not a retail barcode. No lookup source knows it; the app reports that the code is not an ISBN/UPC and manual entry or the retail EAN (`4250231741128`) is the way in.

## Tags

Tags are lowercased, trimmed and deduplicated before they are sent to Libib. A language tag (`english`, `spanish`, `french`, …) is added only when the source explicitly declares the item language. For books that is JSON-LD `inLanguage`; for tabletop games it is a verified GameUPC version, JSON-LD `inLanguage`, an explicit `Idioma`/`Language` product field, or the edition in the product title (`castellano`, `english`, …). There is no collection-language fallback: if the source is unsure, the item is left untagged and the review form starts with no language selected. You can add or clear a language manually.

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

- `src/libib.ts` — login, libraries, add-item, manual entry (book/boardgame), cover upload
- `src/enrichment.ts` — RPG ISBN → quality-merged multi-source enrichment
- `src/adapters/` — per-collection lookup adapters, registry, neutral item type
- `src/AdapterSettings.tsx` — per-collection adapter order and API keys
- `src/CollectionScreen.tsx` - cover shelves / index browser for a collection
- `src/shelves/` - shelf rendering, item detail and the cover chooser
- `src/collection.ts` - item normalization, sort dimensions, grouping and stats
- `src/isbn.ts` — ISBN/UPC normalization and checksums
- `src/lookup.ts` — Open Library / Google Books / Goodreads helpers
- `src/storage.ts` — SecureStore + AsyncStorage, including adapter config and keys
- `App.tsx` — login, collection picker, scanner, review form
- `tools/libib_probe.py`, `tools/libib_add.py`, `tools/libib_cover.py` — Python probes used to reverse-engineer the API
