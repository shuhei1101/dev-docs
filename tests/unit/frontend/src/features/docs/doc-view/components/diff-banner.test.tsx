import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { DiffBanner } from "@/features/docs/doc-view/components/diff-banner";
import { refsResponse } from "@tests/helpers/fixtures";
import { renderWithTheme } from "@tests/helpers/render";

// リビジョンの一覧に無いコミットと比較している場合、そのコミットを比較元の選択肢の先頭に出す（正常系）
test("test_diff_banner", async () => {
  renderWithTheme(
    <DiffBanner
      base="deadbee"
      head="main"
      refs={refsResponse() as never}
      onChange={vi.fn()}
      onClear={vi.fn()}
    />,
  );

  await userEvent.click(screen.getByRole("combobox", { name: "比較元" }));

  const options = await screen.findAllByRole("option");
  expect(options[0]).toHaveTextContent("deadbee");
});

// 「差分の強調を解除」のどちらのボタンを押しても、解除を通知する（正常系）
test("test_diff_banner_when_clear", async () => {
  const onClear = vi.fn();
  renderWithTheme(
    <DiffBanner
      base="v0.1.0"
      head="main"
      refs={refsResponse() as never}
      onChange={vi.fn()}
      onClear={onClear}
    />,
  );

  // 文字のボタンとアイコンのみのボタンを両方描き、幅に合う方だけを CSS の @container で出す
  const buttons = screen.getAllByRole("button", { name: "差分の強調を解除" });
  expect(buttons).toHaveLength(2);
  for (const button of buttons) await userEvent.click(button);

  expect(onClear).toHaveBeenCalledTimes(2);
});
