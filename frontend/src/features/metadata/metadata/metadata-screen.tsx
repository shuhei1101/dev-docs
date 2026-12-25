import { Alert, Badge, Button, Skeleton, Stack, Tabs, Text, TextInput, Title, VisuallyHidden } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { NotFoundScreen } from "@/features/docs/not-found/not-found-screen";
import { SearchDialog } from "@/features/docs/shared/search-dialog/search-dialog";
import { servingSources, unservedSources } from "@/features/docs/shared/serving-sources";
import classes from "@/features/metadata/metadata/metadata-screen.module.css";
import { MetadataTable } from "@/features/metadata/metadata/metadata-table";
import { PendingPanel } from "@/shared/components/pending-panel/pending-panel";
import { type PendingEdit, useBaseCommit, usePendingEdits } from "@/shared/stores/pending-edits-store";
import { getMetadataGetMetadataQueryOptions } from "@/shared/api/generated/metadata/metadata";
import type { MetadataResponse, SettingsSourcesView } from "@/shared/api/generated/model";
import { useSettingsGetSettingsSources } from "@/shared/api/generated/settings/settings";
import {
  ProjectIndexUnreachableAlert,
  toProjectIndexUnreachable,
} from "@/shared/components/project-index-unreachable";
import { ShortcutDialog } from "@/shared/components/shortcut-dialog/shortcut-dialog";
import { SkipLink } from "@/shared/components/skip-link";
import { Topbar } from "@/shared/components/topbar/topbar";
import { AppError } from "@/shared/core/app-error";
import { useDelayedFlag } from "@/shared/hooks/use-delayed-flag";
import { useLeaveGuard } from "@/shared/hooks/use-leave-guard";
import { useShortcut } from "@/shared/hooks/use-shortcut";
import { useColorSchemeToggle } from "@/shared/hooks/use-color-scheme-toggle";
import { usePreferencesStore } from "@/shared/stores/preferences";

const LOADING_DELAY_MS = 1000;
const NOT_FOUND = 404;

type MetadataSearch = { tab?: string | undefined; q?: string | undefined; panel?: "edits" | undefined };

/** URL の `q`（絞り込みの文字。無ければ空） */
const queryOf = (search: MetadataSearch): string => search.q ?? "";

/** メタデータの取得を待つ間の読み込み中の表示 */
const MetadataSkeleton = () => (
  <Stack aria-busy="true" aria-label="メタデータを読み込んでいます" gap="sm">
    <Skeleton height={32} width="66%" />
    <Skeleton height={192} />
  </Stack>
);

/** project-index から受け取れないとき以外の取得の失敗 */
const FetchFailed = ({ error, onReload }: { error: unknown; onReload: () => void }) => {
  const detail =
    error instanceof AppError ? (error.problem?.detail ?? `HTTP ${error.status}`) : String(error);
  return (
    <Alert color="red" icon={<CircleAlert aria-hidden="true" />} title="メタデータを取得できませんでした">
      <Stack gap="sm" align="flex-start">
        <Text size="sm">{detail}</Text>
        <Button onClick={onReload}>再読み込み</Button>
      </Stack>
    </Alert>
  );
};

/** 変更の行へ移動した先の行（`count` は移動の回数） */
type LocatedEdit = { editKey: string; kind: string; docId: string; label: string; count: number };

/** 移動した先の行の状態。編集中の変更からその変更が無くなると（元に戻す・コミット）解除する */
const useLocatedEdit = (edits: PendingEdit[]) => {
  const [located, setLocated] = useState<LocatedEdit | null>(null);
  if (located !== null && !edits.some((edit) => edit.key === located.editKey)) setLocated(null);
  const locate = ({ key, kind, docId, label }: PendingEdit) => {
    setLocated((current) => ({ editKey: key, kind, docId, label, count: (current?.count ?? 0) + 1 }));
  };
  const clear = () => {
    setLocated(null);
  };
  return { located, locate, clear };
};

/** 移動の結果の読み上げ。同じ行へ続けて移動した場合も、要素を作り直して通知する */
const LocateStatus = ({ located }: { located: LocatedEdit | null }) => (
  <VisuallyHidden role="status">
    {located !== null && <span key={located.count}>{`${located.label} の行を表示しました`}</span>}
  </VisuallyHidden>
);

type KindTabsProps = {
  source: string;
  data: MetadataResponse;
  tab: string;
  query: string;
  onTabChange: (tab: string) => void;
  located: LocatedEdit | null;
};

/** タブがタブの行からはみ出す分（収まっていれば 0） */
const overflowOf = (list: DOMRect, tab: DOMRect) => {
  if (tab.left < list.left) return tab.left - list.left;
  if (tab.right > list.right) return tab.right - list.right;
  return 0;
};

/**
 * 選んだ種類のタブを、横スクロールするタブの行の見える位置へ移す。
 * 画面の縦のスクロール（変更の行へ移動した位置）を戻さないよう、行の横のスクロールだけを動かす
 */
const useActiveTabInView = (tab: string) => {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>("[data-active]");
    if (!list || !active) return;
    const left = overflowOf(list.getBoundingClientRect(), active.getBoundingClientRect());
    if (left !== 0) list.scrollBy({ left });
  }, [tab]);
  return listRef;
};

/** 種類のタブと、選んだ種類の表 */
const KindTabs = ({ source, data, tab, query, located, onTabChange }: KindTabsProps) => {
  const listRef = useActiveTabInView(tab);
  return (
    <Tabs
      value={tab}
      onChange={(value) => value !== null && onTabChange(value)}
      className={classes["tabs"]}
      classNames={{ list: classes["tabList"], tab: classes["tab"] }}
    >
      <Tabs.List ref={listRef}>
        {data.kinds.map((kind) => (
          <Tabs.Tab
            key={kind.id}
            value={kind.id}
            rightSection={
              <Badge variant="light" color="gray">
                {kind.served ? kind.rows.length : "-"}
              </Badge>
            }
          >
            {kind.title}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {data.kinds.map((kind) => (
        <Tabs.Panel key={kind.id} value={kind.id} pt="sm" className={classes["panel"]}>
          <MetadataTable
            source={source}
            kind={kind}
            query={query}
            baseCommit={data.baseCommit ?? ""}
            locate={located?.kind === kind.id && tab === kind.id ? located : null}
          />
        </Tabs.Panel>
      ))}
    </Tabs>
  );
};

type DialogsProps = {
  source: string;
  settings: SettingsSourcesView | undefined;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
};

/** 検索のダイアログとショートカットの一覧と、それらを開くキー */
const MetadataDialogs = ({ source, settings, searchOpen, onSearchOpenChange }: DialogsProps) => {
  const navigate = useNavigate();
  const singleKeyShortcuts = usePreferencesStore((state) => state.singleKeyShortcuts);
  const [helpOpen, setHelpOpen] = useState(false);
  const idle = !searchOpen && !helpOpen;
  useShortcut("search", () => onSearchOpenChange(true), { enabled: idle });
  useShortcut("help", () => setHelpOpen(true), { enabled: idle });
  return (
    <>
      <SearchDialog
        open={searchOpen}
        onOpenChange={onSearchOpenChange}
        source={source}
        sources={servingSources(settings).map((item) => item.id)}
        unavailable={unservedSources(settings)}
        onResultSelect={(path, resultSource) =>
          void navigate({ to: "/$source/$", params: { source: resultSource, _splat: path } })
        }
      />
      <ShortcutDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        screen="metadata"
        singleKey={singleKeyShortcuts}
      />
    </>
  );
};

type Props = { source: string };

/** 1 つの配信元のメタデータを、種類ごとの表で参照・編集する画面 */
export const MetadataScreen = ({ source }: Props) => {
  const search: MetadataSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  // 編集中の変更があるときは、記録した編集を始めたときのコミットの内容を参照する
  const baseCommit = useBaseCommit(source);
  const metadata = useQuery(
    getMetadataGetMetadataQueryOptions(source, baseCommit === undefined ? undefined : { ref: baseCommit }),
  );
  const settings = useSettingsGetSettingsSources().data;
  const edits = usePendingEdits(source);
  const { colorScheme, toggle: toggleColorScheme } = useColorSchemeToggle();
  const loading = useDelayedFlag(metadata.isPending, LOADING_DELAY_MS);
  const [searchOpen, setSearchOpen] = useState(false);
  // 編集中の変更は sessionStorage に残るので、タブを閉じる・再読み込みだけ警告する
  useLeaveGuard(edits.length > 0);
  const { located, locate, clear: clearLocated } = useLocatedEdit(edits);

  const tab = search.tab ?? metadata.data?.kinds[0]?.id ?? "terms";
  const query = queryOf(search);
  const panelOpen = search.panel === "edits";
  const setSearch = (next: MetadataSearch) =>
    void navigate({
      to: "/$source/_metadata",
      params: { source },
      search: { ...search, ...next },
      replace: true,
      resetScroll: false,
    });

  useEffect(() => {
    document.title = `メタデータ | ${source} | dev-docs`;
  }, [source]);

  const locateEdit = (edit: PendingEdit) => {
    // 文書の本文の変更: その文書を編集の表示で開き、レビュー中のパネルを開いたままにする
    if (edit.kind === "body" && edit.docPath !== null) {
      const mode = Object.keys(edit.values).includes("@file") ? "file" : "fields";
      void navigate({
        to: "/$source/$",
        params: { source, _splat: edit.docPath },
        search: { edit: mode, panel: "edits" },
      });
      return;
    }
    setSearch({ tab: edit.kind, q: undefined });
    locate(edit);
  };

  if (metadata.error instanceof AppError && metadata.error.status === NOT_FOUND) {
    return <NotFoundScreen data={metadata.error.problem} />;
  }
  const unreachable = toProjectIndexUnreachable(metadata.error);

  return (
    <div className={classes["screen"]} data-panel-open={search.panel}>
      <SkipLink />
      <Topbar
        screen="metadata"
        currentSource={source}
        sources={servingSources(settings)}
        pendingEditCount={edits.length}
        colorScheme={colorScheme}
        onSourceSelect={(id) => void navigate({ to: "/$source/_metadata", params: { source: id } })}
        onColorSchemeToggle={toggleColorScheme}
        onPendingPanelToggle={() => setSearch({ panel: panelOpen ? undefined : "edits" })}
        onSearchOpen={() => setSearchOpen(true)}
      />
      <Stack component="main" id="main" tabIndex={-1} gap="md" p="md" className={classes["main"]}>
        <Title order={1} size="h2" className={classes["title"]}>
          {source} のメタデータ
        </Title>
        <TextInput
          id="metadata-filter"
          type="search"
          label="絞り込み"
          placeholder="用語・パス・タグ"
          value={query}
          className={classes["filter"]}
          onChange={(event) => setSearch({ q: event.target.value === "" ? undefined : event.target.value })}
        />
        {loading && <MetadataSkeleton />}
        {unreachable !== null && (
          <ProjectIndexUnreachableAlert
            kind={unreachable.kind}
            address={unreachable.address}
            reason={unreachable.reason}
            onReload={() => void metadata.refetch()}
          />
        )}
        {metadata.isError && unreachable === null && (
          <FetchFailed error={metadata.error} onReload={() => void metadata.refetch()} />
        )}
        {metadata.data !== undefined && (
          <KindTabs
            source={source}
            data={metadata.data}
            tab={tab}
            query={query}
            located={located}
            onTabChange={(next) => {
              clearLocated();
              setSearch({ tab: next });
            }}
          />
        )}
      </Stack>
      <LocateStatus located={located} />
      <PendingPanel
        source={source}
        branch={metadata.data?.branch ?? null}
        open={panelOpen}
        onOpenChange={(open) => setSearch({ panel: open ? "edits" : undefined })}
        onLocate={locateEdit}
      />
      <MetadataDialogs
        source={source}
        settings={settings}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
      />
    </div>
  );
};
