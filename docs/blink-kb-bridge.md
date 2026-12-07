# OpenCPU Blink 与离线知识库的进程接口 v1

DITA 工作台按型号发布文档和可选向量索引。知识库进程负责读取、校验和检索。本文提供知识库端实现与调用示例，SDK 的主命令分发仍由 Blink 实现。

## 工程配置

将下例的 `kb` 合并到工程已有的 `operations`。保留其他字段。路径相对工程根，型号和 SDK 版本须与发布内容逐字一致。

```json
{
  "schema": 1,
  "operations": {
    "kb": {"path": "knowledge/docs", "model": "MR380R", "sdkVersion": "v1"}
  }
}
```

## Blink 侧的调用

先按工程规范处理全局参数，包括 `-C`、`--config` 和 `--dry-run`。总帮助和命令帮助由 Blink 提供，缺少检索环境也能查看。仅在执行 kb 时启动独立进程。以下为 Windows 包示例，路径由 Blink 确定并转为绝对路径。

```python
import subprocess
import sys

def run_kb(python_exe, launcher, project_root, config_file, blink_entry, kb_args):
    argv = [str(python_exe), "-I", "-X", "utf8", str(launcher),
            "--blink-bridge-v1", str(project_root), str(config_file),
            str(blink_entry), *kb_args]
    try:
        return subprocess.run(argv, shell=False, check=False).returncode
    except OSError as error:
        print(f"无法启动知识库运行环境，请检查安装。{error}", file=sys.stderr)
        return 3
```

- `python_exe` 和 `launcher` 来自受信任的运行环境，分别指向 Windows x64 Python 3.12 和配套的 `launch-kb.py`。禁止从用户指定的知识库中选择程序。其他平台已安装模块时可用 `python -I -X utf8 -m blink_kb` 替代启动脚本。
- `blink_entry` 是当前使用的 Blink 包装器。生成的读取命令保留入口、工程、配置及全部文档路径。Windows 输出适用于 PowerShell。
- `kb_args` 是去掉二级命令和全局参数后的参数列表。不要拼接 shell 字符串。输入关键字前的 `--` 应原样保留。
- `--kb` 可覆盖默认文档，`--merge` 可追加文档。相对路径统一按工程根解析。桥接模式忽略 `BLINK_KB`。每份输入都校验型号和 SDK 版本，阅读服务在监听前校验 HTML 和 JSON。
- 独立运行 `blink-kb.cmd` 不需要工程配置。模型路径仍支持 `BLINK_MODELS`。部署前须升级知识库程序，已有兼容文档无需重新导出。

## 兼容约定

进程参数以 `--blink-bridge-v1 ROOT CONFIG ENTRY` 开头。文档支持 schema 1，向量支持兼容编码配置的 Float32（schema 1）和 Int8（schema 2）。CLI 默认搜索在无兼容索引、缺少模型文件或向量依赖时使用关键词并说明原因。模型校验或索引内容校验报错时停止查询。工程内显式要求 semantic 或 hybrid 时必须具备向量资源。AT 指令和错误码等精确查询仍按关键词匹配。

`--json` 成功时标准输出为单个 UTF-8 JSON 对象，`schema` 为 1。搜索保留 `knowledgeBase`、`searchMode`、`warnings`、`count`、`results`。用结果的 `id` 和可选的 `chunk.blockId` 获取原文。失败信息写标准错误。调用方应忽略新增字段，破坏兼容的调整需升级接口版本。交互式 `--serve` 不接受 `--json`。

| 退出码 | 含义 |
|---|---|
| 0 | 成功，含无匹配 |
| 1 | 指定章节或结构块不存在 |
| 2 | 用法错误或工程未声明 kb |
| 3 | 工程配置、文档、索引或依赖错误 |
| 4 | 未预期的内部异常 |

Node 和 Python CLI 的公共命令采用上述退出码。依赖旧版错误码 1 的脚本应改为检查非零值或区分上述类别。

新导出的清单通过 `search.rulesVersion` 标识查询、排序与证据规则，HTML 和 knowledge.json 通过 `searchRulesVersion` 保存同一发布版本。修改这些规则的行为时，在 `knowledge-search.js` 更新此版本。索引格式、检索引擎和向量模型各自保留原有版本。

`--info --json` 中的 `searchRulesVersion` 是当前 CLI 实际执行的规则版本。`publishedRulesVersions` 按主知识库和各 `--merge` 参数的顺序记录各包发布时的版本，旧包为 `null`。搜索 JSON 也包含运行时版本，旧包可以直接使用新版 CLI。

## 验收

在仓库根目录配置 Python 检索依赖后运行 `python -m unittest discover -s python -p test_blink_kb.py`。使用子进程测试时，需将仓库的 `python` 目录加入 `PYTHONPATH`。真实向量和网页查询测试还需设置 `BLINK_TEST_KB`、`BLINK_TEST_QUERY`、`BLINK_TEST_TITLE` 和 `BLINK_MODELS`。

SDK 联调须另行验证切换工程、搜索及复制读取命令、网页阅读、错型号拒绝、缺模型回退，以及未安装知识库时构建照常执行。

### 对已接入的 SDK 运行验收检查

仅对可信工程运行。使用能启动该工程的 Python，在 DITA 仓库根目录执行以下命令。检查脚本只用 Python 标准库。被测工程还须能运行知识库关键词检索。

```powershell
python -X utf8 python/check_blink_sdk.py "D:\SDK\MR380R" --model MR380R --sdk-version v1 --expect "最大组数：4" --expect "引脚复用" --expect "专用"
python -X utf8 python/check_blink_sdk.py "D:\SDK\MR380R" --other-root "D:\SDK\ML307G" --query "cm_modem_call返回值" --expect cm_modem_call --expect "@return"
```

脚本在临时目录调用首个工程的 `blink-cli.py`，只运行 `kb`。它检查默认文档、JSON 格式、首条结果、结构块与锚点、原文回读，以及临时覆盖文档时的型号和版本校验。用可重复的 `--expect` 同时核对摘要和原文。测试文档只写入临时目录，脚本不修改 SDK 配置，不执行结果中的命令字符串。

`--other-root` 检查另一工程的型号或版本切换。未提供时标记 SKIP。退出码 0 表示已执行的检查通过，1 表示验收失败，2 表示参数错误。SKIP 不计为通过。正式 Windows 包装器的 PowerShell 回读、网页、向量检索和未安装知识库时的真实编译需另行验收。

### MR380R v1 演示包的 Windows 验收入口

`tests/fixtures/blink-project/verify-kb.cmd` 是演示包启动脚本的源文件。打包时保留 CRLF 行尾，与 `check_blink_sdk.py` 一起放在演示包根目录。不要用演示入口覆盖正式 SDK。部署其他型号或版本时使用上面的通用 Python 命令。

```powershell
.\verify-kb.cmd --expect "最大组数：4" --expect "引脚复用" --expect "专用"
```

Windows 自动测试使用模拟手册，从另一目录调用此脚本，核对中文参数、双工程切换、退出码和本地虚拟环境优先级。演示包默认只检查 UART 与最大组数两个字段，核对具体数量和限制时请显式传入预期文本。

`--expect` 按字面匹配，预期文本两端的数字不能截断连续数字或小数。例如 `最大组数：4` 可以匹配 `最大组数：4组`，遇到 `最大组数：40` 或 `最大组数：4.5` 会失败。检查数量时请连同字段名一起指定。
