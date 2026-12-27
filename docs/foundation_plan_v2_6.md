# PoE 2 AI 流派蒐集與個人攻略站 — Foundation Plan v2.6

> **狀態**：架構定案版（2026-12-27），正式開工。取代 v2.5，衝突以本文件為準。  
> **語言**：繁體中文介面／解說；entity 英文名為主、zh-TW 名細字。

## 1. 定位

| 面向 | 定案 | 排除 |
| :--- | :--- | :--- |
| 用途 | 個人副螢幕實戰儀表板 | 公開 SEO、新手長文 |
| 文字 | **極簡字**：數字／表格／icon／連結優先，敘述壓最短不減資訊 | 段落攻略文 |
| 版面 | 深色、高密度、responsive 全尺寸；**定案採用 Variant B（Rail + Focus Panes）**（見 `design-system/MASTER.md`）；字體三檔 `13 / 14 / 16px`；flag 用圖示 `✓ ✗ ! ?` 不靠顏色 | 固定尺寸 |
| 託管 | Public repo + GitHub Pages；Actions 驗證 → 組裝 `_dist/` → 部署 | 後端、資料庫、帳號 |
| 前端 | Zero-Build HTML + CSS + ES Module JS，讀 JSON；不做 PWA | 打包管線、離線 cache |
| 預覽 | Pages 網址為主；本機跑 `scripts/build_dist.py` 組裝 `_dist/`（gitignored）後 `python -m http.server -d _dist`，與線上結構 100% 一致 | `file://`（`fetch()` CORS）、直開 `site/`（路徑錯位） |
| 觸發 | 手動 Agent 工作流 | 定時爬蟲、無人值守發佈（每日經濟價於 CI 組裝更新，見 §7） |
| 產出 | 3–5 候選 → 只精煉勝出 1 個 | Meta 排行榜 |
| 授權 | Code MIT；GGG icon／遊戲數據不涵蓋，footer 免責、要求即移除 | — |

事實：Actions public repo standard runner 免費；Pages Free 僅支援 public repo。

## 2. 角色分工

| 角色 | 職責 |
| :--- | :--- |
| 使用者 | Stage 1 拍板；副螢幕查站、勾 checklist、貼 PoB2 export code 或拖曳 `.xml` / `.build` 檔對照 |
| AI（任何） | 讀 repo `AGENTS.md` + schema → Stage 1 蒐集查證 → Stage 2 寫 JSON + 補 entities / 來源檔 → 跑 validator → push |
| 網站 | 渲染、entity 連結、gap flag、trade 連結、站內互動天賦樹、瀏覽器端 PoB2 `.xml` / `.build` / Export Code 解碼與下載 |
| Companion（後期） | 使用者 PC 本機 headless PoB2 計數與 `pobb.in` 代抓，供網站使用；AI 無法連 localhost |

Repo 是 AI 工作台，網站是使用者儀表板；AI 交接靠 repo 檔案，不靠對話記憶。不做獨立 skill。

## 3. Clean-room 規則

- 學 `poe2brain` 等工具的**概念**（dewatered audit、entity grounding、gap 檢查、stat weights），**不抄 code／data**，不依賴其 skill。
- 數據來源：人手策展（用多少入多少，逐個核實）或 MIT 上游（保留 notice，包含 `PathOfBuildingCommunity/PathOfBuilding-PoE2` 的精簡被動樹座標資料 `tree.json`）。
- `poe.ninja`：economy API 公開支援（守 cache、描述性 User-Agent、低量）；**builds／profiles API 內部專用，禁抓**，只人手看頁／貼連結。
- Icon：只收錄策展 entity 細圖；© GGG、非官方、要求即移除。

## 4. 兩階段工作流

### 情報源
攻略端：Mobalytics、Maxroll、YouTube、Reddit。數據端：`poe.ninja` 天梯（人手）、PoB2／`pobb.in`、`poe2db`、官方 Trade2。工具不死綁單一來源。

### Stage 1：候選比選
- **輸入**：自由文字一句；AI 按已知偏好補預設，開工前一行列理解供使用者確認。
- **產出**：3–5 候選比較表（Hard Gate、4 維評分、造價、機制一句、缺點／操作、推薦與淘汰理由）。
- **閘門**：使用者拍板 1 個才入 Stage 2。淘汰紀錄入庫，隨勝出指南保留。

### Stage 2：精煉寫入與部署
1. 寫符合 schema 的流派 JSON，若有來源 PoB2 檔／Export Code 一併存於 `data/sources/`，補新 entity 入 `data/entities.json`（有圖則入 `data/icons/`，無圖可先設 `icon: null`）。
2. 跑 `scripts/validate_builds.py`（Python stdlib 零依賴）。
3. Push：**數據直推 `main`**（validator 是部署閘門，錯格式上不了線；內容錯改一行／revert 即修）；**code 走 branch + review merge**。
4. Actions（`deploy.yml`）重跑 validator → 執行 `scripts/build_dist.py` 組裝 `_dist/`（`site/*` + `data/meta.json` + `data/entities.json` + `data/tree.json`（選填）+ `data/icons/*` + `data/sources/*` + `data/builds/*.json` + 生成 `data/builds/index.json` + CI 抓取 `data/prices.json`）→ 部署 Pages。生成檔與 `_dist/` 永不 commit。

## 5. Hard Gate 與評分

Hard Gate（全過才入 Stage 2）：
- 當前賽季 patch。
- ≥1 實戰證據：天梯角色／本版實玩片／HC 角色。
- PoB audit + config 假設披露。**PoB 單獨不算證據。**

證據分級：`proven` 實測／`inferred` 推論（須披露）可入 Stage 2；`paper` 紙上**禁入**，只入 Stage 1。

權重（預設，可臨時覆寫）：性價比 25／生存 30／手感 30／成長 15。  
生存看 max hit（phys／elemental／chaos 分開），EHP 不跨 build 比。手感按鍵數 mapping／boss 分開。

## 6. 資料契約

### 當前賽季與版本 `data/meta.json`
作為網站判斷 `Stale` 與 `Archived` 的唯一真相，不寫死於前端 JS：

```json
{
  "current_league": "Fate of the Vaal",
  "current_patch": "0.4.0"
}
```

### 共用 Entity 表 `data/entities.json`
涵蓋 `unique / base / skill_gem / support_gem / lineage_gem / rune / soul_core / keystone / notable / ascendancy / anoint`，人手策展：

```json
{
  "id": "unique:trenchtimbre",
  "name": "Trenchtimbre",
  "name_zh": "壕溝之音",
  "kind": "unique",
  "poe2db_slug": "Trenchtimbre",
  "icon": "icons/trenchtimbre.webp",
  "poe_ninja_name": null,
  "pob_node_id": null
}
```

- `poe2db_slug` 已驗證，前端組 `https://poe2db.tw/us/<slug>`；禁猜 slug；無頁面 `null` + 未連結清單明示。
- `icon` 路徑相對於 `data/`（如 `icons/<slug>.webp`），前端讀 `./data/<icon>`；**允許 `null`**（validator 給 Warning，前端顯示分類／首字佔位符），避免 AI 跑 Stage 2 因缺圖卡死；若非 `null` 但檔案不存在則報 Error。
- `poe_ninja_name`（選填，預設 `null`）：僅當 `poe.ninja` 名稱與 `name` 不同或撞名變體需消歧義時填寫，供 `fetch_prices.py` 對位。
- `pob_node_id`（選填，預設 `null`）：`keystone`／`notable`／`anoint` 的 PoB2 被動樹 node hash，供天賦樹高亮與 XML 對照；為 `null` 時對照顯示 `?`。
- `poe_ninja_url` 屬流派專屬，存流派 JSON，完整已驗證 URL；無驗證 `null`，禁猜參數。
- 敘述以 `[[Name]]` 參照，撞名用 `[[kind:Name]]`。
- 搜尋：entity 英／中名 + 指南標題，`/` 喚起。

### Build 來源檔與天賦樹資料
- **來源檔 `data/sources/<league>-<slug>.{xml|build|pob.txt}`**（選填）：
  - 在流派 JSON 的 `links.source_file` 標註相對於 `data/` 的路徑（如 `"sources/fate-of-the-vaal-spirit-walker-zekoa.xml"`）及 `links.source_format`（`"pob_xml" | "pob_code" | "build_file" | null`）。
  - 若 `source_file` 非 `null`，validator 檢查檔案存在；網站提供**一鍵下載原檔**（直接丟進 PoB2 `Builds/` 資料夾）、**一鍵複製 Import Code**，並於瀏覽器端自動解析作為天賦樹與角色 Diff 的基準（baseline）。
- **精簡被動樹座標 `data/tree.json`**（MIT 上游 PoB2 轉檔，v1.0.5 啟用）：
  - 僅保留 `patch`、節點 `{id: {name, kind, x, y, stats, out}}` 精簡座標與連線，供純前端 `<canvas>` 繪製互動天賦樹（縮放、拖曳、hover 顯示節點效果、與使用者貼入／拖曳的 `.xml` / `.build` / Export Code 紅綠差異比對）。
  - 流派 JSON `tree` 欄位新增 `nodes: [12345, ...]`（可選；若未填且有 `source_file`，前端直接從 `source_file` 的 `<Tree>` 抽出節點）與 `tree_image: null`（選填靜態預覽圖路徑）。

### Schema 顆粒度
- 結構化：裝備槽、詞綴、技能、checklist，stable `id` 格式 `<stage>-<section>-<slug>`。
- 字串陣列：摘要、防坑等極簡敘述。
- 每份 JSON 帶 `schema_version`；改版寫 migration script 批量升級，validator 拒收舊版。
- 一檔多 variant（mapping／bossing）：共用寫一次，variant 只覆寫差異；網站 Tab 切換。
- 預算段 Budget／Mid／Endgame 以**裝備里程碑**定義，附估價 + 日期。
- Checklist：共用件跨 variant 同步（同 stable ID）；跨賽季新檔重置；key `<build_slug>:<item_stable_id>`。

### 數字來源
每數字標來源 `source / ninja / manual_pob / inferred` + config 假設 + 日期；缺值 `null`，顯示 `?`，不當 0、不亂 flag。  
PoB 存 `pobb.in` 連結 + 可選 `source_file` + 摘要（DPS／EHP／max hit／Life·ES）+ config；不自寫計算引擎（瀏覽器解碼對照見 §8）。

### Trade 連結
JSON 存結構化 `trade_query`（`league`、`category`、`rarity`、已驗證 `stats` 含可選 `min`/`max`、`weighted_sum` 含 `min`、價格上限、`generated_date`）；可選已驗證 `trade_url` 覆寫。
- 前端由專用轉譯函式將 `trade_query` 轉為**官方 Trade2 API `?q=` payload**（`query.filters.type_filters`、`query.stats[].type = "weight"`、`query.filters.trade_filters.filters.price` 等），並組裝為 `https://www.pathofexile.com/trade2/search/poe2/<encodeURIComponent(league)>?q=<encodeURIComponent(JSON.stringify(payload))>`（`league` 在 path，不在 `q` 內）。
- 禁編造 `stat_id` 或 `category`；無法驗證只放 `trade_filters` 文字，不渲染連結。Stat weights 寫入 JSON，來源標明（人手估算／來源指南）。

### 版本與生命週期
- 強制標 `league / patch / verified_date / price_snapshot_date`，每件標價附日期。
- `patch !== meta.current_patch`：網站掛 `Stale · <patch>`，不下架；使用者確認後才重驗，更新 `verified_date` + `changelog`。
- `league !== meta.current_league`：首頁 `顯示舊賽季 (N)` toggle 預設關；直連可開，掛 `Archived · <league> <patch>`。
- 同賽季微調原地更新；跨賽季／換核心技能另開新檔。

### 流派 JSON 骨架（schema_version 1）

12 模組與欄位一一對應；開工照此寫 `schema/build.schema.json`，不自行發明結構。可為 `null` 欄位以 schema union type（如 `["string", "null"]`）標註，其餘必填（validator Error）。

```jsonc
{
  "schema_version": 1,
  "slug": "spirit-walker-zekoa",          // 檔名 <league>-<slug>.json
  "title": "Spirit Walker Zekoa",
  "class": "Huntress", "ascendancy": "[[Spirit Walker]]",
  "league": "Fate of the Vaal", "patch": "0.4.0",
  "verified_date": "2026-12-27", "price_snapshot_date": "2026-12-27",
  "evidence": { "grade": "inferred",       // proven|inferred；paper 禁入
                "links": ["https://…"], "note": "天梯角色+來源指南交叉" },
  "decision": {                            // 模組 1
    "scores": { "value": 4, "survival": 4, "feel": 5, "growth": 3 },
    "weights": { "value": 25, "survival": 30, "feel": 30, "growth": 15 },
    "summary": ["一句定位"],
    "rejected": [{ "name": "…", "reason": "一詞" }]
  },
  "links": {                               // 模組 2
    "guide": "https://…",
    "pob": "https://pobb.in/…",
    "poe_ninja_url": null,
    "source_file": null,                   // 相對於 data/，如 "sources/<league>-<slug>.xml" 或 ".build"
    "source_format": null                  // "pob_xml" | "pob_code" | "build_file" | null
  },
  "audit": {                               // 模組 1/9/12 數字
    "config": ["Pinnacle", "no shock"],
    "dps":     { "value": 123456, "source": "manual_pob", "date": "2026-12-27" },
    "ehp":     { "value": null,   "source": null,         "date": null },
    "max_hit": { "phys": 2808, "elemental": null, "chaos": null },
    "life": 2181, "es": 0, "res": { "fire": 75, "cold": 75, "lightning": 75, "chaos": 71 },
    "bottlenecks": ["phys max hit 低"],
    "unverified": ["…"]
  },
  "defense_floor": { "res_min": 75, "chaos_min": 60, "life_min": 2000 },  // 模組 9，gap 覆寫
  "buttons": { "mapping": 2, "boss": 5 },  // 模組 10
  "skills": [{                             // 模組 3
    "id": "mid-skill-main", "gem": "[[Zekoa]]", "role": "main",
    "supports": [{ "gem": "[[…]]", "priority": 1, "alt": "[[…]]" }],
    "spirit": 60
  }],
  "gear": [{                               // 模組 4
    "id": "mid-gear-weapon", "slot": "weapon", "stage": "mid",  // budget|mid|endgame
    "item": "[[Trenchtimbre]]", "mods": ["+3 Attack Skills"],
    "price": { "value": 2, "currency": "divine", "date": "2026-12-27" },
    "trade_query": {
      "league": "Fate of the Vaal",
      "category": "weapon.onehandmace",    // 官方 Trade2 type_filters.category；無則 null
      "rarity": "unique",                  // unique|rare|null
      "stats": [{ "stat_id": "explicit.stat_…", "min": 3, "max": null }],
      "weighted_sum": { "min": 50, "terms": [{ "stat_id": "…", "weight": 10 }] },
      "max_price": { "value": 5, "currency": "divine" },
      "generated_date": "2026-12-27"
    },
    "trade_url": null,                     // 可選已驗證直連覆寫
    "trade_filters": null                  // 無法驗證 stat_id 時填文字，trade_query=null
  }],
  "tree": {                                // 模組 5
    "ascendancy_order": ["[[…]]"],
    "anoint": "[[…]]",
    "keystones": ["[[…]]"],
    "pob_tree_url": null,
    "tree_image": null,                    // 可選靜態天賦樹圖（相對於 data/）
    "nodes": []                            // 可選 PoB2 節點 ID 陣列（留空則由 source_file 抽取）
  },
  "leveling": [{ "id": "budget-level-act1", "range": "1-30", "note": "…" }],  // 模組 6
  "playstyle": { "rotation": ["…"], "avoid_mods": ["reflect"],    // 模組 7
                 "pitfalls": ["…"] },
  "source_audit": { "adopted": [{ "creator": "…", "why": "一詞" }],  // 模組 8
                    "rejected": [{ "creator": "…", "why": "一詞" }] },
  "checklist": [{ "id": "mid-check-res", "label": "抗性 75×3", "stage": "mid" }],
  "variants": {                            // 只覆寫差異，merge 後渲染
    "mapping": { "buttons": { "mapping": 2 }, "skills": [/* 同 id 覆寫，或 {id, _remove: true} */] },
    "bossing": { "buttons": { "boss": 5 } }
  },
  "changelog": [{ "date": "2026-12-27", "note": "初版" }]
}
```

規則：
- `variants` 內物件陣列以 `id` 對位合併：同 `id` 整筆覆寫、新 `id` 追加、`{ "id": "...", "_remove": true }` 自該 variant 移除；checklist 共用件同 `id` 跨 variant 同步勾選。
- 數字物件統一 `{value, source, date}`；純展示數字（life／res）可裸值，但 audit 來源在 `evidence`／`audit.config` 披露。
- `prices.json`（CI 生成）格式：`{fetched_at, league, items: {<entity_id>: {value, currency}}}`；前端僅在 `gear[].item` 解析到 `kind` 為 `unique`／`currency`／`soul_core`／`rune`／`lineage_gem` 等可定價 entity 時，才以 `entity.id` 對位覆蓋內建估價並標 `ninja · <日期>`，Rare 裝維持流派內建估價。

## 7. 價格更新（零 Git 噪音）

- `deploy.yml` 同時支援 `push` 與每日 `schedule` 觸發，於組裝 `_dist/` 時呼叫 `scripts/fetch_prices.py` 直接抓取 `poe.ninja` **PoE 2 economy API**（守官方指引：描述性 User-Agent、尊重 cache、低量），讀取 `data/entities.json` 以 `kind` + `name`（有設定 `poe_ninja_name` 則優先）精確匹配，寫入 `_dist/data/prices.json`。
- 不寫回 git repo（避免每日噪音 commit、merge conflict，以及 `GITHUB_TOKEN` push 不觸發部署的問題）；若當次抓取失敗或端點異動，`prices.json` 寫入 `{fetched_at: null, league: meta.current_league, items: {}}`，前端降級用流派內建估價並標示日期（Actions cache 不保證存在，不作 fallback 依據）。
- Rare 裝價不在 economy API，維持流派 JSON 內人手估算 + `price_snapshot_date`；超 14 日 validator warning、網站掛過期標示。

## 8. 網站功能

### v1（分兩階段交付，見 §14；採 Variant B `Rail + Focus Panes` 佈局）
1. **Audit 卡**：dewatered 數字 + config + bottlenecks，來源標示。
2. **Gap checklist**：通用規則（元素抗 <75、chaos 抗低、Spirit 超額、屬性不足、sustain 負）+ 每 build 防禦底線覆寫；缺數字 `?`。
3. **Entity 搜尋 + 連結**：英／中名，跳轉至使用該 entity 的指南。
4. **Stat weights → Trade query**：由轉譯函式一鍵開官方 Trade2 weighted sum 搜尋。
5. **來源檔（`.xml` / `.build` / Export Code）與瀏覽器端解碼對照**：
   - 指南端：若流派附有 `links.source_file`，提供一鍵下載 `.xml` / `.build` 原檔與複製 PoB2 Import Code。
   - 使用者端：支援**貼入 PoB2 Export Code** 或 **拖曳／選擇本機 `.xml` / `.build` 檔**（純瀏覽器端 `FileReader` + 原生 `DecompressionStream('deflate')`），零外部依賴：
     - 對照裝備（`<Items>`）、技能串法（`<Skills>`）、config 灌水開關（`<Config>`）逐槽 `✓ ✗ ?`；
     - 直接讀取 XML 內預計算的 `<PlayerStat>`（Life、ES、抗性、Max Hit、Spirit 等）餵入 Gap Checklist，不自寫計算引擎；
     - XML 欄位對映與 `deflate` vs `deflate-raw` 以第一份真資料（Spirit Walker Zekoa）實測鎖定並附測試 fixture。
6. **站內互動天賦樹（v1.0 連結／圖預覽；v1.0.5 純 `<canvas>` 互動樹）**：
   - 讀取 `data/tree.json`（MIT PoB2 精簡座標）與流派 `tree.nodes`（或由 `links.source_file` 自動抽出的 `<Tree>` 節點），支援縮放、拖曳、hover 節點詳情；
   - 當使用者載入自己的 PoB2 Code／`.xml`／`.build` 檔時，於天賦樹直接標示紅綠差異（綠=已點、紅=漏點、黃=多點）。
7. 首頁最近用過優先（`localStorage`）；快捷鍵 `/` 搜尋、`1/2/3` 預算段、`m/b` variant、`Esc` 首頁。
8. 一鍵複製 entity 名／PoB 連結／市集條件；**進度 + 偏好** JSON 匯出／匯入（**排除 `pairing_token`**，避免匯出檔外洩本機憑證）。
9. 不做：列印／匯出文件、PWA、全鍵盤操作、英文介面。

### v1.1 押後
Stash regex 生成器、物品文字解析、ablation／what-if toggle（預算數據）。

### 指南頁 12 模組（Variant B 4 大專注分頁組織）
- **① 戰情與檢核**：Audit 數字卡（模組 1/11）、Gap Checklist & 防禦底線（模組 9）、實戰 Checklist、禁打詞綴快查（模組 7）。
- **② 技能與配裝**：技能串法與 Spirit（模組 3）、裝備里程碑與 Trade2 連結（模組 4）。
- **③ 天賦與操作**：互動天賦樹 / `pob_tree_url`、Ascendancy 順序、Anoint（模組 5）、練等路線（模組 6）、操作循環與防坑（模組 7/10）。
- **④ 審計與來源**：外部連結與 `.xml` / `.build` 來源檔下載（模組 2）、決策評分與候選淘汰簡表（模組 1）、來源審計（模組 8）、證據分級與未驗證項（模組 12）。

## 9. Validator

`scripts/validate_builds.py`（Python stdlib 零依賴），直接讀 schema 核心子集（`required / type（含 union array）/ enum / pattern / properties / items / additionalProperties`）避免雙重真相；**遇到未實作的 JSON Schema 關鍵字（如 `$ref`、`anyOf`、`oneOf`、`if/then`）必須立即 raise Error**，防止規則被靜默忽略。

| 層級 | 行為 | 檢查項目 |
| :--- | :--- | :--- |
| **Error** | **阻擋部署** | schema 不符、schema 含未支援關鍵字、`data/meta.json` 缺漏或非法、`paper` 入 Stage 2、缺實戰證據、stable ID 重複／缺漏、懸空／歧義 `[[Entity]]`、`poe2db_slug` 格式非法、entity `icon` 非 `null` 但檔案缺失、`links.source_file` 或 `tree.tree_image` 非 `null` 但檔案缺失、`trade_query` 缺合法 `stat_id`、`schema_version` 舊版 |
| **Warning** | **放行出清單** | 未連結 entity（`poe2db_slug: null`）、entity 缺圖（`icon: null`）、價格超 14 日、`poe_ninja_url: null`、`links.source_file: null`、數字缺來源 |

## 10. Companion（後期，v1 只預留契約）

- 網站先行；v1 定死 bridge API：`GET /health`（協議版本、PoB2 版本）、`POST /calc`、`POST /eval-item`、`GET /fetch-pobb?id=<id>`（代抓 `pobb.in` 避開瀏覽器 CORS；只收 ID、companion 自行組 URL，白名單鎖死 `pobb.in`，須帶 pairing token，防 SSRF）。偵測不到 companion 維持靜態版。
- 功能：headless PoB2 真計算、what-if 換裝、貼物品評分、數字即時重算。Clean-room bridge 包 upstream PoB2（MIT）。
- PoB2 來源：先偵測現有安裝，無才用 bundled；版本太舊提示更新，不亂計。
- **安全與瀏覽器相容**：
  - 只綁 `http://localhost:<port>`（前端一律連 `localhost` 而非 `127.0.0.1`，減少跨瀏覽器 Mixed Content 問題）。
  - 必回 CORS + **Private Network Access（PNA）** 標頭：`Access-Control-Allow-Origin: https://<user>.github.io`、`Access-Control-Allow-Private-Network: true`、`Access-Control-Allow-Headers: Authorization, Content-Type`。
  - 首次 pairing token（companion 顯示一次性碼，網站存 `localStorage`，不隨進度 JSON 匯出）。
- Port 固定（避開 Wolf MFD）+ 可改。協議版本握手，不合即降級靜態並提示更新。
- 更新：GitHub Releases 檢查，閒置自動裝，遊戲運行中不動。
- 呈現：數字標 `live · PoB <版本>`／`snapshot · <日期>`，即時優先，自動降級，不混標。

## 11. Repo 結構

```text
poe2-build-guides/               # public, MIT
├── AGENTS.md                    # 單一真相（含 Muse 協作段）
├── GEMINI.md                    # pointer → AGENTS.md
├── LICENSE                      # MIT；GGG 資產不涵蓋
├── design-system/MASTER.md      # UI 設計單一真相（定案 Variant B）
├── docs/
│   └── foundation_plan_v2_6.md
├── schema/{build,entities,meta}.schema.json
├── scripts/
│   ├── validate_builds.py       # stdlib；驗證 schema + 業務規則
│   ├── build_dist.py            # stdlib；CI 與本機共用組裝 _dist/（含生成 index.json）
│   └── fetch_prices.py          # stdlib；CI 組裝 _dist/ 時抓 poe.ninja PoE 2 economy 價
├── data/
│   ├── meta.json                # current_league / current_patch 單一真相
│   ├── entities.json
│   ├── tree.json                # (v1.0.5) MIT PoB2 精簡被動樹座標
│   ├── icons/                   # 策展 entity 細圖
│   ├── sources/                 # 流派來源檔（.xml / .build / .pob.txt）
│   └── builds/<league>-<slug>.json
├── site/{index.html,build.html,styles.css,app.js,tree-canvas.js,pob-parser.js}
├── companion/                   # 後期
└── .github/workflows/           # 使用者親手建立（GitHub App 無權限）
    └── deploy.yml               # push + daily schedule → validate → fetch prices → build_dist → Pages
```

手動界線：建 public repo、加 workflow 檔，須使用者親手完成。

## 12. ADR

- **ADR-01** Zero-Build 純靜態，個人工具不做 SEO。
- **ADR-02** Schema 單一真相，validator 直讀 schema 子集並對未支援關鍵字 fail-fast。
- **ADR-03** 兩階段閘門 + 嚴格 Hard Gate，`paper` 禁入 Stage 2。
- **ADR-04** 結構化 Trade Query + 前端轉譯官方 `?q=` payload，禁編造。
- **ADR-05** Public repo + 共用 `build_dist.py` 組裝 `_dist/`（本機與 CI 同結構，含 `meta.json`、`icons/`、`sources/`、每日 `prices.json`），生成檔不 commit。
- **ADR-06** 極簡字 + Variant B（Rail + Focus Panes）+ icon 認圖（缺圖降級佔位符）。
- **ADR-07** 共用 Entity 字典，人手策展，`[[kind:Name]]` 消歧義。
- **ADR-08** Clean-room：學概念不抄 code／data；`poe.ninja` 只用 economy API；被動樹座標採 MIT PoB2 上游並保留 notice。
- **ADR-09** 數字標來源，缺值 `null`。
- **ADR-10** 網站先、companion 後，bridge 契約與 PNA／CORS 標頭於 v1 定死。
- **ADR-11** 數據直推 `main`、code 走 branch review。
- **ADR-12** 來源 `.xml` / `.build` 隨流派歸檔於 `data/sources/`，支援純前端下載、拖曳解析與 `<canvas>` 天賦樹差異對照。

## 13. Glossary

- **Bait Build**：PoB 膨脹／過時拼湊、無實戰驗證的雲流派。
- **Hard Gate**：評分前否決條件（§5）。
- **Stage 1 / 2**：候選比選閘門／勝出精煉寫入。
- **Stale**：patch 不符 `data/meta.json` 的 `current_patch`，未重驗。
- **Archived**：league 不符 `data/meta.json` 的 `current_league`，預設隱藏，直連掛警示條。
- **Entity**：共用表可連結物件（§6）。
- **Source File**：流派原始 PoB2 `.xml` / `.build` / Export Code 檔案（`data/sources/`）。
- **Companion**：本機 headless PoB2 橋接程式（§10）。

## 14. 第一步與分階段驗收

第一垂直切片用 **Spirit Walker Zekoa 真資料**（已有指南），不做假資料 prototype，拆兩步交付以快速驗證閉環：

### v1.0（閉環上線）
- [ ] `validate_builds.py` 0 Error，Warning 清單明確（含 `icon` / `source_file` 非 `null` 缺檔 Error、`null` Warning）
- [ ] `build_dist.py` + `python -m http.server -d _dist` 本機預覽路徑與 Pages 一致，無 404
- [ ] Variant B（Rail + Focus Panes）四分頁與頂部迷你數值條完整渲染
- [ ] Entity 連結與 icon／佔位符正確渲染，`poe2db_slug` 點開有效
- [ ] 12 模組頁面完整呈現，Trade2 `?q=` 連結實測開頁無報錯且條件正確；來源 `.xml` / `.build` 可下載與複製
- [ ] 窄屏／闊屏／768×1336 無 overflow；字體三檔 `13/14/16px` 可用
- [ ] Checklist reload 保留、跨 variant 同步（含 `_remove` 語意）；進度／偏好匯出匯入還原（不含 token）
- [ ] `deploy.yml` 驗證 → `build_dist.py` → 部署 Pages 成功可開

### v1.0.5（實戰工具補完：互動天賦樹 + PoB2 檔案／Code 對照 + 價格）
- [ ] 貼入 PoB2 Export Code 或拖曳本機 `.xml` / `.build` 檔，原生 `DecompressionStream` 解碼對照 `<Items>/<Skills>/<Config>` 正確，`<PlayerStat>` 成功驅動 Gap Checklist，config 灌水開關標示清晰
- [ ] 內建 `<canvas>` 互動天賦樹（`data/tree.json`）可縮放／拖曳／hover 節點，並於載入角色後顯示已點／漏點／多點差異
- [ ] Gap checklist 規則與防禦底線覆寫正確，缺數字顯示 `?`
- [ ] `/` 快捷鍵全站搜尋（英／中 entity 名 + 指南標題）與反向連結可用
- [ ] `deploy.yml` 每日 `schedule` 成功從 `poe.ninja` PoE 2 economy API 寫入 `_dist/data/prices.json` 並對位呈現（失敗時安全降級）
- [ ] Companion 偵測不到時靜態版完整可用

未定（實作時隨手定）：repo／網站名、companion port 號、第二篇指南。
