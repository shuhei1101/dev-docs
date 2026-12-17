import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { AnchorLink, ButtonLink, NavLinkLink } from "@/shared/components/router-link/router-link";
import { renderInRouter } from "@tests/helpers/render";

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
