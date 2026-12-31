# Manual Verification Checklist

- [ ] Run `python -m http.server -d _dist 8000` and open `http://localhost:8000/build.html?slug=galvanic-rounds-tactician`.
- [ ] Hover any skill gem, support gem, lineage gem, or unique item: confirm floating detail tooltip appears with tags, summary, stats, and poe2db hint; click opens `https://poe2db.tw/us/<slug>` in a new tab.
- [ ] Open the「天賦與操作」pane: confirm the long lines from ascendancy sub-trees to the main passive tree are gone.
- [ ] On the passive tree canvas: confirm full connected allocated passives are highlighted and clicking `Lv 15` / `Lv 30` / `Lv 45` / `Lv 60` / `Lv 75` / `Lv 90` / `完整` updates the allocated nodes and milestone note.
- [ ] Open the「審計」pane: confirm weighted average score, confidence badges, `逐項查核紀錄` (`verified_against`), and collapsible `更新紀錄` render cleanly.
