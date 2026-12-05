#!/usr/bin/env python3
"""Schedule approved GBTW carousels in HighLevel's Social Planner through the HighLevel API.

Usage (from the repo root, after gbtw_carousels_build.py has written /tmp/gbtw-manifest.json):
  python3 _scripts/gbtw_ghl_schedule.py /tmp/gbtw-manifest.json

Settings (GitHub repo > Settings > Secrets and variables > Actions):
  GHL_TOKEN                 secret    HighLevel Private Integration token with Social Planner scopes
                                      (socialplanner/post.write, socialplanner/post.readonly,
                                      socialplanner/account.readonly). Without it this script does nothing.
  GHL_LOCATION_ID           variable  the location ID from the HighLevel URL (.../v2/location/<ID>/...)
  GHL_INSTAGRAM_ACCOUNT_ID  variable  optional; if unset, the script uses the one Instagram account connected
                                      in Social Planner and prints its ID
  GHL_USER_ID               variable  optional; the HighLevel user the posts are created as

Safety:
- Only approved carousels reach the manifest, and only ones dated in the future are sent.
- Every post sent is recorded in _social/carousels/ghl-scheduled-<week>.json with HighLevel's post ID,
  so a rerun never schedules the same carousel twice. To resend one, delete its line from that file.
- Times are the week file's US Central times, converted to UTC for the API.
- Any API error stops the run with HighLevel's response printed, so GitHub emails Noah that the run failed.
"""
import json, os, sys, urllib.error, urllib.request
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

API = "https://services.leadconnectorhq.com"
VERSION = "2021-07-28"
CENTRAL = ZoneInfo("America/Chicago")


def call(method, path, token, body=None):
    req = urllib.request.Request(
        API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}", "Version": VERSION,
                 "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        sys.exit(f"HighLevel API {method} {path} failed: HTTP {e.code}\n{e.read().decode(errors='replace')}")


def try_call(method, path, token, body=None):
    """Like call(), but returns (status, json) instead of exiting, so the caller can try another option."""
    req = urllib.request.Request(
        API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}", "Version": VERSION,
                 "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"raw": raw}


def user_candidates(token, loc, ig_account):
    """HighLevel wants a userId on every post. Use GHL_USER_ID if set; otherwise find it, best guess first."""
    seen, out = set(), []

    def add(v, why):
        if isinstance(v, str) and v.strip() and v not in seen:
            seen.add(v)
            out.append((v, why))

    add(os.environ.get("GHL_USER_ID", "").strip(), "GHL_USER_ID setting")
    # 1. the connected Instagram account often records who connected it
    status, res = try_call("GET", f"/social-media-posting/{loc}/accounts", token)
    accounts = ((res.get("results") or res).get("accounts") or []) if status == 200 else []
    for a in accounts:
        if a.get("id") == ig_account:
            print("  Instagram account fields:", ", ".join(sorted(a.keys())))
            for k in ("userId", "createdBy", "connectedBy", "user", "ownerId"):
                v = a.get(k)
                add(v.get("id") if isinstance(v, dict) else v, f"Instagram account field {k}")
    # 2. the location's users (needs the users.readonly scope on the token)
    status, res = try_call("GET", f"/users/?locationId={loc}", token)
    if status == 200:
        users = res.get("users") or []
        print(f"  HighLevel users at this location: {len(users)}")
        for u in users:
            print(f"    user {u.get('id')} | {u.get('name') or u.get('firstName')} | {u.get('email')}")
            add(u.get("id"), "location user list")
    else:
        print(f"  Could not list users (HTTP {status}); the token may lack users.readonly.")
    # 3. last resort: the account id is <something>_<location>_<page>_profile, and the first part is often the user
    add(ig_account.split("_")[0], "first part of the Instagram account id")
    return out


def instagram_account(token, loc):
    acct = os.environ.get("GHL_INSTAGRAM_ACCOUNT_ID", "").strip()
    if acct:
        return acct
    res = call("GET", f"/social-media-posting/{loc}/accounts", token)
    accounts = (res.get("results") or res).get("accounts", [])
    ig = [a for a in accounts if str(a.get("platform", "")).lower() == "instagram" and not a.get("deleted")]
    for a in accounts:
        print(f"  connected account: {a.get('platform')} | {a.get('name')} | id {a.get('id')}")
    if len(ig) != 1:
        sys.exit(f"Found {len(ig)} Instagram accounts in Social Planner. Set GHL_INSTAGRAM_ACCOUNT_ID to the right id above.")
    print(f"Using Instagram account {ig[0].get('name')} ({ig[0]['id']}). Set GHL_INSTAGRAM_ACCOUNT_ID to pin it.")
    return ig[0]["id"]


def main():
    token = os.environ.get("GHL_TOKEN", "").strip()
    loc = os.environ.get("GHL_LOCATION_ID", "").strip()
    if not token or not loc:
        print("GHL_TOKEN or GHL_LOCATION_ID is not set, so nothing was scheduled. Use the GHL CSV instead.")
        return
    manifest = json.load(open(sys.argv[1]))
    week, posts = manifest["week"], manifest["posts"]
    record_path = f"_social/carousels/ghl-scheduled-{week}.json"
    record = json.load(open(record_path)) if os.path.exists(record_path) else {}
    now = datetime.now(timezone.utc)
    todo = []
    for p in posts:
        when = datetime.fromisoformat(f"{p['date']}T{p['time']}").replace(tzinfo=CENTRAL).astimezone(timezone.utc)
        if p["id"] in record:
            print(f"{p['id']}: already scheduled ({record[p['id']]}), skipping")
        elif when <= now:
            print(f"{p['id']}: {p['date']} {p['time']} Central is in the past, skipping")
        else:
            todo.append((p, when))
    acct = instagram_account(token, loc)  # read-only; also proves the token and location work on every run
    if not todo:
        print("Connection to HighLevel OK. Nothing new to schedule.")
        return
    users = user_candidates(token, loc, acct)
    for p, when in todo:
        body = {
            "accountIds": [acct],
            "type": "post",
            "status": "scheduled",
            "scheduleDate": when.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
            "summary": p["caption"],
            "media": [{"url": u, "type": "image/png"} for u in p["media"]],
        }
        for uid, why in users:
            body["userId"] = uid
            status, res = try_call("POST", f"/social-media-posting/{loc}/posts", token, body)
            if status in (200, 201):
                if why != "GHL_USER_ID setting":
                    print(f"  userId {uid} accepted (from {why}). Set GHL_USER_ID to {uid} to pin it.")
                    users = [(uid, why)]  # keep using the one that worked
                break
            print(f"  userId {uid} ({why}) rejected: HTTP {status} {json.dumps(res)[:300]}")
        else:
            sys.exit("HighLevel rejected every userId tried. Set GHL_USER_ID (HighLevel > Settings > My Staff) and rerun.")
        post = (res.get("results") or res).get("post") or res.get("results") or res
        post_id = post.get("_id") or post.get("id") or "created (no id returned)"
        record[p["id"]] = post_id
        json.dump(record, open(record_path, "w"), indent=2)  # save after each post so a later failure can't cause a repeat
        print(f"{p['id']}: scheduled for {p['date']} {p['time']} Central, HighLevel post {post_id}")


if __name__ == "__main__":
    main()
