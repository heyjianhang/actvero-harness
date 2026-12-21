---
description: "Open interactive MCP tool results in Web and Desktop conversations, approve App requests and revisit the initial result while the server is offline."
kind: "package-reference"
---

# MCP Apps in conversations

English | [中文](README.zh.md)

## Summary

Open interactive MCP tool results in Web and Desktop conversations, approve App requests and revisit the initial result while the server is offline.

## Table of Contents

- [Use an App](#use-an-app)
- [Server integration](#server-integration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-an-app"></a>

## Use an App

Enable a [connector](../connectors/README.md) for this conversation or configure the [MCP client](../../mcp/mcp-client/README.md). Ask the assistant to call a tool with a UI. Hover over the inline App and select Full screen at the upper right to enlarge it. You can also press Tab to focus the button, then press Enter. On touchscreens the button stays visible. Use the close button above the App, click the backdrop or press Esc to return to the conversation without losing the current state. Reloading the page restores the initial tool result.

Check the server and payload before allowing a tool call, resource read, external HTTPS link, embedded file download, message or context update. Allow once applies to the current request. A message starts a follow-up turn. Context updates wait for the next model step.

<a id="server-integration"></a>

## Server integration

Declare a `ui://` address in the tool’s `_meta.ui.resourceUri`. The Host also accepts `_meta["ui/resourceUri"]`. Return the same URI, the MIME type `text/html;profile=mcp-app` and UTF-8 text or Base64 data from `resources/read`. Set `_meta.ui.visibility` to `["app"]` for App-only tools.

The Host stores HTML, resource policy, arguments and App results in a file attachment referenced by the conversation. The complete snapshot is limited to 5 MiB. Retain attachments when archiving a session. The sandbox has an opaque origin. Resources and connections can use App-declared HTTPS origins. External assets may be unavailable offline.

<a id="model-experience"></a>

## Model Experience

### App messages and context

#### What the model sees

The model retains the ordinary tool result. App HTML and the result’s top-level `_meta` stay out of automatic model input. Approved messages and context include an external App data label in the conversation log.

#### Token effect

Approved messages and context use input tokens when the model receives them. Expanding the App or reloading the saved snapshot makes no model request.

#### KV Cache effect

An App message appends to the conversation. Changing the tools visible to the model can change the cached request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- If a resource is missing, oversized or has an incompatible MIME type, expand the process to see the ordinary result. Reloading cannot recover lost attachments. After disconnection, endpoint replacement or loss of access, the original attachment can still display the initial data. Restore access and run the tool again to create a new live card.

<a id="dev-note"></a>

### Dev Note

`captureTimeoutMs` sets the UI resource timeout and defaults to 15 seconds. Run `pnpm run test:web:built apps/web/tests/actvero-mcp-apps.snapshot.ts` in a built workspace to exercise the local example.
