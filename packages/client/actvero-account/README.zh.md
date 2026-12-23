---
description: "通过原生预加载桥接提供 ACTVERO 桌面账户设置、平台品牌和成员额度展示。"
kind: "package-reference"
---

# @actvero/dsh-client-account

[English](README.md) | 中文

## 概述

通过侧栏头像登录、切换企业账号或退出。在 AMS 设置中查看已记账用量、美元预算以及 RPM 和 TPM 限制。初次进入工作区时可以选择办公或开发视图，以后可以在设置中更改。

## 目录

- [使用此插件](#use-this-package)
- [实现说明](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [开发备注](#dev-note)
- [模型体验](#model-experience)
- [已知限制与未交付工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用此插件

未登录时可点登录页右上角的齿轮修改 AMS 服务器设置。验证通过后新设置才会生效。主进程验证客户端登记，系统浏览器负责账号密码登录。设置显示成员的已记账美元用量、预算和 RPM、TPM 限制，可手动刷新。

首次进入工作区时，选择办公与创作会启用简洁展示。勾选代码与开发会开启代码工作工具、详细用量，并可选择工作过程的详略。在「设置 → 通用设置 → 工作区用途」中可重新打开引导，取消会保留当前偏好。首次引导时跳过也会保留已手动设置的偏好。选择按桌面配置保存，不触发插件安装。

官方 Web 装配仅在 `ACTVERO_DESKTOP=1` 时启用此私有工作区插件。浏览器入口需要受控原生预加载提供 `window.actveroAccount`。此插件没有配置字段，也不提供独立浏览器登录。通过受支持的[账户开发流程](../../../actvero/README.zh.md)启动。

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现细节</summary>

展开的侧栏可以显示构建配置中的[侧栏图片](../../../actvero/docs/building/README.zh.md#configuration)。账户插件通过侧栏标记插槽提供该图片。

桌面主进程读取平台账号头像，交给登录确认页和侧栏显示。头像不可用时，两处都显示姓名首字。

Cordis 注册负责账户设置页、侧栏账户入口和平台品牌插槽。渲染框架绑定一个原生状态源，组件不接触 Cordis 上下文。初始快照不会覆盖较新的推送状态，卸载时解除桥接订阅。点击图标栏底部的头像，账号菜单在右侧打开。菜单顶部显示姓名，下方提供设置、个人中心、切换账号和退出登录。未登录时可打开设置或登录。设置页保持紧凑的账户信息卡，将 AMS 服务器地址与当前企业合并展示，并提供美元预算进度条和手动刷新按钮。登录与退出操作保留在侧栏菜单中。ACTVERO 通过原生插槽提供新会话欢迎语与运行状态文案；字体、主题、计时和动画由原生组件负责，卸载此包后恢复原生文案。共享的 `actvero.brand.mark` Factory 与侧栏使用相同状态源，依次选取平台图标、构建配置图标和内置标记，供工作台 AI 入口复用。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [ACTVERO 桌面开发](../../../actvero/README.zh.md)
- [官方客户端插槽](../../../docs/subsystems/slots.zh.md)
- [桌面外壳](../../../apps/desktop/README.zh.md)

-----

<a id="dev-note"></a>
## 开发备注

无。

-----

<a id="model-experience"></a>
## 模型体验

无，原生账户界面只展示身份、平台品牌与额度窗口，不增加模型提示、会话事件或工具结果。

#### KV 缓存影响

不改变模型请求前缀。

## 已知限制与未交付工作

<a id="known-limitations-and-deferred-work"></a>

- 账号登录不会直接授予模型、MCP、Skill 或专家权限。平台模型执行、资源令牌安装与正式打包是独立接入工作。
- 离线冷启动保留加密登录，但不伪造缓存身份或额度。额度查询失败仅保留当前同一账号与组织最近的结果。
- 平台未配置 Logo、地址不受支持或图片加载失败时，使用随应用提供的 Actvero 图标。支持同源上传的位图。
