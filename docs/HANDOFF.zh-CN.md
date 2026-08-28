# nanobot Ask Panel 修改与运维交接

最后更新：2026-08-27

本文记录当前服务器上的部署状态、相对上游的源码修改和后续接手步骤。文档不包含
`ASK_PANEL_SERVICE_TOKEN` 的实际值；请勿将 `/etc/nanobot/ask-panel.env` 提交到 Git。

## 当前状态

| 项目 | 当前值 |
| --- | --- |
| GitHub 仓库 | `https://github.com/yuklcool/nanobot-ask-panel` |
| 分支 | `main` |
| 部署目录 | `/opt/nanobot-ask-panel` |
| 跨源集成提交 | `ca7ce03a7719e9ac80be2fc4edd6759de5bfe36a` |
| systemd 单元 | `/etc/systemd/system/nanobot-ask-panel.service` |
| 环境文件 | `/etc/nanobot/ask-panel.env`，权限应为 `0600 root:root` |
| 运行用户 | `nanobot-ask-panel` |
| 监听地址 | `0.0.0.0:13391` |
| 持久化目录 | `/var/lib/nanobot-ask-panel` |
| SQLite 数据库 | `/var/lib/nanobot-ask-panel/ask-panel.db` |
| 上传目录 | `/var/lib/nanobot-ask-panel/uploads` |

服务已设置为开机自启。局域网入口为：

```text
http://10.10.50.129:13391/?chatId=<真实-chat-id>
```

## 本次源码修改

为支持外部页面通过跨源 WebSocket 接收通知，并通过跨源 iframe 显示面板，当前源码
永久移除了以下限制，没有增加环境变量开关：

1. `src/websocket.js` 不再校验 WebSocket 升级请求的 `Origin`，但仍只接受 `/ws` 路径，
   且订阅时仍要求有效的 `chatId`。
2. `src/middleware.js` 中的 `browserSameOrigin()` 直接调用 `next()`。表单回答、取消和
   面板队列提交不再拒绝跨源浏览器请求。
3. `src/http.js` 的 CSP 不再包含 `frame-ancestors 'self'`，允许其他来源通过 iframe
   嵌入面板。其余 CSP 和安全响应头仍保留。
4. `test/http-websocket.test.js` 已改为验证跨源写请求和跨源 WebSocket 可以成功，且
   CSP 不包含 `frame-ancestors`。
5. `public/index.html` 已移除可见页头，不再重复显示 `nanobot ask panel`、`chatId` 和连接
   状态；`public/app.js` 仍在后台建立和重连 WebSocket。缺少 `chatId` 时，错误信息继续在
   正文问题区显示并禁用交互控件。

服务端 Bearer Token 验证未删除。Nanobot 插件调用的服务接口仍由
`ASK_PANEL_SERVICE_TOKEN` 保护，对应自动化测试仍然保留。

## A2UI 主分支能力

以下 A2UI 协调能力已经合入并直接维护在 `main`：

- `a2ui_surfaces` SQLite 表持久化 v0.9/v0.9.1 完整消息流、Action 和状态；已有数据库在
  服务启动时自动迁移，无需单独执行命令。同一聊天可保存多个复用 `surfaceId` 的交互
  记录，`replace=true` 会创建新记录并保留旧交互终态。
- 服务端只允许官方 Basic Catalog 和白名单组件，不接受 raw HTML。
- WebSocket `subscribed.data.surfaces` 用于断线恢复；后续通过 `a2ui:created`、
  `a2ui:updated`、`a2ui:actioned`、`a2ui:cancelled`、`a2ui:deleted` 发送完整快照。
- Vanna 可在已订阅的 WebSocket 上发送 `a2ui_action`，服务端校验该 Surface 属于当前
  `chatId` 后执行一次性 `active -> actioned` 转换。
- Nanobot 插件通过受 Bearer Token 保护的 HTTP 发布/等待/取消 Surface；浏览器不接触
  `ASK_PANEL_SERVICE_TOKEN`。

部署 `main` 时应同时升级 `nanobot-ask-panel-plugin` 的 `main` 和 Vanna 的
`codex/ask-panel-websocket-test` 分支，避免出现 Tool 已注册但页面无法渲染，或页面支持
A2UI 但 daemon 不识别新 WebSocket 命令的版本错配。

## 当前未启用的能力

服务没有设置 `Access-Control-Allow-Origin` 等 CORS 响应头。因此当前支持的集成方式是：

- 外部页面直接建立跨源 WebSocket；
- 外部页面通过 iframe 嵌入 AskPanel；
- iframe 内由 AskPanel 自己提交表单。

外部页面中的 JavaScript 若要直接 `fetch()` AskPanel API，浏览器仍会因缺少 CORS 响应头
而阻止读取响应。需要这种调用方式时，应单独设计允许来源列表和预检请求处理，不建议
直接使用通配符开放所有 API。

## 安全边界

`chatId` 只是路由键，不是身份凭据。当前浏览器写请求、WebSocket 和 iframe 都允许跨源，
所以知道 `chatId` 且能访问 `13391` 端口的客户端可以读取或操作对应会话的浏览器接口。

当前部署适合受信任内网验证，不应直接暴露到公网。生产接入至少应在 AskPanel 前增加：

- HTTPS 反向代理；
- 用户身份认证或访问策略；
- 明确的可信来源和网络访问范围；
- 对完整面板路径、API 和 WebSocket 的统一保护。

## 日常检查

```bash
systemctl status nanobot-ask-panel --no-pager
systemctl is-enabled nanobot-ask-panel
ss -ltnp '( sport = :13391 )'
curl --fail http://127.0.0.1:13391/api/health
journalctl -u nanobot-ask-panel -n 100 --no-pager
```

预期健康响应：

```json
{"ok":true}
```

查看实时日志：

```bash
journalctl -u nanobot-ask-panel -f
```

## 修改与部署流程

```bash
cd /opt/nanobot-ask-panel
git status --short --branch
git pull --ff-only origin main
npm ci --omit=dev
npm test
systemctl restart nanobot-ask-panel
systemctl is-active nanobot-ask-panel
curl --fail http://127.0.0.1:13391/api/health
```

更新前先确认上游没有重新引入 Origin 或 iframe 限制：

```bash
grep -RInE 'originAllowed|origin_not_allowed|frame-ancestors|browserSameOrigin' src test
```

注意：已观察到当前进程收到 `SIGTERM` 后有时不能在 systemd 配置的 30 秒内完全退出，
systemd 会在超时后强制结束旧进程并启动新进程。重启后应检查 `systemctl status` 和日志，
确认新进程已监听端口。

## 自动化与手工验收

完整测试：

```bash
cd /opt/nanobot-ask-panel
npm test
```

当前 A2UI 主分支基线包含完整自动化回归。还应手工确认：

1. 健康接口返回 HTTP 200。
2. CSP 响应头中没有 `frame-ancestors`。
3. 携带其他站点 `Origin` 的 WebSocket 能连接 `/ws`。
4. 跨源 iframe 可以显示指定 `chatId` 的面板。
5. Nanobot 插件使用正确 Bearer Token 时能发布 A2UI，错误 Token 返回 401。
6. `render_a2ui` 能显示 UI，刷新 Vanna 页面后 Surface 能恢复，点击按钮后 Tool 收到
   标准 Action 和可选 DataModel。
7. 用户不点击时，插件达到总体截止时间后取消 Surface，页面收到 `a2ui:cancelled`，
   Nanobot 收到结构化 `timed_out` 结果。

## 恢复安全限制

跨源验证结束后，优先通过新的聚焦提交恢复以下行为，而不是删除 Bearer Token：

- 在 `src/websocket.js` 恢复 WebSocket `Origin` 与有效协议、主机的匹配；
- 在 `src/middleware.js` 恢复浏览器写请求的 same-origin 校验；
- 在 `src/http.js` 的 CSP 恢复 `frame-ancestors 'self'`；
- 将对应测试恢复为跨源请求返回 403。

也可以用 `git show ca7ce03` 查看这次移除限制的完整差异，再反向实现并经过测试。修改后
运行 `npm test`，重启服务并完成健康检查。

## 数据备份

SQLite 使用 WAL 模式。运行中不要只复制 `ask-panel.db` 而忽略 `-wal` 文件。建议使用
SQLite 感知的备份方式，或先停止服务再完整备份 `/var/lib/nanobot-ask-panel`。上传文件路径
会出现在工具结果中，因此恢复时应保持持久化目录路径不变。
