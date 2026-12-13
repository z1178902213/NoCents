# 简账 API contract

Base path `/api`. JSON money values are decimal strings. Dates are ISO local dates or datetimes. All business routes are scoped by book. Response shape is direct object/array, no generic envelope. Errors use HTTP status and `{detail: "中文提示"}`. Optional access key uses `X-Access-Key` when server `ACCESS_KEY` is set; development defaults no key. CORS allow native Capacitor origins and local development. IDs are string UUIDs.

## Data shapes (TypeScript notation)

```ts
type Category = {id:string; name:string; icon?:string; color?:string; parent_id?:string|null};
type BookIcon = 'book'|'home'|'wallet'|'travel'|'coffee'|'heart'|'shopping'|'briefcase'|'leaf'|'star';
type Book = {id:string; name:string; currency:string; categories:Category[]; tags:string[]; budget:string; description:string; icon:BookIcon; cover_image:string|null};
type Account = {id:string; book_id:string; name:string; type:'cash'|'bank'|'wallet'|'credit'|'asset'|'receivable'; currency:string; opening_balance:string; credit_limit:string; balance:string; available_credit:string};
type Item = {title:string; amount:string; category_id?:string; tags?:string[]};
type RecordInput = {id?:string; type:'expense'|'income'|'transfer'|'refund'; title:string; amount:string; meal_kcal?:number|null; currency:string; date:string; account_id?:string|null; to_account_id?:string|null; to_amount?:string|null; category_id?:string|null; tags:string[]; items?:Item[]; images:string[]; merchant?:string; note?:string; refund_of?:string|null; source_id?:string|null};
type Record = RecordInput & {id:string; book_id:string; advance_party?:string; advance_id?:string; advance_original_items?:Item[]};
type Candidate = RecordInput & {id:string; source_id:string; uncertain:string[]; duplicate_id?:string|null};
type Task = {id:string; book_id:string; status:'queued'|'processing'|'done'|'failed'; images:string[]; note:string; result:Candidate[]; error:string|null; created_at:string};
type Settings = {ai_base_url:string; ai_api_key:string; ai_key_set:boolean; ai_model:string; ai_provider:'direct'|'magpie'; magpie_url:string; magpie_admin_key:string; magpie_admin_key_set:boolean; magpie_workbuddy_agent:string};
```

`account_id` may be null for unassigned expenses/income/refunds, displayed as 未指定; don't guess a payment account. A transfer requires two different accounts in same book; cross-currency transfer requires `to_amount`. Income/expense/refund amount positive; refunds reduce expenses in refund date period and increase specified account. `opening_balance` negative for existing credit debt; credit available = limit - max(-balance,0). A fee is an additional linked expense, not a hidden amount. Commodity splits are optional: if supplied amounts must sum to parent amount; category stats use split classification, else parent. Tags may overlap; totals count transaction only once. `refund_of` can be absent for legacy/manual refunds; when present validate same book, original expense and cumulative refundable total. All JSON amounts parsed with Decimal server-side.

Images are relative server URLs `/api/files/{book_id}/{filename}`, full original files; clients prefix server base and use access key if configured. Demo assets are local and never uploaded unless explicitly selected. New empty books have default categories/tags but no fake financial records. No production data is seeded automatically.

## Health, books, accounts

- GET `/health` -> `{status:'ok', version:string}`
- GET `/books` -> `Book[]`
- POST `/books` `{name,currency?:string,description?:string,icon?:BookIcon,cover_image?:string|null,create_cash_account?:boolean}` -> Book. Defaults to CNY, an empty description, the `book` icon and no cover. Creates default taxonomy, optionally one 现金 account with zero opening balance.
- PATCH `/books/{id}` partial name/categories/tags/budget/description/icon/cover_image -> Book. `description` is limited to 240 characters; `cover_image` is a compact `data:image/jpeg;base64,...` thumbnail (maximum 120000 decoded bytes), or `null` to clear it. Appearance fields are additive and included in database backups; existing records and currencies are unchanged.
- DELETE `/books/{id}` -> `{ok:true}`
- GET `/books/{id}/accounts` -> Account[] (computed balances)
- POST `/books/{id}/accounts` account fields -> Account
- PATCH `/books/{id}/accounts/{account_id}` partial account fields -> Account
- DELETE same -> `{ok:true}` (400 if used by records, show reason)

Account accepts and returns an optional `icon` preset ID (up to 64 ASCII letters, numbers, underscores or hyphens). An empty string enables automatic matching. A server that omits the field can still save other account edits.

## Advances and repayments

- POST `/books/{id}/advances` accepts `{id,account_id,title,party,amount,date,note?,images?,personal_amount?,category_id?,record_id?}` and returns the advance transfer. The positive total payment minus the optional personal share goes into the system's same-currency receivable account. The share must be nonnegative and less than the total. A nonzero share creates a separate ordinary expense. Only that expense affects budgets and spending reports.
- When `record_id` is present the server converts the specified expense in place. Its amount, currency and assigned payment account must agree with the submitted payment. Unassigned payments may be assigned at conversion. An expense linked to a refund cannot be converted. The transfer keeps its original ID, date, receipt images, source ID, tags, merchant and note. Original line items, if any, appear as read-only `advance_original_items` for the full purchase. No calories are assigned to either part. If no new category is supplied, the personal share inherits the original category.
- POST `/books/{id}/advances/{advance_id}/repayments` accepts `{id,account_id,amount,date,note?,images?}` and returns a transfer out of the receivable account. The destination must belong to the same book and currency. Repayments cannot precede the advance date or exceed the amount still outstanding. Partial repayments are supported.
- Supply a stable client-generated `id` for each operation. A retry with the same payload returns the original transfer. Reusing the ID for a different payload returns 409. All writes for a request happen in a single transaction.
- The record list identifies the original transfer by `advance_party` and each repayment by its `advance_id` pointing to the transfer's record ID. The account list includes one read-only `receivable` account named 垫付待收 per used currency. Exclude it from user-selectable accounts. Ordinary record writes may not use this account or edit these transfers. Deleting a repayment via the ordinary record DELETE route restores the outstanding amount. Delete all repayments before deleting the advance. The separate personal expense remains independent.
- Full database backups preserve the linkages. Spreadsheet exports represent each movement as a transfer and the personal share as an expense. Use database backup and restore to retain the special record relationships.

## Gold holdings

- GET `/books/{id}/gold` returns a list of holdings with `id,book_id,name,icon,grams,price,source_day,fetched_at,stale,balance,today_profit,history`. History is newest first with `date,grams,price,balance,profit,stale`.
- POST `/books/{id}/gold` and PUT `/books/{id}/gold/{account_id}` accept `{name,icon?,grams}` and return `{id}`. Grams are a nonnegative decimal string with up to eight integer and four fractional digits. Set grams to zero to keep history.
- DELETE `/books/{id}/gold/{account_id}` removes the holding and its daily snapshots. Full database backups include both.

Prices are CNY/g from the Shanghai Gold Exchange Au99.99 delayed table, falling back to the latest valid daily close within 15 days when the table is unavailable or shows zero. Cached prices remain available for valuation while a new holding awaits its P/L baseline. The ISO timestamp records collection time in UTC+08:00. The source page date is distinct from the collection time. A quote from a prior date or collected more than 20 minutes ago is marked stale. Missing valuations or unavailable P/L are null. At Beijing midnight the last available pre-midnight valuation is recorded per account and date. Each quote delta is multiplied by the grams then held, with rounding to cents at display and settlement. A first price establishes a baseline. On restart, missing days have null P/L, and a multi-day gap is not assigned to today's result. Gold has no cash account ID, transfer, expense, income, budget or journal effects. Clients add only its CNY market value to total assets.

## Records and reports

- GET `/books/{id}/records?start=YYYY-MM-DD&end=YYYY-MM-DD&query=...&type=...&account_id=...&category_id=...&tag=...` -> Record[], newest first; all params optional; end inclusive.
- POST `/books/{id}/records` RecordInput -> Record
- 可选字段 `meal_kcal` 表示一笔餐食支出的估算热量，单位为千卡。传入 1 至 10000 的 JSON 整数或 `null`。非支出记录、历史未填写的记录均返回 `null`。编辑省略此字段保留原值，显式传 `null` 或改成非支出类型则清空。该值不参与收支、预算或账户余额计算。
- POST `/books/{id}/records/batch` `{records:RecordInput[]}` -> Record[]; atomic; `source_id` unique within book, retries return prior record. Manual client supplies stable `id`.
- PATCH `/books/{id}/records/{record_id}` partial -> Record
- DELETE same -> `{ok:true}`
- GET `/books/{id}/summary?start=...&end=...` ->
```json
{"income":"12800.00","expense":"4680.50","balance":"8119.50","budget":"6000.00","budget_remaining":"1319.50","currency":"CNY","count":20,"categories":[{"id":"food","name":"餐饮","amount":"1480.50","count":5}],"tags":[{"name":"日常","amount":"500.00","count":1}],"trend":[{"date":"2026-11-01","income":"0.00","expense":"50.00"}],"other_currencies":[{"currency":"USDT","income":"0","expense":"5"}]}
```
`balance` here means period income minus net expense, not total account assets. Report base currency excludes unconverted currencies, lists them separately. Refunds can make net expense negative. Category sums match expense; don't silently drop unclassified records (其他). Reports exclude transfer. Budget sums based on book config; months selected by UI.

## Optional companion chat

POST `/ai/companion` uses the same access policy and configured AI provider as image recognition. It accepts text only. The client decides whether to send a compact summary and recent conversation. This route has no ledger access, image attachments, transaction tools or persistent conversation state. The selected provider receives the supplied text and may apply its own retention rules.

```json
{"message":"今天想聊聊预算","instructions":"用短句","tone":"gentle","role":"female","nickname":"","context":"","history":[{"role":"user","content":"在吗"},{"role":"assistant","content":"我在"}]}
```

Only `message` is required (1–1000 characters). The optional fields are `instructions` (1500), `nickname` (40), `context` (2000), `tone` (`gentle` by default, `strict`, `tease` or `warm`), `role` (`female` by default or `male`) and `history` (at most eight messages in chronological order, each with role `user` or `assistant` and 1–1000 characters of content). Unknown fields are rejected.

Tapping the companion, opening the conversation, and using local shortcuts never call this endpoint. The six client personalities use the existing wire values and express additional style preferences through `instructions` for opt-in chat. User-written instructions take priority if the combined text would exceed the limit.

Success returns `{"reply":"我们先看看这个月还剩多少预算吧。"}` with at most 1000 characters. Invalid requests return 422. Unconfigured AI returns 503, upstream failure 502, and a 20-second timeout 504. Clients may fall back to local responses.

## Upload and AI

- POST `/books/{id}/uploads` multipart `files` repeated -> `{images:string[]}`
- POST `/books/{id}/recognize` multipart `files` repeated (optional if images supplied), `note` string, `images` JSON array string for existing same-book uploads -> Task. Persist files and task then process in background. Selected images automatically start recognition.
- GET `/books/{id}/tasks` -> Task[] newest first, UI filters unsubmitted candidates using source IDs in records.
- GET `/books/{id}/tasks/{task_id}` -> Task
- POST `/books/{id}/tasks/{task_id}/retry` -> Task
- GET `/files/{book_id}/{filename}` -> image binary
- GET `/settings` -> Settings, ai_api_key always empty, ai_key_set indicates configured
- PUT `/settings` partial Settings -> Settings; omitted/empty ai_api_key preserves existing key; explicit clear_key:true clears
- GET `/ai/models` -> `{models:string[]}` from configured endpoint
- POST `/ai/test` `{vision?:boolean}` -> `{ok:boolean,message:string,models?:string[]}`; vision=false probes model list, vision=true uses a synthetic test image, not user's files

The upload response lists immutable image URLs in multipart order. A recognition task keeps any reused images first, then the new files. Each image sent to the model has a one-based label. The model returns `image_indices` for each payment. Only indices into this task, or exact task URLs from a legacy provider, can populate `Candidate.images`. A single source can support multiple payments and a payment can have several sources.

With multiple images, a payment with no valid reference starts with an empty selection and `images` in `uncertain`. In a multi-payment result the same rule applies independently to each payment assigned the entire batch. The review screen lets the user choose sources or explicitly omit them. The original task keeps all its images. Posting and editing never rewrite earlier records automatically.

AI uses OpenAI-compatible `/chat/completions` with selected model, base64 image parts and current book taxonomy/accounts. ai_provider=magpie uses configured magpie_url (normalize /v1). Standard JSON output, robust parse fenced JSON, validates account/category IDs and preserves uncertainty; missing amounts remain empty candidates, not fabricated. Server source_id format task-id:item-index independent of model-provided IDs. No model configured -> failed Task with actionable message, never invented "successful" AI result. Keep task input/result in SQLite. Processing interrupted by restart may retry; posting is a separate explicit operation.

## Excel / export / backup

- POST `/books/{id}/imports/preview` multipart `file` and optional `sheet` -> `{session_id:string,sheets:string[],sheet:string,rows:RecordInput[],warnings:string[],errors:{row:number,error:string}[]}`. Stores upload in book directory. Recognize original headers automatically. Skip summary/formula rows; surface missing mappings/errors. Mixed column names supported from provided workbook. Do not import member/weight. Avoid auto-combining overlapping sheets.
- POST `/books/{id}/imports/commit` `{session_id:string,rows?:RecordInput[]}` -> `{imported:number,skipped:number,warnings:string[]}`. Stable source IDs file+sheet+row protect repeat.
- GET `/books/{id}/export?format=xlsx|csv` -> download
- Excel 和 CSV 导出包含「餐食热量（千卡）」列。Excel 导入识别同名列及 `meal_kcal`，没有该列时留空，热量无效时保留账目并在预览中提示。旧数据库及旧备份恢复时自动补列。
- GET `/backup` -> consistent SQLite+images zip, no secrets in backup; can include all books as independent data, no financial aggregate
- POST `/backup/restore` multipart `file` -> `{ok:true}`. Validate expected archive structure, restore SQLite+images. UI asks explicit confirmation.

## 餐食识别

原有识别请求同时返回候选项的 `meal_kcal`。模型只在单笔餐饮的菜品和个人分量明确时估算，不按支付金额推算。仅有商户名或支付金额、图片看不清、多人份量不明、混合消费及非餐饮均要求返回 `null`。无法确定关联凭证、值异常或模型标注热量不确定时，服务端将该值留空。估算值可在确认账目时修改或清空。

## Magpie management (integration module owned separately)

Don't guess Magpie's upstream management APIs. Backend exposes the following facade based on locally verified capabilities; unsupported actions return clear detail, never fake success:
- GET `/magpie/status` -> `{connected:boolean,version?:string,management:boolean,message:string,manager_url:string}`
- GET `/magpie/providers` -> `{providers: {id:string,name:string,type:string,status:string}[]}`
- GET `/magpie/routes` -> `{routes: {id:string,name:string,model:string,provider_id:string}[]}`
- PUT `/magpie/routes` `{routes:...}` -> same shape
- POST `/magpie/workbuddy/start` -> `{supported:boolean,url?:string,message:string}`
Additional concrete fields may be added after research; frontend must clearly reflect actual capabilities. Configuring ordinary Magpie model and URL is always supported through Settings even if management API is absent.

Frontend persistent settings: server URL (empty = same origin web; native defaults user-configurable), optional access key, theme, selected book, demo mode. No secret bundled. Demo data must display 示例账本 and never mix with server records.

## 识别候选与删账

- 批量确认时可以为合并后的主记录传入 `merged_source_ids`。只移除同一识别任务中被合并的其他候选，主记录仍用 `source_id` 去重。
- 成功删除已记账的记录时，在同一事务中移除识别任务中与该记录来源匹配的候选。其余候选的 ID 和凭证关联不变。删除失败时账目和候选均保持原状。客户端用服务端最新候选集合过滤本地草稿。

## 个人成就与餐饮统计

- 以当前账本截至本地今天的收支日期计算记账天数、经验与徽章。转账、垫付、回款和退款不增加记账经验。垫付收齐仅用于专属徽章。昵称仅保存在当前设备。
- 第 n 级的累计经验门槛为 `n × (n + 9)`，范围 0 至 100。连续记账第 1、2–6、7–29、30 天起每天分别增加 10、12、15、18 点。同日多笔只计一次。补账、修改和删除会重算进度及首次达成日期。
- 周年按首笔收支的日历日期计算，闰年 2 月 29 日到平年按 2 月 28 日。日入斗金仅汇总同一自然日的人民币收入。
- 餐饮占比使用所选时段内账本本币的餐饮支出与总支出，退款单列。混合小票优先使用餐饮明细。每元估算千卡仅使用有热量值的餐食及其对应餐费，缺失值不按零计算。非人民币不套用人民币称号区间。

## 随账单记录往来

- 创建单笔用 `POST /api/books/{book_id}/fund-records`，批量用 `POST /api/books/{book_id}/fund-records/batch`。请求结构与普通创建接口相同，允许混合普通记录。新版服务在原接口也识别这些字段。客户端使用专用路径防止旧服务忽略字段产生错误收支。
- `fund_flow` 可选。支出的 `advance` 把付款账户的资金转入系统垫付账户。收入的 `borrow` 从系统借款账户转入到账账户。支出的 `borrow_spend` 直接从系统借款账户扣款并计一次消费，传空的 `account_id`。只在本人确实用借款直接付款时使用最后一种。
- `advance_party` 保存可选对方，空字符串表示匿名往来。旧数据沿用原值。空白标题自动补全。单个账本每个币种各有一个受保护的 `receivable` 和 `payable`，首次使用才创建。借款负余额按符号并入资产，两种账户均不能作为普通记账账户使用。
- 归还和收回均用 `POST /api/books/{book_id}/advances/{advance_id}/repayments`。服务按原记录确定方向，借款还款带有 `fund_flow=repay`。允许分次和跨同币种账户结清，禁止超额。结清不重复计收支。垫付、借入、还款和收款的类型为 `transfer`，借款消费为 `expense`。
