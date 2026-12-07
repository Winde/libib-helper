# Libib Helper

An Android/Expo scanner for role-playing games and tabletop games that adds items to a Libib library. Libib item types and lookup sources are chosen per collection: an RPG collection can use the RPG enrichment pipeline, while a board game collection can resolve UPCs through GameUPC, BoardGameGeek and board game shops. When Libib has no record, the app pre-fills a review form with the metadata and cover art it found, and writes the item back to Libib.

## Layout

- `mobile/` — Expo/React Native app (Expo SDK 58, TypeScript)
- `tools/` — Python probes used to discover and verify Libib's mobile/web endpoints
- `mobile/README.md` — running, testing and EAS build instructions

## What works

- Libib login and collection selection.
- EAN-13 / UPC / QR scanning with `expo-camera` (ML Kit on Android).
- Direct `add-item` for barcodes Libib knows, using the collection's item type.
- Per-collection lookup adapters, enabled and ordered independently:
  - **RPG books** — ISBN lookup with the Spanish source shortcut, Open Library, Goodreads, Amazon product art and RPG retailers, quality-merged.
  - **Tabletop games** — UPC/EAN lookup through GameUPC and Go-UPC, optional BoardGameGeek enrichment, and board game shops.
- Cover selection across providers for both RPG books and tabletop games: a lightweight silhouette score prefers flat rectangular cover art over 3D box renders, product photos or banners, and crops white padding. RPG lookups query preferred shops directly through their product search, and watermarked/placeholder covers are rejected at the source. It runs after the review form is visible, so it adds no wait. If the automatic crop eats into a cover, the cover editor's **Crop** action applies a draggable manual rectangle to the original image.
- A collection can enable one or several adapters. The ordered list is stored on the device, keyed by Libib collection id.
- Pre-filled, editable review form with the fields for the winning item type (ISBN for books; UPC/EAN, players, play time and age group for board games).
- Collection shelves: browse a collection as cover shelves or a compact index, loading 50 items at a time as you scroll and arranged server-side by title, creator, published year or recency.
- Offline-first shelves: pages and viewed covers are cached on the device, so the first paint comes from the cache and the live page replaces it when Libib answers; the saved copy stays browsable when Libib is unreachable. A cached cover tracks the Libib URL it came from and is replaced when that URL changes; the shelf's **↻** button (or **Refresh cover** on an item card) forces the platform image caches to reload too.
- Library backup: uses Libib's CSV export when reachable, otherwise writes the cached copy. Snapshots include metadata, covers and a manifest, can be saved to a folder on Android, and purge items only when a clean export confirms they are gone.
- Board game collections use a wooden crate view. With a BoardGameGeek token, cover proportions and box thickness come from the matching BGG edition's version dimensions; editions without data fall back to a neutral standard box.
- Libib manual entry + separate cover upload.
- Optional API keys for BoardGameGeek and GameUPC, stored in the system secure store.
- Duplicate and not-found handling, scan locking to avoid repeated requests.
- Session stays on the device; no runtime backend.

## Development

See [mobile/README.md](mobile/README.md) for Expo Go, APK and Play Store builds.

The Python probes read credentials from the environment and are not part of the app:

```bash
export LIBIB_EMAIL=you@example.com
export LIBIB_PASSWORD=...
python tools/libib_probe.py --email "$LIBIB_EMAIL"
```

`tools/cover_lookup_probe.mjs` mirrors the RPG cover lookup (Spanish shortcut, Open Library, Goodreads, Amazon, DuckDuckGo and the image filters) for an ISBN, without the app:

```bash
node tools/cover_lookup_probe.mjs 9781565041332 9788484211747
```

## Notes

The Libib mobile endpoints are private and undocumented. They can change without notice. The app is intended for personal cataloguing of a library you own.
