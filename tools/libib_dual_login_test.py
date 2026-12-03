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


def post(op, path, fields, app_headers=True):
    headers = {
        "User-Agent": "Libib/6.2.1 (Android)" if app_headers else "Mozilla/5.0",
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
    }
    if app_headers:
        headers["Origin"] = "app://libib"
        headers["X-App-Origin"] = "app://libib"
    else:
        headers["Origin"] = "https://www.libib.com"
        headers["Referer"] = "https://www.libib.com/login"
    req = urllib.request.Request(BASE + path, data=urllib.parse.urlencode(fields).encode(), method="POST", headers=headers)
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


def multipart(op, path, fields):
    boundary = "----sessiontest"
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
    op, jar = opener()

    print("=== app login ===")
    post(op, "/app/login-prefetch/submit", {"login-email": EMAIL})
    _, body = post(op, "/app/login/submit", {"login-email": EMAIL, "login-password": PASSWORD})
    login = json.loads(body)
    account_id = next(iter(login["accounts"]))
    auth = json.dumps({"token": login["token"], "account_id": account_id, "user_id": login["user_id"]}, separators=(",", ":"))
    print(login["outcome"], [c.name for c in jar])

    print("=== web login ===")
    status, body = post(op, "/home/login-pre-fetch/submit", {"login-email": EMAIL}, app_headers=False)
    print("prefetch", status, body[:80])
    status, body = post(op, "/home/login/submit", {"login-email": EMAIL, "login-password": PASSWORD}, app_headers=False)
    print("login", status, body[:120], [c.name for c in jar])

    print("=== app endpoints with this session ===")
    status, body = multipart(op, "/app/get-libraries/", {"auth": auth})
    print("get-libraries", status, body[:160])

    print("=== web endpoints with this session ===")
    status, html = get(op, "/library/manual-entry")
    print("manual-entry", status, "bytes", len(html), "maisc", "maisc" in html)
    print("title", html[html.find("<title>") : html.find("</title>") + 8][:100])


if __name__ == "__main__":
    main()
