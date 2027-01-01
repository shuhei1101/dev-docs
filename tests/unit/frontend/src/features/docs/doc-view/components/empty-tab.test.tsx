import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { EmptyTab } from "@/features/docs/doc-view/components/empty-tab";
import { renderWithTheme } from "@tests/helpers/render";

// リビジョンが無い配信元の場合、文書が無い旨を出し、確認する設定の案内からリビジョンを省く（正常系）
test("test_empty_tab_when_not_git", () => {
  renderWithTheme(<EmptyTab tab={{ title: "規約", active: true, items: [] } as never} index={1} ref={null} />);

  expect(screen.getByText("規約の文書はありません")).toBeInTheDocument();
  expect(screen.getByText(/nav\.tabs\[1\]\.paths/)).not.toHaveTextContent("、リビジョン");
});
