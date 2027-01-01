import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { expect, test, vi } from "vitest";

import { NotFoundScreen } from "@/features/docs/not-found/not-found-screen";
import { refsResponse, settingsSource, settingsView } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { renderInRouter } from "@tests/helpers/render";

const useHandlers = (refs = vi.fn(() => HttpResponse.json(refsResponse()))) => {
  server.use(
    http.get("/_api/settings/sources", () =>
      HttpResponse.json(settingsView([settingsSource("s"), settingsSource("t")])),
    ),
    http.get("/_api/sources/:source/refs", refs),
  );
  return refs;
};

// 文書が無い場合、URL を変えずに、見つからないパスと配信元のトップへのリンクを出す（正常系）
test("test_not_found_screen", async () => {
  useHandlers();

  const { router } = renderInRouter(
    <NotFoundScreen data={{ missing: "doc", value: "a.md" }} />,
    "/s/a.md",
  );

  expect(await screen.findByRole("heading", { name: "文書が見つかりません" })).toBeInTheDocument();
  expect(screen.getByText("a.md")).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "s のトップを開く" })).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "配信中の配信元" })).toBeNull();
  expect(router.state.location.pathname).toBe("/s/a.md");
});

// 配信元が無い場合、配信中の配信元の一覧を出し、リビジョンの一覧を要求しない（正常系）
test("test_not_found_screen_when_source_missing", async () => {
  const refs = useHandlers();

  renderInRouter(
    <NotFoundScreen data={{ missing: "source", value: "unknown" }} />,
    "/unknown/a.md",
  );

  expect(await screen.findByRole("heading", { name: "配信元 unknown はありません" })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("list", { name: "配信中の配信元" })).toBeInTheDocument());
  expect(refs).not.toHaveBeenCalled();
});

// 全ての配信元を検索し、別の配信元の結果を選ぶと、リビジョンを指定せずにその文書を開く（正常系）
test("test_not_found_screen_when_search_other_source", async () => {
  useHandlers();
  server.use(
    http.get("/_api/sources/:source/search", ({ params }) =>
      HttpResponse.json(
        params["source"] === "t"
          ? { totalCount: 1, items: [{ path: "c.md", name: "文書 C", snippets: [] }] }
          : { totalCount: 0, items: [] },
      ),
    ),
  );
  const { router } = renderInRouter(
    <NotFoundScreen data={{ missing: "doc", value: "x.md" }} />,
    "/s/x.md?rev=v1",
  );
  await screen.findByRole("heading", { name: "文書が見つかりません" });

  await userEvent.keyboard("{Control>}k{/Control}");
  await userEvent.type(await screen.findByRole("combobox"), "foo");
  await userEvent.click(screen.getByRole("radio", { name: "全ての配信元" }));
  await userEvent.click(await screen.findByRole("option", { name: /文書 C/ }));

  await waitFor(() => expect(router.state.location.pathname).toBe("/t/c.md"));
  expect(router.state.location.search).toEqual({});
});
