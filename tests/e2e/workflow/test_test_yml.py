"""テストの全件実行の workflow（.github/workflows/test.yml）の E2E テスト。本物の GitHub Actions で起動して確認する。"""

from __future__ import annotations

import re
import subprocess
from collections.abc import Callable, Mapping
from pathlib import Path

import pytest

# 起動する workflow のファイル名
WORKFLOW = "test.yml"

# ログを上げる成果物の名前と、その中のファイル名
ARTIFACT = "test-log"
LOG_FILE = "test.log"

# workflow のファイルの step の名前。GitHub が追加する step（Set up job 等）は確認しない
STEPS = (
    "ブランチを取得する",
    "Node.js を入れる",
    "uv を入れる",
    "uv のフォルダを取得する",
    "Python と依存のキャッシュを復元する",
    "Python の依存を入れる",
    "mdmark の参照先の commit を取得する",
    "mdmark のキャッシュを復元する",
    "npm の依存のキャッシュを復元する",
    "npm の依存を入れる",
    "Chromium のキャッシュを復元する",
    "Chromium を入れる",
    "Chromium の OS の依存を入れる",
    "層の全件を回す",
    "ログを成果物に上げる",
)

# ジョブ cache の step の名前
CACHE_JOB_STEPS = (
    "ブランチを取得する",
    "Node.js を入れる",
    "uv を入れる",
    "uv のフォルダを取得する",
    "Python と依存のキャッシュを復元する",
    "Python の依存を入れる",
    "mdmark の参照先の commit を取得する",
    "mdmark のキャッシュを復元する",
    "mdmark を取得する",
    "npm の依存のキャッシュを復元する",
    "npm の依存を入れる",
    "Chromium のキャッシュを復元する",
    "Chromium を入れる",
)

# backend- の層のキャッシュが無いときに通る step
BACKEND_STEPS = {
    "uv を入れる": "success",
    "uv のフォルダを取得する": "success",
    "Python と依存のキャッシュを復元する": "success",
    "Python の依存を入れる": "success",
}

# backend-integration の層だけが通る mdmark の step
MDMARK_STEPS = {
    "mdmark の参照先の commit を取得する": "success",
    "mdmark のキャッシュを復元する": "success",
}

# frontend- の層のキャッシュが無いときに通る step
FRONTEND_STEPS = {
    "npm の依存のキャッシュを復元する": "success",
    "npm の依存を入れる": "success",
}

# frontend-integration の層のキャッシュが無いときに通る Chromium の step
CHROMIUM_STEPS = {
    "Chromium のキャッシュを復元する": "success",
    "Chromium を入れる": "success",
}

# ジョブ cache が保存するキャッシュのキーの接頭辞（uv のキャッシュは python-uv-deps- に含む）
CACHE_KEY_PREFIXES = ("python-uv-deps-", "mdmark-npx-", "npm-deps-", "chromium-")

# astral-sh/setup-uv が uv のキャッシュを保存するときのキーの接頭辞（enable-cache: false のため並ばない）
SETUP_UV_KEY_PREFIX = "setup-uv-"

# 復元した uv のキャッシュから UV_OFFLINE=1 で依存をインストールする結合テスト（fixture dev_docs_clone）
OFFLINE_SYNC_TEST = "tests/integration/server/test_update.py"

# 検証用のブランチの名前の接頭辞（conftest の branch_factory と同じ）
TEST_BRANCH_GLOB = "test-workflow/**"

# pytest の最終行の集計
PYTEST_SUMMARY = re.compile(r"^=+ .*\d+ (passed|failed).* in [\d.]+s.*=+$", re.MULTILINE)

# vitest の集計（テストの件数の行）
VITEST_SUMMARY = re.compile(r"^\s*Tests\s+.*\d+ passed.*$", re.MULTILINE)

# Playwright の集計（成功したテストの件数の行）
PLAYWRIGHT_SUMMARY = re.compile(r"^\s*\d+ passed \(.+\)$", re.MULTILINE)

# 端末の色の制御文字（vitest・Playwright が集計の行に付ける）
ANSI_ESCAPE = re.compile(r"\x1b\[[0-9;]*m")

# 検証用のブランチを push する前に、worktree へ適用する変更
type Mutation = Callable[[Path], None]

# 検証用のブランチを作る関数（branch_factory の fixture）
type BranchFactory = Callable[[Mutation | None], str]

# workflow を起動して、実行の ID・結論・step ごとの結論を返却する関数（workflow_runner の fixture）
type WorkflowRunner = Callable[[str, str, Mapping[str, str]], tuple[str, str, dict[str, str]]]

# 成果物の中のファイルの本文を返却する関数（artifact_reader の fixture）
type ArtifactReader = Callable[[str, str, str], str]

# push で起動した実行を待ち、実行の ID・結論・step ごとの結論・ジョブごとの結論を返却する関数（push_run_waiter の fixture）
type PushRunWaiter = Callable[[str, str], tuple[str, str, dict[str, str], dict[str, str]]]

# 実行の全てのジョブのログを返却する関数（job_log_reader の fixture）
type JobLogReader = Callable[[str], str]

# ブランチが作ったキャッシュのキーを返却する関数（cache_key_lister の fixture）
type CacheKeyLister = Callable[[str], list[str]]


def _read_log(artifact_reader: ArtifactReader, run_id: str) -> str:
    """成果物のログを取得し、色の制御文字を除いた本文を返却する。"""
    return ANSI_ESCAPE.sub("", artifact_reader(run_id, ARTIFACT, LOG_FILE))


def _assert_steps(
    steps: Mapping[str, str], expected: Mapping[str, str], names: tuple[str, ...] = STEPS
) -> None:
    """図の step が期待した結論で通り、図に無い step が skipped かを確認する（names は起動したジョブの step の名前）。"""
    for name in names:
        assert steps.get(name) == expected.get(name, "skipped"), name


def _drop_caches(worktree: Path) -> None:
    """uv.lock と package-lock.json の末尾に空行を 1 つ追加し、依存の中身を変えずにキャッシュのキーを変える（補足『キャッシュの無いブランチ』）。"""
    for name in ("uv.lock", "package-lock.json"):
        path = worktree / name
        path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")


def _compose(*mutations: Mutation) -> Mutation:
    """複数の変更を順に適用する変更を返却する。"""

    def _apply(worktree: Path) -> None:
        for mutation in mutations:
            mutation(worktree)

    return _apply


def _pin_mdmark_ref(worktree: Path) -> None:
    """MDMARK_REF を mdmark の develop がその時点で指す commit の SHA に書き換え、mdmark のキャッシュのキーを変える。"""
    result = subprocess.run(
        ["git", "ls-remote", "https://github.com/shuhei1101/mdmark", "refs/heads/develop"],
        capture_output=True,
        text=True,
        timeout=120,
        check=True,
    )
    sha = result.stdout.split()[0]
    path = worktree / "tests/integration/server/test_get_document.py"
    text = path.read_text(encoding="utf-8")
    assert 'MDMARK_REF = "develop"' in text
    path.write_text(
        text.replace('MDMARK_REF = "develop"', f'MDMARK_REF = "{sha}"'), encoding="utf-8"
    )


def _push_to_test_branches(worktree: Path) -> None:
    """test.yml の on.push.branches に検証用のブランチを追加し、push でジョブ cache を起動させる。"""
    path = worktree / ".github/workflows/test.yml"
    text = path.read_text(encoding="utf-8")
    before = "  push:\n    branches:\n      - develop\n"
    assert before in text
    path.write_text(
        text.replace(before, f"{before}      - '{TEST_BRANCH_GLOB}'\n"), encoding="utf-8"
    )


def _add_failing_test(worktree: Path) -> None:
    """tests/unit/ に必ず失敗するテストを 1 件追加する。"""
    (worktree / "tests/unit/test_always_fail.py").write_text(
        '"""検証用に必ず失敗するテスト。"""\n\n\n'
        "def test_always_fail() -> None:\n"
        '    """必ず失敗する。"""\n'
        "    assert False\n",
        encoding="utf-8",
    )


def _add_silent_test(worktree: Path) -> None:
    """tests/unit/ に、何も出力せずに 60 秒待つテストを 1 件追加する。"""
    (worktree / "tests/unit/test_silent_wait.py").write_text(
        '"""検証用に何も出力せずに待つテスト。"""\n\n'
        "import time\n\n\n"
        "def test_silent_wait() -> None:\n"
        '    """何も出力せずに 60 秒待つ。"""\n'
        "    time.sleep(60)\n",
        encoding="utf-8",
    )


def _break_package_lock(worktree: Path) -> None:
    """package-lock.json を JSON として読めない内容にし、npm ci を失敗させる。"""
    (worktree / "package-lock.json").write_text("{\n", encoding="utf-8")


def test_normal(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """単体テスト（バック）の層の全件が pass して成功で終わる（正常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "backend-unit"})

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    summary = PYTEST_SUMMARY.search(log)
    assert summary is not None
    # 手元の全件実行の skip は 0 件（2026-11-17 の計測）
    assert "skipped" not in summary[0]


def test_normal_when_backend_integration(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """結合テスト（バック）の層の全件が pass して成功で終わる（正常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "backend-integration"})

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            **MDMARK_STEPS,
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    summary = PYTEST_SUMMARY.search(log)
    assert summary is not None
    # 手元の全件実行の skip は 0 件（2026-11-17 の計測）
    assert "skipped" not in summary[0]


def test_normal_when_frontend_unit(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """単体テスト（フロント）の層の全件が pass して成功で終わる（正常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "frontend-unit"})

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **FRONTEND_STEPS,
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    summary = VITEST_SUMMARY.search(log)
    assert summary is not None
    # 手元の全件実行の skip は 0 件（2026-11-17 の計測）
    assert "skipped" not in summary[0]


def test_normal_when_frontend_integration(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """結合テスト（フロント）の層の全件が pass して成功で終わる（正常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "frontend-integration"})

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **FRONTEND_STEPS,
            **CHROMIUM_STEPS,
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert PLAYWRIGHT_SUMMARY.search(log) is not None
    # 手元の全件実行の skip は 0 件（2026-11-17 の計測）
    assert re.search(r"^\s*\d+ skipped$", log, re.MULTILINE) is None


def test_normal_when_paths_given(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """指定した結合テストだけを回し、成功で終わる（正常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(
        WORKFLOW, branch, {"layer": "backend-integration", "paths": "tests/integration/plugin/"}
    )

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            **MDMARK_STEPS,
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert "tests/integration/plugin/" in log
    assert "tests/integration/server/" not in log


def test_normal_when_cache_restored(
    branch_factory: BranchFactory,
    workflow_runner: WorkflowRunner,
    artifact_reader: ArtifactReader,
    job_log_reader: JobLogReader,
) -> None:
    """同じブランチの 2 回目の実行で依存とブラウザのキャッシュを復元し、入れる step を飛ばして成功で終わる（正常系）。"""
    # 準備（同じ層を 1 回成功させ、ブランチのキャッシュを作る）
    branch = branch_factory(_drop_caches)
    _, first, _ = workflow_runner(WORKFLOW, branch, {"layer": "frontend-integration"})
    assert first == "success"
    _, first_backend, _ = workflow_runner(WORKFLOW, branch, {"layer": "backend-unit"})
    assert first_backend == "success"

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "frontend-integration"})
    backend_id, backend_conclusion, backend_steps = workflow_runner(
        WORKFLOW, branch, {"layer": "backend-unit"}
    )

    # 検証
    assert conclusion == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            "npm の依存のキャッシュを復元する": "success",
            "Chromium のキャッシュを復元する": "success",
            "Chromium の OS の依存を入れる": "success",
            "層の全件を回す": "success",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert PLAYWRIGHT_SUMMARY.search(log) is not None
    # 手元の全件実行の skip は 0 件（2026-11-17 の計測）
    assert re.search(r"^\s*\d+ skipped$", log, re.MULTILINE) is None
    # 同じ結論になる例: backend-unit の 2 回目は Python の依存を入れず、uv が Python を取得しない
    assert backend_conclusion == "success"
    assert backend_steps["Python の依存を入れる"] == "skipped"
    assert "Downloading cpython" not in job_log_reader(backend_id)
    # backend-integration も Python の依存を入れず、復元した uv のキャッシュで dev_docs_clone の uv sync が通る
    integration_id, integration_conclusion, integration_steps = workflow_runner(
        WORKFLOW, branch, {"layer": "backend-integration", "paths": OFFLINE_SYNC_TEST}
    )
    assert integration_conclusion == "success"
    assert integration_steps["Python の依存を入れる"] == "skipped"
    integration_log = _read_log(artifact_reader, integration_id)
    integration_summary = PYTEST_SUMMARY.search(integration_log)
    assert integration_summary is not None
    assert "error" not in integration_summary[0]
    assert "failed" not in integration_summary[0]
    assert f"{OFFLINE_SYNC_TEST}::" in integration_log


def test_normal_when_cache_job_runs(
    branch_factory: BranchFactory, push_run_waiter: PushRunWaiter, cache_key_lister: CacheKeyLister
) -> None:
    """push で起動し、テストを回さずに依存とブラウザを入れてキャッシュを保存し、成功で終わる（正常系）。"""
    # 準備（push で起動する変更と、キャッシュのキーを変える変更を適用して push する）
    branch = branch_factory(_compose(_push_to_test_branches, _pin_mdmark_ref, _drop_caches))

    # 実行
    _, conclusion, steps, jobs = push_run_waiter(WORKFLOW, branch)

    # 検証
    assert conclusion == "success"
    assert jobs["test"] == "skipped"
    assert jobs["cache"] == "success"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            **MDMARK_STEPS,
            "mdmark を取得する": "success",
            **FRONTEND_STEPS,
            **CHROMIUM_STEPS,
        },
        CACHE_JOB_STEPS,
    )
    keys = cache_key_lister(branch)
    for prefix in CACHE_KEY_PREFIXES:
        assert any(key.startswith(prefix) for key in keys), prefix
    assert not any(key.startswith(SETUP_UV_KEY_PREFIX) for key in keys)


def test_error_when_tests_fail(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """層の全件に fail があり、ログを上げて失敗で終わる（異常系）。"""
    # 準備
    branch = branch_factory(_compose(_add_failing_test, _drop_caches))

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "backend-unit"})

    # 検証
    assert conclusion == "failure"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            "層の全件を回す": "failure",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert "test_always_fail" in log
    summary = PYTEST_SUMMARY.search(log)
    assert summary is not None
    assert "failed" in summary[0]


def test_error_when_output_stalls(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner, artifact_reader: ArtifactReader
) -> None:
    """出力が上限の時間を超えて変わらず、テストを止めてログを上げ、失敗で終わる（異常系）。"""
    # 準備
    branch = branch_factory(_compose(_add_silent_test, _drop_caches))

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "backend-unit"})

    # 検証
    assert conclusion == "failure"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **BACKEND_STEPS,
            "層の全件を回す": "failure",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert "出力が 7 秒変わらなかったため、テストを止めた" in log


def test_error_when_setup_fails(
    branch_factory: BranchFactory, workflow_runner: WorkflowRunner
) -> None:
    """依存の導入に失敗し、層の全件を回さずにログを上げて失敗で終わる（異常系）。"""
    # 準備
    branch = branch_factory(_break_package_lock)

    # 実行
    _, conclusion, steps = workflow_runner(WORKFLOW, branch, {"layer": "frontend-unit"})

    # 検証
    assert conclusion == "failure"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            "npm の依存のキャッシュを復元する": "success",
            "npm の依存を入れる": "failure",
            "ログを成果物に上げる": "success",
        },
    )


@pytest.mark.parametrize(
    ("inputs", "expected_steps", "reason"),
    [
        pytest.param(
            {"layer": "backend-integration", "paths": "tests/integration/frontend/"},
            {**BACKEND_STEPS, **MDMARK_STEPS},
            "paths の値が層の結合テストのフォルダの外（tests/integration/frontend/ は frontend-integration の層）: tests/integration/frontend/",
            id="other-layer-folder",
        ),
        pytest.param(
            {"layer": "backend-unit", "paths": "tests/integration/"},
            BACKEND_STEPS,
            "paths は結合テストの層でだけ指定できる: layer=backend-unit",
            id="not-integration-layer",
        ),
        pytest.param(
            {"layer": "frontend-integration", "paths": "tests/integration/frontend/../server/"},
            {**FRONTEND_STEPS, **CHROMIUM_STEPS},
            "paths の値が .. を含む: tests/integration/frontend/../server/",
            id="parent-directory",
        ),
        pytest.param(
            {"layer": "backend-integration", "paths": "tests/integration/plugin/;ls"},
            {**BACKEND_STEPS, **MDMARK_STEPS},
            "paths に許可しない文字がある（英数字・_・.・/・-・空白だけを許可する）: tests/integration/plugin/;ls",
            id="forbidden-character",
        ),
    ],
)
def test_error_when_paths_outside_layer(
    branch_factory: BranchFactory,
    workflow_runner: WorkflowRunner,
    artifact_reader: ArtifactReader,
    inputs: Mapping[str, str],
    expected_steps: Mapping[str, str],
    reason: str,
) -> None:
    """paths に層の結合テストのフォルダの外のパスを指定し、テストを回さずに失敗で終わる（異常系）。"""
    # 準備
    branch = branch_factory(_drop_caches)

    # 実行
    run_id, conclusion, steps = workflow_runner(WORKFLOW, branch, inputs)

    # 検証
    assert conclusion == "failure"
    _assert_steps(
        steps,
        {
            "ブランチを取得する": "success",
            "Node.js を入れる": "success",
            **expected_steps,
            "層の全件を回す": "failure",
            "ログを成果物に上げる": "success",
        },
    )
    log = _read_log(artifact_reader, run_id)
    assert reason in log
    assert PYTEST_SUMMARY.search(log) is None
    assert PLAYWRIGHT_SUMMARY.search(log) is None
