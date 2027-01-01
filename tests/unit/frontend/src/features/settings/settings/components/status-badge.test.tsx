import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { StatusBadge } from "@/features/settings/settings/components/status-badge";
import badgeClasses from "@/features/settings/settings/components/status-badge.module.css";
import { settingsSource } from "@tests/helpers/fixtures";
import { renderWithTheme } from "@tests/helpers/render";
import { defined } from "@tests/helpers/defined";

// 検証で除外された配信元の場合、配信停止と、除外した理由を出す（正常系）
test("test_status_badge", () => {
  const source = settingsSource("a", {
    status: "not_served",
    errors: [{ path: "documents[0]", reason: "paths が必要です" }],
  });

  renderWithTheme(<StatusBadge source={source as never} />);

  expect(screen.getByText("配信停止")).toBeInTheDocument();
  expect(screen.getByText(/起動時の検証で除外しました。/)).toBeInTheDocument();
  expect(screen.getByText(/documents\[0\] paths が必要です/)).toBeInTheDocument();
});

// 設定のバージョンがサーバーと異なる場合、設定のバージョンと、読み込めるバージョンを出す（正常系）
test("test_status_badge_when_old_config_version", () => {
  const source = settingsSource("a", { configVersion: { config: "1", server: "2" } });

  renderWithTheme(<StatusBadge source={source as never} />);

  expect(screen.getByText("設定のバージョン 1（project-index が読み込めるのは 2）")).toBeInTheDocument();
});

// 状態のラベルに、折り返し用のクラスを付ける（正常系）
test("test_status_badge_when_wrapped", () => {
  const source = settingsSource("a", { status: "pending_reload" });

  renderWithTheme(<StatusBadge source={source as never} />);

  expect(screen.getByText("再読み込み待ち")).toHaveClass(defined(badgeClasses["label"]));
});
