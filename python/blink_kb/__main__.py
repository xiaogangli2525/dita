"""CLI and integration entry point. Pass kb arguments without the subcommand."""
import argparse
import json
from pathlib import Path
import re
import shlex
import sys
from zipfile import BadZipFile
import zlib

from .book import default_path, read_book, source_of
from .search import ENTITY, QueryError, Search


class ReadError(ValueError):
    """A valid reference did not resolve."""


def quote(value):
    if sys.platform == "win32":
        return "'" + value.replace("'", "''") + "'"
    return shlex.quote(value)


def configure_project(args, root, config, entry):
    """Bridge v1. Context comes from Blink, never from the document package."""
    root, config, entry = map(Path, (root, config, entry))
    if not all(path.is_absolute() for path in (root, config, entry)) or not root.is_dir():
        raise ValueError("Blink 需要有效的工程根目录及配置、入口的绝对路径")
    if not config.exists():
        raise QueryError(f"工程未声明 operations.kb：{config}")
    descriptor = json.loads(config.read_text(encoding="utf-8-sig"))
    if (not isinstance(descriptor, dict) or type(descriptor.get("schema")) is not int
            or descriptor["schema"] != 1 or not isinstance(descriptor.get("operations"), dict)):
        raise ValueError(f"不支持的工程配置：{config}")
    operations = descriptor["operations"]
    if "kb" not in operations:
        raise QueryError("工程未声明 operations.kb")
    kb = operations["kb"]
    if not isinstance(kb, dict) or not all(isinstance(kb.get(k), str) and kb[k].strip()
                                          for k in ("path", "model", "sdkVersion")):
        raise ValueError("operations.kb 必须声明 path、model、sdkVersion")
    args.expected = kb["model"], kb["sdkVersion"]
    args.kb = root / (args.kb or kb["path"])
    args.merge = [root / path for path in args.merge]
    prefix = "& " if sys.platform == "win32" else ""
    return f"{prefix}{quote(str(entry))} -C {quote(str(root))} --config {quote(str(config))} kb"


def get_args(argv):
    parser = argparse.ArgumentParser(prog="blink-cli kb", description="离线 DITA 知识库检索")
    parser.add_argument("query", nargs="*", help="搜索问题")
    parser.add_argument("--kb", type=Path, help="知识库 ZIP、解压目录、knowledge.json 或 index.html")
    parser.add_argument("--merge", action="append", type=Path, default=[], help="附加同型号和 SDK 版本的知识库")
    parser.add_argument("--search", choices=("auto", "lexical", "hybrid", "semantic"), default="auto")
    parser.add_argument("--manual")
    parser.add_argument("--module", default="")
    parser.add_argument("--mode", default="")
    parser.add_argument("--limit", type=int, choices=range(1, 51), metavar="1-50", default=10)
    parser.add_argument("--json", action="store_true")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--info", action="store_true")
    actions.add_argument("--list", action="store_true")
    actions.add_argument("--serve", action="store_true", help="启动本机浏览器语义阅读页")
    actions.add_argument("--get", metavar="手册ID#章节锚点")
    parser.add_argument("--block", help="与 --get 一起读取表格行、段落等结构块")
    # argparse otherwise interprets standalone hexadecimal codes as options.
    args, remaining = parser.parse_known_intermixed_args(argv)
    if len(remaining) == 1 and not args.query and re.fullmatch("-0x[0-9a-f]+", remaining[0], re.I):
        args.query = remaining
    elif remaining:
        parser.error("无法识别的参数：" + " ".join(remaining))
    if len(args.merge) > 29:
        parser.error("最多合并 30 个知识库包")
    if args.block is not None and (not args.block or not args.get):
        parser.error("--block 必须与 --get 一起使用")
    if bool(args.query) == bool(args.info or args.list or args.get or args.serve):
        parser.error("请输入一个搜索问题，或使用 --info / --list / --get / --serve")
    if args.serve and (args.merge or args.json):
        parser.error("--serve 一次打开一份已解压的知识库，使用文本输出")
    if args.get is not None:
        key, separator, anchor = args.get.partition("#")
        if not separator or not key or not anchor:
            parser.error("--get 引用格式应为 手册ID#章节锚点")
    if args.query and not 1 <= len(" ".join(args.query).strip().encode("utf-16-le")) // 2 <= 500:
        parser.error("请输入 1～500 字符的搜索内容")
    args.expected = None
    return args


def manual_id(manuals, query):
    key = query.strip().lower()
    for manual in manuals:
        if manual["id"].lower() == key:
            return manual["id"]
    exact = [m for m in manuals if key == m["title"].lower()]
    matches = exact or [m for m in manuals if key in m["title"].lower()]
    if len(matches) == 1:
        return matches[0]["id"]
    if matches:
        candidates = []
        for manual in matches:
            labels = (manual.get("module"), (manual.get("source") or {}).get("repository"))
            details = dict.fromkeys(label for label in labels if label and label != manual["title"])
            candidates.append(" · ".join([f'{manual["title"]} [{manual["id"]}]', *details]))
        raise QueryError("--manual 匹配到多份手册，请指定 ID：\n" + "\n".join(candidates))
    raise QueryError("找不到手册：" + query)


def chapter(manuals, args, base):
    key, _, anchor = args.get.partition("#")
    manual = manuals.get(key)
    entry = next((e for e in manual["entries"] if e["anchor"] == anchor), None) if manual else None
    if entry is None:
        raise ReadError(f"找不到手册或章节：{args.get}")
    result = dict(schema=1, id=args.get, title=entry["title"], manual=manual["title"],
                  module=manual.get("module") or manual["title"], text=entry["text"],
                  sourcePath=entry.get("sourcePath") or "", fingerprint=entry.get("fingerprint") or "",
                  source=source_of(manual), knowledgeBase=base)
    if args.block:
        from .search import Rules

        structure = Rules([]).call("validateBlock", entry)
        unit = next((item for item in (structure or {}).get("units", []) if item["id"] == args.block), None)
        if not unit:
            raise ReadError("找不到结构块，请核对 ID，或使用 --get 读取整章")
        result["block"] = {key: value for key, value in unit.items() if key != "text"}
        result["text"] = "\n".join(filter(None, [*unit["section"], *unit["context"], unit["text"],
                                                 *("注脚：" + note["text"] for note in unit["notes"])]))
    return result


def describe_hits(search, hits, query, manuals):
    entity = ENTITY.search(query)
    results = []
    for hit in hits:
        entry = search.records[hit["position"]]
        body_mention = entity and entity[0].lower() in entry["text"].lower() and entity[0].lower() not in \
            " ".join(entry[key] for key in ("title", "manualTitle", "module")).lower()
        result = {key: entry.get(key) or "" for key in ("title", "manualId", "module", "mode", "anchor", "sourcePath", "fingerprint")}
        result.update(id=entry["manualId"] + "#" + entry["anchor"], manual=entry["manualTitle"],
                      score=hit["score"], reason=hit["reason"] + (f" · 正文提及 {entity[0]}" if body_mention else ""),
                      matchedTerms=hit["matchedTerms"], evidence=("reference-only" if hit.get("referenceOnly") else
                                                                  "body-mention" if body_mention else "chapter-match"),
                      source=source_of(manuals[entry["manualId"]]), excerpt=hit["excerpt"])
        if "semanticScore" in hit:
            result["semanticScore"] = hit["semanticScore"]
        if "chunk" in hit:
            chunk = dict(hit["chunk"])
            if any(unit["id"] == chunk.get("unitId") for unit in (entry.get("structure") or {}).get("units", [])):
                chunk["blockId"] = chunk["unitId"]
            result["chunk"] = chunk
        results.append(result)
    return results


def run(args):
    paths = [p.resolve() for p in [args.kb or default_path(), *args.merge]]
    books = [read_book(path, expected=args.expected) for path in paths]
    first = books[0]
    manuals = {}
    for book in books:
        if (book["model"], book["sdkVersion"]) != (first["model"], first["sdkVersion"]):
            raise ValueError("合并的产品型号和 SDK 版本须一致")
        for manual in book["manuals"]:
            if manual["id"] in manuals:
                raise ValueError("合并包存在重复手册：" + manual["title"])
            manuals[manual["id"]] = manual
    if len(manuals) > 30:
        raise ValueError("总知识库最多组合 30 份手册")
    base = dict(path=str(paths[0]), paths=list(map(str, paths)), title=first["title"],
                model=first["model"], sdkVersion=first["sdkVersion"])
    if args.get:
        return chapter(manuals, args, base)
    search = Search(books)
    version = search.rules.call("version")
    rules_version = search.rules.call("rulesVersion")
    if args.info or args.list:
        summaries = [dict(id=m["id"], title=m["title"], version=m.get("version") or "",
                          chapters=len(m["entries"]), module=m.get("module") or m["title"], source=source_of(m))
                     for m in manuals.values()]
        if args.list:
            return dict(schema=1, title=first["title"], manuals=[
                {key: value for key, value in summary.items() if key != "source"} for summary in summaries
            ])
        indexes = [i for i in search.indexes if i]
        semantic = dict(profile=indexes[0]["profile"]["id"], chunks=sum(len(i["chunks"]) for i in indexes),
                        vectorEncoding="int8" if all(i["schema"] == 2 for i in indexes) else "float32",
                        compatible=all(search.compatible)) if indexes else None
        return dict(schema=1, title=first["title"], model=first["model"], sdkVersion=first["sdkVersion"],
                    generatedAt=first.get("generatedAt"), manualCount=len(manuals), chapterCount=len(search.records),
                    searchEngine=version, searchRulesVersion=rules_version,
                    publishedRulesVersions=[b.get("searchRulesVersion") for b in books], semantic=semantic, manuals=summaries)
    query = " ".join(args.query).strip()
    options = dict(manualId=manual_id(manuals.values(), args.manual) if args.manual else "",
                   module=args.module, mode=args.mode, limit=args.limit)
    warnings = []
    if args.expected and args.search in ("semantic", "hybrid"):
        # Exact identifiers still use lexical matching, but honor the SDK resource contract.
        search.prepare_vectors()
    mode, hits = search.search(query, args.search, options, warnings=warnings)
    results = describe_hits(search, hits, query, manuals)
    return dict(schema=1, query=query, knowledgeBase=base, searchEngine=version, searchRulesVersion=rules_version,
                searchMode=mode, warnings=warnings, count=len(results), results=results)


def print_result(data, args, command):
    if args.json:
        print(json.dumps(data, indent=2))
    elif args.get:
        print(f'{data["title"]}\n手册：{data["manual"]}\n来源：{data["source"]["repository"]} / {data["source"]["commit"] or "无提交记录"}\n\n{data["text"]}')
    elif args.list:
        for item in data["manuals"]:
            print(f'{item["title"]} [{item["id"]}] · {item["chapters"]} 章')
    elif args.info:
        print(f'{data["title"]} · 型号：{data["model"]} · SDK：{data["sdkVersion"]}')
        print(f'手册：{data["manualCount"]} · 章节：{data["chapterCount"]} · 检索引擎：{data["searchEngine"]}')
        published = ', '.join(v or '未知' for v in data['publishedRulesVersions'])
        print(f'运行时检索规则：{data["searchRulesVersion"]} · 发布时：{published}')
    else:
        for warning in data["warnings"]:
            print(warning, file=sys.stderr)
        if not data["results"]:
            print(f'没有找到相关内容：{data["query"]}')
            return
        label = {"lexical": "关键词检索", "hybrid": "离线混合检索", "semantic": "离线语义检索"}[data["searchMode"]]
        print(f'搜索：{data["query"]}\n找到 {data["count"]} 条相关内容 · {label}\n')
        paths = data["knowledgeBase"]["paths"]
        prefix = command + " --kb " + quote(paths[0]) + "".join(" --merge " + quote(path) for path in paths[1:])
        for number, hit in enumerate(data["results"], 1):
            block = hit.get("chunk", {}).get("blockId")
            read_command = prefix + " --get " + quote(hit["id"]) + (" --block " + quote(block) if block else "")
            print(f'[{number}] {hit["title"]}\n    手册：{hit["manual"]}\n    匹配：{hit["reason"]}\n'
                  f'    摘要：{hit["excerpt"]}\n    读取：{read_command}\n')


def main(argv=None, *, command="blink-cli kb"):
    try:
        argv = list(sys.argv[1:] if argv is None else argv)
        bridge = argv[:1] == ["--blink-bridge-v1"]
        if bridge and len(argv) < 4:
            raise QueryError("--blink-bridge-v1 需要 ROOT CONFIG ENTRY")
        args = get_args(argv[4:] if bridge else argv)
        if bridge:
            command = configure_project(args, *argv[1:4])
        if args.serve:
            from .reader import serve

            serve((args.kb or default_path()).resolve(), expected=args.expected)
        else:
            print_result(run(args), args, command)
    except SystemExit as exit_status:
        return exit_status.code
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, KeyError, TypeError, BadZipFile, zlib.error, EOFError, ImportError) as error:
        print(f"错误：{error}", file=sys.stderr)
        if isinstance(error, ReadError):
            return 1
        if isinstance(error, QueryError):
            return 2
        return 3
    except Exception as error:
        print(f"知识库内部错误：{type(error).__name__}: {error}", file=sys.stderr)
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main(command="python -m blink_kb"))
