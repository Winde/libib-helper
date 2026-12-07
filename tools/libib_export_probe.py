#!/usr/bin/env python3
"""Read-only probe for Libib's collection export (CSV).

Logs in through the mobile API and the website, then looks for an "Export"
link or form in the account/settings pages. It reports the endpoint, method,
form fields, and, when a CSV comes back, its columns and first rows. Nothing
is added, edited or deleted.

Usage:
    LIBIB_PASSWORD=... python libib_export_probe.py --email you@example.com
    LIBIB_PASSWORD=... python libib_export_probe.py --email you@example.com --submit

--submit posts the export forms it finds, using their hidden fields unchanged.
That is still read-only from Libib's point of view (it generates a file), but
it is opt-in because it repeats a form submission.
"""

from __future__ import annotations

import argparse
import csv
import html
import http.cookiejar
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://www.libib.com"
MOBILE_UA = "Libib/6.2.1 (Android)"
WEB_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
)

# Pages that plausibly carry the export entry point.
PAGES = [
    "/library",
    "/settings",
    "/settings/export-library",
    "/account",
    "/library/settings",
    "/libraries",
    "/home",
]

# Endpoints worth poking if nothing is linked. 404/405 are reported, not fatal.
GUESSES = [
    "/library/export",
    "/library/export/",
    "/library/export-collection",
    "/library/export-data",
    "/library/export/csv",
    "/library/export-items",
    "/settings/export",
    "/account/export",
    "/export",
]

EXPORT_RE = re.compile(r"export|csv|download", re.I)
LINK_RE = re.compile(r"""(?:href|action)\s*=\s*["']([^"']+)["']""", re.I)
FORM_RE = re.compile(r"<form\b([^>]*)>(.*?)</form>", re.I | re.S)
INPUT_RE = re.compile(r"<input\b([^>]*)>", re.I)
SELECT_RE = re.compile(r"<select\b([^>]*)>(.*?)</select>", re.I | re.S)
OPTION_RE = re.compile(r"<option\b([^>]*)>(.*?)</option>", re.I | re.S)
ATTR_RE = re.compile(r"""([\w-]+)\s*=\s*["']([^"']*)["']""")


def opener() -> urllib.request.OpenerDirector:
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def header(headers: dict, name: str) -> str:
    for key, value in headers.items():
        if key.lower() == name.lower():
            return value
    return ""


def request(op, path, method="GET", data=None, headers=None, timeout=30):
    url = path if path.startswith("http") else BASE + path
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with op.open(req, timeout=timeout) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers), exc.read()


def form_request(op, path, fields, *, ua=MOBILE_UA, accept="application/json", origin=None, referer=None):
    body = urllib.parse.urlencode(fields).encode()
    headers = {
        "User-Agent": ua,
        "Accept": accept,
        "Content-Type": "application/x-www-form-urlencoded",
    }
    if origin:
        headers["Origin"] = origin
    if referer:
        headers["Referer"] = referer
    return request(op, path, "POST", body, headers)


def multipart_request(op, path, fields, *, ua=MOBILE_UA):
    boundary = "----libibexportprobe7f3a"
    chunks = []
    for key, value in fields.items():
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{key}"\r\n\r\n'
            f"{value}\r\n"
        )
    body = ("".join(chunks) + f"--{boundary}--\r\n").encode()
    headers = {
        "User-Agent": ua,
        "Accept": "application/json",
        "Origin": "app://libib",
        "X-App-Origin": "app://libib",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
    }
    return request(op, path, "POST", body, headers)


def parse_json(body: bytes) -> dict:
    try:
        return json.loads(body.decode("utf-8", "replace"))
    except ValueError:
        return {}


def cookie_names(op) -> str:
    names = []
    for handler in op.handlers:
        jar = getattr(handler, "cookiejar", None)
        if jar:
            names.extend(cookie.name for cookie in jar)
    return ",".join(sorted(set(names))) or "(none)"


def mobile_login(op, email: str, password: str):
    _, _, body = form_request(op, "/app/login-prefetch/submit", {"login-email": email})
    prefetch = parse_json(body)
    if prefetch.get("outcome") == "fail":
        print("Mobile prefetch failed:", prefetch.get("info") or prefetch)
        return None

    _, _, body = form_request(
        op,
        "/app/login/submit",
        {"login-email": email, "login-password": password},
    )
    data = parse_json(body)
    if data.get("outcome") != "success":
        print("Mobile login failed:", data.get("info") or data.get("outcome"))
        return None

    accounts = data.get("accounts") or {}
    account_id = next(iter(accounts), None) if isinstance(accounts, dict) else None
    print(f"Mobile login ok. account_id={account_id} cookies={cookie_names(op)}")
    return json.dumps(
        {
            "token": data.get("token") or data.get("auth") or "",
            "account_id": account_id,
            "user_id": data.get("user_id"),
        },
        separators=(",", ":"),
    )


def web_login(op, email: str, password: str) -> bool:
    origin = BASE
    referer = BASE + "/login"
    _, _, body = form_request(
        op,
        "/home/login-pre-fetch/submit",
        {"login-email": email},
        ua=WEB_UA,
        origin=origin,
        referer=referer,
    )
    prefetch = parse_json(body)
    if prefetch.get("outcome") == "fail":
        print("Web prefetch failed:", prefetch.get("info") or prefetch)

    _, _, body = form_request(
        op,
        "/home/login/submit",
        {"login-email": email, "login-password": password},
        ua=WEB_UA,
        origin=origin,
        referer=referer,
    )
    data = parse_json(body)
    ok = data.get("outcome") == "success"
    print(f"Web login: outcome={data.get('outcome')} cookies={cookie_names(op)}")
    return ok


def attrs(tag: str) -> dict:
    return {key.lower(): value for key, value in ATTR_RE.findall(tag)}


def parse_forms(text: str):
    forms = []
    for match in FORM_RE.finditer(text):
        form_attrs = attrs("<form " + match.group(1) + ">")
        inputs = []
        for input_match in INPUT_RE.finditer(match.group(2)):
            inputs.append(attrs("<input " + input_match.group(1) + ">"))
        selects = []
        for select_match in SELECT_RE.finditer(match.group(2)):
            select_attrs = attrs("<select " + select_match.group(1) + ">")
            options = []
            for option_match in OPTION_RE.finditer(select_match.group(2)):
                option_attrs = attrs("<option " + option_match.group(1) + ">")
                label = re.sub(r"<[^>]+>", " ", option_match.group(2))
                options.append(
                    {
                        "value": option_attrs.get("value", ""),
                        "selected": "selected" in option_attrs,
                        "label": re.sub(r"\s+", " ", html.unescape(label)).strip(),
                    }
                )
            selects.append({"name": select_attrs.get("name", ""), "options": options})
        label = re.sub(r"<[^>]+>", " ", match.group(2))
        label = re.sub(r"\s+", " ", html.unescape(label)).strip()
        forms.append(
            {
                "action": form_attrs.get("action", ""),
                "method": (form_attrs.get("method") or "GET").upper(),
                "enctype": form_attrs.get("enctype", ""),
                "inputs": inputs,
                "selects": selects,
                "text": label[:200],
                "html": match.group(0)[:4000],
            }
        )
    return forms


def inspect_page(op, path: str, dump_dir: str = ""):
    status, headers, body = request(
        op,
        path,
        headers={"User-Agent": WEB_UA, "Accept": "text/html,application/xhtml+xml"},
    )
    ctype = header(headers, "content-type")
    print(f"\n== GET {path} -> {status} {ctype} ({len(body)} bytes)")

    if status >= 400:
        return [], []

    text = body.decode("utf-8", "replace")
    if dump_dir:
        name = (path.strip("/") or "root").replace("/", "-")
        dump_path = os.path.join(dump_dir, f"{name}.html")
        with open(dump_path, "wb") as handle:
            handle.write(body)
        print("saved page:", dump_path)

    title = re.search(r"<title[^>]*>(.*?)</title>", text, re.I | re.S)
    if title:
        print("title:", re.sub(r"\s+", " ", title.group(1)).strip()[:120])

    links = []
    for href in LINK_RE.findall(text):
        href = html.unescape(href)
        if EXPORT_RE.search(href):
            links.append(urllib.parse.urljoin(BASE + path, href))
    links = list(dict.fromkeys(links))
    if links:
        print("export-ish links:")
        for link in links:
            print("  ", link)

    forms = parse_forms(text)
    for form in forms:
        blob = (form["action"] + " " + form["text"]).lower()
        if EXPORT_RE.search(blob):
            print(f"form: {form['method']} {form['action'] or '(same page)'} enctype={form['enctype'] or '(default)'}")
            for field in form["inputs"]:
                name = field.get("name")
                if not name:
                    continue
                kind = (field.get("type") or "text").lower()
                if kind == "hidden":
                    print(f"   {name} (hidden, {len(field.get('value', ''))} chars)")
                else:
                    print(f"   {name} ({kind}) value={field.get('value', '')[:40]}")
            for select in form["selects"]:
                print(f"   select {select['name'] or '(unnamed)'}:")
                for option in select["options"]:
                    marker = "*" if option["selected"] else " "
                    print(f"     {marker} {option['value']} = {option['label'][:60]}")
            print("   text:", form["text"][:160])
            print("   html:", form["html"][:1200].replace("\n", " "))

    return links, [form for form in forms if EXPORT_RE.search(form["action"] + " " + form["text"])]


def looks_like_csv(ctype: str, body: bytes) -> bool:
    if "csv" in (ctype or "").lower():
        return True
    first = body.split(b"\n", 1)[0].decode("utf-8", "replace")
    return "," in first and not first.lstrip().startswith("<")


def report_body(body: bytes, ctype: str, out_dir: str, name: str) -> None:
    if not body:
        print("empty response")
        return

    preview = body[:300].decode("utf-8", "replace").replace("\r", " ").replace("\n", " | ")
    print("preview:", preview[:250])

    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-") or "export"
    path = os.path.join(out_dir, f"{safe_name}.csv")
    with open(path, "wb") as handle:
        handle.write(body)
    print("saved:", path)

    if not looks_like_csv(ctype, body):
        return

    try:
        rows = list(csv.reader(io.StringIO(body.decode("utf-8-sig", "replace"))))
    except csv.Error as exc:
        print("csv parse error:", exc)
        return

    if not rows:
        print("csv: no rows")
        return
    print("columns:", rows[0])
    for row in rows[1:4]:
        print("row:", row[:10])
    print(f"rows: {len(rows) - 1}")


def save_url(op, url: str, out_dir: str) -> None:
    status, headers, body = request(
        op,
        url,
        headers={
            "User-Agent": WEB_UA,
            "Accept": "text/csv,application/csv,text/plain,*/*",
        },
    )
    ctype = header(headers, "content-type")
    print(f"\n== export candidate {url} -> {status} {ctype} ({len(body)} bytes)")
    if status >= 400:
        return
    report_body(body, ctype, out_dir, urllib.parse.urlparse(url).path)


def submit_form(op, page_url: str, form: dict, out_dir: str) -> None:
    action = urllib.parse.urljoin(BASE + page_url, form["action"] or page_url)
    fields = {}
    for field in form["inputs"]:
        name = field.get("name")
        if not name:
            continue
        kind = (field.get("type") or "text").lower()
        if kind in ("button", "image", "reset"):
            continue
        fields[name] = field.get("value", "")
    for select in form["selects"]:
        if not select["name"]:
            continue
        chosen = next(
            (option["value"] for option in select["options"] if option["selected"]),
            select["options"][0]["value"] if select["options"] else "",
        )
        fields[select["name"]] = chosen

    print(f"\n== submitting {form['method']} {action} enctype={form['enctype'] or '(default)'}")
    print("fields:", ", ".join(f"{key}={value[:24]}" for key, value in fields.items()))

    if form["method"] == "POST":
        if "multipart" in form["enctype"].lower():
            status, headers, body = multipart_request(op, action, fields, ua=WEB_UA)
        else:
            status, headers, body = form_request(
                op,
                action,
                fields,
                ua=WEB_UA,
                accept="text/csv,text/html,*/*",
                origin=BASE,
                referer=BASE + page_url,
            )
    else:
        query = urllib.parse.urlencode(fields)
        separator = "&" if "?" in action else "?"
        status, headers, body = request(
            op,
            action + separator + query,
            headers={
                "User-Agent": WEB_UA,
                "Accept": "text/csv,text/html,*/*",
                "Referer": BASE + page_url,
            },
        )

    print(f"-> {status} {header(headers, 'content-type')} ({len(body)} bytes)")
    for key, value in headers.items():
        if key.lower() in ("content-type", "content-length", "content-disposition", "location", "set-cookie"):
            shown = value if key.lower() != "set-cookie" else f"{len(value)} chars"
            print(f"   {key}: {shown}")
    if status < 400:
        report_body(body, header(headers, "content-type"), out_dir, urllib.parse.urlparse(action).path + "-form")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--email", required=True)
    parser.add_argument(
        "--out",
        default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "export-probe"),
    )
    parser.add_argument(
        "--submit",
        action="store_true",
        help="post export forms found on the pages (still read-only for the library)",
    )
    args = parser.parse_args()

    password = os.environ.get("LIBIB_PASSWORD")
    if not password:
        print("LIBIB_PASSWORD is not set", file=sys.stderr)
        return 2

    os.makedirs(args.out, exist_ok=True)
    op = opener()

    auth = mobile_login(op, args.email, password)
    if not auth:
        print("\nMobile login did not succeed; stopping before any API calls.")
        return 1

    web_login(op, args.email, password)

    links = []
    export_forms = []
    for page in PAGES:
        page_links, page_forms = inspect_page(op, page, args.out)
        links.extend((page, link) for link in page_links)
        export_forms.extend((page, form) for form in page_forms)

    print("\n== guessed endpoints ==")
    for path in GUESSES:
        status, headers, body = request(
            op,
            path,
            headers={"User-Agent": WEB_UA, "Accept": "text/csv,text/html,*/*"},
        )
        ctype = header(headers, "content-type")
        print(f"{path} -> {status} {ctype} ({len(body)} bytes)")

    unique_links = list(dict.fromkeys(link for _, link in links))
    if unique_links:
        print("\n== following export links ==")
        for url in unique_links:
            save_url(op, url, args.out)

    if args.submit:
        for page, form in export_forms:
            submit_form(op, page, form, args.out)
    elif export_forms:
        print("\nExport form(s) found. Re-run with --submit to post them.")

    print("\nDone. Nothing in the library was modified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
