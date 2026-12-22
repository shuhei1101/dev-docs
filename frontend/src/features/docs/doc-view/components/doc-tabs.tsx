import { Link } from "@tanstack/react-router";

import classes from "@/features/docs/doc-view/components/doc-tabs.module.css";
import { firstPagePath } from "@/features/docs/doc-view/nav";
import type { DocViewSearch } from "@/features/docs/doc-view/search";
import type { NavTab } from "@/shared/api/generated/model";

type Props = {
  tabs: NavTab[];
  /** 現在地のタブ。null はどのタブも現在地にしない（`nav` のどのタブにも無い文書） */
  currentIndex: number | null;
  source: string;
  search: DocViewSearch;
  onEmptyTab: (tab: NavTab) => void;
};

/** 配信元の文書の種類のタブ。画面の移動なので `nav` のリンクにする */
export const DocTabs = ({
  tabs,
  currentIndex,
  source,
  search,
  onEmptyTab,
}: Props) => (
  <nav
    aria-label="文書の種類"
    className={classes["tabs"]}
  >
    {tabs.map((tab, index) => {
      const path = firstPagePath(tab);
      const current = index === currentIndex;
      return path === null ? (
        <button
          key={tab.title}
          type="button"
          aria-current={current ? "page" : undefined}
          className={classes["tab"]}
          onClick={() => onEmptyTab(tab)}
        >
          {tab.title}
        </button>
      ) : (
        <Link
          key={tab.title}
          to="/$source/$"
          params={{ source, _splat: path }}
          search={{ rev: search.rev, base: search.base, tab: index }}
          aria-current={current ? "page" : undefined}
          className={classes["tab"]}
        >
          {tab.title}
        </Link>
      );
    })}
  </nav>
);
