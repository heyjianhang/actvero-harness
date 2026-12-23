# ACTVERO product development

English | [中文](README.zh.md)

## Development guide

| Task | Starting points |
| --- | --- |
| Change the name, artwork and AMS addresses | [Branding](../branding/README.md) · [Default configuration](product.json) |
| Build the desktop application and installer | [Build guide](docs/building/README.md) · [Visual builder](docs/building/BUILDER.md) · [Scripts](../scripts/actvero/) |
| Diagnose sign-in, sessions and quotas | [Desktop main process](../apps/desktop/src/actvero/) · [Account plugin](../packages/client/actvero-account/README.md) |
| Develop models, applications, Skills and MCP integrations | [Product plugins](../packages/actvero/README.md) · [Integration and acceptance](docs/integration/capabilities.md) |
| Package experts and build workbenches | [Expert packages](docs/development/expert-package.md) · [Workbench tutorial](docs/development/workbench-implementation.md) · [Developer reference](docs/development/workbench-development.md) |
| Maintain the DSH runtime | [Architecture](../docs/architecture.md) · [Pinned version](upstream.lock.json) |

## Account development

Install dependencies from the lockfile, then run the native ACTVERO account flow against the platform service:

```sh
pnpm install --frozen-lockfile
pnpm run actvero:dev
```

Desktop keeps a split sign-in screen. The left side uses the AMS wordmark, logo, text and background, including the same animated blue gradient as the AMS website. Reduced motion and browsers without WebGL 2 use the static artwork. The right side offers enterprise sign-in and local access. While signed out, open **Server settings** with the gear in the upper right to change the AMS address. If the issuer or portal uses a separate address, enter the issuer URL, client ID and account portal URL in **Advanced settings**. Desktop encrypts verified settings and isolates sessions by server, issuer and client ID. Choose **Sign in with your organization** and enter your credentials on the AMS page in the system browser. Electron Main verifies the PKCE callback and ID token, then saves device credentials and the latest catalog in encrypted system storage. Startup rechecks membership and permissions before showing account confirmation. Local mode keeps personal models and conversations available offline.

Use the sidebar avatar to open settings or the personal portal, switch accounts or sign out. Account settings show the current USD budget, billed usage, RPM and TPM. Gateway accounting may lag. See the [account plugin](../packages/client/actvero-account/README.md).

Account development uses `apps/desktop/.desktop-build/actvero-account-baseline/{home,electron-user-data}` and debug ports 19429, 19422 and 19430. It does not read old ACTVERO profiles or replace an installed application. Exit the existing account development instance before restarting with rebuilt artifacts.

## Official connectors

In Desktop, open **Plugins → Connectors** from the sidebar to browse and install official connectors or add a custom MCP server. The first upgrade to DSH 0.3.0-rc.4 enables the tab. Disabling it persists across restarts. Install each connector separately and authorize it when its service requires access. The ACTVERO market continues to manage existing applications, workbenches and skills. Connections are not synchronized between the two surfaces.

When the assistant calls an enabled tool that supports [MCP Apps](../packages/actvero/mcp-apps/README.md), the App appears inline in the conversation. Hover over it and select the expand button at the upper right for a full-screen view. Review requests to read resources, invoke tools or send messages before granting access.

## Official baseline

```sh
pnpm run actvero:dev:baseline
pnpm run actvero:start:baseline
```

These commands retain the official account UI and use separate `actvero-baseline` directories and ports 19329, 19322 and 19330. Both modes load the MCP Apps plugin. Use `pnpm run actvero:dev` to verify AMS sign-in.

<a id="build-configuration"></a>

## Build configuration

```sh
pnpm run actvero:check
pnpm run actvero:prepare
```

`product.json` owns product identity, public defaults and update configuration. `upstream.lock.json` pins the official baseline; `plugins.lock.json` pins selected plugin versions. Preparation emits configuration-only metadata and does not install plugins. Runtime code and build scripts never read sibling repositories.

Local development uses unified AMS origin `http://127.0.0.1:8080` (API, issuer `http://127.0.0.1:8080`, and portal `http://127.0.0.1:8080/account`). Register a public client with a loopback redirect such as `http://127.0.0.1:8765/actvero/callback`. The OS assigns the runtime port. Bind the registered application to Harness in AMS and select the members who can sign in. Model grants and budgets are separate. Set the same `AMS_SSO_ORIGIN` on Web and API and point `AMS_SSO_LOGIN_ORIGIN` on API to Web. Set the assigned ID in `platform.ams.clientId` and configure `platform.defaultUrl`, `platform.ams.issuer` and `platform.ams.portal` together. Remote deployments require HTTPS. Omitting `platform.ams` derives default AMS endpoints from `platform.defaultUrl`.

[Configurable builds](docs/building/README.md) define brand assets, build/package commands and host requirements.

## Delivery scope

Enterprise models follow the current member’s catalog. Chat requires a budget plan and an available gateway. The [market](../packages/actvero/capability-ui/README.md) offers authorized AMS apps, skills and enterprise MCP servers. Local experts and [workbenches](docs/integration/workbenches.md) retain their local sources. See the [desktop reference](../apps/desktop/README.md) for packaging.

For apps that need device tools or a connected account, select Start setup in the app details. [App setup](../packages/actvero/capability-ui/README.md) follows the installation and authorization steps published by your administrator.

[Capability integration and acceptance](docs/integration/capabilities.md).

See the [workbench runtime implementation plan](docs/design/workbench-runtime-plan.md) for existing local capabilities, and the [workbench host extension architecture plan](docs/design/workbench-architecture-plan.md) for the next stage's plugin bundles, host extensions, and session scopes.
