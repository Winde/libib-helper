# Libib Helper

An Android/Expo scanner for role-playing games that adds books to a Libib library. When Libib has no record for an ISBN, it enriches the entry from third-party RPG/hobby retailers, pre-fills a review form with the cover art, and writes the item back to Libib.

## Layout

- `mobile/` — Expo/React Native app (Expo SDK 58, TypeScript)
- `tools/` — Python probes used to discover and verify Libib's mobile/web endpoints
- `mobile/README.md` — running, testing and EAS build instructions

## What works

- Libib login and collection selection.
- EAN-13 / UPC / QR scanning with `expo-camera` (ML Kit on Android).
- Direct `add-item` for ISBNs Libib knows.
- Third-party enrichment for ISBNs Libib does not know:
  - web search by exact ISBN, preferring RPG/hobby retailers
  - product-page title, description, price and cover extraction
  - pre-filled, editable review form
  - Libib manual entry + separate cover upload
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

## Notes

The Libib mobile endpoints are private and undocumented. They can change without notice. The app is intended for personal cataloguing of a library you own.
