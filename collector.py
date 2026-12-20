#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Read one AI provider's login state or account limits and print JSON."""

import argparse
import base64
from dataclasses import dataclass
from datetime import date, datetime
import json
import math
import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request


@dataclass(frozen=True)
class Limit:
    label: str
    percent: float | None
    reset: datetime | date | None = None
    amount: str | None = None

    def expired(self):
        if isinstance(self.reset, datetime):
            return self.reset.timestamp() <= time.time()
        if self.reset is not None:
            return self.reset < date.today()
        return False


class UsageError(Exception):
    def __init__(self, message, retry_after=300):
        super().__init__(message)
        self.retry_after = retry_after


class SignedOut(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def remaining(value):
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("Invalid percentage")
    return max(0, min(100, value))


def timestamp(value):
    if not value:
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value).astimezone()
    if len(value) == 10:
        return date.fromisoformat(value)
    return datetime.fromisoformat(value.removesuffix("Z") + ("+00:00" if value.endswith("Z") else "")).astimezone()


def claude_token():
    credentials_path = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude"))
    try:
        credentials = json.loads((credentials_path / ".credentials.json").read_text())
    except FileNotFoundError:
        raise SignedOut from None
    token = (credentials.get("claudeAiOauth") or {}).get("accessToken")
    if not token:
        raise SignedOut
    return token


def check_cli_login(*command):
    result = subprocess.run(command, cwd=Path.home(), stdin=subprocess.DEVNULL,
                            capture_output=True, check=False, timeout=10)
    if result.returncode == 1:
        raise SignedOut
    if result.returncode:
        raise UsageError(f"Couldn't check the {command[0]} sign-in.")


def claude_limits():
    request = urllib.request.Request("https://api.anthropic.com/api/oauth/usage", headers={
        "Authorization": f"Bearer {claude_token()}",
        "anthropic-beta": "oauth-2025-04-20",
        "Accept": "application/json",
    })
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=10) as response:
            data = json.load(response)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise UsageError("Claude Code sign-in needs attention.") from None
        if error.code == 429:
            retry_after = error.headers.get("Retry-After", "")
            delay = max(900, int(retry_after)) if retry_after.isdecimal() else 900
            raise UsageError("Claude asked us to slow down.", delay) from None
        raise UsageError(f"Claude usage returned HTTP {error.code}.") from None

    periods = (("five_hour", "5-hour window"), ("seven_day", "Weekly window"))
    return [
        Limit(label, remaining(100 - item["utilization"]), timestamp(item.get("resets_at")))
        for key, label in periods
        if (item := data.get(key)) and item.get("utilization") is not None
    ]


def rpc_response(stream, replies, request_id):
    deadline = time.monotonic() + 12
    with selectors.DefaultSelector() as selector:
        selector.register(stream, selectors.EVENT_READ)
        while time.monotonic() < deadline:
            while b"\n" in replies:
                line, _, rest = replies.partition(b"\n")
                replies[:] = rest
                message = json.loads(line)
                if message.get("id") == request_id:
                    if "error" in message:
                        raise UsageError("Codex could not read account limits.")
                    return message["result"]
            if not selector.select(max(0, deadline - time.monotonic())):
                break
            chunk = os.read(stream.fileno(), 65536)
            if not chunk:
                break
            replies.extend(chunk)
    raise UsageError("Codex did not return account limits.")


def codex_limits():
    with subprocess.Popen(
        ["codex", "app-server", "--listen", "stdio://"],
        cwd=Path.home(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    ) as process:
        def send(message):
            process.stdin.write((json.dumps(message) + "\n").encode())
            process.stdin.flush()

        replies = bytearray()
        try:
            send({"method": "initialize", "id": 1,
                  "params": {"clientInfo": {"name": "ai-usage-panel", "version": "1.0"}}})
            rpc_response(process.stdout, replies, 1)
            send({"method": "initialized"})
            send({"method": "account/rateLimits/read", "id": 2})
            data = rpc_response(process.stdout, replies, 2)["rateLimits"]
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    process.kill()

    return codex_quota(data)


def codex_window_label(minutes, slot_label):
    # The duration is nullable. Only then does the slot decide the label.
    if minutes is None:
        return slot_label
    if minutes == 300:
        return "5-hour window"
    if minutes == 10080:
        return "Weekly window"
    for size, unit in ((1440, "day"), (60, "hour"), (1, "minute")):
        if minutes > 0 and minutes % size == 0:
            return f"{minutes // size}-{unit} window"
    return "Usage window"


def codex_quota(data):
    periods = (("primary", "5-hour window"), ("secondary", "Weekly window"))
    return [
        Limit(codex_window_label(item.get("windowDurationMins"), label),
              remaining(100 - item["usedPercent"]), timestamp(item.get("resetsAt")))
        for key, label in periods if (item := data.get(key))
    ]


def agy_limits():
    result = subprocess.run(
        ["agy", "usage", "--json"],
        cwd=Path.home(), stdin=subprocess.DEVNULL, capture_output=True,
        check=False, timeout=15,
    )
    if result.returncode:
        raise UsageError("Check your Antigravity CLI sign-in.")

    data = json.loads(result.stdout)
    if data.get("status") != "SUCCESS":
        raise UsageError("Antigravity did not return account limits.")

    groups = (data.get("command") or {}).get("data", {}).get("groups") or []
    limits = [
        Limit(
            f'{group["name"]} — {bucket["name"].removesuffix(" Remaining")}',
            remaining(100 * bucket["remaining_fraction"]),
            timestamp(bucket.get("reset_time")),
        )
        for group in groups
        for bucket in group.get("buckets", ())
        if bucket.get("remaining_fraction") is not None
    ]
    return sorted(limits, key=lambda limit: (limit.expired(), limit.percent))


def request_json(url, headers, payload=None):
    headers = {"Accept": "application/json", **headers}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode()
    request = urllib.request.Request(url, data=body, headers=headers)
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=12) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 401:
            raise SignedOut from None
        if error.code == 429:
            retry = error.headers.get("Retry-After", "")
            delay = max(300, int(retry)) if retry.isdecimal() else 300
            raise UsageError("The provider is rate-limiting quota requests.", delay) from None
        raise UsageError(f"The provider returned HTTP {error.code}.") from None


def copilot_quota(data):
    quotas = data.get("quota_snapshots") or {}
    categories = (("ai_credits", "AI credits"), ("premium_interactions", "Premium interactions"),
                  ("chat", "Chat"), ("completions", "Completions"))
    limits = []
    for key, label in categories:
        quota = quotas.get(key)
        if not quota:
            continue
        if quota.get("unlimited"):
            limits.append(Limit(label, None))
        elif quota.get("percent_remaining") is not None:
            reset = quota.get("quota_reset_at") or data.get("quota_reset_date_utc") or data.get("quota_reset_date")
            limits.append(Limit(label, remaining(quota["percent_remaining"]), timestamp(reset)))
    return limits


def copilot_limits():
    result = subprocess.run(
        ["gh", "api", "--hostname", "github.com", "/copilot_internal/user"],
        cwd=Path.home(), stdin=subprocess.DEVNULL, capture_output=True,
        check=False, timeout=15,
    )
    if result.returncode:
        raise UsageError("GitHub did not return Copilot quota for this login.")
    return copilot_quota(json.loads(result.stdout))


def budget_limit(label, available, cap, reset=None):
    available = float(available)
    cap = float(cap)
    if not math.isfinite(available) or not math.isfinite(cap) or cap < 0:
        raise ValueError("Invalid budget")
    available = max(0, available)
    percent = remaining(available / cap * 100) if cap else 0
    return Limit(label, percent, reset, f"${available:.2f} left")


def openrouter_quota(data):
    data = data["data"]
    effective = data.get("effective_budget") or {}
    if effective.get("limit_usd") is not None and effective.get("remaining_usd") is not None:
        return [budget_limit("Effective spending budget", effective["remaining_usd"],
                             effective["limit_usd"], timestamp(effective.get("resets_at")))]
    if data.get("limit") is not None and data.get("limit_remaining") is not None:
        return [budget_limit("API key spending limit", data["limit_remaining"], data["limit"])]
    if data.get("usage_monthly") is not None:
        spent = float(data["usage_monthly"])
        if not math.isfinite(spent) or spent < 0:
            raise ValueError("Invalid monthly usage")
        return [Limit("This month's API usage", None, amount=f"${spent:.2f} spent")]
    return []


def openrouter_limits(key):
    return openrouter_quota(request_json("https://openrouter.ai/api/v1/key", {
        "Authorization": f"Bearer {key}",
    }))


def cursor_quota(data, email):
    member = next((row for row in data["teamMemberSpend"]
                   if row.get("email", "").strip().casefold() == email.casefold()), None)
    if member is None:
        raise UsageError("The configured email did not match a Cursor team member.")
    spend = float(member["spendCents"]) / 100
    if not math.isfinite(spend) or spend < 0:
        raise ValueError("Invalid team spending")
    cap = member.get("effectivePerUserLimitDollars")
    if cap is None:
        cap = member.get("monthlyLimitDollars")
    if cap is not None:
        return [budget_limit("On-demand budget", float(cap) - spend, cap)]
    return [Limit("On-demand spend this cycle", None, amount=f"${spend:.2f} spent")]


def cursor_limits(key, email):
    authorization = base64.b64encode((key + ":").encode()).decode("ascii")
    data = request_json("https://api.cursor.com/teams/spend", {
        "Authorization": "Basic " + authorization,
    }, {"searchTerm": email, "page": 1, "pageSize": 100})
    return cursor_quota(data, email)


PROVIDERS = {
    "claude": (claude_token, claude_limits),
    "codex": (lambda: check_cli_login("codex", "login", "status"), codex_limits),
    "agy": (lambda: check_cli_login("agy", "login", "--status"), agy_limits),
    "copilot": (lambda: check_cli_login("gh", "auth", "status", "--hostname", "github.com"), copilot_limits),
}
KEY_PROVIDERS = {"openrouter", "cursor"}


def collect(provider, auth_only, settings=None):
    if provider in KEY_PROVIDERS:
        settings = settings or {}
        key = (settings.get("key") or "").strip()
        email = (settings.get("email") or "").strip()
        if not key or (provider == "cursor" and not email):
            return {"status": "signed-out"}
        check_login = None
        read_limits = lambda: cursor_limits(key, email) if provider == "cursor" else openrouter_limits(key)
    else:
        check_login, read_limits = PROVIDERS[provider]
    try:
        if check_login:
            check_login()
    except SignedOut:
        return {"status": "signed-out"}
    except FileNotFoundError:
        return {"status": "unavailable"}
    except (OSError, ValueError, subprocess.SubprocessError, UsageError):
        return {"status": "error", "message": "Could not check the CLI sign-in."}

    result = {"status": "signed-in"}
    if auth_only:
        return result
    try:
        result["limits"] = [
            {"label": limit.label, "percent": limit.percent,
             "reset": limit.reset.isoformat() if limit.reset else None, "amount": limit.amount}
            for limit in read_limits()
        ]
    except SignedOut:
        return {"status": "signed-out"}
    except UsageError as error:
        result.update(message=str(error), retry_after=error.retry_after)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        result["message"] = "Could not read quota from the provider."
    return result


def terminate(_signum, _frame):
    # Exit through the subprocess cleanup paths when GNOME pauses polling.
    raise SystemExit(128 + signal.SIGTERM)


def main():
    signal.signal(signal.SIGTERM, terminate)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", choices=[*PROVIDERS, *sorted(KEY_PROVIDERS)])
    parser.add_argument("--auth-only", action="store_true")
    args = parser.parse_args()
    home = Path.home()
    extra_paths = [home / ".local/bin", home / ".cargo/bin", home / ".local/share/pnpm",
                   Path("/home/linuxbrew/.linuxbrew/bin")]
    os.environ["PATH"] = os.pathsep.join([os.environ.get("PATH", os.defpath), *map(str, extra_paths)])
    settings = json.load(sys.stdin) if args.provider in KEY_PROVIDERS else None
    print(json.dumps(collect(args.provider, args.auth_only, settings)))


if __name__ == "__main__":
    main()
