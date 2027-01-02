# 简账 API contract

Base path `/api`. JSON money values are decimal strings. Dates are ISO local dates or datetimes. All business routes are scoped by book. Response shape is direct object/array, no generic envelope. Errors use HTTP status and `{detail: "中文提示"}`. Optional access key uses `X-Access-Key` when server `ACCESS_KEY` is set; development defaults no key. CORS allow native Capacitor origins and local development. IDs are string UUIDs.

## Data shapes (TypeScript notation)

```ts
type Category = {id:string; name:string; icon?:string; color?:string; parent_id?:string|null};
type BookIcon = 'book'|'home'|'wallet'|'travel'|'coffee'|'heart'|'shopping'|'briefcase'|'leaf'|'star';
type Book = {id:string; name:string; currency:string; categories:Category[]; tags:string[]; budget:string; description:string; icon:BookIcon; cover_image:string|null};
type Account = {id:string; book_id:string; name:string; type:'cash'|'bank'|'wallet'|'credit'|'asset'|'receivable'|'payable'; currency:string; opening_balance:string; credit_limit:string; balance:string; available_credit:string; anchor_date?:string|null; anchor_balance?:string|null};
type Item = {title:string; amount:string; category_id?:string; tags?:string[]};
type RecordInput = {id?:string; type:'expense'|'income'|'transfer'|'refund'; title:string; amount:string; currency:string; date:string; transaction_time?:string|null; account_id?:string|null; to_account_id?:string|null; to_amount?:string|null; category_id?:string|null; tags:string[]; items?:Item[]; images:string[]; merchant?:string; note?:string; refund_of?:string|null; source_id?:string|null};
type Record = RecordInput & {id:string; book_id:string; created_at?:string; advance_party?:string; advance_id?:string; advance_original_items?:Item[]};
type ImageDay = {day:string; time?:string; source:'exif'|'media'|'capture'|'filename'|'modified'};
type DateContext = {local_day:string; image_days:(ImageDay|null)[]};
type AccountSuggestion = {name:string; type:'credit'|'bank'|'wallet'|'cash'};
type Candidate = RecordInput & {id:string; source_id:string; uncertain:string[]; duplicate_id?:string|null; time_source?:'explicit'|'exif'|'media'|'capture'|'filename'|'status_bar'|'unknown'; date_source?:'explicit'|'relative'|ImageDay['source']|'local'|'unknown'; account_suggestion?:AccountSuggestion; to_account_suggestion?:AccountSuggestion};
type Task = {id:string; book_id:string; status:'queued'|'processing'|'done'|'failed'; images:string[]; note:string; result:Candidate[]; error:string|null; created_at:string; date_context?:DateContext; no_candidates?:boolean};
type Settings = {ai_base_url:string; ai_api_key:string; ai_key_set:boolean; ai_model:string; ai_fusion_models?:string[]; ai_provider:'direct'|'magpie'; magpie_url:string; magpie_admin_key:string; magpie_admin_key_set:boolean; magpie_workbuddy_agent:string};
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
- When `record_id` is present the server converts the specified expense in place. Its amount, currency and assigned payment account must agree with the submitted payment. Unassigned payments may be assigned at conversion. An expense linked to a refund cannot be converted. The transfer keeps its original ID, date, receipt images, source ID, tags, merchant and note. Original line items, if any, appear as read-only `advance_original_items` for the full purchase. If no new category is supplied, the personal share inherits the original category.
- POST `/books/{id}/advances/{advance_id}/repayments` accepts `{id,account_id,amount,date,note?,images?}` and returns a transfer out of the receivable account. The destination must belong to the same book and currency. Repayments cannot precede the advance date or exceed the amount still outstanding. Partial repayments are supported.
- Supply a stable client-generated `id` for each operation. A retry with the same payload returns the original transfer. Reusing the ID for a different payload returns 409. All writes for a request happen in a single transaction.
- The record list identifies the original transfer by `advance_party` and each repayment by its `advance_id` pointing to the transfer's record ID. The account list includes one read-only `receivable` account named 垫付待收 per used currency. Exclude it from user-selectable accounts. Ordinary record writes may not use this account or edit these transfers. Deleting a repayment via the ordinary record DELETE route restores the outstanding amount. Delete all repayments before deleting the advance. The separate personal expense remains independent.
- Full database backups preserve the linkages. Spreadsheet exports represent each movement as a transfer and the personal share as an expense. Use database backup and restore to retain the special record relationships.

## Gold holdings

- GET `/books/{id}/gold` returns holdings with `id,book_id,name,icon,grams,price,source_day,fetched_at,stale,balance,today_profit,history`. History is newest first with `date,grams,price,balance,profit,stale`. Since service 1.6.0 both the holding (today) and each history item also include `return_base,return_pct,trades,trades_complete`.
- POST `/books/{id}/gold` and PUT `/books/{id}/gold/{account_id}` accept `{name,icon?,grams,trade_price?,expected_grams?}` and return `{id}`. Grams are nonnegative decimal strings with up to eight integer and four fractional digits. An optional `expected_grams` checks the prior weight under the write lock. A mismatch returns 409 without saving changes. An optional `trade_price` is the actual CNY/g execution price, a positive decimal string with up to eight integer and two fractional digits. Supplying it without a weight change returns 400. Set grams to zero to keep history.
- DELETE `/books/{id}/gold/{account_id}` removes the holding, its trades and daily snapshots. Full database backups include all three.

Each nonzero initial holding and each weight change adds one trade. Name and icon changes alone add none. `trades` lists `{time,before_grams,after_grams,price,amount,stale,actual}` in Beijing time (`HH:mm`) and insertion order within each minute. Direction and size follow from the signed change in grams. `amount` is the absolute change times the price, rounded half up to cents. When `actual` is false, the price is the reference visible at the edit. Missing references leave both price and amount null. When `actual` is true, the price is user-supplied and applies only to this trade. `stale` reports whether the market reference was unavailable, from an earlier date or older than one 10-minute polling interval. A later quote never rewrites the trade.

An empty array means no changes on a fully tracked day. Pre-upgrade records have `trades_complete=false`, null returns and null trades. An upgrade day may contain only the trades recorded after upgrading and still has `trades_complete=false`. Tracking resumes at the next Beijing midnight. No trades are inferred from changes in balance.

Clients from 1.8.1 can show an approximate return for older days that have recorded P/L and valuation but no trade log or server-provided return. For unchanged or reduced weight, the estimate uses the previous calendar day's closing value as starting capital. For the first snapshot or an increase in weight, it uses the closing value less recorded P/L. Gaps, inconsistent values, partial trade logs and missing P/L can leave the return unavailable. The client marks estimates with `≈`. These estimates never change the API response or stored data.

Prices are CNY/g from the Shanghai Gold Exchange Au99.99 delayed table, falling back to the latest valid daily close within 15 days when the table is unavailable or shows zero. The ISO timestamp records collection time in UTC+08:00. The source page date is distinct from the collection time. A holding or snapshot is marked stale when the quote is from a prior date or was collected more than 20 minutes ago. Cached prices remain available for valuation. Missing valuations or unavailable P/L are null. Beijing midnight closes each day at its last available valuation. Missing days have null P/L, and a multi-day gap is never assigned to the day of recovery.

Each quote move contributes the price difference times the grams exposed during that interval. An explicit execution adds the signed change in grams times (market price minus execution price) to that holding's P/L. An automatic addition with a missing or stale reference starts at the next available quote. Only the newly added grams wait for that baseline. Their contribution to the return base can therefore differ from the reference amount saved with the trade. A reduction before the pending basis is known, or an automatic sale before any quote has been collected that day, leaves that day's return unknown. If the entire holding is sold at an explicit price and all costs are known, the realized P/L is available even without a new market quote.

`return_base` is the opening grams times the preceding settlement price plus the value of all increases that day. Reductions leave the base unchanged. The base is a CNY decimal string with two to six fractional digits, or null when the opening value or an addition is unknown. `return_pct` is 100 times unrounded daily P/L divided by the unrounded base, expressed in percentage points as a decimal string with four fractional digits. A missing or zero base, incomplete history or unknown P/L gives a null percentage. For example, 100 g opening at 100 CNY/g, reduced to 50 g at 99 and closing at 98, loses 150 CNY on a 10,000 CNY base and returns `"-1.5000"`.

Gold has no cash account ID, transfer, expense, income, budget or journal effects. Clients add only its CNY market value to total assets.

## Records and reports

- GET `/books/{id}/records?start=YYYY-MM-DD&end=YYYY-MM-DD&query=...&type=...&account_id=...&category_id=...&tag=...` -> Record[], newest first; all params optional; end inclusive.
- 服务端 1.2.0 起，单笔、批量、编辑和识图候选均支持主分类 `category_id` 和可选的关联分类数组 `additional_category_ids`。数组默认 `[]`。编辑省略时保留原关联，传 `[]` 可清空。分类 ID 必须来自当前账本。保存时按顺序去重并去掉主分类，没有主分类时将第一项升为主分类。被流水或商品明细使用的分类不能删除。
- 接口的 `category_id` 查询精确匹配主分类、关联分类或商品明细分类。一笔流水只返回一次。客户端本地筛选另含下级。未指定分类和商品的退款沿用原单分类，只有全额退款沿用商品分配。关联分类不改变账户、预算或普通汇总。Excel 通过「关联分类」列保存多选，旧表仍可导入。
- POST `/books/{id}/records` RecordInput -> Record
- 服务 1.5.0 起，普通流水、转账、垫付、收回和还款支持可空的 `transaction_time`，格式为本地时分 `HH:mm`（00:00–23:59），非法值返回 422。修改时省略该字段保留原时间，显式传 `null` 清除。兼容带时间的旧 ISO 日期，提取原文时分，不转换时区。纯日期旧账不补时分。账户流水与全部流水按交易日、交易时分、首次入账时间倒序，同日未知时分排在已知之后。
- 自 1.1.3 起，记录响应中的 `created_at` 是服务端首次写入的只读 ISO 时间，保留微秒精度。修改或重复提交不会改变它。概览按该字段倒序取最近四笔，旧服务未返回时回退到交易日期。全部流水保留交易日期分组，交易时间相同再按入账时间排序。统计沿用交易日期。
- POST `/books/{id}/records/batch` `{records:RecordInput[]}` -> Record[]. The batch is atomic. Each `source_id` is unique within the book. Retries return the prior record. Manual clients supply a stable `id`.
- Receipt item allocation (1.6.1). Recognition keeps the original item amounts in the task and marks a mismatch with `uncertain: ["items"]`. The client shows the difference before posting. Matching splits are preserved. With a single mismatched item, its booked amount becomes the record amount. Multiple mismatched items are excluded from the posting unless the user reconciles them. Never infer the distribution of a discount.
- For older clients, the create path only applies this fallback when the source belongs to a completed task in the same book and the submitted amount, currency and items match the stored candidate. The original recognition result stays unchanged. Other mismatches, including manual edits and imports, still fail validation.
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
- POST `/ai/test` `{vision?:boolean}` → `{ok:boolean,message:string,models?:string[],probes?:boolean[]}`。默认测试模型列表。传 `vision=true` 独立测试已保存模型能否读对合成图片中的数字，不读取模型列表或用户图片。`probes` 按主模型、辅助模型顺序返回，各项均通过才返回成功。Magpie 的 `workbuddy/deepseek-v4.1-flash` 图片测试与识别均允许最多 16384 个输出 token（含推理），其他路由保持 4096。

服务端 1.3.0 支持 Magpie 多模型融合。`ai_model` 为主模型，`ai_fusion_models` 为按优先级排列的辅助型号列表，最多两项，去除首尾空格后不得为空或重复。空数组表示单模型。切回直连或旧客户端只保存主模型时清除辅助列表。设置对服务下的所有账本生效。排队期间如果模型或接口发生变化，需手动重试。

多模型任务增加 `model_runs?: {model:string,status:'running'|'done'|'failed',count?:number,error?:string}[]`，按配置顺序提供每个模型的实际进度。成功结果按来源图和交易特征逐笔对齐。首个非空结果之外的额外交易需另两个结果独立印证。关键字段优先采用一致值，平票时优先采用排在前面的有效值。全部失败才将模型请求判为失败。

候选新增 `fusion_votes?:number`、`fusion_conflicts?:string[]`、`fusion_amounts?:[string,string][]`（金额、币种）和 `fusion_dates?:string[]`。分歧字段也进入 `uncertain`。融合元数据不写入正式流水。多份成功结果中仅一份识别到的候选，以及金额、收支类型、币种或转入金额分歧需要核对。日期、分类和账户已有值时允许直接提交。账户建议存在分歧时不自动创建该账户。

The upload response lists immutable image URLs in multipart order. A recognition task keeps any reused images first, then the new files. Each image sent to the model has a one-based label. The model returns `image_indices` for each payment. Only indices into this task, or exact task URLs from a legacy provider, can populate `Candidate.images`. A single source can support multiple payments and a payment can have several sources.

With multiple images, a payment with no valid reference starts with an empty selection and `images` in `uncertain`. In a multi-payment result the same rule applies independently to each payment assigned the entire batch. The review screen lets the user choose sources or explicitly omit them. The original task keeps all its images. Posting and editing never rewrite earlier records automatically.

AI uses OpenAI-compatible `/chat/completions` with selected model, base64 image parts and current book taxonomy/accounts. ai_provider=magpie uses configured magpie_url (normalize /v1). Standard JSON output, robust parse fenced JSON, validates account/category IDs and preserves uncertainty; missing amounts remain empty candidates, not fabricated. Server source_id format task-id:item-index independent of model-provided IDs. No model configured -> failed Task with actionable message, never invented "successful" AI result. Keep task input/result in SQLite. Processing interrupted by restart may retry; posting is a separate explicit operation.

### 图片识别与账户建议

1.4.0 起，前后端共用银行别名表。客户端在账户名称末尾以全角括号保存可选的卡号后四位，例如 `交通银行（1234）`。未填尾号时，唯一同币种、同类型的「交通银行」可以匹配「交通银行储蓄卡」。相同银行有多张卡时优先匹配明确尾号。歧义账户不会被重复创建，普通收支可不关联账户直接提交。转账仍需有效的双方账户。

模型收到当前账本的完整分类树和标签。识别结果可按类别名称、ID、层级路径或无歧义的格式变体解析。客户端将图片日期和选图日用于补全旧候选，没有这些线索时可回落至手机当天。原有手动选择保持不变。

服务端 1.2.1 新账本预置 1,567 个分类（含各级父分类）及 300 个标签。旧账本按需合并，保留原有 ID、名称、层级和标签。启动服务不会把用户已删的分类加回来。模型收到按父类分组的分类名称，重名项带 ID。服务端解析为账本实际 ID，按商品和明确场景补充分类与标签。

确认建账时用 `POST /books/{id}/receipt-records/batch`，请求为 `{records: [...]}`。每笔可带 `ensure_accounts`，键为 `account_id` 或转账的 `to_account_id`，值为对应候选的 `{name,type}`。客户端仅对勾选且尚未匹配、未跳过的明确建议传此字段。服务端按账本、来源、类型、币种和方向核对原始建议。同一写事务中先按来源去重，再复用唯一可确认的账户或建新账户，最后保存流水。疑似重复或来源不符返回 409，整批失败回滚。旧服务不支持时禁止降级成漏掉账户的普通流水。

自动创建账户的期初余额为 0，人民币银行信用卡默认总额度为 10,000 元，非银行授信产品、其他类型和外币账户不推算额度。已有账户保留设置。用户也可在核对时手动指定账户，此时只提交账户 ID。

服务端 1.2.0 支持福建农信、福建省农村信用社联合社等付款方式，合并读取多行的发卡机构和卡种。按账本、币种、卡种和可见尾号消除歧义。单张未标尾号的农信卡可以匹配对应卡种，有多张可能的卡时需核对。

识图按商品和场景建议一个或多个已有分类，剔除账本外的分类 ID。缺少具体主分类时，服务端可参考同账本中标题和商户均匹配、主分类一致的历史消费。历史流水仅在本机数据库查询。付款渠道和银行名称不作为消费用途。候选仍需确认后才入账。

服务端 1.1.2 从凭证上的付款方式、到账账户或本人转账双方提取账户线索。按当前账本、币种、卡种和尾号查找已有账户。候选可带 `account_suggestion` 或转账的 `to_account_suggestion`。建议只含规范名称、类型和名称中可选的末四位。无法判断本人账户时省略建议。识图不会创建账户或写入流水。

在调整面板中手动建账户调用 `POST /books/{id}/accounts`，可附加 `prevent_duplicate: true`。同一账本中账户类型、币种及标准化名称均相同时返回 HTTP 409。名称比较忽略空白、大小写和全半角差异。省略此字段沿用原有创建行为。

客户端轮询任务状态，按上传、排队、处理中和结果展示进度。用户确认取消失败或待核对的任务后，客户端清理本机对应待办、核对缓存及离线草稿，保留服务端历史任务、凭证和已提交记录。排队和处理中的任务不参与批量取消。

### 图片识别日期与时间

`POST /books/{id}/recognize` 可增加名为 `date_context` 的 multipart 文本字段，内容为 JSON。任务的创建、查询、列表和重试响应会返回校验后的同名对象。旧客户端可省略，旧任务和旧备份中缺少该字段时不补写日期。

```json
{"local_day":"2026-12-19","image_days":[{"day":"2026-12-18","time":"13:06","source":"media"},null]}
```

- 服务端 1.1.1 仅在模型直接返回空候选列表时提供 `no_candidates: true`，以便用户从概览找回图片并补录。重试时清除此标记。删除最后一笔候选不会设置该标记。
- `local_day` 是手机首次发起识别时的本地日，`day` 是图片线索对应的本地日，均用 `YYYY-MM-DD`。已上传图片在前，新选文件在后。每张图片保留一个位置，未知时填 `null`。追加图片时按原图地址匹配并沿用旧线索，服务端重试沿用任务快照。
- 日期来源为 EXIF 原始拍摄日（`exif`）、系统媒体库拍摄日（`media`）、相机拍摄日（`capture`）、文件名（`filename`）或文件修改日（`modified`）。仅保留约定字段。无效 JSON 或无效 `local_day` 时忽略整个对象，图片数量不符时忽略图片日期，单张无效时保留空位。日期无需服务器时区换算。
- 从 1.7.0 起，每张图可另附本地时分 `time`，格式为 24 小时制 `HH:mm`。无效时分或 `modified` 来源的时分会被忽略，仍保留有效日期。手机只在本机解析原始文件名，`date_context` 不带文件名、路径或位置。离线重传和服务端重试沿用原图线索。
- 识别提示中提供手机本地日并要求返回支付、到账或退款日期原文 `date_text`。服务端按每笔已核实的来源图计算日期，再执行查重。明确交易日优先（`explicit`）。相对日期（`relative`）以图片当天为参照。例中第一张图若写着“昨天”，交易日为 12 月 17 日。仅有月日时按不晚于参照日的最近本年或上年日期推算并提示核对。
- 图上没有交易日时优先采用关联图片的日期。缺少图片日期、来源不明或多图日期冲突时用手机本地日（`local`）作为暂定参照。没有任何依据时留空（`unknown`）。文件名、修改日、本地日等弱线索和无法确定的日期在 `uncertain` 中标记 `date`。用户可在核对时更正，候选的 `date_source` 不写入正式账目。
- 模型分别提取本笔交易时分 `transaction_time` 和截图左上角状态栏时分 `status_bar_time`。状态栏只提供时间，不能据此确定日期。候选的 `transaction_time` 优先取实际支付、转账成功、到账或退款成功时分（`time_source: "explicit"`），其次取截图或照片拍摄时分（`exif`、`media`、`capture`、`filename`），最后参考单张截图的状态栏（`status_bar`）。无依据时为 `null`，来源为 `unknown`。来源仅供核对，不写入正式流水。
- 一图包含多笔时，每笔只用自身的交易时间。图片归属不明或多图时间冲突时不套用图片时间。多模型对同笔实际时分有分歧时，在 `fusion_conflicts` 和 `uncertain` 中标记 `transaction_time`。同日同金额查重时，明确交易时分不同的记录不视为重复，截图或拍照时间较晚也不会排除潜在重复。

### 通知记账与 AI 填写

Android 的 `PaymentDrafts` 插件在本机处理通知，默认关闭。用户开启并授予系统通知使用权后，仅处理支持应用新发出的消费和退款提醒。系统需要允许支付应用展示通知内容。应用身份按包名匹配，正式版和测试版分别授权。监听不会读取历史通知、移除其他应用的提醒或自动提交账目。

- `status()` 分开返回功能开关 `enabled`、使用权 `access`、监听连接 `connected`、发送能力 `display`、渠道关闭状态 `channelBlocked`、系统是否支持重连 `canRebind` 和本机草稿 `drafts`。发送受限时仍保留已识别的草稿。连接或处理结果变化时，`changed` 只通知页面重新读取状态。
- 可选的 `last` 仅含最近一次处理支持应用通知的毫秒时间 `at` 和固定结果 `reason`。结果包含已发送、仅保存、重复、内容为空、未匹配、格式异常和保存失败等情况。测试不会覆盖此记录。草稿、去重标记与诊断不参与系统备份，保留 24 小时，草稿最多 30 条。关闭功能会清空本机草稿和诊断。
- `preview()` 直接返回本机示例，无须授权，不保存、不发送。`sample()` 在授权、连接和发送渠道均可用时发送独立的测试通知，只有系统回传本次测试并成功生成示例提醒后才报告通过。示例不能提交，也不会请求 AI。测试不代表第三方应用已开启通知。
- 点通知正文或「本机填写」时使用本机提取的字段。草稿仅含来源、金额、类型、商户、账户提示、时间和本机标识等字段，不含原文。退出编辑时保留真实草稿，账本离线时可先查看。短时间重复更新会被过滤，不同通知仅凭金额相同不会合并。

账本服务 1.4.0 新增 `POST /books/{id}/payment-suggestion`。仅在用户选择 AI 填写时调用，一次请求使用当前主模型。请求体仅接受 `source`（来源应用，1–18 字符）、`merchant`（商户，最多 36 字符，可为空）、`type`（`expense` 或 `refund`）。非法字段或明显敏感的文本返回 422。模型不可用或结果格式异常返回 502，手机可继续使用本机草稿。

响应包含 `title`、`category_id`、`additional_category_ids` 和 `tags`，仅返回当前账本存在的分类与标签。金额、币种、账户与日期由手机本地填写。该接口不存储通知、不生成识图任务、不写入流水。用户提交时沿用普通记账接口和稳定的草稿 UUID。

## Excel / export / backup

服务 1.5.0 的 Excel 与 CSV 导出增加「交易时间」列，未知留空。Excel 导入可分别识别日期和时分，兼容原有单列日期时间。升级和恢复旧版备份时自动迁移。

- POST `/books/{id}/imports/preview` multipart `file` and optional `sheet` -> `{session_id:string,sheets:string[],sheet:string,rows:RecordInput[],warnings:string[],errors:{row:number,error:string}[]}`. Stores upload in book directory. Recognize original headers automatically. Skip summary/formula rows; surface missing mappings/errors. Mixed column names supported from provided workbook. Do not import member/weight. Avoid auto-combining overlapping sheets.
- POST `/books/{id}/imports/commit` `{session_id:string,rows?:RecordInput[]}` -> `{imported:number,skipped:number,warnings:string[]}`. Stable source IDs file+sheet+row protect repeat.
- GET `/books/{id}/export?format=xlsx|csv` -> download
- GET `/backup` -> consistent SQLite+images zip, no secrets in backup; can include all books as independent data, no financial aggregate
- POST `/backup/restore` multipart `file` -> `{ok:true}`. Validate expected archive structure, restore SQLite+images. UI asks explicit confirmation.

## Magpie management (integration module owned separately)

Don't guess Magpie's upstream management APIs. Backend exposes the following facade based on locally verified capabilities; unsupported actions return clear detail, never fake success:
- POST `/magpie/web-session` issues a single-use URL valid for 60 seconds. The optional query parameter `target` accepts `providers` (default) or `network`. The ticket binds the destination to `/magpie/?view=providers` or `/magpie/?view=settings&tab=network`. The uncached launch page establishes a first-party HttpOnly SameSite=Strict cookie before navigation and includes a fallback link. This works independently of the optional management API.
- Service 1.3.2 adds `magpie_network_available` to settings when reporting support for the bundled network entry. Hide the entry when false or absent. Proxy credentials stay out of the ledger settings API.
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

## 随账单记录往来

- 创建单笔用 `POST /api/books/{book_id}/fund-records`，批量用 `POST /api/books/{book_id}/fund-records/batch`。请求结构与普通创建接口相同，允许混合普通记录。新版服务在原接口也识别这些字段。客户端使用专用路径防止旧服务忽略字段产生错误收支。
- `fund_flow` 可选。支出的 `advance` 把付款账户的资金转入系统垫付账户。收入的 `borrow` 从系统借款账户转入到账账户。支出的 `borrow_spend` 直接从系统借款账户扣款并计一次消费，传空的 `account_id`。只在本人确实用借款直接付款时使用最后一种。
- `advance_party` 保存可选对方，空字符串表示匿名往来。旧数据沿用原值。空白标题自动补全。单个账本每个币种各有一个受保护的 `receivable` 和 `payable`，首次使用才创建。借款负余额按符号并入资产，两种账户均不能作为普通记账账户使用。
- 归还和收回均用 `POST /api/books/{book_id}/advances/{advance_id}/repayments`。服务按原记录确定方向，借款还款带有 `fund_flow=repay`。允许分次和跨同币种账户结清，禁止超额。结清不重复计收支。垫付、借入、还款和收款的类型为 `transfer`，借款消费为 `expense`。

## 批量补账和账户对账（账本服务 1.7.0）

以下路径相对 `/api/books/{book_id}/batches`，每次只能访问当前账本。金额和有符号余额使用十进制字符串。只把交易行变成候选，账单合计和页面小计仅参与检查。

| 方法和路径 | 输入和作用 |
| --- | --- |
| `POST` 根路径 | multipart，多个 `files` 与 JSON 字符串 `options`。返回等待中的批次 |
| `GET` 根路径、`GET /{id}` | 按创建时间倒序的概要、单个批次详情 |
| `POST /{id}/retry` | 传入要更新的 options 字段。保留已处理行，优先复用已通过校验的图块。已提交的批次不能另选账户和月份 |
| `POST /{id}/preview` | `{revision,decisions}`，在事务内试算并回滚，不提交账户、关联、调整或流水 |
| `POST /{id}/commit` | 同上，按选择原子提交，可分次处理 |
| `POST /{id}/adjust` | `{revision,type,reason}`。系统重算剩余差额，type 为 adjustment、expense 或 income。不接收客户端指定的差额金额 |
| `POST /{id}/undo` | `{revision}`。按批次撤销并核对后续修改，冲突返回 409 |
| `DELETE /{id}` | 取消尚无已确认操作的批次，可在处理中取消。后续模型响应无法恢复该任务 |

`options.mode` 为 batch 或 reconcile。智能对账必填 `account_id` 和 `month`（YYYY-MM），另可填 `opening`、`closing`、`anchor_date` 和 `anchor_balance`。两种模式都可用 `note`、`date_context`、`use_ai`、`mappings`、`images` 和 `task_id`。转入旧识图任务要求图片与原任务一致。批次成功生成后隐藏原待办，取消或撤销恢复待办。日期优先读取行与分组，列表不以手机状态栏时间补齐每行的发生时分。

支持 CSV、TSV、分隔文本 TXT、XLS、XLSX、PDF 和常用截图。单个文件最大 20 MiB，一次 1 至 30 个，合计最大 80 MiB，最多 30,000 行。单个 PDF 最多 80 页。ZIP 和支持的加密 PDF 在客户端用用户提供的密码打开，服务端没有密码参数。列映射请求含 `key, headers, sample, suggested`，按表头摘要提交 `mappings[key] = {date: 0, title: 1, amount: 2}` 这样的零基列号，限当前账本复用。表格、PDF 原件仅供重试，完成或撤销后移除，未完成文件在 24 小时后由清理流程移除。凭证图片与结构化历史随账本备份。原件过期或恢复备份后如需重新解析，可重新选择文件。

批次状态依次涉及 queued、processing、ready、partial、failed、done 和 undone。概要含 `id,book_id,mode,status,files,created_at,updated_at,progress,message,pending,applied`，progress 为 0 到 100。详情增加 `revision,options,warnings,entries,mappings,balance,changes,can_undo`。每行含 `id,record,group,reason,action,sources`，可含银行入账日 `posted_date`、原流水 `target`、备选 `alternatives`、关联行 `related_id`、新账户建议 `suggestion`、历史差额 `replaces_adjustment`、处理标记 `applied`。来源保留原文件名、页码、表名、行号或截图位置及可用的渠道、流水号。

- new 为建议新增，matched 为已有流水，suspect 为需判断，correction 为存在差异，extra 为仅账本中存在，ignored 为失败等不计入收支的行。相同流水来源不会重复记账。跨渠道凭证只在证据足够且对应关系唯一时合并。
- 决策为 `{id,action,record?,target_id?,create_account?,replace_adjustment?}`。create 新增、link 关联、replace 更正、delete 删除账本多出的原记录、dismiss 忽略或保留原账。关联同批交易时省略目标 ID，并一起确认被关联的交易。新账户建议以服务端匹配为准。冲回同额调整需显式选择，且日期、金额、方向、账户同时通过检查。重传同一提交可安全获得已处理结果。批次或账本已变化时先重新核对。
- `balance` 包含期初和期末 `opening,closing,ledger_opening,ledger_closing`、预计期末 `projected`、期初差 `opening_difference`、当前期末差 `gap`、预计剩余差 `difference`（外部减账本）、首个分歧 `first_gap`、完整性 `complete`、调整许可 `can_adjust` 和解释 `reason`。未知余额保持空白。支付平台账单不能单独证明整张银行卡的期末余额。专用 adjustment 只计入所选账户余额，不计收支和预算。
- `PATCH /api/books/{book_id}/accounts/{account_id}` 可设置 `anchor_date` 与 `anchor_balance`。只填日期时锁定账本当日日终余额，显式传空日期解除基准。基准日及以前的交易仍计入历史统计，基准日后才继续累加到账户余额。跨月交易可保留原交易日，并按对应账户的银行入账日核对余额。
- 开启 AI 后图片或扫描页的可见内容会交给所选模型，结构化文件仅发送分类所需的脱敏短文本与分类目录。关闭 AI 时仍可解析可读取文字的表格和 PDF，不发送图片或扫描页。文件和模型返回都是待核对数据，不能自行触发入账。
