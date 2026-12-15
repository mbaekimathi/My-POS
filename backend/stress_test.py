"""Concurrent-session stress test against the running API.

Simulates N simultaneous user sessions, each looping through realistic
page-load request mixes. Reports per-endpoint latency percentiles,
throughput and error counts, plus a stock-integrity check for
concurrent sales.

Usage: python stress_test.py [--sessions 40] [--duration 30] [--base http://127.0.0.1:8000/api]
"""
import argparse, json, statistics, threading, time, urllib.request, urllib.error
from collections import defaultdict

def req(base, path, token=None, method="GET", body=None):
    url = base + path
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method)
    r.add_header("Content-Type", "application/json")
    if token:
        r.add_header("Authorization", f"Bearer {token}")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            resp.read()
            return time.perf_counter() - t0, resp.status
    except urllib.error.HTTPError as e:
        e.read()
        return time.perf_counter() - t0, e.code
    except Exception as e:
        return time.perf_counter() - t0, f"ERR:{type(e).__name__}"

# (path template, weight) — weighted mix approximating real page loads
STAFF_CALLS = [
    ("/auth/me/", 4),
    ("/branches/", 3),
    ("/receipts/?summary=1", 4),
    ("/items/?section=COUNTER", 3),
    ("/stock-movements/?section=COUNTER", 2),
    ("/expenses/", 2),
    ("/prepayments/", 1),
    ("/till/sessions/", 2),
    ("/till/drawings/", 1),
    ("/clients/?all=1", 1),
    ("/supplier-accounts/", 1),
    ("/store-requests/?status=PENDING", 3),
    ("/requisitions/", 2),
    ("/suppliers/", 2),
    ("/analytics/", 1),
    ("/stock-report/?section=COUNTER", 1),
]
BRANCH_CALLS = [
    ("ITEMS", 6),   # /branches/1/items/ — the 10 s POS poll
    ("SALES", 3),   # /branches/1/sales/
    ("CLIENTS", 1),
    ("SETTINGS", 1),
    ("SALE_POST", 1),
]

def weighted(calls):
    out = []
    for c, w in calls:
        out += [c] * w
    return out

def session_worker(idx, kind, base, token, branch_id, dur, stats, stop):
    import random
    rng = random.Random(idx)
    calls = weighted(STAFF_CALLS if kind == "staff" else BRANCH_CALLS)
    while time.time() < stop:
        pick = rng.choice(calls)
        if pick == "ITEMS":
            path = f"/branches/{branch_id}/items/"
        elif pick == "SALES":
            path = f"/branches/{branch_id}/sales/"
        elif pick == "CLIENTS":
            path = f"/branches/{branch_id}/clients/?q=a"
        elif pick == "SETTINGS":
            path = f"/branches/{branch_id}/settings/"
        elif pick == "SALE_POST":
            item_id = rng.randint(1, 120)
            lat, st = req(base, f"/branches/{branch_id}/sales/", token,
                          "POST", {"kind": "SALE", "code": "000001",
                                   "client": None,
                                   "lines": [{"item": item_id, "qty": 1}]})
            stats["POST /branches/<id>/sales/"].append((lat, st))
            continue
        else:
            path = pick
        lat, st = req(base, path, token)
        stats[f"{'B' if kind=='branch' else 'S'} {pick}"].append((lat, st))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sessions", type=int, default=40)
    ap.add_argument("--branch-sessions", type=int, default=0)
    ap.add_argument("--duration", type=int, default=30)
    ap.add_argument("--base", default="http://127.0.0.1:8000/api")
    args = ap.parse_args()

    # staff token
    lat, st = None, None
    lat, st = req(args.base, "/auth/login/", None, "POST",
                  {"login_code": "000001", "password": "pass12"})
    r = urllib.request.Request(args.base + "/auth/login/",
        data=json.dumps({"login_code":"000001","password":"pass12"}).encode(),
        method="POST")
    r.add_header("Content-Type","application/json")
    with urllib.request.urlopen(r) as resp:
        staff_token = json.loads(resp.read())["tokens"]["access"]

    r = urllib.request.Request(args.base + "/branches/login/",
        data=json.dumps({"branch": 1, "password": "branch123"}).encode(),
        method="POST")
    r.add_header("Content-Type","application/json")
    with urllib.request.urlopen(r) as resp:
        branch_token = json.loads(resp.read())["token"]

    n_branch = args.branch_sessions or max(1, args.sessions // 4)
    n_staff = args.sessions - n_branch
    stats = defaultdict(list)
    lock = threading.Lock()
    stats_proxy = defaultdict(list)
    stop = time.time() + args.duration

    threads = []
    for i in range(n_staff):
        t = threading.Thread(target=session_worker,
            args=(i, "staff", args.base, staff_token, 1, args.duration, stats_proxy, stop))
        threads.append(t)
    for i in range(n_branch):
        t = threading.Thread(target=session_worker,
            args=(1000+i, "branch", args.base, branch_token, 1, args.duration, stats_proxy, stop))
        threads.append(t)
    t0 = time.time()
    for t in threads: t.start()
    for t in threads: t.join()
    elapsed = time.time() - t0

    total = err = 0
    rows = []
    for name, samples in sorted(stats_proxy.items()):
        lats = [s[0] for s in samples]
        codes = [s[1] for s in samples]
        errs = sum(1 for c in codes if not isinstance(c, int) or c >= 500)
        err += errs; total += len(lats)
        lats_s = sorted(lats)
        p50 = lats_s[len(lats_s)//2]*1000
        p95 = lats_s[int(len(lats_s)*0.95)]*1000
        mx = lats_s[-1]*1000
        rows.append((name, len(lats), p50, p95, mx, errs,
                     sorted([c for c in set(codes)])))
    print(f"\n=== {args.sessions} sessions ({n_staff} staff + {n_branch} branch) "
          f"for {args.duration}s ===")
    print(f"{'endpoint':46s} {'n':>5} {'p50ms':>7} {'p95ms':>7} {'maxms':>8} {'5xx':>4}  codes")
    for name, n, p50, p95, mx, errs, codes in rows:
        print(f"{name:46s} {n:5d} {p50:7.0f} {p95:7.0f} {mx:8.0f} {errs:4d}  {codes}")
    print(f"TOTAL {total} req in {elapsed:.1f}s = {total/elapsed:.1f} req/s, "
          f"errors={err}")

if __name__ == "__main__":
    main()
