# 智账 1.8.4 批量补账与智能对账实施记录

## 目标

一次整理截图与整月账单，用户确认后补账，支持逐批追溯与撤销。

## 实现

独立批次通过同一格式消费文件解析和逐段识图结果。后端匹配证据、试算余额，确认时校验版本并原子写入。普通单笔识图继续可用。

技术栈为 FastAPI、SQLite、Decimal、React、TypeScript、Capacitor。

[功能设计](../specs/2027-01-02-statement-reconciliation.md)

## 约束

Android 1.8.4 构建 35，服务 1.7.0。账本隔离。未经用户确认不得写入账目。金额使用十进制字符串。模拟数据测试，不记录原始账单与访问凭据。

## 重点检查

- 跨年长图分段后分组日期丢失。
- 同商户两笔同额被压成一次。
- 账单缺余额或缺页仍报告已调平。
- 基准日前补账重复改变当前余额。
- 重复提交或撤销覆盖后续编辑。

## 接口约定

文件和识图共用普通字典。parse_statement(filename: str, data: bytes, mapping: dict | None = None) -> dict 位于 server/statement_files.py。返回 rows、warnings、opening、closing、period_start、period_end、account_text、channel、mapping_request、pages。缺失项可省略，余额是带符号字符串，pages 为需要视觉识别的 {page:int, data:bytes} 列表。mapping_request 为 {headers:string[], sample:string[][], suggested:字段到从0开始列索引字典, key:string}。日期 YYYY-MM-DD。表头字段沿用下方行格式。

每个原始行包括 title, date, transaction_time, posted_date, type (expense/income/refund/transfer/ignore), amount (正十进制字符串), currency, merchant, account_text, to_account_text, channel, reference, balance (带符号), status, note, category_id, tags, additional_category_ids, uncertain, row (从1开始), page, position (可选 0 到 1 的图内纵坐标), sheet, reason, direction (in/out 供银行转账判断)，可选字段缺失时留空。稳定来源编号由批次服务补齐。

server/batch_vision.py 暴露 recognize_page(data: bytes, *, book: dict, accounts: list, context: dict, progress, cache: dict) -> dict，context 包含 local_day、image_day（可空的 day/source/time 对象）、note、page，progress(done:int,total:int,message:str) 供分段保存。cache 是可持久化 JSON 字典，复用成功的片段。返回 rows、warnings、partial:bool 及可用的账单元数据，行格式同上。enrich_rows(rows: list, *, book: dict, accounts: list, progress) -> list 返回保序同长度的补充分组结果，仅发送脱敏必要文本。无可用模型时保留解析结果。

客户端通过 /books/{book_id}/batches 访问服务（前缀 /api）。POST 表单 files 多文件，options JSON 包含 mode: batch|reconcile, account_id?, month?:YYYY-MM, opening?, closing?, anchor_date?, anchor_balance?, images?, task_id?, note?, date_context?, use_ai?:boolean, mappings?:{[key]:{[field]:index}}。GET 根列表为 BatchSummary[]。GET /{id} 为 Batch。POST /{id}/retry 负载为部分 options，重用成功内容。POST /{id}/preview 为事务内试算。POST /{id}/commit 为 {revision:number, decisions:Decision[]}。POST /{id}/adjust 为 {revision, type:adjustment|expense|income, reason}。POST /{id}/undo 为 {revision}。DELETE /{id} 为取消未入账批次。响应均为 Batch（删除除外）。

BatchSummary {id,book_id,mode,status:queued|processing|ready|partial|done|failed|undone,created_at,updated_at,progress:number,message:string,files:string[],pending:number,applied:number}。Batch 在此基础上有 revision:number, options, warnings:string[], entries:Entry[], mappings:MappingRequest[], balance?:Balance, changes:{title:string,action:string,amount:string}[], can_undo:boolean。Entry {id,group:new|matched|suspect|ignored|correction|extra,reason:string,record:RecordInput,target?:AccountRecord,alternatives?:AccountRecord[],sources:Source[],action:create|link|replace|delete|dismiss,applied?:boolean,suggestion?:AccountSuggestion}。Source {file:string,row:number,page?:number,sheet?:string,position?:number,image?:string,channel?:string,reference?:string}。Decision {id,action,record?:RecordInput,target_id?:string,create_account?:boolean,replace_adjustment?:boolean}。Balance {currency,account_id,opening?,closing?,ledger_opening?,ledger_closing?,projected?,difference?,gap?,opening_difference?,first_gap?,complete:boolean,can_adjust:boolean,reason:string}。difference 为外部期末减预计值。展示需要数值时用字符串，缺失值按 null 处理。

### 文件解析
- [x] server/tests/test_statement_files.py 覆盖原生表头、公式、损坏文件、多个工作表及跨月。先执行 pytest 确认缺实现。
- [x] 实现 server/statement_files.py 与依赖，解析并验证重复表头、编码、小计、盲区，显式保留未知列映射。
- [x] 复跑对应测试，验证代表性表格和 PDF，不以空列表冒充成功。

### 长截图与批量识别
- [x] server/tests/test_batch_vision.py 覆盖跨年、交易行重叠、同额独立交易、分段失败重试与多模型。先确认失败。
- [x] 实现 server/batch_vision.py，切分、复核、去重、缓存成功片段、分类补全。逐项执行 pytest 确认通过。

### 匹配、试算、提交
- [x] server/tests/test_statement_batches.py 覆盖同笔跨渠道、同额非同笔、0.01 差额、基准日、重复提交及撤销冲突。先确认失败。
- [x] 实现 server/statement_match.py、server/statement_batches.py、server/statement_ledger.py。由 server/main.py 注册，在 server/db.py 建表。使用受控事务保存变更和关联，历史基准独立于统计。
- [x] 验证缺余额、漏页、转账、跨期退款和旧版迁移，复跑全套后端测试。

### 手机与网页审核
- [x] 先为 web/src/utils/statements.ts 编写 web/src/tests/statements.test.ts，覆盖分组、勾选、试算与部分提交。
- [x] 实现 web/src/screens/StatementScreen.tsx、web/src/api/statements.ts 和独立样式。接入我的、资产、主加号、分享与后台恢复。使用本机解压。测试多选、核对、批改、撤销、失败重试及窄屏布局。

### 数据迁移与发布
- [x] 覆盖旧数据库、任务、备份与表格的热量清理。移除模型、界面、统计、成就和相关字段，保留消费信息。
- [x] 运行 python -m pytest server/tests -q、npm test、npm run build、Android 单测与双签名包检查。复核隔离数据库中的批量入账和回滚。
- [x] 在备份副本上重复迁移并核对数据，确认新服务能启动和读取网页。

## 发布验收

核对提交范围后使用中文提交，先备份再升级服务。两仓库使用同一标签、说明和四项附件，发布后验证实际下载。
