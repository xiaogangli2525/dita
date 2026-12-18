"""Python-only command tests. Run with PYTHONPATH=python."""
import json
import gzip
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from urllib.request import Request, urlopen
from zipfile import ZipFile

from blink_kb.__main__ import get_args, run
from blink_kb.book import parse_html, read_book


class AcceptanceText(unittest.TestCase):
    def test_compound_uart_evidence_uses_both_offline_rule_modules(self):
        from blink_kb.search import Rules

        query = "UART1 是否支持硬件流控和波特率 115200"
        rows = [
            {"manualId": "guide", "title": "UART1", "anchor": str(i), "text": text}
            for i, text in enumerate((
                "UART1 支持硬件流控，波特率支持 9600。",
                "UART1 硬件流控配置章节。",
                "UART1 支持硬件流控，波特率支持 115200。",
            ))
        ]
        hits = Rules(rows).call("lexical", query, {})
        self.assertEqual([hit["position"] for hit in hits if hit["complete"]], [2])
        self.assertTrue(all(hit["referenceOnly"] for hit in hits if hit["position"] != 2))

    def test_numeric_boundaries(self):
        from check_blink_sdk import contains_expected

        label = "最大组数：4"
        for value in ("40", "41", "4.5", "4．５"):
            self.assertFalse(contains_expected("最大组数：" + value, label))
        self.assertFalse(contains_expected("14组", "4组"))
        self.assertFalse(contains_expected("3.4组", "4组"))
        self.assertTrue(contains_expected("最大组数：40，最大组数：4组", label))
        self.assertTrue(contains_expected("含日志专用口。", "专用"))
        self.assertFalse(contains_expected("v1x2", "v1.2"))


class OfflineKB(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "中文 offline.zip"
        book = {"title": "SDK", "model": "SAMPLE", "sdkVersion": "v1", "schema": 1,
                "manuals": [{"id": "m-a", "title": "开发指南", "source": {"commit": "example"},
                             "entries": [{"anchor": "a", "title": "AT+MHTTPCFG 参数",
                                          "text": "配置请求。错误码 -17。"},
                                         {"anchor": "b", "title": "外设资源", "text": "UART 最大组数：4。"}]}]}
        with ZipFile(self.path, "w") as archive:
            archive.writestr("docs/knowledge.json", json.dumps(book))

    def command(self, *args):
        return run(get_args(["--kb", str(self.path), *args]))

    def bridge(self, *args, model="SAMPLE", version="v1", enabled=True):
        root = self.path.parent
        config = root / "自定义 config.json"
        operations = {"kb": {"path": self.path.name, "model": model, "sdkVersion": version}} if enabled else {}
        config.write_text(json.dumps(dict(schema=1, operations=operations)), encoding="utf-8")
        env = dict(os.environ, BLINK_KB=str(root / "wrong.zip"))
        return subprocess.run([sys.executable, "-X", "utf8", "-m", "blink_kb", "--blink-bridge-v1",
                               str(root), str(config), str(root / "blink cli"), *args],
                              cwd=Path(__file__).resolve().parent, env=env, capture_output=True, encoding="utf-8", timeout=20)

    @unittest.skipUnless(os.environ.get("BLINK_TEST_KB"), "requires the integration environment with both CLIs")
    def test_node_python_public_contract(self):
        repo = Path(__file__).resolve().parents[1]
        row = json.loads((repo / "tests/fixtures/kb-count-entry.json").read_text(encoding="utf-8"))
        data = dict(schema=1, title="SDK", model="SAMPLE", sdkVersion="v1", searchRulesVersion="0.9.0",
                    manuals=[dict(id="probe", title="资源", entries=[row])])
        book = self.path.with_name("手册 A.json")
        book.write_text(json.dumps(data), encoding="utf-8")
        broken = book.with_name("broken.json")
        broken.write_text("{", encoding="utf-8")
        ref = "probe#" + row["anchor"]
        def compare(args, expected):
            responses = []
            for command in (["node", str(repo / "bin/blink-cli.js")],
                            [sys.executable, "-X", "utf8", "-m", "blink_kb"]):
                result = subprocess.run([*command, "--kb", str(book), "--json", *args], cwd=repo / "python",
                                        capture_output=True, encoding="utf-8", timeout=30)
                self.assertEqual(result.returncode, expected, (command[0], args, result.stderr))
                if expected:
                    self.assertEqual(result.stdout, "")
                    self.assertTrue(result.stderr.strip())
                else:
                    responses.append(json.loads(result.stdout))
            if responses:
                self.assertEqual(responses[0], responses[1], args)
                return responses[0]

        info = compare(["--info", "--merge", str(self.path)], 0)
        self.assertEqual(info["publishedRulesVersions"], ["0.9.0", None])
        self.assertRegex(info["searchRulesVersion"], r"^\d+\.\d+\.\d+$")
        compare(["--list"], 0)
        compare(["--get=" + ref], 0)
        compare(["--get=" + ref, "--block=b-UART"], 0)
        output = compare(["支持多少串口", "--search=lexical"], 0)
        self.assertEqual(output["searchRulesVersion"], info["searchRulesVersion"])
        self.assertEqual(output["results"][0]["chunk"]["blockId"], "b-UART")
        self.assertEqual(compare(["cm_nonexistent_912", "--search=lexical"], 0)["count"], 0)
        for args, code in [
            (["--get=missing#a"], 1), (["--get=" + ref, "--block=missing"], 1),
            (["--get=bad"], 2), (["--block=missing"], 2), (["--serve"], 2),
            (["串口", "--manual=absent"], 2), (["--kb", str(broken), "--info"], 3),
            (["--kb", str(book.with_name("absent.json")), "--info"], 3),
        ]:
            compare(args, code)

    def test_bridge_search_and_read(self):
        result = self.bridge("串口", "--json")
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data["schema"], 1)
        self.assertEqual(data["searchMode"], "lexical")
        self.assertTrue(data["warnings"])
        ref = data["results"][0]["id"]
        result = self.bridge("--get", ref, "--json")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("UART", json.loads(result.stdout)["text"])
        text = self.bridge("串口").stdout
        for part in ("blink cli", "-C", "--config", "自定义 config.json", "--kb", "--get", ref):
            self.assertIn(part, text)

    def test_bridge_status_and_identity(self):
        cases = [
            (["--get", "m-a#missing"], {}, 1),
            (["--get", "invalid"], {}, 2),
            (["--info"], {"enabled": False}, 2),
            (["--info"], {"version": ""}, 3),
            (["--info"], {"model": "OTHER"}, 3),
            (["--get", "m-a#a"], {"version": "v2"}, 3),
            (["--kb", "missing.zip", "--info"], {}, 3),
            (["--info", "--kb", self.path.name], {"model": "OTHER"}, 3),
        ]
        for args, options, status in cases:
            with self.subTest(args=args, options=options):
                result = self.bridge(*args, "--json", **options)
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertEqual(result.stdout, "")
                self.assertTrue(result.stderr)
        other = dict(read_book(self.path), model="WRONG")
        (self.path.parent / "other.json").write_text(json.dumps(other), encoding="utf-8")
        result = self.bridge("--merge", "other.json", "--list")
        self.assertEqual(result.returncode, 3)
        self.assertIn("WRONG", result.stderr)

    def test_reader_rejects_incomplete_pages_before_model_setup(self):
        from blink_kb.reader import serve

        root = self.path.parent
        data = read_book(self.path)
        (root / "knowledge.json").write_text(json.dumps(data), encoding="utf-8")
        for fields, message in [({}, "缺少手册正文或目录"),
                                ({"body": "<p>UART</p>", "toc": [{"anchor": "b", "title": 42}]}, "手册目录格式无效")]:
            data["manuals"][0].update(fields)
            page = '<script type="application/json" id="kbData">' + json.dumps(data) + '</script>'
            (root / "index.html").write_text(page, encoding="utf-8")
            with self.assertRaisesRegex(ValueError, message):
                serve(root)

    def test_bridge_reader_checks_both_files_before_listening(self):
        book = read_book(self.path)
        for mismatch in ("index.html", "knowledge.json"):
            for name in ("index.html", "knowledge.json"):
                data = json.dumps(dict(book, model="WRONG") if name == mismatch else book)
                if name == "index.html":
                    data = '<script type="application/json" id="kbData">' + data + "</script>"
                (self.path.parent / name).write_text(data, encoding="utf-8")
            result = self.bridge("--kb", ".", "--serve")
            self.assertEqual(result.returncode, 3)
            self.assertIn("WRONG", result.stderr)
            self.assertIn(mismatch, result.stderr)

    @unittest.skipUnless(sys.platform == "win32" and os.environ.get("BLINK_TEST_KB"),
                         "requires the Windows portable semantic fixture")
    def test_portable_bridge_with_and_without_model(self):
        docs = Path(os.environ["BLINK_TEST_KB"]).resolve()
        launcher = docs.parent / "launch-kb.py"
        if not launcher.is_file():
            self.skipTest("fixture is not a portable bundle")
        root = self.path.parent
        book = read_book(docs)
        config = root / "blink-cli.json"
        kb = dict(model=book["model"], sdkVersion=book["sdkVersion"], path=str(docs))
        config.write_text(json.dumps(dict(schema=1, operations=dict(kb=kb))), encoding="utf-8")
        query = os.environ.get("BLINK_TEST_QUERY", "日志抓取方法")
        argv = [sys.executable, "-I", "-X", "utf8", str(launcher), "--blink-bridge-v1",
                str(root), str(config), str(root / "blink-cli.bat"), query, "--json"]
        env = dict(os.environ)

        def invoke(mode):
            return subprocess.run([*argv, "--search", mode], cwd=root, env=env,
                                  capture_output=True, encoding="utf-8", timeout=60)

        result = invoke("semantic")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["searchMode"], "semantic")
        env["BLINK_MODELS"] = str(root / "empty models")
        result = invoke("auto")
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data["searchMode"], "lexical")
        self.assertIn("缺少向量模型", data["warnings"][0])
        for mode in ("semantic", "hybrid"):
            result = invoke(mode)
            self.assertEqual(result.returncode, 3, result.stderr)
            self.assertEqual(result.stdout, "")

    @unittest.skipUnless(sys.platform == "win32" and os.environ.get("BLINK_TEST_KB"),
                         "requires Windows and the portable KB fixture")
    def test_powershell_sdk_switch_and_copy_read_command(self):
        import base64
        import shutil

        client = Path(os.environ["BLINK_TEST_KB"]).resolve().parent
        if not (client / "launch-kb.py").is_file():
            self.skipTest("fixture is not a portable bundle")
        fixtures = Path(__file__).resolve().parents[1] / "tests/fixtures"
        first = self.path.parent.resolve() / "中文 SDK A"
        second = self.path.parent.resolve() / "中文 SDK 'B'"
        shutil.copytree(fixtures / "blink-project", first)
        second.mkdir()
        # Use the shipped client and native dependencies without copying models.
        target = first / "blink-kb"
        target.mkdir()
        shutil.copy2(client / "launch-kb.py", target)
        for name in ("blink_kb", "_vendor"):
            shutil.copytree(client / name, target / name)
        entry = json.loads((fixtures / "kb-count-entry.json").read_text(encoding="utf-8"))
        for root, model, version in [(first, "MR380R", "v1"), (second, "ML307G", "v2")]:
            book = dict(schema=1, title="SDK", model=model, sdkVersion=version,
                        manuals=[dict(id="m", title="手册", entries=[entry])])
            (root / "knowledge.json").write_text(json.dumps(book), encoding="utf-8")
            kb = dict(path="knowledge.json", model=model, sdkVersion=version)
            (root / "blink-cli.json").write_text(json.dumps(dict(schema=1, operations=dict(kb=kb))), encoding="utf-8")

        def invoke(command, cwd=first, python=sys.executable):
            script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n" + command + "\nexit $LASTEXITCODE"
            encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
            return subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                                  cwd=cwd, env=dict(os.environ, BLINK_PYTHON=python),
                                  capture_output=True, encoding="utf-8", timeout=90)

        def quote(value):
            return "'" + str(value).replace("'", "''") + "'"

        command = ".\\blink-cli.bat"
        info = invoke(command + " kb --info --json")
        self.assertEqual(info.returncode, 0, info.stderr)
        self.assertEqual(json.loads(info.stdout)["model"], "MR380R")
        switched = command + " -C " + quote(second) + " kb"
        result = invoke(switched + " 'ML307G支持多少串口' --search lexical --limit 1")
        self.assertEqual(result.returncode, 0, result.stderr)
        read = result.stdout.split("读取：", 1)[1].strip()
        # Only execute the exact command independently assembled from trusted fixture literals.
        expected = ("& " + quote(first / "blink-cli.bat") + " -C " + quote(second) +
                    " --config " + quote(second / "blink-cli.json") + " kb --kb " +
                    quote(second / "knowledge.json") + " --get 'm#second' --block 'b-UART'")
        self.assertEqual(read, expected)
        result = invoke(read + " --json")
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data["knowledgeBase"]["model"], "ML307G")
        self.assertIn("含日志专用口", data["text"])
        wrong = invoke(switched + " --info --json --kb " + quote(first / "knowledge.json"))
        self.assertEqual(wrong.returncode, 3)
        self.assertEqual(wrong.stdout, "")
        checker = Path(__file__).with_name("check_blink_sdk.py").resolve()
        shutil.copy2(checker, first)
        # Match the shipped MR380R v1 batch file regardless of Git checkout settings.
        wrapper = first / "verify-kb.cmd"
        wrapper.write_bytes(wrapper.read_text(encoding="ascii").replace("\n", "\r\n").encode("ascii"))
        verify = "& " + quote(wrapper)
        check = (verify + " --other-root " + quote(second) +
                 " --query '支持多少串口' --expect '最大组数：4' --expect '引脚复用' --expect '日志专用口'")
        good = invoke(check, cwd=second)
        self.assertEqual(good.returncode, 0, good.stderr)
        self.assertIn("PASS -C", good.stdout)
        bad = invoke(check + " --expect '缺少此内容'", cwd=second)
        self.assertEqual(bad.returncode, 1)
        self.assertIn("缺少预期内容", bad.stderr)
        self.assertEqual(invoke(verify + " --query 'UART'").returncode, 2)

        # The documented local venv must win over a stale BLINK_PYTHON setting.
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(target / ".venv")],
                       check=True, timeout=60)
        local = invoke(verify, cwd=second, python=str(first / "missing.exe"))
        self.assertEqual(local.returncode, 0, local.stderr)
        self.assertIn("SKIP 第二工程", local.stdout)
        book["sdkVersion"] = "wrong"
        (second / "knowledge.json").write_text(json.dumps(book), encoding="utf-8")
        self.assertEqual(invoke(switched + " --get 'm#second'").returncode, 3)

    def test_setup_uses_utf8_for_all_dependency_subprocesses(self):
        from unittest.mock import patch
        from kb_setup import install_dependencies

        with tempfile.TemporaryDirectory(prefix="Blink 安装 ") as temp:
            root = Path(temp)
            (root / "wheelhouse").mkdir()
            with patch("kb_setup.subprocess.run") as run:
                run.return_value.returncode = 1  # Exercise pip repair in an incomplete environment.
                install_dependencies(root)
            commands = [call.args[0] for call in run.call_args_list]
            self.assertEqual([cmd[cmd.index("-m") + 1] for cmd in commands],
                             ["venv", "pip", "ensurepip", "pip", "pip"])
            for cmd in commands:
                self.assertEqual(cmd[1:5], ["-I", "-X", "utf8", "-m"])
            self.assertIn(str(root / "requirements-kb-win.lock"), commands[3])
            self.assertIn("--require-hashes", commands[3])
            self.assertIn("--no-index", commands[3])

    def test_reader_log_retries_only_transient_windows_sharing_violations(self):
        from unittest.mock import Mock, patch
        from kb_setup import release_reader_log

        log = Mock()
        log.name = "reader.log"
        busy = OSError("busy")
        busy.winerror = 32
        with patch.object(Path, "unlink", side_effect=[busy, None]) as unlink, patch("kb_setup.time.sleep") as pause:
            release_reader_log(log)
            log.close.assert_called_once()
            self.assertEqual(unlink.call_count, 2)
            pause.assert_called_once()
        for error in (PermissionError("denied"), busy):
            with patch.object(Path, "unlink", side_effect=error), patch("kb_setup.time.monotonic", side_effect=[0, 6]):
                with self.assertRaises(OSError):
                    release_reader_log(log)

    def test_optional_model_fallback_is_selective(self):
        from unittest.mock import Mock
        from blink_kb.search import Search, VectorUnavailable

        engine = Search.__new__(Search)
        engine.compatible = [True]
        engine.rules = Mock()
        engine.rules.call.side_effect = lambda name, *_: {"requiresLexical": False} if name == "constraints" else [1]
        engine.prepare_vectors = Mock(side_effect=VectorUnavailable("模型未安装"))
        warnings = []
        self.assertEqual(engine.search("串口", "auto", {"limit": 1}, warnings=warnings), ("lexical", [1]))
        self.assertIn("模型未安装", warnings[0])
        for mode in ("semantic", "hybrid"):
            with self.assertRaises(VectorUnavailable):
                engine.search("串口", mode, {"limit": 1}, warnings=[])
        engine.prepare_vectors.side_effect = ValueError("索引损坏")
        with self.assertRaisesRegex(ValueError, "索引损坏"):
            engine.search("串口", "auto", {"limit": 1}, warnings=[])

    def test_queries_and_where_to_read_the_original(self):
        for query in ("AT+MHTTPCFG", "-17", "错误码-17"):
            with self.subTest(query=query):
                result = self.command(query, "--search", "semantic")
                self.assertEqual(result["searchMode"], "lexical")
                self.assertEqual(result["results"][0]["id"], "m-a#a")
        self.assertEqual(self.command("错误码 9999")["results"], [])
        self.assertEqual(self.command("串口")["results"][0]["title"], "外设资源")
        self.assertEqual(self.command("UART", "--manual", "开发指南")["results"][0]["id"], "m-a#b")
        self.assertEqual(self.command("--info")["chapterCount"], 2)
        self.assertEqual(self.command("--list")["manuals"][0]["id"], "m-a")
        reading = self.command("--get", "m-a#a")
        self.assertIn("错误码 -17", reading["text"])
        self.assertEqual(reading["source"]["commit"], "example")

    def test_manual_filter_disambiguates_titles_and_prefers_ids(self):
        original = read_book(self.path)
        first = original["manuals"][0]
        second = dict(first, id="m-b", module="MQTT")
        third = dict(first, id="m-c", title=first["title"] + "附录")
        self.path = Path(self.temp.name) / "knowledge.json"
        for pair in ([first, second], [second, first]):
            self.path.write_text(json.dumps(dict(original, manuals=[*pair, third])), encoding="utf-8")
            with self.assertRaises(ValueError) as caught:
                self.command("UART", "--manual", first["title"])
            self.assertIn("[m-a]", str(caught.exception))
            self.assertIn("[m-b]", str(caught.exception))
            self.assertNotIn("[m-c]", str(caught.exception))
            with self.assertRaisesRegex(ValueError, r"\[m-c\]"):
                self.command("UART", "--manual", "指南")
            self.assertEqual(self.command("UART", "--manual", "m-b")["results"][0]["manualId"], "m-b")
        self.path.write_text(json.dumps(dict(original, manuals=[dict(first, title="m-b"), second])), encoding="utf-8")
        self.assertEqual(self.command("UART", "--manual", "m-b")["results"][0]["manualId"], "m-b")

    def test_repeated_archive_members_are_rejected(self):
        with ZipFile(self.path, "a") as archive:
            with self.assertWarns(UserWarning):
                archive.writestr("docs/knowledge.json", "{}")
        with self.assertRaisesRegex(ValueError, "重复"):
            read_book(self.path)

    def test_duplicate_merge_rejected(self):
        with self.assertRaisesRegex(ValueError, "重复手册"):
            self.command("UART", "--merge", str(self.path))

    def test_old_and_new_html_data_formats(self):
        value = {"title": "</script> 中文", "schema": 1}
        data = json.dumps(value).replace("<", "\\u003c")
        for page in ('<script>(function(){})(' + data + ',{});</script>',
                     '<script type="application/json" id="kbData">' + data + '</script>'):
            self.assertEqual(parse_html(page), value)

    @unittest.skipUnless(os.environ.get("BLINK_TEST_KB"), "requires a generated semantic fixture")
    def test_local_reader_lazy_cache_and_latest_query(self):
        program = '''
import time
from pathlib import Path
from blink_kb.search import Search
from blink_kb.reader import serve
original = Search.search
def delayed(self, *args):
    time.sleep(0.25)
    return original(self, *args)
Search.search = delayed
import os
serve(Path(os.environ["BLINK_TEST_KB"]))
'''
        env = dict(os.environ, PYTHONPATH=str(Path(__file__).parent) + os.pathsep + os.environ.get("PYTHONPATH", ""))
        process = subprocess.Popen([sys.executable, "-u", "-c", program], env=env, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True, encoding="utf-8")
        try:
            line = process.stdout.readline()
            match = re.search(r"http://127\.0\.0\.1:\d+", line)
            self.assertIsNotNone(match, line)
            url = match[0]
            with urlopen(Request(url, headers={"Accept-Encoding": "gzip"}), timeout=30) as response:
                self.assertEqual(response.headers["Content-Encoding"], "gzip")
                page = gzip.decompress(response.read()).decode()
                etag = response.headers["ETag"]
            data = parse_html(page)
            self.assertTrue(all("body" not in manual for manual in data["manuals"]))
            from urllib.error import HTTPError
            with self.assertRaises(HTTPError) as unchanged:
                urlopen(Request(url, headers={"If-None-Match": etag}), timeout=30)
            self.assertEqual(unchanged.exception.code, 304)
            with urlopen(url + "/content/" + data["manuals"][0]["id"] + ".html", timeout=30) as response:
                self.assertGreater(len(response.read()), 10)
            query = os.environ.get("BLINK_TEST_QUERY", "日志抓取方法")
            def post(_):
                request = Request(url + "/search", data=json.dumps({"query": query}).encode(),
                                  headers={"Origin": url, "Content-Type": "application/json"})
                with urlopen(request, timeout=60) as response:
                    return json.load(response)
            with ThreadPoolExecutor(max_workers=6) as clients:
                results = list(clients.map(post, range(6)))
            self.assertTrue(any(result.get("superseded") for result in results))
            self.assertTrue(any(result.get("hits") for result in results))
            self.assertTrue(post(0)["hits"])
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            process.stdout.close()
            process.stderr.close()

    @unittest.skipUnless(os.environ.get("BLINK_TEST_KB"), "requires a generated semantic fixture")
    def test_shared_index_and_vector_model(self):
        args = ["--kb", os.environ["BLINK_TEST_KB"]]
        query = os.environ.get("BLINK_TEST_QUERY", "日志抓取方法")
        title = os.environ.get("BLINK_TEST_TITLE", query)
        for mode in ("semantic", "hybrid"):
            with self.subTest(mode=mode):
                result = run(get_args([*args, query, "--search", mode]))
                self.assertEqual(result["searchMode"], mode)
                self.assertEqual(result["results"][0]["title"], title)
                if mode == "semantic":
                    self.assertIn("semanticScore", result["results"][0])
                if block := result["results"][0].get("chunk", {}).get("blockId"):
                    reading = run(get_args([*args, "--get", result["results"][0]["id"], "--block", block]))
                    self.assertEqual(reading["block"]["id"], block)

    def test_reference_only_is_machine_readable(self):
        book = read_book(self.path)
        entry = book["manuals"][0]["entries"][0]
        entry["text"] = "这里只提到 cm_port_read，没有返回值说明。"
        self.path = self.path.with_suffix(".json")
        self.path.write_text(json.dumps(book), encoding="utf-8")
        hit = self.command("cm_port_read 返回值", "--search", "lexical")["results"][0]
        self.assertEqual(hit["evidence"], "reference-only")
        self.assertIn("cm_port_read", hit["excerpt"])
        self.assertIn("仅供参考", hit["reason"])

    def test_lexical_count_row_round_trip(self):
        book = read_book(self.path)
        fixture = Path(__file__).resolve().parents[1] / "tests/fixtures/kb-count-entry.json"
        book["manuals"][0]["entries"].append(json.loads(fixture.read_text(encoding="utf-8")))
        self.path = self.path.with_suffix(".json")
        book["model"] = "MR380R"
        self.path.write_text(json.dumps(book), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "MR380R.*ML307G"):
            self.command("ML307G支持多少串口", "--search", "semantic")
        hit = self.command("MR380R支持多少串口", "--search", "lexical")["results"][0]
        self.assertEqual(hit["chunk"]["blockId"], "b-UART")
        self.assertIn("含日志专用口", hit["excerpt"])
        data = self.command("--get", hit["id"], "--block", hit["chunk"]["blockId"])
        self.assertIn("最大组数：4", data["text"])
        self.assertIn("含日志专用口", data["text"])


if __name__ == "__main__":
    unittest.main()
