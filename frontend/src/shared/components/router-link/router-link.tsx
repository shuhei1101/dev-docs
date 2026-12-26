import {
  ActionIcon,
  type ActionIconProps,
  Anchor,
  type AnchorProps,
  Button,
  type ButtonProps,
  Menu,
  type MenuItemProps,
  NavLink,
  type NavLinkProps,
  UnstyledButton,
  type UnstyledButtonProps,
} from "@mantine/core";
import { createLink } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, Ref } from "react";

type AnchorAttributes = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "color" | "style"> & {
  ref?: Ref<HTMLAnchorElement>;
};

/*
 * Mantine の部品を TanStack Router のリンクにする。
 * `component={Link}` は `to`・`params`・`search` の型を失うため、`createLink` で型つきのリンクにする
 */

/** 文中のリンク */
export const AnchorLink = createLink((props: AnchorProps & AnchorAttributes) => <Anchor {...props} />);

/** ボタンの見た目のリンク */
export const ButtonLink = createLink((props: ButtonProps & AnchorAttributes) => <Button component="a" {...props} />);

/** アイコンだけのボタンの見た目のリンク */
export const ActionIconLink = createLink((props: ActionIconProps & AnchorAttributes) => (
  <ActionIcon component="a" {...props} />
));

/** 見た目を持たないリンク */
export const UnstyledLink = createLink((props: UnstyledButtonProps & AnchorAttributes) => (
  <UnstyledButton component="a" {...props} />
));

/** ナビゲーションの項目のリンク */
export const NavLinkLink = createLink((props: NavLinkProps & AnchorAttributes) => <NavLink component="a" {...props} />);

/** メニューの項目のリンク */
export const MenuItemLink = createLink((props: MenuItemProps & AnchorAttributes) => <Menu.Item component="a" {...props} />);
