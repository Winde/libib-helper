import http.cookiejar
import json
import os
import urllib.parse
import urllib.request

BASE = "https://www.libib.com"
EMAIL = os.environ["LIBIB_EMAIL"]
PASSWORD = os.environ["LIBIB_PASSWORD"]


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
        return resp.status, resp.read().decode("utf-8", "replace")


def post_multipart(op, path, fields):
    boundary = "----tokenprobe"
    body = "".join(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n"
        for k, v in fields.items()
    ) + f"--{boundary}--\r\n"
    req = urllib.request.Request(
        BASE + path,
        data=body.encode(),
        method="POST",
        headers={
            "User-Agent": "Libib/6.2.1 (Android)",
            "Accept": "application/json",
            "Origin": "app://libib",
            "X-App-Origin": "app://libib",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    with op.open(req, timeout=30) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def main():
    session_op = opener()
    post_form(session_op, "/app/login-prefetch/submit", {"login-email": EMAIL})
    _, body = post_form(
        session_op,
        "/app/login/submit",
        {"login-email": EMAIL, "login-password": PASSWORD},
    )
    login = json.loads(body)
    account_id = next(iter(login["accounts"]))
    auth = json.dumps(
        {"token": login["token"], "account_id": account_id, "user_id": login["user_id"]},
        separators=(",", ":"),
    )
    print("login:", login["outcome"], "auth length:", len(auth))

    fresh = opener()  # no cookies at all
    status, body = post_multipart(fresh, "/app/get-libraries/", {"auth": auth})
    print("fresh-cookie get-libraries:", status, body[:400])

    empty = opener()
    status, body = post_multipart(empty, "/app/get-libraries/", {})
    print("empty get-libraries:", status, body[:200])


if __name__ == "__main__":
    main()
