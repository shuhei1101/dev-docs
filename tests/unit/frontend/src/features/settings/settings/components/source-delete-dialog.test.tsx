import { QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { expect, test, vi } from "vitest";

import { SourceDeleteDialog } from "@/features/settings/settings/components/source-delete-dialog";
import { clickOutside, nextTask } from "@tests/helpers/dialog";
import { PROBLEM_HEADERS, problem, settingsSource } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { createTestQueryClient, renderWithTheme } from "@tests/helpers/render";
import { toast } from "@/shared/lib/toast";

vi.mock("@/shared/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const sources = [settingsSource("a"), settingsSource("b")];

const renderDialog = (onOpenChange = vi.fn()) => {
  renderWithTheme(
    <QueryClientProvider client={createTestQueryClient()}>
      <SourceDeleteDialog open onOpenChange={onOpenChange} sources={sources as never} index={0} />
    </QueryClientProvider>,
  );
  return onOpenChange;
};

test("test_source_delete_dialog", async () => {
  let body: { sources: { id: string }[] } | null = null;
  server.use(
    http.put("/_api/settings/sources", async ({ request }) => {
      body = (await request.json()) as typeof body;
      return HttpResponse.json({ sources: [{ id: "b", status: "serving", errors: [] }] });
    }),
  );
  const onOpenChange = renderDialog();

  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  await waitFor(() => expect(body?.sources.map((item) => item.id)).toEqual(["b"]));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});

test("test_source_delete_dialog_when_failed", async () => {
  server.use(
    http.put("/_api/settings/sources", () =>
      HttpResponse.json(
        { type: "urn:dev-docs:error:Error", title: "Error", status: 500, detail: "x", nextSteps: [] },
        { status: 500, headers: { "Content-Type": "application/problem+json" } },
      ),
    ),
  );
  const onOpenChange = renderDialog();

  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(
    /^端末の設定を保存できませんでした。$/,
  );
  expect(toast.error).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("test_source_delete_dialog_when_conflict", async () => {
  server.use(
    http.put("/_api/settings/sources", () =>
      HttpResponse.json(problem(409, { current: "v2" }), { status: 409, headers: PROBLEM_HEADERS }),
    ),
  );
  const onOpenChange = renderDialog();

  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  expect(await screen.findByText("他の変更があったため削除できませんでした")).toBeInTheDocument();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

test("test_source_delete_dialog_when_gone", () => {
  const client = createTestQueryClient();
  const view = renderWithTheme(
    <QueryClientProvider client={client}>
      <SourceDeleteDialog open onOpenChange={vi.fn()} sources={sources as never} index={1} />
    </QueryClientProvider>,
  );

  view.rerender(
    <QueryClientProvider client={client}>
      <SourceDeleteDialog open onOpenChange={vi.fn()} sources={[sources[0]] as never} index={1} />
    </QueryClientProvider>,
  );

  expect(screen.getByText("配信元が削除されたため削除できませんでした")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  expect(screen.getByText("b を削除しますか?")).toBeInTheDocument();
});

test("test_source_delete_dialog_when_saving", async () => {
  server.use(http.put("/_api/settings/sources", () => new Promise<never>(() => {})));
  const onOpenChange = renderDialog();

  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  const button = screen.getByRole("button", { name: "削除" });
  await waitFor(() => expect(button).toBeDisabled());
  expect(button.querySelector('[aria-hidden="true"]')).not.toBeNull();
  await clickOutside(screen.getByRole("dialog"));
  await userEvent.keyboard("{Escape}");
  await nextTask();
  expect(onOpenChange).not.toHaveBeenCalled();
});

test("test_source_delete_dialog_when_outside_click", async () => {
  const save = vi.fn(() => HttpResponse.json({ sources: [] }));
  server.use(http.put("/_api/settings/sources", save));
  const onOpenChange = renderDialog();

  await clickOutside(screen.getByRole("dialog"));

  await waitFor(() => { expect(onOpenChange).toHaveBeenCalledWith(false); });
  expect(save).not.toHaveBeenCalled();
});

test("test_source_delete_dialog_when_closed", async () => {
  const view = (dialog: boolean) => (
    <QueryClientProvider client={createTestQueryClient()}>
      <button type="button">外部のボタン</button>
      {dialog && <SourceDeleteDialog open onOpenChange={vi.fn()} sources={sources as never} index={0} />}
    </QueryClientProvider>
  );
  const rendered = renderWithTheme(view(false));
  screen.getByRole("button", { name: "外部のボタン" }).focus();

  rendered.rerender(view(true));
  await screen.findByRole("dialog");
  rendered.rerender(view(false));

  await waitFor(() => expect(screen.getByRole("button", { name: "外部のボタン" })).toHaveFocus());
});

// 応答が無い（異常系）
test("test_source_delete_dialog_when_no_response", async () => {
  // 準備
  server.use(http.put("/_api/settings/sources", () => HttpResponse.error()));
  const onOpenChange = renderDialog();

  // 実行
  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  // 検証
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(
    /^端末の設定が保存されたかを確認できませんでした。/,
  );
  expect(toast.error).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
