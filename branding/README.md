# Desktop branding

English | [中文](README.zh.md)

Release maintainers can configure the application name, artwork and AMS addresses for each organization. Builds default to the [Actvero configuration](../actvero/product.json). Select this directory's configuration explicitly with `CONFIG` or `--config`.

## Prepare a configuration

1. From the repository root, copy the [example configuration](product.example.json) to `branding/product.json`. If the file exists, edit it in place.
2. Set the name, version and identifiers under `product`. Give separately installed products distinct `id` and `applicationId` values. Keep both identifiers stable when upgrading the same product.
3. Replace the example domain with the deployment's AMS addresses. Check the issuer, client ID and account portal. Edit or remove `assistant.identityPrompt` as needed.
4. Put the icon, logo and wordmark in `branding/assets/local/`. Specify paths relative to the configuration file, such as `assets/local/icon.svg`.

Git ignores `branding/product.json` and `branding/assets/local/`. The installer embeds the selected public settings and artwork. Keep passwords, tokens and keys out of the configuration. AMS can supply the organization logo and sign-in copy. The distribution configuration determines the application identity and local data directory.

## Check and package

On an Apple silicon Mac with the repository dependencies installed, run the preflight check from the repository root.

```sh
make package-check TARGET=mac-arm64 FORMAT=dmg CONFIG=branding/product.json
```

The preflight checks only the configuration and toolchain. After verifying the product name, addresses and output directory, build the installer.

```sh
make package TARGET=mac-arm64 FORMAT=dmg CONFIG=branding/product.json
```

See the [desktop build guide](../actvero/docs/building/README.md) for other platforms, configuration fields and artifact verification. Use the [visual builder](../actvero/docs/building/BUILDER.md) to manage multiple presets through a local form.
