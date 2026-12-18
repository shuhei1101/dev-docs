import type { NavItem, NavTab } from "@/shared/api/generated/model";

export type ActivePage = {
  /** 現在地のタブ。`listed` が false のときはサイドバーに並べるタブ */
  tab: NavTab;
  /** page を入れている group の名前（タブの直下の group から外側から順） */
  groups: string[];
  page: NavItem | null;
  /** 開いている文書が `nav` のどれかのタブにあるか */
  listed: boolean;
};

const findPage = (
  items: NavItem[],
  path: string,
  groups: string[],
): { groups: string[]; page: NavItem } | null => {
  for (const item of items) {
    if (item.kind === "page") {
      if (item.path === path) return { groups, page: item };
    } else {
      const found = findPage(item.items ?? [], path, [...groups, item.title]);
      if (found) return found;
    }
  }
  return null;
};

/**
 * `tabIndex` のタブ（省いたか、`path` がそのタブに無いときは `active` のタブ）から `path` の page と、その page を入れている group の並びを探す。
 * `active` のタブも無ければ（`nav` のどのタブにも無い文書）、`tabIndex` のタブ（無ければ先頭）を `listed: false` で返却する
 */
export const findActivePage = (
  tabs: NavTab[],
  path: string,
  tabIndex?: number,
): ActivePage => {
  const selected = tabIndex === undefined ? undefined : tabs[tabIndex];
  const inSelected = selected && findPage(selected.items, path, []);
  // 選んだタブに文書があればそのタブ、無ければ active のタブを現在地にする
  if (selected && inSelected) {
    return { tab: selected, groups: inSelected.groups, page: inSelected.page, listed: true };
  }
  const activeTab = tabs.find((item) => item.active);
  if (!activeTab) {
    const fallback = selected ?? tabs[0];
    // 文書の応答は少なくとも 1 つのタブを持つ
    if (fallback === undefined) throw new Error("文書の応答にタブがありません");
    return { tab: fallback, groups: [], page: null, listed: false };
  }
  const found = findPage(activeTab.items, path, []);
  return { tab: activeTab, groups: found?.groups ?? [], page: found?.page ?? null, listed: true };
};

/** タブのサイドバーの一番上の page のパスを返却する */
export const firstPagePath = (tab: NavTab): string | null => {
  const walk = (items: NavItem[]): string | null => {
    for (const item of items) {
      if (item.kind === "page") return item.path ?? null;
      const found = walk(item.items ?? []);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(tab.items);
};

/** ブラウザのタブに出すタイトルを作る（`docName` は文書の取得の `name`） */
export const pageTitle = (
  active: ActivePage,
  source: string,
  emptyTab: NavTab | null = null,
  docName?: string,
): string =>
  `${emptyTab?.title ?? active.page?.title ?? docName ?? active.tab.title} | ${source} | dev-docs`;
