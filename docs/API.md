# 简账 API contract

Base path `/api`. JSON money values are decimal strings. Dates are ISO local dates or datetimes. All business routes are scoped by book. Response shape is direct object/array, no generic envelope. Errors use HTTP status and `{detail: "中文提示"}`. Optional access key uses `X-Access-Key` when server `ACCESS_KEY` is set; development defaults no key. CORS allow native Capacitor origins and local development. IDs are string UUIDs.

## Data shapes (TypeScript notation)

```ts
type Category = {id:string; name:string; icon?:string; color?:string; parent_id?:string|null};
type BookIcon = 'book'|'home'|'wallet'|'travel'|'coffee'|'heart'|'shopping'|'briefcase'|'leaf'|'star';
type Book = {id:string; name:string; currency:string; categories:Category[]; tags:string[]; budget:string; description:string; icon:BookIcon; cover_image:string|null};
type Account = {id:string; book_id:string; name:string; type:'cash'|'bank'|'wallet'|'credit'|'asset'; currency:string; opening_balance:string; credit_limit:string; balance:string; available_credit:string};
type Item = {title:string; amount:string; category_id?:string; tags?:string[]};
type RecordInput = {id?:string; type:'expense'|'income'|'transfer'|'refund'; title:string; amount:string; currency:string; date:string; account_id?:string|null; to_account_id?:string|null; to_amount?:string|null; category_id?:string|null; tags:string[]; items?:Item[]; images:string[]; merchant?:string; note?:string; refund_of?:string|null; source_id?:string|null};
type Record = RecordInput & {id:string; book_id:string};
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

## Records and reports

- GET `/books/{id}/records?start=YYYY-MM-DD&end=YYYY-MM-DD&query=...&type=...&account_id=...&category_id=...&tag=...` -> Record[], newest first; all params optional; end inclusive.
- POST `/books/{id}/records` RecordInput -> Record
- POST `/books/{id}/records/batch` `{records:RecordInput[]}` -> Record[]; atomic; `source_id` unique within book, retries return prior record. Manual client supplies stable `id`.
- PATCH `/books/{id}/records/{record_id}` partial -> Record
- DELETE same -> `{ok:true}`
- GET `/books/{id}/summary?start=...&end=...` ->
```json
{"income":"12800.00","expense":"4680.50","balance":"8119.50","budget":"6000.00","budget_remaining":"1319.50","currency":"CNY","count":20,"categories":[{"id":"food","name":"餐饮","amount":"1480.50","count":5}],"tags":[{"name":"日常","amount":"500.00","count":1}],"trend":[{"date":"2026-11-01","income":"0.00","expense":"50.00"}],"other_currencies":[{"currency":"USDT","income":"0","expense":"5"}]}
```
`balance` here means period income minus net expense, not total account assets. Report base currency excludes unconverted currencies, lists them separately. Refunds can make net expense negative. Category sums match expense; don't silently drop unclassified records (其他). Reports exclude transfer. Budget sums based on book config; months selected by UI.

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

AI uses OpenAI-compatible `/chat/completions` with selected model, base64 image parts and current book taxonomy/accounts. ai_provider=magpie uses configured magpie_url (normalize /v1). Standard JSON output, robust parse fenced JSON, validates account/category IDs and preserves uncertainty; missing amounts remain empty candidates, not fabricated. Server source_id format task-id:item-index independent of model-provided IDs. No model configured -> failed Task with actionable message, never invented "successful" AI result. Keep task input/result in SQLite. Processing interrupted by restart may retry; posting is a separate explicit operation.

## Excel / export / backup

- POST `/books/{id}/imports/preview` multipart `file` and optional `sheet` -> `{session_id:string,sheets:string[],sheet:string,rows:RecordInput[],warnings:string[],errors:{row:number,error:string}[]}`. Stores upload in book directory. Recognize original headers automatically. Skip summary/formula rows; surface missing mappings/errors. Mixed column names supported from provided workbook. Do not import member/weight. Avoid auto-combining overlapping sheets.
- POST `/books/{id}/imports/commit` `{session_id:string,rows?:RecordInput[]}` -> `{imported:number,skipped:number,warnings:string[]}`. Stable source IDs file+sheet+row protect repeat.
- GET `/books/{id}/export?format=xlsx|csv` -> download
- GET `/backup` -> consistent SQLite+images zip, no secrets in backup; can include all books as independent data, no financial aggregate
- POST `/backup/restore` multipart `file` -> `{ok:true}`. Validate expected archive structure, restore SQLite+images. UI asks explicit confirmation.

## Magpie management (integration module owned separately)

Don't guess Magpie's upstream management APIs. Backend exposes the following facade based on locally verified capabilities; unsupported actions return clear detail, never fake success:
- GET `/magpie/status` -> `{connected:boolean,version?:string,management:boolean,message:string,manager_url:string}`
- GET `/magpie/providers` -> `{providers: {id:string,name:string,type:string,status:string}[]}`
- GET `/magpie/routes` -> `{routes: {id:string,name:string,model:string,provider_id:string}[]}`
- PUT `/magpie/routes` `{routes:...}` -> same shape
- POST `/magpie/workbuddy/start` -> `{supported:boolean,url?:string,message:string}`
Additional concrete fields may be added after research; frontend must clearly reflect actual capabilities. Configuring ordinary Magpie model and URL is always supported through Settings even if management API is absent.

Frontend persistent settings: server URL (empty = same origin web; native defaults user-configurable), optional access key, theme, selected book, demo mode. No secret bundled. Demo data must display 示例账本 and never mix with server records.
