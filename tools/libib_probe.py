#!/usr/bin/env python3
"""Read-only probe of Libib's mobile app API.

Logs in through the same endpoints the native app uses, then lists the
account's libraries/collections. Nothing is added, edited or deleted.

Usage:
    LIBIB_PASSWORD=... python libib_probe.py --email you@example.com
"""

import argparse
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://www.libib.com"
UA = "Libib/6.2.1 (Android)"
SECRET_KEYS = {"token", "auth", "password", "login-password", "email", "phpsessid"}


def opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def post_form(op, path, fields):
    body = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(
        BASE + path,
        data=body,
        method="POST",
        headers={
            "User-Agent": UA,
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    with op.open(req, timeout=30) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def post_multipart(op, path, fields):
    boundary = "----libibprobe7f3a"
    chunks = []
    for key, value in fields.items():
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{key}"\r\n\r\n'
            f"{value}\r\n"
        )
    body = ("".join(chunks) + f"--{boundary}--\r\n").encode()
    req = urllib.request.Request(
        BASE + path,
        data=body,
        method="POST",
        headers={
            "User-Agent": UA,
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    with op.open(req, timeout=30) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def redact(value, key=""):
    if isinstance(value, dict):
        return {k: redact(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v, key) for v in value]
    if key.lower() in SECRET_KEYS and value not in (None, ""):
        return "[redacted]"
    return value


def parse(body):
    try:
        return json.loads(body)
    except ValueError:
        return {"_raw": body[:500]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", required=True)
    args = ap.parse_args()

    password = os.environ.get("LIBIB_PASSWORD")
    if not password:
        print("LIBIB_PASSWORD is not set", file=sys.stderr)
        return 2

    op = opener()

    print("== login-prefetch ==")
    status, body = post_form(op, "/app/login-prefetch/submit", {"login-email": args.email})
    data = parse(body)
    print(status, json.dumps(redact(data), indent=2)[:1200])

    import hashlib

    print("\n== password fingerprint ==")
    print(
        "length=%d sha256=%s whitespace=%s non_ascii=%s"
        % (
            len(password),
            hashlib.sha256(password.encode("utf-8", "replace")).hexdigest()[:12],
            any(c.isspace() for c in password),
            any(ord(c) > 127 for c in password),
        )
    )

    variants = [("as-is", password)]
    stripped = password.strip()
    if stripped != password:
        variants.append(("stripped", stripped))
    nows = "".join(password.split())
    if nows not in (password, stripped):
        variants.append(("no-whitespace", nows))

    data = {}
    used = None
    for label, candidate in variants:
        print(f"\n== login ({label}) ==")
        status, body = post_form(
            op,
            "/app/login/submit",
            {"login-email": args.email, "login-password": candidate},
        )
        data = parse(body)
        print(status, json.dumps(redact(data), indent=2)[:2500])
        if data.get("outcome") == "success":
            used = label
            break

    if data.get("outcome") != "success":
        print("\nLogin did not succeed; stopping before any API calls.")
        return 1
    print(f"\nLogin succeeded using the {used} password.")

    token = data.get("token") or data.get("auth") or ""
    accounts = data.get("accounts") or {}
    if isinstance(accounts, dict):
        account_id = next(iter(accounts), None)
    elif isinstance(accounts, list) and accounts:
        account_id = accounts[0].get("account_id") or accounts[0].get("user_id")
    else:
        account_id = data.get("account_id")

    print(f"\nauth token length={len(token)} account_id={account_id}")

    auth_blob = json.dumps(
        {"token": token, "account_id": account_id, "user_id": data.get("user_id")},
        separators=(",", ":"),
    )
    print(f"\nauth blob length={len(auth_blob)}")

    print("\n== get-user-accounts ==")
    status, body = post_multipart(op, "/app/get-user-accounts", {"auth": auth_blob})
    accounts = parse(body)
    print(status, json.dumps(redact(accounts), indent=2)[:4000])

    print("\n== get-libraries ==")
    status, body = post_multipart(op, "/app/get-libraries/", {"auth": auth_blob})
    libraries = parse(body)
    print(status, json.dumps(redact(libraries), indent=2)[:6000])

    for lib in libraries.get("libraries", []):
        status, body = post_multipart(
            op,
            "/app/get-items/",
            {
                "auth": auth_blob,
                "library_id": str(lib.get("id")),
                "offset": "0",
                "order_by": json.dumps({"0": "title_sort_key"}),
            },
        )
        items = parse(body)
        print(f"\n== items in {lib.get('title')} ==")
        print("total:", items.get("total"))
        for item in items.get("items-info", []):
            print(" -", item.get("title"), "|", item.get("ean_isbn13"), "|", item.get("image"))

    print("\n== cookie jar ==")
    for cookie in op.handlers:
        if hasattr(cookie, "cookiejar"):
            for c in cookie.cookiejar:
                print(f"{c.name} (len {len(c.value)}) domain={c.domain} path={c.path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
