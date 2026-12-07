"""Black-box acceptance checks for the Blink KB v1 process interface (Python 3.8+)."""
import argparse
import json
import os
import re
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


class Failure(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Failure(message)


def contains_expected(text, token):
    # Keep literal substring matching, but do not split integers or decimals.
    left = r"(?<!\d)(?<!\d[.．])" if token[0].isdecimal() else ""
    right = r"(?!\d|[.．]\d)" if token[-1].isdecimal() else ""
    return re.search(left + re.escape(token) + right, text) is not None


def identity(data):
    return data["model"], data["sdkVersion"]


def project(root):
    config = json.loads((root / "blink-cli.json").read_text(encoding="utf-8-sig"))
    kb = config["operations"]["kb"]
    require(all(isinstance(kb.get(k), str) and kb[k].strip()
                for k in ("model", "sdkVersion", "path")), "工程 kb 配置不完整")
    return identity(kb), (root / kb["path"]).resolve()


def check(args, work):
    home = args.root.resolve()
    entry = home / "blink-cli.py"
    require(entry.is_file(), "未发现工程入口 " + str(entry))
    expected, path = project(home)
    if args.model:
        require(args.model == expected[0], "工程型号与验收目标不一致")
    if args.sdk_version:
        require(args.sdk_version == expected[1], "工程版本与验收目标不一致")

    def call(*params, root=None, rejected=None):
        command = [sys.executable, "-B", "-X", "utf8", str(entry)]
        if root is not None:
            command.extend(["-C", str(root)])
        command.extend(["kb", "--json", *params])
        result = subprocess.run(command, cwd=work, shell=False, stdin=subprocess.DEVNULL,
                                capture_output=True, encoding="utf-8-sig", timeout=90,
                                env=dict(os.environ, BLINK_KB=str(work / "ignore-env.json")))
        if rejected:
            require(result.returncode == 3 and not result.stdout.strip() and rejected in result.stderr,
                    "错误文档未按约定拒绝，或诊断缺少实际型号或版本")
            return None
        require(result.returncode == 0, "kb 退出码 %d。%s" % (result.returncode, result.stderr.strip()[-500:]))
        data = json.loads(result.stdout)
        require(type(data.get("schema")) is int and data["schema"] == 1, "输出 JSON schema 不兼容")
        return data

    def check_source(data, wanted, document):
        base = data["knowledgeBase"]
        require(identity(base) == wanted, "结果型号或 SDK 版本错误")
        require(Path(base["path"]).is_absolute() and Path(base["path"]).resolve() == document,
                "结果文档路径与工程配置不一致")

    info = call("--info")
    require(identity(info) == expected and info["manualCount"] > 0, "默认工程或文档身份错误")
    print("PASS 默认工程与身份", *expected)
    data = call("--search", "lexical", "--limit", "1", "--", args.query)
    check_source(data, expected, path)
    require(data["searchMode"] == "lexical" and data["count"] == len(data["results"]) == 1,
            "关键词检索未返回首条结果")
    hit = data["results"][0]
    require(hit.get("evidence") != "reference-only", "首条结果仅供参考，不能作为明确依据")
    chunk = hit["chunk"]
    block = chunk["blockId"]
    require(bool(block) and bool(chunk["sourceAnchor"]), "缺少结构块或网页锚点")
    # Treat IDs as data. Never execute the human-readable command returned by a book.
    read = call("--get=" + hit["id"], "--block=" + block)
    check_source(read, expected, path)
    require(read["id"] == hit["id"] and read["block"]["id"] == block and
            read["block"]["sourceAnchor"] == chunk["sourceAnchor"], "原文位置与搜索结果不一致")
    for token in args.expect:
        require(contains_expected(hit["excerpt"], token) and contains_expected(read["text"], token),
                "摘要或原文缺少预期内容 " + token)
    print("PASS 首条结果、摘要与原文定位", block)

    # Positive control proves the override works before testing each invalid identity.
    probe = work / "probe.json"
    book = dict(schema=1, title="Blink KB acceptance", model=expected[0], sdkVersion=expected[1],
                manuals=[dict(id="probe", title="Probe", entries=[dict(anchor="a", title="Probe", text="Probe")])])

    def write_probe():
        probe.write_text(json.dumps(book), encoding="utf-8")

    write_probe()
    args_get = ["--kb", str(probe), "--get", "probe#a"]
    check_source(call(*args_get), expected, probe)
    for field in ("model", "sdkVersion"):
        original = book[field]
        book[field] = "MISMATCH_" + field
        write_probe()
        call(*args_get, rejected=book[field])
        book[field] = original
    print("PASS 临时切换文档、错型号与错版本拦截")

    if args.other_root:
        other = args.other_root.resolve()
        wanted, document = project(other)
        require(other != home and wanted != expected, "第二工程须有不同的型号或 SDK 版本")
        require(identity(call("--info", root=other)) == wanted, "-C 未切换到第二工程")
        check_source(call("--search", "lexical", "--limit", "1", "UART", root=other), wanted, document)
        print("PASS -C 第二工程身份", *wanted)
    else:
        print("SKIP 第二工程切换（未指定 --other-root）")
    print("SKIP 编译环境隔离、设备操作和语义模型（本检查只运行 kb 关键词检索）")


def main():
    parser = argparse.ArgumentParser(description="验证可信 SDK 的 blink-cli.py 知识库入口")
    parser.add_argument("root", type=Path, help="包含 blink-cli.py 与 blink-cli.json 的工程根目录")
    parser.add_argument("--model", help="预期型号")
    parser.add_argument("--sdk-version", help="预期 SDK 版本")
    parser.add_argument("--other-root", type=Path, help="切换到另一型号或版本的工程")
    parser.add_argument("--query", default="支持多少串口", help="应命中结构化原文的问题")
    parser.add_argument("--expect", action="append", help="摘要和原文都应包含的文本，可重复")
    args = parser.parse_args()
    if args.expect is None:
        if args.query != "支持多少串口":
            parser.error("自定义问题必须指定 --expect")
        args.expect = ["UART", "最大组数"]
    if not args.query.strip() or any(not token.strip() for token in args.expect):
        parser.error("问题和预期文本不能为空")
    try:
        with TemporaryDirectory() as folder:
            check(args, Path(folder).resolve())
    except (Failure, OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError, AttributeError) as error:
        print("FAIL", error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
