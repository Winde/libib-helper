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
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)), jar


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


def get(op, path):
    req = urllib.request.Request(
        BASE + path,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "text/html,application/xhtml+xml",
            "Origin": "https://www.libib.com",
            "Referer": "https://www.libib.com/library/manual-entry",
        },
    )
    with op.open(req, timeout=30) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def main():
    op, jar = opener()
    post_form(op, "/app/login-prefetch/submit", {"login-email": EMAIL})
    _, body = post_form(op, "/app/login/submit", {"login-email": EMAIL, "login-password": PASSWORD})
    login = json.loads(body)
    print("app login:", login.get("outcome"))
    print("cookies:", [c.name for c in jar])

    status, html = get(op, "/library/manual-entry")
    print("manual-entry:", status, "bytes", len(html), "maisc", "maisc" in html)
    print("title:", html[html.find("<title>") : html.find("</title>") + 8][:120])
    print("preview:", html[:220].replace("\n", " "))


if __name__ == "__main__":
    main()
