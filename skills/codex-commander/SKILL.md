---
name: codex-commander
description: >-
  Use when the user wants Gemini to act as the lead commander, task orchestrator,
  and frontend UI/UX aesthetics owner while delegating backend logic, heavy coding,
  refactoring, or testing tasks to the local OpenAI Codex CLI (`codex exec`),
  including multi-worker parallel execution via `--worktree`.
---

# Gemini 总指挥 + 前端审美 / Codex 多 Worker 并行协作规范

本 Skill 确立 **Gemini（总指挥 + 前端审美总监 + 验收官）** 与 **Codex CLI（主力执行 Worker，走 ChatGPT 订阅，可多开并行）** 的协作流程，并与侧边栏 **`codex-panel`** 实时同步状态。

## 1. 铁律与分工边界

> [!IMPORTANT]
> **前端审美与视觉主控权铁律（绝对不可让渡）：**
> 凡是涉及用户界面的项目，**视觉基调、设计规范（Design Tokens/配色/字体/间距/圆角/动效）与核心页面布局必须由 Gemini 亲自定调并编写落盘**。严禁把“整个前端 UI 从零交给 Codex 自由发挥后再修”。派发给 Codex 的任务指令中，必须明确写死禁止修改前端样式与布局文件（除非仅按 Gemini 指定的精确类名/插槽补全数据绑定）。

### Gemini 负责（不可外包的核心决策）
1. **架构与任务拆解**：定义目录结构、前后端接口契约（API Schema / TypeScript 类型）、拆分独立可并行的子任务。
2. **前端审美与 UI/UX 把控（全权定调）**：
   - 先行确立并写好设计系统（配色体系、字体层级、留白节奏、质感细节、动效与响应式骨架）。
   - 亲自编写核心前端页面与视觉组件；只有当页面视觉结构已由 Gemini 固定后，才允许 Codex 在受限插槽内接入 API 数据或状态逻辑。
   - 完成后务必启动本地服务并用浏览器预览实际渲染效果，亲自把关视觉验收与精修。
3. **代码验收与可控合并**：后台 `dispatch.mjs` 任务完成后会通过 `run_command` 通知唤醒 Gemini，由 Gemini 审阅 `git diff`、人工确认并合并 `--worktree` 分支及运行构建/测试验证（侧边栏面板亦提供「交给 Gemini」手动转交按钮）。

### Codex CLI 负责（主力重活执行，支持多开）
1. **后端与业务逻辑**：API 路由、数据模型、状态管理、算法/数据处理、脚本工具。
2. **批量工程与测试**：多文件重构、单元测试编写、编译/Lint/测试报错修复。
3. **受约束的前端填充**：仅在 Gemini 划定的文件范围和视觉规范内补充数据绑定；**严禁擅自推翻或覆盖 Gemini 定下的样式与设计文件**。

---

## 2. 标准指挥工作流

### Step 1：确认环境与模型选择
* 通过 `codex login status` 确保已使用 ChatGPT 订阅登录（`Logged in using ChatGPT`）。
* 根据任务复杂度为每个 Worker 指定合适模型与推理强度：
  * 复杂后端架构 / 核心算法：`-m gpt-6.2-sol`（默认）或 `-c model_reasoning_effort="max"` / `"high"`
  * 常规接口 / 单元测试 / 批量样板：`-m gpt-6.2-astra` 等轻量模型以节省 GPT 订阅配额

### Step 2：定契约、定前端基调（Gemini 亲自做）
* 派发任务前先明确：模块边界、类型契约、各 Worker 负责的互斥文件/目录范围。
* 若含前端，先由 Gemini 落盘基础样式与布局骨架，再派发数据联动任务。

### Step 3：通过同步脚本派发单个或多个并行 Worker
**优先使用插件内置调度脚本**（自动调用 `codex exec --json` 并将实时进度同步到侧边栏 `codex-panel`）：

```bash
node ~/.gemini/config/plugins/codex-panel/skills/codex-commander/scripts/dispatch.mjs \
  --cwd "<PROJECT_DIR>" \
  --title "<任务短标题>" \
  --model "gpt-6.2-sol" \
  --effort "high" \
  --worktree \
  --structured \
  --prompt "<STRUCTURED_TASK_PROMPT>"
```

常用参数：
* `--worktree`：开启独立 Git worktree 隔离（**多开并行时强烈建议开启**，由插件显式创建受管 worktree，避免不同 Worker 互相踩文件）。
* `--batch <BATCH_ID>`：为同批次并行派发的多个 Worker 绑定统一批次标识，便于面板和自动通知精确判断同批次是否全部完成。
* `--structured`：自动附带 `--output-schema`（[report-schema.json](./scripts/report-schema.json)），强制 Codex 结束时返回标准 JSON 交卷报告（`status` / `modifiedFiles` / `commandsRun` / `checksPassed` / `blockers`），大幅降低验收歧义。
* `--review --uncommitted`（或 `--review --base main`）：以只读对抗式审查模式启动 `codex exec review`，专门用来交叉审校已完成代码中的竞态、边界缺陷或安全隐患。
* `--resume <THREAD_ID>` 或 `--worker <WORKER_ID>`：在已有会话上继续追问或修错。
* `--sandbox workspace-write|read-only`：默认 `workspace-write`（自动对应 `--approve-for-me` 沙盒授权，不可与 `-s` 同时传递）。
* `--image <PATH>`：附带 UI 设计图或截图给 Codex 参考。

**多开并行与自动接管铁律**：
* 同时并发启动 **2～3 个** 后台 `dispatch.mjs` 命令即可实现 Swarm 式多开并行；并发过多容易触发 GPT 订阅限流。
* **强制后台唤醒参数**：调用 `run_command` 启动 `dispatch.mjs` 时，**必须**使用 `WaitMsBeforeAsync: 500`、`IsDaemon: false`（严禁设为 `true`，否则不会在退出时触发主对话自动唤醒）并设置 `NotificationTimeoutSeconds: 300`（防止长任务静默无反馈）。
* **派单可见性联动**：派发 Worker 时同步更新 `update_steps` / `update_focus`，并在本会话首次派单时调用 `codex-panel_panel` 的 `open_codex_panel`（传入当前 `cwd`），让用户可在侧边栏直接观察实时进度条、运行事件流和完成横幅。
* **派单后静候与自动接管**：所有本批次并行 `dispatch.mjs` 启动后，简要告知用户已派发哪些 Worker 及其职责，然后**立即结束当前回合**（严禁循环轮询或 `sleep`），等待系统后台任务完成通知或侧边栏 `[自动通知]` 唤醒：
  * 若某并行 Worker 先完成而同批次仍有其他 Worker 在运行，简短同步已完成项后再次结束回合继续等待；
  * **一旦最后一个并行 Worker 完成，立即自动进入 Step 4（审阅 diff、确认合并、运行构建/测试并继续执行后续计划），绝不干等用户催问“完成了吗”**；
  * 若同时收到后台任务退出通知与侧边栏 `[自动通知]`，视为同一完成事件去重处理，勿重复验收。
* 侧边栏面板通过独立 `detached` 守护进程运行 Codex，刷新或重载插件不会中断在跑的长任务；面板默认开启「⚡ 自动接管」，任务完成后会自动将结果回传主对话。

**派发 Prompt 必备 4 要素**：
1. 明确目标与交付标准；
2. 允许修改的文件/目录范围；
3. **禁止触碰的文件边界**（明确写死严禁修改前端样式、布局与 Design Token 文件）；
4. 要求执行并汇报验证命令结果（如 `npm run typecheck` / `pytest`）。

### Step 4：双维度验收、对抗 Review 与非自动合入护栏（Gemini 主导）
1. **工程与 Diff 审查（严禁无审阅自动合入）**：检查每个 Worker 的 `structuredReport` 与 `git status` / `git diff`。若使用了 `--worktree`，**绝对禁止未审阅直接合入**——必须由 Gemini 逐一查看 `worktreePath` 的真实 diff 并确认无越界改动后，再合入主分支并运行完整测试/构建。
2. **对抗式交叉 Review**：核心功能合入前后，可派一次 `--review --uncommitted` 让 Codex 以只读审计员视角挑刺。
3. **前端视觉走查（涉及 UI 时）**：启动本地服务并在浏览器中核验真实渲染效果，有审美瑕疵由 Gemini 直接精修。
