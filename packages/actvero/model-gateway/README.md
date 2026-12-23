---
description: "Use Actvero platform models through the desktop account, with platform-owned routing and short-lived resource authorization."
kind: "package-reference"
---

# @actvero/dsh-model-gateway

English | [中文](README.zh.md)

## Summary

Choose models authorized for the current desktop account. With AMS, the Host receives member-specific model IDs, display information and declared capabilities. Electron Main checks the catalog and sends the streaming request. AMS output limits bound explicit requests. Ordinary turns leave the output size to the provider. Missing budgets and per-minute token or request limits have separate errors. Cancellation closes the corresponding stream. A missing end marker reports an error without automatic replay by the adapter.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

The [Actvero desktop composition](../../../actvero/README.md) mounts the plugin beside the native `llm` service. Select the platform provider in the model picker after connecting an eligible account. The platform owns endpoint and model access settings; this plugin accepts an empty configuration object and exposes no editable provider credential fields.

By default the desktop reads branding from AMS at `platform.defaultUrl`. After enterprise sign-in, Main uses a device token to check membership, models and usage. Selecting an enterprise model sends conversation context, selected attachments, tool definitions and results to this AMS chat endpoint for routing. Automatic session titles can generate an additional request with an output limit of 256 tokens. If the cached directory lacks a budget plan, the desktop refreshes it before sending the chat request. Model IDs derive from the service, member and route. Local mode suspends enterprise calls. Personal models continue using their configured providers. Encrypted `ams-*.enc` files in the app user data directory hold credentials and the last catalog. Signing out clears local authorization and retains local conversations. On the original platform the Host uses short-lived `llm:catalog` and `llm:<model-uuid>` tokens.

<a id="understand-the-implementation"></a>

## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The [adapter](src/index.ts) maps platform chat models to DSH model metadata, prepares a resource-specific route and converts native messages and tool schemas to OpenAI-compatible requests. Responses are converted from SSE or buffered JSON into native text, reasoning, tool-call, usage and finish chunks. Desktop account changes invalidate the Host catalog and prompt the model selector to reload it, including after first sign-in.

The catalog exposes the chat operation’s declared structured output capability. Requests with `structuredOutput` forward it as a strict `response_format.json_schema`.

Image messages use the attachment service to obtain bounded request bytes. File attachments are represented by their native text handles. Cancellation and platform HTTP failures propagate as native LLM errors.

</details>

<a id="model-experience"></a>

## Model Experience

### Platform chat requests

#### What the model sees

The selected platform model receives the native system prompt, conversation messages and supported images through `messages`, plus enabled tool schemas through `tools`. Account screens, catalog browsing and login credentials do not become prompt content. Returned text, reasoning and tool calls follow the normal DSH recording path.

#### Token effect

Prompt text, history, tool schemas and image content contribute to the selected model's request. Catalog refresh creates no generation request. Reported usage comes from the platform response; available cached-input counts are separated from uncached input.

#### KV Cache effect

Catalog browsing changes no prompt prefix. Model selection, conversation content and enabled capabilities can change later requests; cache reuse depends on the selected platform provider.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The adapter requires the Actvero desktop IPC bridge and an available platform account. Standalone Host processes have no platform adapter.
- The transport implements OpenAI-compatible chat generation. Catalog entries outside the supported chat operation do not establish support for other model protocols or media-generation APIs.
- Image requests require the native attachment service. The platform controls model access and the lifetime of resource tokens.

<a id="dev-note"></a>

### Dev Note

Verification of real-account model access belongs to the owning Actvero deployment; repository documentation checks do not exercise that external service.
