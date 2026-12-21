---
description: "在 Web 和桌面对话中打开 MCP 工具返回的交互应用，确认应用请求，并在服务离线后重看初始结果。"
kind: "package-reference"
---

# 在对话中使用 MCP 应用

[English](README.md) | 中文

## 概述

在 Web 和桌面对话中打开 MCP 工具返回的交互应用，确认应用请求，并在服务离线后重看初始结果。

## 目录

- [使用应用](#use-an-app)
- [服务接入](#server-integration)
- [模型体验](#model-experience)
- [已知限制和后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-an-app"></a>

## 使用应用

在当前会话中启用[连接器](../connectors/README.zh.md)或配置 [MCP 客户端](../../mcp/mcp-client/README.zh.md)，请助手调用带界面的工具。应用直接显示在对话正文中。将指针移入应用，点击右上角的「全屏」按钮即可放大查看。也可以按 Tab 选中按钮，再按回车。触屏上始终显示该按钮。点击应用上方的关闭按钮、点击遮罩或按 Esc 可返回对话，应用会保留当前操作状态。刷新页面会重新加载最初的工具结果。

应用请求调用工具、读取资源、打开 HTTPS 链接、下载内嵌文件、发送消息或补充模型上下文时，先核对服务名和请求内容。选择「允许一次」只授权当前请求。发送消息会发起后续对话，补充上下文会留给下一次模型步骤。

<a id="server-integration"></a>

## 服务接入

在工具定义的 `_meta.ui.resourceUri` 中声明 `ui://` 地址。宿主也识别 `_meta["ui/resourceUri"]`。服务通过 `resources/read` 返回相同地址、`text/html;profile=mcp-app` 类型和 UTF-8 文本或 Base64 数据。只供应用使用的工具声明 `_meta.ui.visibility: ["app"]`。

宿主把 HTML、资源策略、调用参数和应用结果保存在会话关联的文件附件中。整个快照上限为 5 MiB。归档会话时需同时保留附件。沙箱不授予同源权限，资源和连接可使用应用声明的 HTTPS 来源。外部资源在离线时可能无法加载。

<a id="model-experience"></a>

## 模型体验

### 应用消息与上下文

#### 模型能看到什么

模型保留原有工具结果。应用的 HTML 和结果顶层 `_meta` 不会自动加入模型输入。经确认发送的内容会标记为来自应用的外部数据，进入对话记录。

#### Token 影响

模型接收已确认的消息和上下文时会消耗输入 Token。放大应用或重新加载快照不会发起模型请求。

#### KV Cache 影响

应用消息追加到对话末尾。变更模型可见的工具集合可能改变请求的缓存前缀。

## 已知限制和后续工作

<a id="known-limitations-and-deferred-work"></a>

- 资源缺失、类型不符或超限时，展开执行过程可查看原工具结果。重新加载无法恢复已丢失的附件。服务停用、端点变更或权限失效后，应用仍可从原附件展示初始数据。恢复实时操作需重新授权并调用工具生成新卡片。

<a id="dev-note"></a>

### 开发备注

`captureTimeoutMs` 控制读取界面资源的超时，默认 15 秒。使用 `pnpm run test:web:built apps/web/tests/actvero-mcp-apps.snapshot.ts` 可在已构建的工作区中验证本地示例。
