import { Breadcrumbs, Text } from "@mantine/core";

import { firstPagePath, type ActivePage } from "@/features/docs/doc-view/nav";
import type { DocViewSearch } from "@/features/docs/doc-view/search";
import type { NavTab } from "@/shared/api/generated/model";
import classes from "@/features/docs/doc-view/components/doc-breadcrumb.module.css";
import { AnchorLink } from "@/shared/components/router-link/router-link";

type Props = {
  source: string;
  active: ActivePage;
  emptyTab: NavTab | null;
  /** 文書の取得の `kindTitle`（`active.listed` が false のときに使用する） */
  kindTitle: string | null;
  /** 文書の取得の `name`（`active.listed` が false のときに使用する） */
  docName: string;
  search: DocViewSearch;
};

/**
 * `{配信元の ID}` / `{タブ名}` / `{外側の group}` / … / `{内側の group}` / `{文書の名前}`。配信元とタブだけをリンクにする。
 * 文書の無いタブを選んでいれば `{配信元の ID}` / `{そのタブ名}` だけを並べ、タブ名を末尾の項目にする。
 * `nav` のどのタブにも無い文書は `{配信元の ID}` / `{kindTitle}` / `{docName}`（`kindTitle` が null なら省く）を並べ、配信元だけをリンクにする
 */
export const DocBreadcrumb = ({ source, active, emptyTab, kindTitle, docName, search }: Props) => {
  const tabPath = firstPagePath(active.tab);
  const query = { rev: search.rev, base: search.base };
  const unlisted = !emptyTab && !active.listed;
  const trail: string[] = emptyTab
    ? []
    : unlisted
      ? [kindTitle, docName].filter((item): item is string => item !== null)
      : [...active.groups, active.page?.title ?? null].filter(
          (item): item is string => item !== null,
        );
  const last = (label: string) => (
    <Text key={`last:${label}`} component="span" size="sm" aria-current="page">
      {label}
    </Text>
  );
  const middle = (label: string, key: string) => (
    <Text key={key} component="span" size="sm" c="dimmed">
      {label}
    </Text>
  );
  const tabItem = emptyTab
    ? last(emptyTab.title)
    : tabPath === null
      ? middle(active.tab.title, "tab")
      : (
          <AnchorLink
            key="tab"
            to="/$source/$"
            params={{ source, _splat: tabPath }}
            search={{ ...query, tab: search.tab }}
            size="sm"
            c="dimmed"
          >
            {active.tab.title}
          </AnchorLink>
        );
  return (
    <nav aria-label="パンくず">
      <Breadcrumbs classNames={{ root: classes["root"], breadcrumb: classes["item"] }}>
        <AnchorLink key="source" to="/$source" params={{ source }} search={query} size="sm" c="dimmed">
          {source}
        </AnchorLink>
        {!unlisted && tabItem}
        {trail.map((label, index) =>
          index === trail.length - 1 ? last(label) : middle(label, `${index}:${label}`),
        )}
      </Breadcrumbs>
    </nav>
  );
};
