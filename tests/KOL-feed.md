# KOL review intake — 31 December 2026
Based on 175b769. Independent of PR 38 (freshness UI).
Daily 08:17 UTC schedule on public GitHub Actions only. The latest successful job summary is a rolling snapshot, not a permanent backlog. Unresolved links can recur or age off the 50-item feed. Preserve decisions by exact post ID in tests/reviewed.json or tests/kol-exclusions.json via review. Reopen exclusions if stronger evidence appears. No automatic publication or wallet inference.

Run python3 tests/kol_feed.py locally. Check article context, original post, author, token mint, market and disclosures before accepting anything. A successful check time says nothing about price freshness. Price preview remains manual. The schedule audits saved evidence and quotes offline.

Public RSS sample yielded five unique links. Excluded all five for insufficient evidence of a call, leaving zero on replay. No new public records. Production JSON matched main, 42 posts, seven missing points across two posts. Fixed outdated mocked DEX provenance in the refresh regression. 13 Node and 9 Python tests passed. Remote scheduling, live provider price recheck and mobile UI still pending.
