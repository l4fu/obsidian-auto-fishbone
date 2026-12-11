# AGENTS.md — ob-bone 插件开发指南

> 本文件是给在本仓库中工作的 AI Agent / 开发者看的**项目约定与执行指南**。
> 任何实现都必须同时满足两部分要求：**Obsidian 官方插件创建规范**（第 2–4、9 节）与**本项目鱼骨图功能需求**（第 1、6、7 节）。
> 动手前先读完本文和 `docs/` 下的参考物料；有冲突时以官方文档为准，并在提交说明中指出冲突点。

---

## 1. 项目概述

- **目标**：开发一个独立 Obsidian 插件，在笔记库中根据"筛选条件"自动生成鱼骨图（fishbone diagram），风格参考 AI 发展史鱼骨图。
- **核心诉求（来自 `docs/鱼骨效果模型.html` 顶部设计方案注释）**：
  1. 脱离官方 Canvas 插件，**自建插件 + 自有存储格式**；
  2. **兼容性硬约束**：把生成文件的文件名改回 `.canvas` 后，官方 Canvas 插件必须能正常打开该图；
  3. 支持两类造型并可切换：**推演型**（鱼头在左、向外发散）与**汇聚型**（鱼头在右、向左收束）；
  4. 筛选条件是组织逻辑而非强校验：各子轴条件之间取**合集**，不取交集。
- **参考物料**（`docs/`，只读，不要修改）：
  - `鱼骨效果模型.html`：可直接运行的原型，含完整数据结构、两种渲染算法、配色主题；
  - `鱼骨效果原始参考.jpg`：视觉效果参考图。
- **命名**：仓库名 `ob-bone`（bone = 鱼骨），当前 `manifest.json` 中插件 id 为 **`ob-fishbone`**（不得包含 `obsidian`）。命令 id 由 Obsidian 自动加 `ob-fishbone:` 前缀，测试与文档中引用命令须用此前缀。

---

## 2. 开发环境与前置条件（官方要求）

- 安装 **Git**、**Node.js 本地开发环境**、代码编辑器（推荐 VS Code）。
- **绝不在主 vault（笔记库）中开发插件**：插件 bug 可能导致笔记数据被意外改写。必须创建一个**专用的空 vault** 用于开发。
- 插件源码仓库可放在任意位置，但**调试时**必须把构建产物放入开发 vault 的 `<vault>/.obsidian/plugins/ob-bone/` 目录。
- 推荐以官方模板起步：`git clone https://github.com/obsidianmd/obsidian-sample-plugin.git`，随后**删除全部 sample code** 再提交（发布审核要求）。

---

## 3. 技术栈与构建配置

- **语言**：TypeScript（插件源码 `main.ts`），编译目标为 `main.js`。
- **打包**：esbuild，配套 `esbuild.config.mjs`。官方模板的 `npm run dev`（监听重建）与 `npm run build`（生产构建）脚本应保持可用。
- **样式**：`styles.css`，仅在确实需要自定义样式时提供。
- **Obsidian API**：通过 `obsidian` npm 包（`tsconfig.json` 中以 `devDependencies` / `peerDependencies` 方式声明），不要直接引用内部私有 API。
- 常用依赖：`typescript`、`esbuild`、`@types/node`、`tslib`、`builtin-modules`、`obsidian`。
- **Node.js / Electron API 仅桌面端可用**（`fs`、`crypto`、`os`、`path` 等）。若插件用到其中任何一个，必须在 `manifest.json` 中设 `isDesktopOnly: true`；否则优先用 Web API 替代（`SubtleCrypto`、`navigator.clipboard` 等）以保持移动端可用。

---

## 4. 目录结构与必需文件

**源码仓库根**：
```
ob-bone/
├── agents.md               # 本文件
├── manifest.json           # 必需：插件元数据
├── main.ts                 # 必需源码：Plugin 子类入口
├── styles.css              # 可选：样式（Obsidian 会随插件加载）
├── esbuild.config.mjs      # 构建脚本
├── package.json / package-lock.json
├── tsconfig.json
├── versions.json           # 版本 -> minAppVersion 映射
├── README.md               # 发布必需：用途 + 用法
├── LICENSE                 # 发布必需
└── docs/                   # 参考物料（只读）
```

**开发 vault 内**（构建产物，通常软链或复制）：
```
<dev-vault>/.obsidian/plugins/ob-bone/
├── main.js                 # 编译产物，Obsidian 实际加载
├── manifest.json
└── styles.css              # 可选
```
目录名必须与 `manifest.json` 的 `id` 完全一致。

### manifest.json 字段规范

| 字段 | 要求 |
|---|---|
| `id` | 唯一标识，不含 `obsidian`，跨已发布插件唯一；建议 `ob-bone` |
| `name` | 人类可读名称 |
| `version` | 仅 `x.y.z` 语义化版本 |
| `minAppVersion` | 最低兼容 Obsidian 版本；不确定时用最新稳定版号 |
| `description` | ≤ 250 字符，以句号结尾，以动作语句开头（如 "Generate fishbone diagrams from..."），避免 emoji 与特殊字符，"Obsidian"/"Markdown" 等专名大小写正确，避免 "This is a plugin" |
| `author` | 作者名 |
| `authorUrl` | 可选 |
| `fundingUrl` | 可选，且只能指向资金支持服务；不接受捐赠则删除该字段 |
| `isDesktopOnly` | 见第 3 节 |

> 修改 `manifest.json` 后必须**重启 Obsidian** 才能生效。

---

## 5. 核心架构约定

- 入口类继承 `obsidian.Plugin`，只实现生命周期所需方法：
  - `onload()`：注册命令、ribbon 图标、视图、设置、事件监听等**全部初始化逻辑**；
  - `onunload()`：释放 `onload()` 中创建的资源（DOM、事件、定时器、订阅），避免卸载后影响性能。
- **命令注册**：`command.id` 中**不要**再手写插件 id 前缀，Obsidian 会自动加 `ob-bone:` 前缀。
- **DOM / 视图**：渲染在 Obsidian 提供的容器内进行，卸载时移除自己创建的 DOM 节点。
- **主题适配**：颜色、间距、字号一律使用 Obsidian CSS 变量（如 `--background-primary`、`--text-normal`、`--interactive-accent`），不要硬编码浅色主题色值；参考模型里的主题色 `theme{bg,border,text}` 需映射为可适配明暗主题的写法。
- **数据模型**（迁移自 `docs/鱼骨效果模型.html`，保持字段语义一致）：
  ```ts
  interface FishboneItem { label: string; text: string; }
  interface FishboneStage {
    id: string;
    type: 'up' | 'down';            // 子骨位于主轴上方/下方
    theme: { bg: string; border: string; text: string };
    title: string;                  // 子轴筛选条件
    items: FishboneItem[];          // 命中该条件的笔记
  }
  ```
- **渲染分层**：沿用原型的两层结构——底层 SVG 负责主轴/大骨/虚线连线，上层 DOM 卡片负责节点内容；两种造型分别实现 `renderExpansion()`（鱼头在左）与 `renderConvergence()`（鱼头在右），切换时先清空两层再重绘。
- **存储格式**：设计自有扩展名；**文件正文必须采用 Obsidian Canvas 的 JSON 结构**，使得改回 `.canvas` 后缀后官方 Canvas 插件能打开（第 1 节兼容性硬约束）。写文件统一用 `Vault` API（`vault.create/Modify` / `FileManager`），遵循 Obsidian 的数据读写规范，不要直接裸写 `fs`。

---

## 6. 功能需求（来自设计方案）

1. **筛选条件**：支持文本搜索、属性字段（frontmatter）、文件路径、标签等查询语句；主轴与每个子轴各有独立条件。
2. **条件关系**：子轴之间互不依赖，取**合集**而非交集——这是**生成时的组织逻辑**，不要把它实现为对已有文件的强制校验规则。
3. **交互流程**：设置主轴条件 → 设置子轴 1..N 条件 → 切换造型 → 可随时编辑各子轴条件；条件在主轴最外侧（鱼头/子骨末端）体现。
4. **布置约定**：
   - 笔记与主轴产生关联的时间即其链接到主轴的时间；
   - 同一子轴下的笔记按**时间顺序从远端向主轴端**排列；
   - 命中笔记之间若存在双链关系，则**增加两者连线**；
   - 不同子轴的文档与主轴关联时，只向主轴连**一条虚线**。
5. 原型的交互按钮文案（推演型 / 汇聚型）、双模式切换逻辑可作为 UI 参考。

---

## 7. 编码与 UI 规范

- 使用 `obsidian` 包提供的 API（`Notice`、`Plugin`、`Modal`、`SettingTab`、`ItemView`、`Vault` 等），避免依赖 Obsidian 未公开的内部实现。
- 所有用户可见文本支持中英文时统一管理，避免散落硬编码。
- 异步操作（读取 vault 文件、解析链接）注意 `async/await` 与异常兜底，失败时用 `Notice` 给出可读提示。
- 不要改动 `docs/` 下任何文件；它们是需求与视觉参考的唯一来源。
- 每次改动源码后按第 8 节重载验证，确认无 console 报错再提交。

---

## 8. 构建、调试与重载

```bash
npm install       # 首次安装依赖
npm run dev       # 监听源码变化并自动重建 main.js
npm run build     # 生产构建（发布前执行）
```
- 构建产物输出到开发 vault 的 `.obsidian/plugins/ob-bone/`。
- **重载插件**（改动 `main.js` / `styles.css` 后）：命令面板（Ctrl/Cmd+P）执行 `Reload app without saving`，或在 Community plugins 面板禁用再启用；也可安装 Hot Reload 插件自动重载。
- 改动 `manifest.json` 必须**重启 Obsidian**。
- 调试控制台：Windows/Linux `Ctrl+Shift+I`，macOS `Cmd+Option+I`。

---

## 8.1 测试策略（测试金字塔 — 强制）

测试独立放在 `test/` 目录，禁止散落到 `src/`：

| 层级 | 占比 | 目标 | 工具 | 目录 |
|---|---|---|---|---|
| 单元测试 | ~60% | 纯函数 / 工具 / 业务逻辑，不依赖 Obsidian 运行时 | Vitest + `obsidian-test-mocks` | `test/unit/` |
| 集成测试 | ~25% | 插件与 Obsidian API 交互（命令注册、视图创建、文件读写） | Vitest + `obsidian-integration-testing` | `test/integration/` |
| E2E 测试 | ~15% | 完整用户工作流（打开设置 → 改选项 → 验证 Vault 状态） | WDIO Obsidian Service | `test/e2e/` |

**运行门槛（AI Agent 必须遵守）**：
- **每一次代码修改或改进后**，至少运行 `npm run test:integration`（集成测试）；
- **每次修改后**运行 `npm test`（单元测试 + 覆盖率），必须全绿才能提交；
- **每次发版 / 版本升级**（tag 或发布前）必须运行 `npm run test:e2e`，全绿才能发布；
- 需要完整回归时用 `npm run test:all`（unit → integration → e2e）。

**配置要点**：
- 单元测试：`vitest.config.ts` 中 `setupFiles: ['obsidian-test-mocks/vitest-setup']` 自动 patch 原型与全局并 mock `obsidian`；**必须**配 `resolve.alias`（`^obsidian$` → `obsidian-test-mocks/obsidian`）和 `environment: 'jsdom'`，否则分别报 “Failed to resolve entry for package obsidian” 和 “document is not defined”。
- 测试代码类型检查用 `npm run test:typecheck`（`tsconfig.test.json`，排除旧 smoke/preview/obsidian-mock 脚本）；提交前与单测一起跑。
- 集成测试：`vitest.integration.config.ts` 用 `globalSetup: ['obsidian-integration-testing/vitest-global-setup-plugin']`，`fileParallelism: false` 串行避免实例争抢；通过 `evalInObsidian({ input, callback, vaultPath })` 把回调序列化进真实 Obsidian 执行，`callback` 必须自包含（只能引用 `input` 传入的值），回调参数含 `{ app, obsidianModule, ...input }`。临时 vault 用 `getTemporaryVault()`（从 setup 入口导入）。旧版资料的 `args` / `fn` 是 1.x 的写法，当前 10.x 已废弃。
- E2E：`wdio.conf.mts` 由 `wdio-obsidian-service` 下载并沙箱运行 Obsidian，`plugins: ["."]` 加载本仓库构建产物；CI 中 macOS/Windows 自带 GUI 会话，Linux 需 `xvfb-run`。
- 集成测试由 `obsidian-integration-testing` **自动下载并启动隔离的 Obsidian 实例**（实测拉起 1.15.1，无需本机预装）；`test:integration` 脚本先跑 `test/scripts/prepare-build.mjs` 生成 `dist/dev/{main.js,manifest.json,styles.css}`，harness 只认 `dist/dev` 或 `dist/build`，根目录 main.js 不够。
- E2E 由 `wdio-obsidian-service` 自动下载沙箱 Obsidian（需 GUI 会话，CI 用 macOS/Windows runner，Linux 用 xvfb-run）。Node.js ≥ 22。
- 版本锁定（2026-12-09 实测可用组合，勿单独升级）：`vitest` 4.1.10 + `@vitest/coverage-v8` 4.1.10 + `obsidian-integration-testing` 10.0.0 + `obsidian-test-mocks` 8.2.0 + `@codemirror/state`/`@codemirror/view`/`moment`（test-mocks 的 peer）；`obsidian-integration-testing` 16+/18+ 仅支持 Vitest 5，会与项目 esbuild 0.25 冲突。
- 单元测试配置要点：`obsidian` 是纯类型包（无 JS 入口），`vitest.config.ts` 用 `resolve.alias` 把 `^obsidian$` 指向 `obsidian-test-mocks/obsidian`，且 `environment: 'jsdom'`（setup 会 patch document/HTMLElement）。
- 共享测试数据放 `test/fixtures/`，E2E 沙箱 vault 放 `test/vaults/`。
- 覆盖率报告输出到 `coverage/`（已 gitignore）。

---

## 9. 发布检查清单

- [ ] 仓库根目录包含 `README.md`、`LICENSE`、`manifest.json`；
- [ ] 已从源码中**移除全部 sample code**；
- [ ] `manifest.json` 的 `version` 为 `x.y.z`，`minAppVersion`、`description` 等字段符合第 4 节规范；
- [ ] `versions.json` 已更新版本映射；
- [ ] GitHub Release 的 Tag 版本与 `manifest.json` 的 `version` 一致；
- [ ] Release 附带二进制资源：`main.js`、`manifest.json`、`styles.css`（可选）；
- [ ] 遵守 Obsidian Developer policies 与插件提交要求（见参考资料）；
- [ ] 通过 community.obsidian.md 提交，且 `id` 未被占用、不含 `obsidian`。

---

## 10. 参考资料

- Obsidian 官方开发文档：<https://docs.obsidian.md/>
- 构建第一个插件：<https://docs.obsidian.md/plugins/build>
- 插件结构（生命周期）：<https://docs.obsidian.md/plugins/anatomy>
- 开发工作流：<https://docs.obsidian.md/plugins/workflow>
- 提交插件：<https://docs.obsidian.md/plugins/releasing/submit-plugin>
- 提交要求：<https://docs.obsidian.md/community-directory/submission-requirements-for-plugins>
- 官方示例仓库：<https://github.com/obsidianmd/obsidian-sample-plugin>
