"""リポジトリの直下の mdmark-version.ini が v0.17.0 で、残すと決めた行のほかに、別のバージョンを指す mdmark の参照が無いかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import COMPLIANCE_FILE, pinned, remaining, target_root  # noqa: E402

VERSION = "0.17.0"

DEVELOP_URL = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist"
NPM_URL = "https://cdn.jsdelivr.net/npm/@shuhei_nishikawa/mdmark@"
DOC_VIEW_TESTS = "tests/unit/frontend/src/features/docs/doc-view"
ADAPTER_TEST = "tests/unit/frontend/src/shared/adapters/mdmark.test.ts"
MODULE_MDMARK = "docs/module/MOD-155-239.ts.yaml"
MOCK_COMMIT = "cdn.jsdelivr.net/gh/shuhei1101/mdmark@580fae8"

# 残す参照（パスと行の内容）。バージョンごとの URL を検証するテストとその設計書の期待値、develop の URL を差し替えるテスト
EXPECTED_REMAINING = {
    (
        MODULE_MDMARK,
        f"expected: '`js` が `{NPM_URL}0.13.0/dist/index.js`、`css` が `…@0.13.0/dist/index.css`'",
    ),
    (
        MODULE_MDMARK,
        f"expected: '`js` が `{DEVELOP_URL}/index.js` と `…mdmark@73ca260/dist/index.js`'",
    ),
    (MODULE_MDMARK, f"expected: '`js` が `{NPM_URL}1.2.3/dist/index.js`'"),
    (
        f"{DOC_VIEW_TESTS}/components/doc-body.test.tsx",
        f'vi.mock("{DEVELOP_URL}/index.js", () => ({{ mount }}));',
    ),
    (f"{DOC_VIEW_TESTS}/components/doc-field-editor.test.tsx", f'"{DEVELOP_URL}/index.js",'),
    (f"{DOC_VIEW_TESTS}/components/markdown-field-panel.test.tsx", f'"{DEVELOP_URL}/index.js",'),
    (f"{DOC_VIEW_TESTS}/components/markdown-preview.test.tsx", f'"{DEVELOP_URL}/index.js",'),
    (f"{DOC_VIEW_TESTS}/components/whole-file-editor.test.tsx", f'"{DEVELOP_URL}/index.js",'),
    (
        f"{DOC_VIEW_TESTS}/doc-view-screen.test.tsx",
        f'vi.mock("{DEVELOP_URL}/index.js", () => ({{ mount }}));',
    ),
    (
        f"{DOC_VIEW_TESTS}/hooks/use-mdmark.test.ts",
        f'const MDMARK_URL = "{DEVELOP_URL}/index.js";',
    ),
    (ADAPTER_TEST, f'const MDMARK_URL = "{DEVELOP_URL}/index.js";'),
    (ADAPTER_TEST, f'const MDMARK_CSS = "{DEVELOP_URL}/index.css";'),
}

# 残す commit の参照（パスと参照）。commit で固定したモックと、SHA の URL を検証するテスト
EXPECTED_PINNED = {
    ("docs/mock/pages/doc-view/56/a-poc-order/index.html", MOCK_COMMIT),
    ("docs/mock/pages/doc-view/56/b-examples-first/index.html", MOCK_COMMIT),
    ("docs/mock/pages/doc-view/56/c-a43/index.html", MOCK_COMMIT),
    ("docs/mock/refs/56/assets/prompt-doc.js", MOCK_COMMIT),
    (ADAPTER_TEST, "cdn.jsdelivr.net/gh/shuhei1101/mdmark@73ca260"),
}

# 過去のバージョンで確認した記録の行（パスと行の先頭）。記録の追記で行の内容が変わるため、先頭のみを比べる
EXPECTED_HISTORY = {("docs/library/LIB-155-9.yaml", "detail: '2026-")}


def is_history(path: str, content: str) -> bool:
    """過去のバージョンで確認した記録の行かを返却する。"""
    return any(path == file and content.startswith(head) for file, head in EXPECTED_HISTORY)


def report(step: str, lines: list[str], expected: set[tuple[str, str]]) -> bool:
    """残すと決めた行とそれ以外の行を分けて出力し、それ以外の行が無いかを返却する。"""
    unexpected: list[str] = []
    for line in lines:
        # `{パス}:{行番号}: {内容}` の行番号は、ほかの変更でずれるため比べない
        path, _, content = line.split(":", 2)
        if (path, content.strip()) in expected or is_history(path, content.strip()):
            print(f"残す行: {line}")
        else:
            unexpected.append(line)
    # 残すと決めていない行があるか
    if unexpected:
        # ある: 行を出力して失敗にする
        print(f"{step}: failed（{len(unexpected)} 行）")
        for line in unexpected:
            print(line)
        return False
    print(f"{step}: ok（残す行 {len(lines)} 行のみ）")
    return True


def main(argv: list[str]) -> int:
    """準拠バージョン・残りの参照・commit の参照を観測する。"""
    try:
        root, _ = target_root(argv)
    except ValueError as error:
        print("対象のリポジトリ: failed")
        print(error)
        return 1
    # 準拠バージョンのファイル
    ini = root / COMPLIANCE_FILE
    first = ini.read_text(encoding="utf-8").partition("\n")[0] if ini.exists() else None
    passed = first == f"v{VERSION}"
    print(f"準拠バージョン: {'ok' if passed else 'failed'}（{COMPLIANCE_FILE}: {first}）")
    # 別のバージョンを指す参照と、commit の参照
    try:
        rest = remaining(root, VERSION)
        kept = pinned(root, VERSION)
    except RuntimeError as error:
        print("mdmark の参照: failed")
        print(error)
        return 1
    passed = report("mdmark の参照", rest, EXPECTED_REMAINING) and passed
    passed = report("commit の参照", kept, EXPECTED_PINNED) and passed
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
