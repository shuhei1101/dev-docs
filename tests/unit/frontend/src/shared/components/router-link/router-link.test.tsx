import { Menu } from "@mantine/core";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { AnchorLink, ButtonLink, MenuItemLink, NavLinkLink } from "@/shared/components/router-link/router-link";
import { renderInRouter } from "@tests/helpers/render";

// どの種類のリンクも、移動先の URL を持ち、押すとその画面へ移動する（正常系）
test.each(["文中のリンク", "ボタンのリンク", "項目のリンク"])("test_router_links %s", async (name) => {
  const { router } = renderInRouter(
    <>
      <AnchorLink to="/$source" params={{ source: "app" }}>
        文中のリンク
      </AnchorLink>
      <ButtonLink to="/$source" params={{ source: "app" }}>
        ボタンのリンク
      </ButtonLink>
      <NavLinkLink to="/$source" params={{ source: "app" }} label="項目のリンク" />
    </>,
    "/_settings",
  );
  const link = await screen.findByRole("link", { name });

  expect(link).toHaveAttribute("href", "/app");

  await userEvent.click(link);

  await waitFor(() => expect(router.state.location.pathname).toBe("/app"));
});

// メニューの項目が、型つきの行き先を持つリンクになる（正常系）
test("test_menu_item_link", async () => {
  // 準備
  const { router } = renderInRouter(
    <Menu opened>
      <Menu.Target>
        <button type="button">メニュー</button>
      </Menu.Target>
      <Menu.Dropdown>
        <MenuItemLink to="/$source" params={{ source: "app" }}>
          メニューの項目のリンク
        </MenuItemLink>
      </Menu.Dropdown>
    </Menu>,
    "/_settings",
  );
  const item = await screen.findByRole("menuitem", { name: "メニューの項目のリンク" });

  // 検証
  expect(item.tagName).toBe("A");
  expect(item).toHaveAttribute("href", "/app");

  // 実行
  await userEvent.click(item);

  // 検証
  await waitFor(() => {
    expect(router.state.location.pathname).toBe("/app");
  });
});
