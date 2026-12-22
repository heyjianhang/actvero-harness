# Agent Note: Device authorization for AMS member models

Status: implemented

English | [中文](2026-12-22-actvero-ams-member-models.zh.md)

## Problem

AMS grants and bills model access per employee. Employees can share route names. Switching accounts must not charge a different employee for a prior conversation's model selection.

## Decision

Electron Main uses the system browser and PKCE to sign in and checks the device and catalog. The default build fetches branding from the configured AMS. Once signed in, Main uses device credentials to refresh permissions and usage and derives stable model IDs from the service, employee and route. The Host selects a catalog ID. Main checks that selection, sends conversation and tool context to the fixed AMS chat endpoint and streams the result to the Host. Switching accounts cancels pending calls. Local mode suspends enterprise calls. Signing out clears the stored grant. See the [model gateway](../../../../packages/actvero/model-gateway/README.md).

## Alternatives considered

**Reuse per-model grants from the original platform.** An AMS member credential also grants access to other employee endpoints. Passing it to the Host would widen access. Proxying chat through Main restricts calls to known paths.

**Restore previous permissions offline.** A cached catalog cannot reflect revocation. The desktop keeps an encrypted cache offline and waits for online authorization before restoring enterprise models.

## Consequences

The adapter reports an interrupted stream and leaves retries to the member because the upstream request might already be billed. Isolated tests cover login, renewal, revocation, cross-account selection and streaming. Deployment acceptance requires checking the AMS bill for a member with a budget.
