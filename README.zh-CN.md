# TextFold to Zotero Plus

[English](README.md) · 简体中文

TextFold to Zotero Plus 将 [TextFold](https://github.com/chenxiachan/textfold) 中的高亮、评论和提问同步到 [Zotero](https://www.zotero.org/) 文献库。能在匹配的 PDF 中准确定位选区时，会生成 Zotero 原生高亮。其他情况会在对应文献条目下创建子笔记。

本项目基于 [Jakende 的 TextFold to Zotero v1.1.0](https://github.com/Jakende/textfold-zotero-sync/releases/tag/v1.1.0) 独立维护，保留上游 Git 提交历史。

## Plus 新增功能

| 功能 | 使用场景 |
| --- | --- |
| 界面本地化 | 支持简体中文、英文和德文，跟随 Zotero 界面语言，其他语言使用英文。 |
| 补全 Zotero 关联 | 识别记录在 TextFold 书库总表里的关联。例如通过 Zotero 打开过的在线论文，即使文章自己的元数据缺少关联字段，也能同步。目标不唯一时会提示。 |
| 导入 TextFold 中非 Zotero 来源的文章 | 支持将从 arXiv、网页链接或本地文件等来源加入 TextFold 的文章批量导入 Zotero 指定分类。分类可按层级浏览或搜索。如果 Zotero 已收录该文章，也可以直接关联已有条目。 |
| 精确同步 PDF 选区 | 结合上下文定位短词，避免把选中的术语自动扩大成整句。无法可靠对应到 PDF 的局部选区在首次导入时会保存为子笔记，例如无法对应到原文词汇的翻译片段。 |
| 多语言标签配色 | 一条颜色规则可包含多个关键词，以可删除的标签块展示。可设置默认高亮色，笔记末尾的标签决定规则色。 |
| 同步反馈 | 设置页显示本次处理的笔记数量和需要查看的冲突。 |

## 运作流程

```mermaid
flowchart LR
    accTitle: 从 TextFold 笔记到 Zotero
    read["在 TextFold 中添加高亮、评论或提问"] --> link{"已关联 Zotero 条目？"}
    link -->|是| locate{"能在对应 PDF 中找到选区？"}
    link -->|否| choose["选择目标分类或关联已有条目"]
    choose --> locate
    locate -->|是| highlight["生成 Zotero PDF 高亮"]
    locate -->|否| note["在 Zotero 文献条目下保存子笔记"]
```

## 安装

支持 Windows 和 macOS 上的 **Zotero 桌面版 10.0.x**。上游以 **TextFold 0.10.57** 为兼容基线。两个平台使用同一份 XPI。

1. [从源码构建 XPI](#构建与测试)，然后在 Zotero 打开「工具 → 插件」。
2. 将 `dist/` 下构建好的 `TextFold-Zotero-Sync-Plus-*.xpi` 拖入插件窗口。
3. 通过「工具 → TextFold → Zotero → 设置与状态…」打开设置页。

Plus 使用独立的插件 ID，沿用 Zotero 配置目录下的 `textfold-zotero-sync` 数据。从上游插件或仍使用上游 ID 的旧本地版本切换时，请先停用旧插件。使用同一个 Zotero 配置文件时，Plus 可以接续原有配色设置和同步记录。已安装 Plus 的用户可在 Zotero「工具 → 插件」的齿轮菜单中选择「检查更新」。

## 同步已关联 Zotero 的文章

1. 从 TextFold 的「Zotero 文献库」打开文章，添加高亮、评论或提问。
2. 在 Zotero 点击「工具 → TextFold → Zotero → 立即同步」。在 PDF 阅读器中查看高亮，或在文献库展开条目查看子笔记。
3. 希望后台同步时，在设置页中开启「自动同步」。

## 导入 TextFold 中非 Zotero 来源的文章

1. 打开「设置与状态… → 未关联的 TextFold 文章」，点击「查看待导入文章」，勾选所需文章。
2. 打开「目标分类」，按层级展开或搜索分类名。选中后可核对完整路径。如果已在 Zotero 左侧选了可写的分类，插件会建议该分类。
3. 点击「加入所选分类」。新建条目时必须指定一个可写的具体分类。目标库内按 DOI、arXiv ID 或来源网址唯一匹配到已有条目时，会复用条目并保留其原有分类。新建条目时，如果本机有 PDF 且文献库允许写入附件，也会一并导入。
4. 如果 Zotero 已收录同一篇论文，也可只勾选一篇，点击「关联已有条目…」手动选择。已有条目的分类会保留。

关联完成后，插件会同步已有笔记。之后即使移动文献的分类，后续同步仍会找到原条目。

## 设置标签颜色

在「标签颜色」中点「添加颜色规则」，输入 `方法` 或 `method`，按回车生成标签块。可以一次粘贴用逗号或空格分隔的多个词。选中颜色后点「保存」。「默认高亮色」用于末尾没有匹配标签的高亮，也适用于没有评论的纯高亮。

<img src="docs/assets/zotero-settings.png" width="780" alt="Zotero 设置页，显示多关键词配色、默认高亮色和同步选项">

在 TextFold 笔记末尾加上带 `#` 的标签，既可以在正文后空一格，也可以单独写在最后一行：

```text
复现时对照消融实验中的观测窗口。
#方法 #复现
```

同一条笔记有多个末尾标签时，从左到右采用第一个命中颜色规则的标签。Zotero 评论会保留原来的 `#标签` 文本，正文和末尾识别到的标签也会同步成可搜索的 Zotero 标签。

```mermaid
flowchart LR
    accTitle: TextFold 标签如何决定 Zotero 高亮颜色
    note["TextFold 评论"] --> match{"末尾有标签命中颜色规则？"}
    match -->|有| rule["使用第一个命中标签的颜色"]
    match -->|无| fallback["使用默认高亮色"]
    note --> tags["评论保留原有 #标签<br/>并同步为 Zotero 标签"]
```

## 数据与同步行为

- 插件读取本机 TextFold 数据。可在设置中选择包含 `papers` 的文件夹。Windows 默认位置为 `%LOCALAPPDATA%\TextFold`，macOS 为 `~/Library/Application Support/TextFold`。也支持 `TEXTFOLD_DATA`。
- 重复同步会更新同一个 Zotero 条目。在 Zotero 中手动编辑过的标注会保留并提示冲突。在 Zotero 删除的条目保持删除。在 TextFold 删除笔记会保留已写入的 Zotero 副本。
- 原生标注由 Zotero 保存。可通过 Zotero 导出带标注的 PDF 副本。插件不发送 AI 请求，Zotero 云同步由自己的设置决定。

## 构建与测试

在仓库根目录使用 Python 3.9+ 构建，使用 Node.js 22 运行测试：

```sh
python build.py
node --test core.test.cjs platform.test.cjs
```

XPI 输出到 `dist/`。GitHub Actions 会构建 XPI 用于验证，并在 Windows 下用独立的 Zotero 配置运行集成测试。发布 GitHub Release 时，先构建并上传 XPI，再将版本号、下载链接和 SHA-256 登记到 [`updates.json`](updates.json)。

## 致谢与许可证

原插件由 **[Jakende](https://github.com/Jakende)** 开发。Plus 由 **[QAbot-zh](https://github.com/QAbot-zh)** 维护。PDF 定位实现参考了 Yile Wang 及贡献者的 [LLM-for-Zotero](https://github.com/yilewang/llm-for-zotero)。

本项目依据 [GNU AGPL v3](LICENSE) 分发。原作者致谢和修改说明见 [NOTICE](NOTICE)。
