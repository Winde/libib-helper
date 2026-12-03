"""Upload a cover image to an existing Libib item.

Reads LIBIB_EMAIL, LIBIB_PASSWORD, LIBIB_JOIN_ID and LIBIB_LIBRARY_ID
from the environment. Intended for test accounts only.
"""

import http.cookiejar
import json
import os
import urllib.parse
import urllib.request

BASE = "https://www.libib.com"
EMAIL = os.environ["LIBIB_EMAIL"]
PASSWORD = os.environ["LIBIB_PASSWORD"]
JOIN_ID = os.environ["LIBIB_JOIN_ID"]
LIBRARY_ID = os.environ["LIBIB_LIBRARY_ID"]
COVER = os.path.join(os.environ["TEMP"], "alt_cover.jpg")


def opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def post_form(op, path, fields):
    req = urllib.request.Request(
        BASE + path,
        data=urllib.parse.urlencode(fields).encode(),
        method="POST",
        headers={
            "User-Agent": "Libib/6.2.1 (Android)",
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    with op.open(req, timeout=30) as resp:
        return resp.read().decode("utf-8", "replace")


def multipart(op, path, fields, files):
    boundary = "----coverprobe"
    chunks = []
    for key, value in fields.items():
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n"
        )
    for key, (filename, content_type, data) in files.items():
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {content_type}\r\n\r\n"
        )
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode())
    body = b"".join(c.encode() if isinstance(c, str) else c for c in chunks)
    req = urllib.request.Request(
        BASE + path,
        data=body,
        method="POST",
        headers={
            "User-Agent": "Libib/6.2.1 (Android)",
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    with op.open(req, timeout=60) as resp:
        return resp.read().decode("utf-8", "replace")


def main():
    op = opener()
    post_form(op, "/app/login-prefetch/submit", {"login-email": EMAIL})
    login = json.loads(
        post_form(
            op,
            "/app/login/submit",
            {"login-email": EMAIL, "login-password": PASSWORD},
        )
    )
    account_id = next(iter(login["accounts"]))
    auth = json.dumps(
        {"token": login["token"], "account_id": account_id, "user_id": login["user_id"]},
        separators=(",", ":"),
    )

    with open(COVER, "rb") as handle:
        image = handle.read()
    print("cover bytes:", len(image))
    print("upload:", multipart(op, "/app/upload-cover-image/", {"auth": auth, "join_id": JOIN_ID}, {"file": ("cover.jpg", "image/jpeg", image)}))

    print("items:", multipart(op, "/app/get-items/", {"auth": auth, "library_id": LIBRARY_ID, "offset": "0", "order_by": json.dumps({"0": "title_sort_key"})}, {}))


if __name__ == "__main__":
    main()
