# Magpie 接入 facade

本模块由 `server/magpie.py` 提供，挂载在 `/api` 下。错误沿用 `{detail:"中文提示"}`。`magpie_url` 可填写网关根地址或末尾带 `/v1` 的地址，默认 `http://127.0.0.1:3425`。`magpie_admin_key` 只从服务端原始设置读取，永不出现在响应中；没有它时仍可查询公共版本和模型，但不能读取或修改管理配置。

## 数据形状

```ts
type MagpieStatus = {
  connected: boolean;
  version?: string;
  management: boolean;
  message: string;
  manager_url: string; // 当前配置的网关根地址，供排查；不表示 Web UI 已探测可用
};
type MagpieProvider = {
  id: string;
  name: string;
  type: "preset" | "subscription" | "plugin" | "custom";
  status: "ready" | "off" | "error" | "not_ready";
};
type WorkBuddyCapability = {
  detected: boolean;
  agent_id?: string;
  plugin: boolean;
  package?: string;
};
type MagpieRoute = {
  id: string;
  name: string;
  model: string;       // 兼容字段：members 的第一项
  provider_id: string; // 兼容字段：第一项的 provider 部分
  members: string[];   // 权威字段：真实 provider/model[:effort] 或 group/<id> 有序链
  routing?: string;
  affinity?: string;
};
type WorkBuddyAuth = {
  supported: boolean;
  id?: string;
  agent_id?: string;
  url?: string;
  code?: string;
  state?: "installing" | "waiting" | "done" | "failed" | "canceled" | string;
  paste_callback?: boolean;
  paste_code?: boolean;
  instructions?: string;
  message: string;
};
```

## Facade endpoints

- `GET /magpie/status` -> `MagpieStatus`。依次使用公开的 `GET /api/hello`（旧版回退 `GET /v1`）确认真实进程；配置管理密钥后再以 `GET /v1/magpie/admin/providers` 探测管理能力。401/403、无管理 endpoint、未配置密钥均返回 `management:false` 和实际原因，不返回假成功。
- `GET /magpie/models` -> `{models:string[]}`。来自真实 `GET /v1/models` 的 `data[].id`，忽略无效条目，不缓存伪造模型。
- `GET /magpie/providers` -> `{providers:MagpieProvider[],workbuddy:WorkBuddyCapability}`。来自管理 API 的 `GET /providers`；不会返回上游 key、headers、账号或原始敏感配置。
- `GET /magpie/routes` -> `{routes:MagpieRoute[]}`。来自 `GET /routing-groups`，`members` 保留完整顺序。
- `PUT /magpie/routes`，body `{routes:MagpieRoute[]}` -> 同读取形状。先只读当前组以区分动作，对已有 id 调 `POST /routing-groups/update`（`from` 为原 id），新 id 调 `POST /routing-groups/create`，完成后重新读取真实配置。**仅 upsert，不删除未提交的组；多组写入不是事务。** `members` 必填且至少一项；服务端不会把简化字段猜成 provider/save 配置。可选 `routing`、`affinity` 原样传递，其余已有高级字段由 Magpie update 合并保留。
- `POST /magpie/workbuddy/start`，可空 body 或 `{agent_id?:string,site?:string,user?:string}` -> `WorkBuddyAuth`。优先使用显式 agent id，其次使用设置 `magpie_workbuddy_agent`，否则从 providers/plugins（真实字段 `id/pid/spec`）的 WorkBuddy 条目检测；若管理 providers 没有条目，再读取 `/v1/models`，以实际 `workbuddy/*` 模型前缀确定 provider。通用流程调用 `POST /signin`，上游 body 仅为 `Agent`、`Site`、`User`。
- `GET /magpie/workbuddy/status/{id}` -> `WorkBuddyAuth`，代理 `GET /signin/{id}`。
- `POST /magpie/workbuddy/callback/{id}`，body `{url:string}` -> `WorkBuddyAuth`；代理 body `{"URL":url}`。200 仅表示回调已提交，不表示授权完成，前端继续查 status。
- `POST /magpie/workbuddy/cancel/{id}`，空 body -> `WorkBuddyAuth`；200 仅表示取消请求已提交。

会话 id 只允许字母、数字、下划线、连字符，最长 128。回调仅接受 HTTP/HTTPS URL。

## WorkBuddy 的真实能力边界

核对的官方稳定版 `v0.1.5306` 中，WorkBuddy 已由社区插件提供。插件授权实际入口是应用内部 `POST /api/plugin-signin`，但它**不在** `/v1/magpie/admin/` 白名单；通用 `StartSignInWith` 也会拒绝已由插件服务的 provider。因此：

- 未检测到 WorkBuddy 且未显式配置 agent id：`supported:false`，提示未安装/未配置插件，不发授权请求。
- 检测到插件型 WorkBuddy：`supported:false`，明确提示当前管理 API 不能发起插件授权，并返回检测到的 agent/package 信息；不调用内部未授权页面接口。
- 模型列表中的 `workbuddy/*` 只证明模型已可用，不证明管理授权可用；模型回退后的发起结果仍以 `/signin` 真实响应为准。
- 旧版或明确配置的非插件 agent 才有通用 `/signin` 流程。授权 URL、code、状态均来自 Magpie 的真实响应。
- 本模块不会安装插件、读取其他 App 登录缓存、自动创建管理密钥或承诺免费额度。

## 上游字段依据

官方源码 tag `v0.1.5306`：

- 管理认证和前缀：`internal/gateway/admin.go`；管理路由白名单及 sign-in：`internal/gui/admin.go`。
- providers：`internal/gui/providers.go` 的 `providerJSON`（`id/name/preset/ready/off/listError/account/move`）。
- 路由：`internal/provider/group.go` 的 `Group`（`id/name/members/routing/affinity`）以及 `internal/gui/groups.go`；管理 API 的 create/update 合并语义在 `internal/gui/admin.go`。
- 授权状态：`internal/provider/signin.go` 的 `SignInState`（`id/agent/url/code/state/pasteCallback/pasteCode/instructions/error`）。
- 插件限制：`internal/provider/signin.go` 与 `internal/gui/plugins.go` 的 `/api/plugin-signin`。

不实现 `provider/save`：它是包含完整 `provider.Provider` 的复杂请求，不是本 facade 路由编辑所需，不能用简化 provider 字段臆造。
