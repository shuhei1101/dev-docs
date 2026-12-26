import { rem } from "@mantine/core";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { type CSSProperties, useRef, useState } from "react";

import classes from "@/features/docs/doc-view/doc-view-screen.module.css";
import { DocMain } from "@/features/docs/doc-view/components/doc-main";
import { DocSidebar } from "@/features/docs/doc-view/components/doc-sidebar";
import { DocTabs } from "@/features/docs/doc-view/components/doc-tabs";
import { MarkdownFieldPanel } from "@/features/docs/doc-view/components/markdown-field-panel";
import { SidebarDrawer } from "@/features/docs/doc-view/components/sidebar-drawer";
import { SidebarResizer } from "@/features/docs/doc-view/components/sidebar-resizer";
import { SidebarToggle } from "@/features/docs/doc-view/components/sidebar-toggle";
import { useDocNavigation } from "@/features/docs/doc-view/hooks/use-doc-navigation";
import { usePrintLightScheme } from "@/features/docs/doc-view/hooks/use-print-light-scheme";
import { useLocating } from "@/features/docs/doc-view/hooks/use-locating";
import { useDocScreenEffects } from "@/features/docs/doc-view/hooks/use-doc-screen-effects";
import { docEditOf } from "@/features/docs/doc-view/edit";
import { findActivePage, pageTitle } from "@/features/docs/doc-view/nav";
import {
  type BaseDocument,
  baseMarkdownQueryOptions,
  documentQueryOptions,
} from "@/features/docs/doc-view/queries";
import type { DocEditMode, DocViewSearch } from "@/features/docs/doc-view/search";
import { CommentPanel } from "@/features/docs/shared/comments/comment-panel";
import {
  docIdOf,
  useCommentStore,
} from "@/features/docs/shared/comments/comment-store";
import { SearchDialog } from "@/features/docs/shared/search-dialog/search-dialog";
import {
  servingSources,
  unservedSources,
} from "@/features/docs/shared/serving-sources";
import { PendingPanel } from "@/shared/components/pending-panel/pending-panel";
import { type PendingEdit, usePendingEdits } from "@/shared/stores/pending-edits-store";
import type { DocumentResponse, EditBlock, NavTab } from "@/shared/api/generated/model";
import { useSettingsGetSettingsSources } from "@/shared/api/generated/settings/settings";
import { useViewListRefs } from "@/shared/api/generated/view/view";
import { ShortcutDialog } from "@/shared/components/shortcut-dialog/shortcut-dialog";
import { SkipLink } from "@/shared/components/skip-link";
import { Topbar } from "@/shared/components/topbar/topbar";
import { useLeaveGuard } from "@/shared/hooks/use-leave-guard";
import { useScrollRestoration } from "@/shared/hooks/use-scroll-restoration";
import { useShortcut } from "@/shared/hooks/use-shortcut";
import { useColorSchemeToggle } from "@/shared/hooks/use-color-scheme-toggle";
import { usePreferencesStore } from "@/shared/stores/preferences";


/** 差分を表示しているときに、本文の強調に指定する比較元（差分を表示していないか、比較元をまだ取っていなければ null） */
const diffBase = (
  doc: { diff?: unknown },
  base: BaseDocument | null | undefined,
): BaseDocument | null => (!doc.diff || base === undefined ? null : base);

type Panels = {
  search: boolean;
  help: boolean;
  drawer: boolean;
};

/** URL の `panel` で開く右のパネル */
type SidePanel = NonNullable<DocViewSearch["panel"]>;

/** 本文か編集の表示を出しているか（文書の無いタブと変換の失敗では出さず、mdmark の読み込みの失敗の警告も出ない） */
const showsBody = (doc: DocumentResponse, emptyTab: NavTab | null): boolean =>
  emptyTab === null && doc.conversionError === null;

/** 文書の画面。トップバー・種類のタブ・サイドバー・本文・コメントのパネルを並べる */
export const DocViewScreen = () => {
  const params = useParams({ strict: false }) as {
    source: string;
    _splat?: string | undefined;
  };
  const search = useSearch({ strict: false }) as DocViewSearch;
  const { source } = params;

  const [panels, setPanels] = useState<Panels>({
    search: false,
    help: false,
    drawer: false,
  });
  // 画面の横のパネルで編集する Markdown の文字列の項目
  const [markdownField, setMarkdownField] = useState<EditBlock | null>(null);
  const open = (name: keyof Panels, value = true) =>
    setPanels((prev) => ({ ...prev, [name]: value }));
  // コメントのパネルとレビュー中のパネルは URL の `panel` に保ち、並べずにどちらか 1 つを開く
  const setSidePanel = (panel: SidePanel, value: boolean) => {
    const next = value ? panel : search.panel === panel ? undefined : search.panel;
    if (next === search.panel) return;
    void navigate({ to: ".", search: { ...search, panel: next }, replace: true, resetScroll: false });
  };
  // 文書の無いタブを選んだとき（文書が変わったら戻す）
  const [empty, setEmpty] = useState<{ tab: NavTab; path: string } | null>(
    null,
  );

  const {
    singleKeyShortcuts,
    sidebarOpen,
    sidebarWidth,
    setSidebarOpen,
    setSidebarWidth,
  } = usePreferencesStore();
  const { colorScheme, toggle: toggleColorScheme } = useColorSchemeToggle();
  const commentCount = useCommentStore((state) => state.comments.length);
  const pendingEditCount = usePendingEdits(source).length;
  const navigate = useNavigate();
  // 編集中の変更は sessionStorage に残るので、タブを閉じる・再読み込みだけ警告する
  useLeaveGuard(pendingEditCount > 0);

  const query = useSuspenseQuery(
    documentQueryOptions(source, params._splat ?? "", search),
  );
  const doc = query.data;
  const refs = useViewListRefs(source).data;
  const settings = useSettingsGetSettingsSources().data;
  const nav = useDocNavigation(source, doc.path, search, refs);
  const place = useLocating(docIdOf(doc), nav.locate);

  const edit = docEditOf(doc);
  const active = findActivePage(doc.tabs, doc.path, search.tab);
  const emptyTab = empty?.path === doc.path ? empty.tab : null;
  const baseMarkdown = useQuery(
    baseMarkdownQueryOptions(source, doc.path, doc.diff?.base ?? null),
  ).data;
  const base = diffBase(doc, baseMarkdown);

  useDocScreenEffects(pageTitle(active, source, emptyTab, doc.name), source);
  usePrintLightScheme();
  const idle = !panels.search && !panels.help;
  useShortcut("search", () => open("search"), { enabled: idle });
  useShortcut("help", () => open("help"), { enabled: idle });

  const setEditMode = (mode: DocEditMode | undefined) =>
    void navigate({ to: ".", search: { ...search, edit: mode }, replace: true });

  /** 編集中の変更の行へ移動する（本文の変更はその文書の編集の表示、メタデータの変更はメタデータの画面） */
  const locateEdit = (edit: PendingEdit) => {
    if (edit.kind !== "body" || edit.docPath === null) {
      void navigate({ to: "/$source/_metadata", params: { source }, search: { panel: "edits", tab: edit.kind } });
      return;
    }
    const mode: DocEditMode = Object.keys(edit.values).includes("@file") ? "file" : "fields";
    void navigate({ to: "/$source/$", params: { source, _splat: edit.docPath }, search: { edit: mode, panel: search.panel } });
  };

  // 種類のタブを移って戻ったときに、そのタブのサイドバーの位置へ戻す（同じタブの中はルーターが戻す）
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  const tabIndex = Math.max(0, doc.tabs.indexOf(emptyTab ?? active.tab));
  useScrollRestoration(
    sidebarRef,
    `dev-docs:v1:doc-view:sidebar:${source}:${tabIndex}:scroll`,
  );

  const sidebar = (onNavigate?: () => void) => (
    <DocSidebar
      tab={emptyTab ?? active.tab}
      source={source}
      currentPath={emptyTab ? null : doc.path}
      search={search}
      onNavigate={onNavigate}
    />
  );

  return (
    <div className={classes["screen"]}>
      <SkipLink />
      <Topbar
        screen="doc-view"
        sources={servingSources(settings)}
        currentSource={source}
        refs={refs}
        currentRef={doc.ref ?? undefined}
        commentCount={commentCount}
        pendingEditCount={pendingEditCount}
        colorScheme={colorScheme}
        onSourceSelect={nav.selectSource}
        onRefSelect={nav.selectRef}
        onCompareStart={nav.startCompare}
        onSearchOpen={() => open("search")}
        onCommentPanelToggle={() => setSidePanel("comments", search.panel !== "comments")}
        onPendingPanelToggle={() => setSidePanel("edits", search.panel !== "edits")}
        onSidebarOpen={() => open("drawer")}
        onColorSchemeToggle={toggleColorScheme}
      />
      <div className={classes["tabs"]}>
        <DocTabs
          tabs={doc.tabs}
          currentIndex={
            emptyTab || active.listed ? Math.max(0, doc.tabs.indexOf(active.tab)) : null
          }
          source={source}
          search={search}
          onEmptyTab={(tab) => setEmpty({ tab, path: doc.path })}
        />
      </div>
      <div className={classes["columns"]}>
        {sidebarOpen ? (
          <>
            <div
              id="doc-sidebar"
              ref={sidebarRef}
              data-scroll-restoration-id="doc-sidebar"
              // 幅は利用者がスプリッターで変えた値（CSS px）
              style={{ "--doc-sidebar-width": rem(sidebarWidth) } as CSSProperties}
              className={classes["sidebar"]}
            >
              <div className={classes["sidebarHead"]}>
                <SidebarToggle open onOpenChange={setSidebarOpen} />
              </div>
              {sidebar()}
            </div>
            <div className={classes["resizer"]}>
              <SidebarResizer
                width={sidebarWidth}
                onWidthChange={setSidebarWidth}
              />
            </div>
          </>
        ) : (
          <div className={classes["closedToggle"]}>
            <SidebarToggle open={false} onOpenChange={setSidebarOpen} />
          </div>
        )}
        <div
          id="doc-scroll"
          data-scroll-restoration-id="doc-body"
          className={classes["scroll"]}
        >
          <DocMain
            doc={doc}
            active={active}
            search={search}
            refs={refs}
            emptyTab={emptyTab}
            busy={query.isFetching}
            onCommentSaved={() => setSidePanel("comments", true)}
            locating={place.locating}
            baseMarkdown={base}
            onLocated={place.onLocated}
            closing={place.closing}
            commentPanelOpen={search.panel === "comments"}
            onCovered={() => {
              place.onCovered();
              setSidePanel("comments", false);
            }}
            onRetry={() => void query.refetch()}
            onCompare={nav.compare}
            onClearDiff={nav.clearDiff}
            onEditModeChange={setEditMode}
            onMarkdownFieldOpen={setMarkdownField}
          />
        </div>
      </div>
      <SidebarDrawer
        open={panels.drawer}
        onOpenChange={(value) => open("drawer", value)}
      >
        {sidebar(() => open("drawer", false))}
      </SidebarDrawer>
      <SearchDialog
        open={panels.search}
        onOpenChange={(value) => open("search", value)}
        source={source}
        ref={doc.ref ?? undefined}
        sources={servingSources(settings).map((item) => item.id)}
        unavailable={unservedSources(settings)}
        onResultSelect={nav.openSearchResult}
      />
      <ShortcutDialog
        open={panels.help}
        onOpenChange={(value) => open("help", value)}
        screen="doc-view"
        singleKey={singleKeyShortcuts}
      />
      <PendingPanel
        source={source}
        branch={null}
        open={search.panel === "edits"}
        onOpenChange={(value) => setSidePanel("edits", value)}
        onLocate={locateEdit}
      />
      {edit !== null && (
        <MarkdownFieldPanel
          source={source}
          docId={docIdOf(doc)}
          edit={edit}
          block={markdownField}
          onClose={() => setMarkdownField(null)}
        />
      )}
      <CommentPanel
        open={search.panel === "comments"}
        onOpenChange={(value) => setSidePanel("comments", value)}
        github={doc.github ?? null}
        onLocate={place.locate}
        announceLoadFailed={!showsBody(doc, emptyTab)}
        onStay={place.onLocated}
      />
    </div>
  );
};
