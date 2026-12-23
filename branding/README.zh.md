# 定制桌面品牌

[English](README.md) | 中文

发行维护者可以为不同组织设置桌面应用的名称、图标和 AMS 地址。默认构建仍读取 [Actvero 配置](../actvero/product.json)。只有显式指定 `CONFIG` 或 `--config`，构建才会使用这里的配置。

## 准备配置

1. 在仓库根目录将[示例配置](product.example.json)复制为 `branding/product.json`。已有配置时直接编辑。
2. 设置 `product` 下的名称、版本和标识。独立安装的产品使用不同的 `id` 和 `applicationId`。升级同一产品时保留这两个值。
3. 将示例域名替换为实际的 AMS 地址，核对签发方、客户端 ID 和个人中心地址。按需修改或移除 `assistant.identityPrompt`。
4. 将图标、标志和字标放入 `branding/assets/local/`。图片路径相对于配置文件填写，例如 `assets/local/icon.svg`。

Git 忽略 `branding/product.json` 和 `branding/assets/local/`。安装包会包含所选配置中的公开信息和图片，请勿填入密码、令牌或密钥。登录时 AMS 可以提供企业标志和文案，应用标识和本机数据目录仍由发行配置决定。

## 验证与打包

在 Apple 芯片的 Mac 上安装仓库依赖后，从仓库根目录执行预检。

```sh
make package-check TARGET=mac-arm64 FORMAT=dmg CONFIG=branding/product.json
```

预检只检查配置和工具链。确认产品名称、地址和输出目录后，执行以下命令生成安装包。

```sh
make package TARGET=mac-arm64 FORMAT=dmg CONFIG=branding/product.json
```

其他平台、字段说明和产物校验见[桌面构建指南](../actvero/docs/building/README.zh.md)。需要在本机通过表单管理多份预设时，使用[可视化构建器](../actvero/docs/building/BUILDER.zh.md)。
