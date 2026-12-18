# FlagQAI

[English](README.md) · 简体中文

**在浏览器和终端中编写、运行和验证量子程序，按需使用 AI 辅助开发。**

从一对纠缠量子比特开始。在编辑器中编写 Python，查看电路里的量子门，再将测量分布与理论值对照。如果结果偏离预期，可以从任务记录回到当时的电路和源码，检查究竟运行了哪个版本。对于已支持的计算，还可以[从高层函数推导电路](#从意图推导电路)，无需逐个编写量子门。

[启动 Web 工作台](#启动-web-工作台) · [安装命令行工具](#安装命令行工具) · [Web 使用手册](apps/web/README.md) · [CLI 使用手册](apps/cli/README.md)

![编辑器中的 Python Bell 态示例与已完成的本地运行](docs/images/workbench/editor.png)

## 启动 Web 工作台

准备 Node.js 24 及以上版本、pnpm 11.26.0 和 Python 3.9 及以上版本。在仓库根目录执行以下命令。Web 工作台从源码启动，CLI 安装包不包含 Web 界面。只使用编辑器时无需配置模型账号。

```sh
pnpm web:install
pnpm web:build
pnpm web:doctor --no-agent
pnpm web --no-agent
```

打开 [本地工作台](http://127.0.0.1:4187)。要运行示例，需要在 Python 环境中安装 [FlagQuantum](https://github.com/flagos-ai/FlagQuantum) 和 PyTorch，并确保 SDK 支持读写 `.fqx` 实验文件。按 Ctrl+C 停止刚才的服务，激活该环境，在 macOS 或 Linux 终端中执行以下命令。

```sh
export FQ_COMPUTE_TRANSPORT=local
export FQ_LOCAL_PYTHON="$(command -v python3)"
export FQ_EXPERIMENT_PYTHON="$FQ_LOCAL_PYTHON"
pnpm web:doctor --no-agent
pnpm web --no-agent
```

检查本地计算和实验文件读取两项是否就绪。使用远程计算节点时，请参考 [SSH 配置](apps/web/README.md#build-and-run-locally)。

## 运行第一个 Bell 态电路

1. 在**编辑器（Editor）**中打开默认的 **Python Bell pair** 示例，选择**运行 Python**。脚本会将电路和结果保存到 `bell.fqx`。同一工具栏还可以切换到 OpenQASM 编译模式，或在笔记本中逐个运行共享 Python 内核的单元。
2. 选择**查看电路**，检查第一个量子比特上的 H 门，以及以它为控制位、以第二个量子比特为目标的受控 X 门。打开**运行配置（Run setup）**，选择模拟器，将采样次数设为 2,048，运行模拟。
3. 在**任务（Jobs）**中查看测量分布。理想情况下，`00` 和 `11` 的概率各为 50%。有限次采样通常会有波动。选择 **Review & rerun** 可恢复电路、采样次数和随机种子，核对后再提交。

| 电路 · 检查量子门和模拟参数 | 任务 · 对照测量分布并追溯源码 |
| --- | --- |
| [![双量子比特 Bell 态电路和模拟器配置](docs/images/workbench/circuits.png)](docs/images/workbench/circuits.png) | [![采样 2,048 次得到的两种测量结果](docs/images/workbench/jobs.png)](docs/images/workbench/jobs.png) |

## 从意图推导电路

**目前已支持从高层函数自动综合电路。** 在 Web 工作台中，用 Python 函数表达要计算的内容，再指定硬件约束和优化目标。FlagQAI 将这些信息交给 FlagQuantum，由它生成电路并报告资源用量。

例如，你想计算 `x² + y`，其中 `x` 是 1 位无符号整数，`y` 是 2 位无符号整数。芯片只支持线性连接，最多可用 16 个量子比特，希望尽量少用量子比特。打开 **Synthesis → Programs → Polynomial**，在“约束”中选择“宽度优先”和“线性连接”，将“量子比特上限”设为 16，然后点击“综合电路”。下面的代码可以在安装了 FlagQuantum 的 Python 环境中直接运行。

```python
from flagquantum import synth

def main(x: int, y: int) -> int:
    square = x * x
    return square + y

program = synth.synthesize(
    main,
    inputs={"x": synth.UInt(1), "y": synth.UInt(2)},
    input_state=synth.InputState.uniform(),
    objective="width",
    topology="line",
    max_qubits=16,
)
print(program.report["resources"])
```

在本地使用 FlagQuantum 0.4.0 运行这段代码，生成的电路用了 9 个量子比特，深度为 74。资源报告描述这次生成的电路，无法单独证明它是最优方案或完全符合原始需求。可以在 **Circuit** 中检查量子门，在 **Explore** 中比较候选方案。

**智能体目前可以辅助编写函数。**将任意自然语言目标转化为可核对的计算规格、自主选择算法，并验证电路是否满足原始意图，仍是[后续研发目标](README.md#roadmap)。

### 探索电路综合

打开**综合（Synthesis）→ 程序库（Programs）**，选择 **Fourier transform**。进入 **Concept**，拖动输入滑块，观察各个相位如何变化。执行前可以先检查生成的完整脚本。也可以从编辑器进入综合页，继续处理当前源码。高级芯片布局和量子门到源码的定位依赖 [Studio SDK](packages/quantum-workspace/studio-sdk/README.md)。

![量子傅里叶变换的输入滑块和相位示意图](docs/images/workbench/synthesis.png)

单次电路、Python 和真机运行记录集中在**任务**中。要设定研究目标、管理研究队列和跟踪多轮实验，请打开**实验（Experiments）**。

## 智能体、项目与凭证

- **智能体**。首次启用时，在仓库根目录依次运行 `pnpm cli:install`、`pnpm cli:build` 和 `node apps/cli/bin/flagqai.js setup`，再用 `pnpm web` 启动。默认后端为 DeepSeek Harness（DSH）。启动器会发现已安装的 Codex 和 Claude Code。只使用 DSH 时运行 `pnpm web --no-external-agent`。发送请求前请配置模型服务，调用可能产生费用。
- **项目**。通过“项目 → 打开项目”选择本地文件夹。浏览器按项目保留草稿、选中的电路和智能体会话引用。请主动保存文件到磁盘。切换项目不会停止正在运行的智能体任务。
- **GitHub**。在智能体面板标题 FlagQAI 旁打开账号菜单，复用 GitHub CLI 登录或添加个人访问令牌（PAT）。可以设置项目默认账号，也可以用 `/pr @alice Fix layout` 指定本次提交 PR 的账号。确认前核对账号、仓库和分支。此选择不会切换系统的 `gh` 登录或更改 Git 提交署名。
- **凭证**。在“工作台设置 → 凭证”中添加平台账号或自定义条目。系统钥匙串需要额外依赖。仅当前标签页保存的记录会在刷新后丢失。使用浏览器保险库时，请留意清除站点数据或忘记密码的风险。详见[本地凭证说明](apps/web/README.md#local-credentials)。

### QUAFU 真机运行

Web 工作台在“运行配置 → 真机（Real QPU）”中提供独立的提交流程。先按 [QUAFU 配置说明](apps/web/README.md#quafu-hardware-execution) 安装依赖并选择账号，再核对设备、代码和配额。确认提交会将源码及注释发送给服务商，可能消耗付费额度。如果提交结果不明确，请先到服务商控制台核查，避免重复提交。CI 使用模拟的 QUAFU 响应，尚未完成真实硬件验收。

## 安装命令行工具

CLI 目前从源码构建。准备 Node.js 24+、npm、pnpm 11.26.0 和 [uv](https://docs.astral.sh/uv/getting-started/installation/)。首次设置会安装托管的 Python 3.12、Harness 和 FlagQuantum MCP 等依赖，请预留下载时间与磁盘空间。

```sh
pnpm cli:install
pnpm cli:build
pnpm cli:verify
node apps/cli/scripts/pack-flagqai.mjs --out ./dist
npm install -g ./dist/flagqai-cli-0.1.0.tgz --omit=peer
flagqai setup
flagqai doctor
flagqai
```

安装包文件名以打包命令的输出为准。在 CLI 中用 `/provider` 配置服务商或兼容网关，用 `/model` 选择模型。可以尝试下面的请求。

> 用 H(0) 和 CX(0,1) 制备双量子比特 Bell 态。通过 FlagQuantum 计算精确概率，导出 OpenQASM 3，并将结果保存在当前工作区。

按计算基顺序，理想概率为 `[0.5, 0, 0, 0.5]`。检查会话中实际执行的工具及其输出。只需普通编程功能时，可运行 `FLAGQAI_ENABLE_FLAGQUANTUM_MCP=0 flagqai`。

## 验证、架构与边界

- **就绪、执行与验证**分别回答环境能否使用、工具是否运行、数值结果是否通过独立检查。可通过[科学运行记录示例](README.md#record-a-scientific-run)保存指标、阈值、检查点和产物摘要。
- **计算环境**。Web 使用配置好的本地或 SSH Python 环境。原生命令行通过固定版本的 `flagquantum-mcp-server==0.3.2` 调用量子工具。DSH 管理默认智能体的工具、权限和持久会话。详见[架构说明](docs/ARCHITECTURE.md)与[工作台架构](docs/architecture/QUANTUM_WORKSPACE_WEB.md)。
- **能力范围**。CLI 已验证的变分训练使用给定的约化哈密顿量和固定的双量子比特拟设。Web 工作台支持[高层函数综合](#从意图推导电路)、GHZ 态制备和量子傅里叶变换。CLI 的固定版本 MCP 可以编译、优化和路由已有电路。
- **平台限制**。Windows 当前配置使用 `danger-full-access` 和 `never` 审批模式，尚未验证沙箱隔离。请在受信任的环境中运行。各平台测试范围见[验收记录](docs/releases/ACCEPTANCE_STATUS.md)。

## 开发与许可

参阅[贡献指南](CONTRIBUTING.md)、[安全问题报告流程](SECURITY.md)、[本地服务](packages/server/README.md)和 [SDK](packages/sdk/README.md)。

FlagQAI 自有代码采用 [Apache-2.0](LICENSE)，另有声明的文件或包遵循各自许可。终端实现源于 dsh-TUI v0.14.0，保留 MIT 声明。详见[第三方声明](THIRD_PARTY_NOTICES.md)、[CLI 分发声明](apps/cli/OPEN_SOURCE_NOTICES.md)和[上游来源](apps/cli/UPSTREAM.md)。
