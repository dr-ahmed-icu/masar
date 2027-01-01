#!/usr/bin/env python3
"""Build Egypt rail line/station data from the raw Overpass dump.

Output: web/data/rail.json
  { lines: [{id, name, nameEn, coords: [[lat, lon], ...], stations: [idx, ...]}],
    stations: [{id, name, nameEn, lat, lon, lines: [lineIdx, ...]}] }
"""
import json
import math
import re
import sys
from collections import Counter, defaultdict

RAW = "/workspace/masar/data/rail_raw.json"
OUT = "/workspace/masar/web/data/rail.json"

SERVICE_SKIP = {"yard", "spur", "siding", "crossover", "industrial"}
R_SKIP = {"abandoned", "disused", "razed", "dismantled", "construction", "proposed"}


def hav(a, b):
    (la1, lo1), (la2, lo2) = a, b
    p = math.pi / 180
    x = (lo2 - lo1) * p * math.cos((la1 + la2) * p / 2)
    y = (la2 - la1) * p
    return 6371000 * math.hypot(x, y)


def bearing(a, b):
    la1, lo1 = a
    la2, lo2 = b
    return math.atan2(math.cos(math.radians((la1 + la2) / 2)) * (lo2 - lo1), (la2 - la1))


def dp(pts, tol):
    """Douglas-Peucker on (lat, lon) points, tol in metres."""
    if len(pts) < 3:
        return pts
    lat0 = pts[0][0]
    kx = math.cos(math.radians(lat0)) * 111320.0
    ky = 110540.0

    def seg_dist(p, a, b):
        px, py = (p[1] - a[1]) * kx, (p[0] - a[0]) * ky
        bx, by = (b[1] - a[1]) * kx, (b[0] - a[0]) * ky
        den = bx * bx + by * by
        t = 0 if den == 0 else max(0.0, min(1.0, (px * bx + py * by) / den))
        return math.hypot(px - t * bx, py - t * by)

    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, idx = 0.0, -1
        for k in range(i + 1, j):
            d = seg_dist(pts[k], pts[i], pts[j])
            if d > best:
                best, idx = d, k
        if idx >= 0 and best > tol:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [p for p, k in zip(pts, keep) if k]


def main():
    d = json.load(open(RAW))
    nodes = {}
    for e in d["elements"]:
        if e["type"] == "node":
            nodes[e["id"]] = (e["lat"], e["lon"])

    ways = []
    for e in d["elements"]:
        if e["type"] != "way":
            continue
        t = e.get("tags", {})
        if not t:
            continue
        if t.get("railway") in R_SKIP or t.get("railway") in (None,) and not t.get("service"):
            pass
        if t.get("service") in SERVICE_SKIP:
            continue
        if t.get("railway") not in ("rail", "light_rail", "narrow_gauge"):
            continue
        seq = [n for n in e.get("nodes", []) if n in nodes]
        if len(seq) < 2:
            continue
        ways.append({"id": e["id"], "nodes": seq, "tags": t})

    # relation name per way (route=train / route=railway)
    way_rel = defaultdict(Counter)
    for e in d["elements"]:
        if e["type"] != "relation":
            continue
        t = e.get("tags", {})
        if t.get("route") not in ("train", "railway", "light_rail", "subway", "tram"):
            continue
        nm = t.get("name") or t.get("name:ar")
        if not nm:
            continue
        for m in e.get("members", []):
            if m["type"] == "way":
                way_rel[m["ref"]][nm] += 1

    # graph over way nodes: adjacency of node -> list of (neighbour, way index)
    adj = defaultdict(list)
    for wi, w in enumerate(ways):
        ns = w["nodes"]
        for a, b in zip(ns, ns[1:]):
            adj[a].append((b, wi))
            adj[b].append((a, wi))

    # ---- repair the graph: cluster endpoint nodes that sit within 20 m of each
    # other (OSM ways often stop a few metres short of the next way) -----------
    endpoint_nodes = [n for n, v in adj.items() if len(v) != 2]
    cell = 0.0004
    grid = defaultdict(list)
    for n in endpoint_nodes:
        la, lo = nodes[n]
        grid[(int(la / cell), int(lo / cell))].append(n)

    parent = {n: n for n in adj}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for n in endpoint_nodes:
        la, lo = nodes[n]
        gi, gj = int(la / cell), int(lo / cell)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for m in grid.get((gi + di, gj + dj), ()):
                    if m == n:
                        continue
                    if hav(nodes[n], nodes[m]) <= 20.0:
                        union(n, m)

    merged_adj = defaultdict(list)
    for n, lst in adj.items():
        r = find(n)
        for (nb, wi) in lst:
            merged_adj[r].append((find(nb), wi))
    adj = merged_adj
    for n in adj:
        if n not in nodes:
            pass
    # representative coordinate stays the representative node's own coordinate
    degree = {n: len(v) for n, v in adj.items()}

    # split ways into chains between nodes of degree != 2
    used = set()  # (way index, from node, to node) edges used
    chains = []

    def walk(start, first_nbr, way_i):
        """Walk a chain starting at node `start` through way `way_i` towards first_nbr."""
        chain_ways = [way_i]
        pts = [start]
        prev, cur = start, first_nbr
        used.add((way_i, prev, cur))
        used.add((way_i, cur, prev))
        pts.append(cur)
        guard = 0
        while degree.get(cur, 0) == 2 and guard < 20000:
            guard += 1
            nxt = None
            for (nb, wi) in adj[cur]:
                if nb == prev:
                    continue
                if (wi, cur, nb) in used:
                    continue
                nxt = (nb, wi)
                break
            if not nxt:
                break
            nb, wi = nxt
            used.add((wi, cur, nb))
            used.add((wi, nb, cur))
            if not chain_ways or chain_ways[-1] != wi:
                chain_ways.append(wi)
            prev, cur = cur, nb
            pts.append(cur)
        return chain_ways, pts

    # start from odd / junction nodes
    for n in list(adj.keys()):
        if degree.get(n, 0) == 2:
            continue
        for (nb, wi) in adj[n]:
            if (wi, n, nb) in used:
                continue
            cw, pts = walk(n, nb, wi)
            if len(pts) >= 2:
                chains.append({"ways": cw, "pts": pts})

    # leftover loops
    for n in list(adj.keys()):
        for (nb, wi) in adj[n]:
            if (wi, n, nb) in used:
                continue
            cw, pts = walk(n, nb, wi)
            if len(pts) >= 3:
                chains.append({"ways": cw, "pts": pts})

    # line name per chain
    for c in chains:
        cnt = Counter()
        for wi in set(c["ways"]):
            for nm, k in way_rel.get(ways[wi]["id"], {}).items():
                cnt[nm] += k
        c["relname"] = cnt.most_common(1)[0][0] if cnt else None
        c["len"] = sum(hav(nodes[a], nodes[b]) for a, b in zip(c["pts"], c["pts"][1:]))

    # ---- follow chains into whole lines ------------------------------------
    def oriented(ci, end):
        pts = chains[ci]["pts"]
        return list(reversed(pts)) if end == "head" else list(pts)

    def dir_fwd(pts):
        if len(pts) < 2:
            return None
        start = nodes[pts[0]]
        acc = 0.0
        for k in range(1, len(pts)):
            acc += hav(nodes[pts[k - 1]], nodes[pts[k]])
            if acc >= 120 or k == len(pts) - 1:
                return bearing(start, nodes[pts[k]])
        return None

    def dir_back(pts):
        if len(pts) < 2:
            return None
        end = nodes[pts[-1]]
        acc = 0.0
        for k in range(len(pts) - 2, -1, -1):
            acc += hav(nodes[pts[k]], nodes[pts[k + 1]])
            if acc >= 120 or k == 0:
                return bearing(nodes[pts[k]], end)
        return None

    ends_map = defaultdict(list)
    for i, c in enumerate(chains):
        ends_map[c["pts"][0]].append((i, "head"))
        ends_map[c["pts"][-1]].append((i, "tail"))

    used = set()
    lines = []

    def follow(start):
        seq_pts = []
        walked = []
        cur = start
        while cur and cur[0] not in used:
            ci, end = cur
            used.add(ci)
            walked.append(ci)
            pts = oriented(ci, end)
            if seq_pts and seq_pts[-1] == pts[0]:
                seq_pts.extend(pts[1:])
            else:
                seq_pts.extend(pts)
            tail = seq_pts[-1]
            cand = [(ni, ne) for (ni, ne) in ends_map.get(tail, []) if ni not in used]
            if not cand:
                break
            if len(cand) == 1:
                cur = cand[0]
                continue
            b0 = dir_back(seq_pts)
            best = None
            for (ni, ne) in cand:
                b1 = dir_fwd(oriented(ni, ne))
                diff = abs((b0 - b1 + math.pi) % (2 * math.pi) - math.pi) if (b0 is not None and b1 is not None) else 0.0
                if best is None or diff < best[0]:
                    best = (diff, (ni, ne))
            cur = best[1] if best and best[0] < math.radians(70) else None
        return seq_pts, walked

    starts = [(lst[0][0], lst[0][1]) for n, lst in ends_map.items() if len(lst) == 1]
    starts += [(i, "head") for i in range(len(chains))]
    for st in starts:
        if st[0] in used:
            continue
        seq_pts, walked = follow(st)
        if len(seq_pts) < 2:
            continue
        names = Counter(chains[i]["relname"] for i in walked if chains[i]["relname"])
        nm = names.most_common(1)[0][0] if names else None
        total = sum(hav(nodes[x], nodes[y]) for x, y in zip(seq_pts, seq_pts[1:]))
        lines.append({"pts": seq_pts, "name": nm, "len": total})

    # ---- stations ----------------------------------------------------------
    st_nodes = []
    for e in d["elements"]:
        if e["type"] != "node":
            continue
        t = e.get("tags", {})
        if t.get("railway") not in ("station", "halt"):
            continue
        nm = t.get("name")
        if not nm:
            continue
        st_nodes.append(
            {
                "id": e["id"],
                "name": nm,
                "nameEn": t.get("name:en"),
                "lat": e["lat"],
                "lon": e["lon"],
            }
        )

    # snap each station onto the repaired graph
    node_ids = list(adj.keys())
    ncell = 0.002
    ngrid = defaultdict(list)
    for n in node_ids:
        la, lo = nodes[n]
        ngrid[(int(la / ncell), int(lo / ncell))].append(n)

    def nearest_node(pt):
        la, lo = pt
        gi, gj = int(la / ncell), int(lo / ncell)
        best = None
        for rad in (0, 1, 2):
            for di in range(-rad, rad + 1):
                for dj in range(-rad, rad + 1):
                    for n in ngrid.get((gi + di, gj + dj), ()):
                        dd = hav(pt, nodes[n])
                        if best is None or dd < best[0]:
                            best = (dd, n)
            if best and best[0] < 150:
                break
        return best

    stations = []
    node_to_station = {}
    for s in st_nodes:
        hit = nearest_node((s["lat"], s["lon"]))
        if not hit or hit[0] > 300:
            continue
        nid = hit[1]
        if nid in node_to_station:
            continue
        # skip a second node for the same station (same name, right next to it)
        dup = False
        for other in stations:
            if other["name"] == s["name"] and hav((other["lat"], other["lon"]), (s["lat"], s["lon"])) < 800:
                dup = True
                break
        if dup:
            continue
        idx = len(stations)
        stations.append(
            {
                "id": s["id"],
                "name": s["name"],
                "nameEn": s["nameEn"],
                "lat": round(s["lat"], 6),
                "lon": round(s["lon"], 6),
            }
        )
        node_to_station.setdefault(nid, idx)

    # ---- walk the graph from each station, then place every station on the path
    def step_dir(a, b):
        return bearing(nodes[a], nodes[b])

    def walk_nodes(nid, prev, origin):
        """Node path walking away from `prev`, straightest turn at junctions."""
        out = [nid]
        dist = 0.0
        steps = 0
        cur, back = nid, prev
        while steps < 4000 and dist < 150000:
            steps += 1
            cand = list(dict.fromkeys([nb for (nb, wi) in adj[cur] if nb != back]))
            if not cand:
                break
            if len(cand) == 1:
                nxt = cand[0]
            else:
                b0 = step_dir(back, cur)
                best = None
                for nb in cand:
                    b1 = step_dir(cur, nb)
                    diff = abs((b0 - b1 + math.pi) % (2 * math.pi) - math.pi)
                    if best is None or diff < best[0]:
                        best = (diff, nb)
                if best[0] > math.radians(48):
                    break
                nxt = best[1]
            dist += hav(nodes[cur], nodes[nxt])
            back, cur = cur, nxt
            if cur == origin:
                break
            out.append(cur)
        return out

    # station -> graph node
    st_node = {}
    for idx, s in enumerate(stations):
        hit = nearest_node((s["lat"], s["lon"]))
        if hit:
            st_node[idx] = hit[1]

    paths = {}      # key -> simplified coords
    path_meta = []  # ordered list of keys
    seqs = {}       # key -> [station idx] ordered

    def path_key(coords):
        return str(len(coords)) + ':' + ';'.join(f"{a:.3f},{b:.3f}" for a, b in coords[::12][:40])

    station_pt = [(s["lat"], s["lon"]) for s in stations]

    for idx, s in enumerate(stations):
        nid = st_node.get(idx)
        if nid is None:
            s["seq"] = [idx]
            s["pos"] = 0
            s["path"] = None
            continue
        nbrs = list(dict.fromkeys([nb for (nb, wi) in adj[nid]]))
        if not nbrs:
            s["seq"] = [idx]
            s["pos"] = 0
            s["path"] = None
            continue
        if len(nbrs) == 1:
            node_path = [nid] + walk_nodes(nbrs[0], nid, nid)
        else:
            scored = [(step_dir(nid, nb), nb) for nb in nbrs]
            best_pair = None
            for i in range(len(scored)):
                for j in range(i + 1, len(scored)):
                    d = abs((scored[i][0] - scored[j][0] + math.pi) % (2 * math.pi) - math.pi)
                    d = abs(d - math.pi)
                    if best_pair is None or d < best_pair[0]:
                        best_pair = (d, scored[i][1], scored[j][1])
            if best_pair is None:
                node_path = [nid] + walk_nodes(nbrs[0], nid, nid)
            else:
                _, na, nb2 = best_pair
                back_path = walk_nodes(na, nid, nid)
                fwd_path = walk_nodes(nb2, nid, nid)
                node_path = list(reversed(back_path)) + [nid] + fwd_path

        coords = [nodes[n] for n in node_path]
        simp = dp(coords, 30.0)
        key = path_key(simp)
        if key not in paths:
            paths[key] = [[round(a, 4), round(b, 4)] for a, b in simp]
            path_meta.append(key)

        # place every station that sits on this path, ordered along it
        cum = [0.0]
        for a2, b2 in zip(simp, simp[1:]):
            cum.append(cum[-1] + hav(a2, b2))
        placed = []
        for j, pt in enumerate(station_pt):
            best = None
            for k in range(len(simp) - 1):
                p1, p2 = simp[k], simp[k + 1]
                if not (
                    min(p1[0], p2[0]) - 0.003 <= pt[0] <= max(p1[0], p2[0]) + 0.003
                    and min(p1[1], p2[1]) - 0.003 <= pt[1] <= max(p1[1], p2[1]) + 0.003
                ):
                    continue
                kx = math.cos(math.radians(pt[0])) * 111320.0
                ky = 110540.0
                ax, ay = p1[1] * kx, p1[0] * ky
                bx, by = p2[1] * kx, p2[0] * ky
                px, py = pt[1] * kx, pt[0] * ky
                dx, dy = bx - ax, by - ay
                den = dx * dx + dy * dy
                t = 0.0 if den == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den))
                dd = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
                if best is None or dd < best[0]:
                    best = (dd, cum[k] + t * math.hypot(dx, dy))
            if best and best[0] <= 180:
                placed.append((best[1], j))
        placed.sort()
        seenj = set()
        seq = []
        for _, j in placed:
            if j in seenj:
                continue
            seenj.add(j)
            seq.append(j)
        s["seq"] = seq
        s["pos"] = seq.index(idx) if idx in seq else 0
        s["path"] = path_meta.index(key)

    # trim paths nobody uses and remap
    used = sorted({s["path"] for s in stations if s.get("path") is not None})
    remap = {old: new for new, old in enumerate(used)}
    for s in stations:
        if s.get("path") is not None:
            s["path"] = remap[s["path"]]
        else:
            s.pop("path", None)
    paths_out = [paths[path_meta[o]] for o in used]

    # ---- display polylines -------------------------------------------------
    lines_out = []
    for line in lines:
        if line["len"] < 400:
            continue
        coords = dp([nodes[n] for n in line["pts"]], 20.0)
        lines_out.append({"name": line["name"], "coords": [[round(a, 5), round(b, 5)] for a, b in coords]})

    out = {"lines": lines_out, "stations": stations, "paths": paths_out}
    json.dump(out, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"lines {len(lines_out)}  stations {len(stations)}  paths {len(paths_out)}")
    print(f"size {len(json.dumps(out, ensure_ascii=False))/1e6:.2f} MB")
    import statistics
    print("seq median", statistics.median(len(s["seq"]) for s in stations))
    for s in sorted(stations, key=lambda x: -len(x["seq"]))[:3]:
        print(f"\n{s['name']} ({len(s['seq'])}): " + " → ".join(stations[i]["name"] for i in s["seq"][:26]))


if __name__ == "__main__":
    main()
