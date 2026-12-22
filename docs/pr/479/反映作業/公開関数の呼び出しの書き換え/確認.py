"""残すと決めた行のほかに、mdmark の公開関数を位置引数で呼んでいる箇所が無いかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import positional_calls, target_root  # noqa: E402

# 残す呼び出し（パスと行の内容）。位置引数を受け付ける mdmark の commit 580fae8 を読み込む参考モック
EXPECTED_CALLS = {("docs/mock/refs/56/assets/prompt-doc.js", "mount(body, {")}


def main(argv: list[str]) -> int:
    """位置引数の呼び出しの残りを観測する。"""
    try:
        root, _ = target_root(argv)
    except ValueError as error:
        print("対象のリポジトリ: failed")
        print(error)
        return 1
    try:
        calls = positional_calls(root)
    except RuntimeError as error:
        print("位置引数の呼び出し: failed")
        print(error)
        return 1
    unexpected: list[str] = []
    for call in calls:
        # `{パス}:{行番号}: {内容}` の行番号は、ほかの変更でずれるため比べない
        path, _, content = call.split(":", 2)
        if (path, content.strip()) in EXPECTED_CALLS:
            print(f"残す行: {call}")
        else:
            unexpected.append(call)
    # 残すと決めていない呼び出しがあるか
    if unexpected:
        # ある: 行を出力して失敗にする
        print(f"位置引数の呼び出し: failed（{len(unexpected)} 行）")
        for call in unexpected:
            print(call)
        return 1
    print(f"位置引数の呼び出し: ok（残す行 {len(calls)} 行のみ）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
