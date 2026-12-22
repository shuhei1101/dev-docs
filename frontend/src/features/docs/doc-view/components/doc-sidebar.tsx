import { NavLink } from "@mantine/core";
import { Circle, Minus, Plus, SearchX } from "lucide-react";
import { useState } from "react";

import classes from "@/features/docs/doc-view/components/doc-sidebar.module.css";

import type { NavItem, NavTab } from "@/shared/api/generated/model";
import type { DocViewSearch } from "@/features/docs/doc-view/search";
import { NavLinkLink } from "@/shared/components/router-link/router-link";

type Props = {
  tab: NavTab;
  source: string;
  currentPath: string | null;
  search: DocViewSearch;
  onNavigate?: (() => void) | undefined;
};

const MARKERS = {
  added: { Icon: Plus, label: "追加" },
  modified: { Icon: Circle, label: "変更" },
  deleted: { Icon: Minus, label: "削除" },
} as const;

const Marker = ({ change }: { change: NonNullable<NavItem["change"]> }) => {
  const { Icon, label } = MARKERS[change];
  return (
    <Icon aria-label={label} role="img" size={12} className={classes["marker"]} data-change={change} />
  );
};

type ItemsProps = Omit<Props, "tab"> & { items: NavItem[] };

/** group の配下（入れ子の group を含む）に、開いている文書の page があるか */
const containsPath = (items: NavItem[], path: string | null): boolean =>
  path !== null &&
  items.some((item) =>
    item.kind === "group"
      ? containsPath(item.items ?? [], path)
      : item.path === path,
  );

/** group の配下（入れ子の group を含む）に、比較元からの変化（追加・変更・削除）を持つ page があるか */
const containsChange = (items: NavItem[]): boolean =>
  items.some((item) =>
    item.kind === "group"
      ? containsChange(item.items ?? [])
      : item.change != null,
  );

type GroupProps = Omit<ItemsProps, "items"> & { group: NavItem };

/**
 * 見出しを押すと配下の page を折りたたむ・開く group。
 * 開いている文書か変化のマーカーを持つ page を含む group は開いて始める。
 * 開いている文書が変わったらその文書を含む group を、変化が配下に現れたらその group を開き、それ以外は利用者が閉じたままにする
 */
const Group = ({ group, ...rest }: GroupProps) => {
  const children = group.items ?? [];
  const hasCurrent = containsPath(children, rest.currentPath);
  const hasChange = containsChange(children);
  const [open, setOpen] = useState(hasCurrent || hasChange);
  // 前の描画の値と比べ、その描画の中で開閉の状態を合わせる
  const [seenPath, setSeenPath] = useState(rest.currentPath);
  const [seenChange, setSeenChange] = useState(hasChange);
  if (seenPath !== rest.currentPath) {
    setSeenPath(rest.currentPath);
    if (hasCurrent) setOpen(true);
  }
  if (seenChange !== hasChange) {
    setSeenChange(hasChange);
    if (hasChange) setOpen(true);
  }
  return (
    <li>
      <NavLink
        component="button"
        type="button"
        label={group.title}
        attributes={{ label: { title: group.title }, chevron: { "aria-hidden": true } }}
        opened={open}
        onChange={setOpen}
        childrenOffset="sm"
        classNames={{ root: classes["group"], label: classes["groupLabel"] }}
      >
        <Items {...rest} items={children} />
      </NavLink>
    </li>
  );
};

const Items = ({
  items,
  source,
  currentPath,
  search,
  onNavigate,
}: ItemsProps) => (
  <ul className={classes["list"]}>
    {items.map((item) =>
      item.kind === "group" ? (
        <Group
          key={`group:${item.title}`}
          group={item}
          source={source}
          currentPath={currentPath}
          search={search}
          onNavigate={onNavigate}
        />
      ) : (
        <li key={`page:${item.path}`}>
          <NavLinkLink
            to="/$source/$"
            params={{ source, _splat: item.path ?? "" }}
            search={
              item.change === "deleted"
                ? { rev: search.base, tab: search.tab }
                : { rev: search.rev, base: search.base, tab: search.tab }
            }
            active={item.path === currentPath}
            variant="light"
            color="gray"
            aria-current={item.path === currentPath ? "page" : undefined}
            {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
            label={item.title}
            attributes={{ label: { title: item.title } }}
            data-excluded={item.excluded || undefined}
            data-change={item.change ?? undefined}
            classNames={{ root: classes["page"], label: classes["pageLabel"] }}
            rightSection={
              (item.excluded || item.change != null) && (
                <span className={classes["marks"]}>
                  {item.excluded && (
                    <SearchX aria-label="検索から除外" role="img" size={12}>
                      <title>検索から除外</title>
                    </SearchX>
                  )}
                  {item.change != null && <Marker change={item.change} />}
                </span>
              )
            }
          />
        </li>
      ),
    )}
  </ul>
);

/** 選んでいるタブの文書の一覧（サイドバーとドロワーの中身） */
export const DocSidebar = ({ tab, ...rest }: Props) => (
  <nav aria-label="文書の一覧">
    <Items {...rest} items={tab.items} />
  </nav>
);
