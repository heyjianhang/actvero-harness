# ACTVERO 产品开发

[English](README.md) | 中文

## 开发导航

| 任务 | 入口 |
| --- | --- |
| 更换名称、图标和 AMS 地址 | [品牌定制](../branding/README.zh.md) · [默认配置](product.json) |
| 构建桌面应用和安装包 | [构建指南](docs/building/README.zh.md) · [可视化构建器](docs/building/BUILDER.zh.md) · [工程脚本](../scripts/actvero/) |
| 排查登录、会话和额度 | [桌面主进程](../apps/desktop/src/actvero/) · [账户插件](../packages/client/actvero-account/README.zh.md) |
| 开发模型、应用、技能和 MCP | [产品插件](../packages/actvero/README.zh.md) · [集成与验收](docs/integration/capabilities.zh.md) |
| 制作专家包和工作台 | [专家包](docs/development/expert-package.zh.md) · [工作台教程](docs/development/workbench-implementation.zh.md) · [开发参考](docs/development/workbench-development.zh.md) |
| 维护 DSH 运行时 | [架构说明](../docs/architecture.zh.md) · [版本锁定](upstream.lock.json) |

## 账户开发

按锁文件安装依赖，然后启动接入平台服务的 ACTVERO 原生账户流程：

```sh
pnpm install --frozen-lockfile
pnpm run actvero:dev
```

桌面登录页固定左右分栏。左侧沿用 AMS 的字标、图标、文案和背景，蓝白流沙与 AMS 网页端共用组件。系统开启减少动态效果或无法使用 WebGL 2 时显示静态底图。右侧可登录企业账号或进入本地工作区。未登录时点右上角齿轮打开「服务器设置」修改 AMS 地址。认证服务或个人中心使用不同地址时，在「高级设置」中填写认证地址、客户端 ID 和个人中心地址。验证成功后，桌面端加密保存设置，按服务器、签发方和客户端 ID 隔离设备会话。点击「使用企业账号登录」后，在系统浏览器的 AMS 页面输入账号和密码。主进程校验 PKCE 回调和身份令牌，用系统加密存储保存设备凭据与最近一次授权目录。再次启动时先复核身份和权限，再确认账号进入工作区。断网时可选择「使用本地工作区」，继续使用个人模型和本地会话。

侧栏头像菜单可打开设置和个人中心、切换账号或退出。设置中的「账号与额度」显示当前预算、已记账美元用量以及 RPM 和 TPM。网关记账可能有延迟。详见[账户插件](../packages/client/actvero-account/README.zh.md)。

账户开发使用 `apps/desktop/.desktop-build/actvero-account-baseline/{home,electron-user-data}` 和调试端口 19429、19422、19430，不读取旧 ACTVERO 配置，也不替换已安装应用。重新加载构建产物前，先退出正在运行的账户开发实例。

## 官方连接器

在桌面端选择侧栏的「插件」→「连接器」，可浏览和安装官方连接器，也可以添加自定义 MCP 服务。首次升级到 DSH 0.3.0-rc.4 时默认启用这个标签页。停用后重启会保留选择。各连接器需单独安装，按服务要求授权。ACTVERO「市场」仍管理原有应用、工作台和技能，两处不会自动同步连接信息。

启用支持 [MCP 应用](../packages/actvero/mcp-apps/README.zh.md)的工具后，助手调用该工具时会在对话正文中展示应用。将指针移入应用，点击右上角的放大按钮即可全屏查看。应用请求读取资源、调用工具或发送消息时，可查看请求内容并决定是否允许。

## 官方基线

```sh
pnpm run actvero:dev:baseline
pnpm run actvero:start:baseline
```

这些命令保留官方账户界面，使用独立的 `actvero-baseline` 目录和端口 19329、19322、19330。两种启动方式都加载 MCP 应用插件。验证 AMS 登录时请使用 `pnpm run actvero:dev`。

<a id="build-configuration"></a>

## 构建配置

```sh
pnpm run actvero:check
pnpm run actvero:prepare
```

`product.json` 管理产品身份、公开默认值和更新配置。`upstream.lock.json` 锁定官方基线，`plugins.lock.json` 锁定所选插件版本。准备命令只生成配置元数据，不安装插件。运行与构建代码不读取同级仓库。

本机联调默认使用统一 AMS 入口 `http://127.0.0.1:8080`（API、签发方 `http://127.0.0.1:8080` 和个人中心 `http://127.0.0.1:8080/account`）。为 Harness 登记公共客户端，回调可填 `http://127.0.0.1:8765/actvero/callback`，运行时端口由系统分配。在 AMS 中把客户端所属应用绑定到 Harness，并设置允许登录的成员。登录资格、模型权限和预算分别配置。Web 和 API 使用相同的 `AMS_SSO_ORIGIN`，API 的 `AMS_SSO_LOGIN_ORIGIN` 指向 Web。将实际客户端 ID 写入 `platform.ams.clientId`，同步配置 `platform.defaultUrl`、`platform.ams.issuer` 和 `platform.ams.portal`。远程部署使用 HTTPS。省略 `platform.ams` 时会按 `platform.defaultUrl` 推导默认 AMS 端点。

[可配置构建](docs/building/README.zh.md)说明品牌资源、构建/打包命令和主机要求。

## 交付范围

企业模型按当前成员的授权目录展示。成员需要有效预算方案和可用网关才能对话。[市场](../packages/actvero/capability-ui/README.zh.md)可接入已授权的 AMS 应用、技能和企业 MCP。本机专家及[工作台](docs/integration/workbenches.zh.md)继续使用本机来源。打包流程见[桌面端参考](../apps/desktop/README.zh.md)。

遇到需要本机工具或账号连接的应用，在应用详情选择「开始设置」。[应用设置](../packages/actvero/capability-ui/README.zh.md)按管理员发布的方式引导检测、安装和授权。

[能力集成与验收](docs/integration/capabilities.zh.md)。

已有工作台本地运行能力见[工作台运行生态实施规划](docs/design/workbench-runtime-plan.zh.md)；下一阶段的插件包、宿主扩展和会话作用范围见[工作台宿主扩展架构规划](docs/design/workbench-architecture-plan.zh.md)。
