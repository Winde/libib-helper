#!/usr/bin/env python3
"""Create a test collection on a Libib account and try the direct
barcode-add endpoint with the D&D World of Warcraft alt-cover ISBN.

Read/write only on a test account. Reads LIBIB_EMAIL and LIBIB_PASSWORD
from the environment.
"""

import http.cookiejar
import json
import os
import sys
import urllib.parse
import urllib.request

BASE = "https://www.libib.com"
UA = "Libib/6.2.1 (Android)"
EMAIL = os.environ["LIBIB_EMAIL"]
PASSWORD = os.environ["LIBIB_PASSWORD"]
EAN = "9780786970117"
LIBRARY_TITLE = "RPG Test"


def opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def post_form(op, path, fields):
    req = urllib.request.Request(
        BASE + path,
        data=urllib.parse.urlencode(fields).encode(),
        method="POST",
        headers={
            "User-Agent": UA,
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    with op.open(req, timeout=40) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def post_multipart(op, path, fields):
    boundary = "----libibadd7f3a"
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
    with op.open(req, timeout=40) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def parse(body):
    try:
        return json.loads(body)
    except ValueError:
        return {"_raw": body[:800]}


def main():
    op = opener()

    status, body = post_form(op, "/app/login-prefetch/submit", {"login-email": EMAIL})
    print("prefetch:", status, body[:200])

    status, body = post_form(
        op, "/app/login/submit", {"login-email": EMAIL, "login-password": PASSWORD}
    )
    login = parse(body)
    print("login:", login.get("outcome"), "user", login.get("user_id"))
    if login.get("outcome") != "success":
        print(json.dumps(login, indent=2)[:800])
        return 1

    token = login["token"]
    account_id = next(iter(login["accounts"]))
    auth = json.dumps(
        {"token": token, "account_id": account_id, "user_id": login["user_id"]},
        separators=(",", ":"),
    )

    status, body = post_multipart(op, "/app/get-libraries/", {"auth": auth})
    libs = parse(body)
    print("\nlibraries before:", json.dumps(libs.get("libraries"), indent=2)[:1500])

    library_id = None
    if libs.get("libraries"):
        library_id = libs["libraries"][0].get("library_id") or libs["libraries"][0].get("id")
    else:
        print("\ncreating collection:", LIBRARY_TITLE)
        status, body = post_multipart(
            op,
            "/app/add-collection/",
            {
                "auth": auth,
                "add-library-title": LIBRARY_TITLE,
                "add-library-language": "en",
            },
        )
        print(status, body[:800])
        status, body = post_multipart(op, "/app/get-libraries/", {"auth": auth})
        libs = parse(body)
        print("libraries after:", json.dumps(libs.get("libraries"), indent=2)[:2000])
        if libs.get("libraries"):
            library_id = libs["libraries"][0].get("library_id") or libs["libraries"][0].get("id")

    if not library_id:
        print("no library id; stopping")
        return 1

    print(f"\nlibrary_id={library_id}")

    print("\n== prime library context (get-items) ==")
    status, body = post_multipart(
        op,
        "/app/get-items/",
        {
            "auth": auth,
            "library_id": str(library_id),
            "offset": "0",
            "order_by": json.dumps({"0": "title_sort_key"}),
        },
    )
    print(status, json.dumps(parse(body), indent=2)[:600])

    print(f"\n== add-item by barcode {EAN} ==")
    status, body = post_multipart(
        op,
        "/app/add-item/",
        {
            "auth": auth,
            "ean": EAN,
            "library_id": str(library_id),
            "item_type": "book",
            "app_version": "62000",
        },
    )
    add_result = parse(body)
    print(status, json.dumps(add_result, indent=2)[:3000])

    print("\n== add-item by barcode 9780786970100 (standard cover) ==")
    status, body = post_multipart(
        op,
        "/app/add-item/",
        {
            "auth": auth,
            "ean": "9780786970100",
            "library_id": str(library_id),
            "item_type": "book",
            "app_version": "62000",
        },
    )
    print(status, json.dumps(parse(body), indent=2)[:3000])

    print("\n== manual-entry (our metadata) ==")
    form_data = {
        "title": "Dungeons & Dragons: World of Warcraft - Gameplay Expansion (Alternate Cover)",
        "creators": "Wizards of the Coast",
        "publisher": "Wizards of the Coast",
        "publish_date": "2026-11-17",
        "ean_isbn13": EAN,
        "upc_isbn10": "0786970111",
        "description": (
            "D&D: World of Warcraft brings the MMO world of Azeroth to the "
            "tabletop: 13 classes, 16 species, 7 dungeons, 50+ monsters and "
            "23 factions. Alternate cover edition."
        ),
        "group": "Dungeons & Dragons",
        "tags": "Dungeons & Dragons,D&D 5.5E,World of Warcraft,Alternate Cover",
        "notes": (
            "Alternate cover. Publisher SKU D60520000. EAN-5 price add-on 55999. "
            "ISBN 978-0-7869-7011-7."
        ),
        "price": "59.99",
        "status": "Not begun",
        "copies": 1,
        "media_type": "book",
        "item_type": "book",
        "library_id": int(library_id),
    }
    status, body = post_multipart(
        op,
        "/app/manual-entry/",
        {
            "auth": auth,
            "form_data": json.dumps(form_data, ensure_ascii=False),
            "app_version": "62000",
            "has_image": "0",
            "library_id": str(library_id),
            "item_type": "book",
        },
    )
    print(status, json.dumps(parse(body), indent=2)[:3000])

    print("\n== get-items ==")
    status, body = post_multipart(
        op,
        "/app/get-items/",
        {
            "auth": auth,
            "library_id": str(library_id),
            "offset": "0",
            "order_by": json.dumps({"0": "title_sort_key"}),
        },
    )
    print(status, json.dumps(parse(body), indent=2)[:4000])

    print("\n== get-libraries ==")
    status, body = post_multipart(op, "/app/get-libraries/", {"auth": auth})
    print(status, json.dumps(parse(body), indent=2)[:2000])

    return 0


if __name__ == "__main__":
    sys.exit(main())
