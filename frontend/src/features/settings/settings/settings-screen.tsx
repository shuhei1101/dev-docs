import { Button, Container, Group, Stack, Switch, Text, Title } from "@mantine/core";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import classes from "@/features/settings/settings/settings-screen.module.css";
import { SourceDeleteDialog } from "@/features/settings/settings/components/source-delete-dialog";
import { SourceEditDialog } from "@/features/settings/settings/components/source-edit-dialog";
import { SourceSkeleton } from "@/features/settings/settings/components/source-skeleton";
import { SourceTable } from "@/features/settings/settings/components/source-table";
import type { SettingsSourceRow } from "@/shared/api/generated/model";
import { useSettingsGetSettingsSources } from "@/shared/api/generated/settings/settings";
import { FetchFailedAlert } from "@/shared/components/fetch-failed-alert";
import {
  ProjectIndexUnreachableAlert,
  toProjectIndexUnreachable,
} from "@/shared/components/project-index-unreachable";
import { ShortcutDialog } from "@/shared/components/shortcut-dialog/shortcut-dialog";
import { SkipLink } from "@/shared/components/skip-link";
import { Topbar } from "@/shared/components/topbar/topbar";
import { useDelayedFlag } from "@/shared/hooks/use-delayed-flag";
import { useShortcut } from "@/shared/hooks/use-shortcut";
import { useLastDocStore } from "@/shared/stores/last-doc";
import { useColorSchemeToggle } from "@/shared/hooks/use-color-scheme-toggle";
import { usePreferencesStore } from "@/shared/stores/preferences";

const LOADING_DELAY_MS = 1000;
/** 配信元の一覧を取得できなかったことの警告の見出しの id */
const FETCH_FAILED_TITLE_ID = "sources-fetch-failed-title";

type Dialog =
  | { kind: "edit"; index: number | null }
  | { kind: "remove"; index: number }
  | null;

type SourceListProps = {
  sources: SettingsSourceRow[] | undefined;
  loading: boolean;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
};

/** 配信元の一覧。取得を待つ間は読み込み中の表示、0 件のときは配信元が無いことの表示を出す */
const SourceList = ({
  sources,
  loading,
  onEdit,
  onRemove,
}: SourceListProps) => {
  if (sources === undefined) return loading ? <SourceSkeleton /> : null;
  if (sources.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        配信元はありません。
      </Text>
    );
  }
  return <SourceTable sources={sources} onEdit={onEdit} onRemove={onRemove} />;
};

type SourceDialogsProps = {
  dialog: Dialog;
  sources: SettingsSourceRow[] | undefined;
  /** 端末の設定の取得の `version`（保存の `expectedVersion` にする） */
  version: string | null | undefined;
  onClose: () => void;
};

/** 開いている配信元のダイアログか削除の確認のダイアログ */
const SourceDialogs = ({
  dialog,
  sources,
  version,
  onClose,
}: SourceDialogsProps) => {
  if (sources === undefined || dialog === null) return null;
  if (dialog.kind === "edit") {
    return (
      <SourceEditDialog
        key={dialog.index ?? "new"}
        open
        onOpenChange={(open) => !open && onClose()}
        sources={sources}
        index={dialog.index}
        version={version}
      />
    );
  }
  return (
    <SourceDeleteDialog
      open
      onOpenChange={(open) => !open && onClose()}
      sources={sources}
      index={dialog.index}
      version={version}
    />
  );
};

type SourcesFailedProps = { error: unknown; onReload: () => void };

/** 配信元の一覧を取得できなかったことの警告。project-index から受け取れないときは接続先も出す */
const SourcesFailed = ({ error, onReload }: SourcesFailedProps) => {
  const unreachable = toProjectIndexUnreachable(error);
  if (unreachable !== null) {
    return (
      <ProjectIndexUnreachableAlert {...unreachable} titleId={FETCH_FAILED_TITLE_ID} onReload={onReload} />
    );
  }
  return (
    <FetchFailedAlert
      title="配信元の一覧を取得できませんでした"
      titleId={FETCH_FAILED_TITLE_ID}
      error={error}
      onReload={onReload}
    />
  );
};

/** 設定画面。端末の設定の配信元を状態とともに並べ、追加・編集・削除をダイアログで行う */
export const SettingsScreen = () => {
  const query = useSettingsGetSettingsSources();
  const sources = query.data?.sources;
  const loading = useDelayedFlag(query.isPending, LOADING_DELAY_MS);
  const router = useRouter();
  const lastDoc = useLastDocStore((state) => state.href);
  const backTo = lastDoc ?? "/";
  const {
    singleKeyShortcuts,
    setSingleKeyShortcuts,
  } = usePreferencesStore();
  const { colorScheme, toggle: toggleColorScheme } = useColorSchemeToggle();
  const [dialog, setDialog] = useState<Dialog>(null);
  const handleEdit = (index: number) => setDialog({ kind: "edit", index });
  const handleRemove = (index: number) => setDialog({ kind: "remove", index });
  const [helpOpen, setHelpOpen] = useState(false);
  const serving = (sources ?? []).some(
    (item) => item.status === "serving" && item.id,
  );

  useShortcut("help", () => setHelpOpen(true), {
    enabled: !helpOpen && dialog === null,
  });
  useEffect(() => {
    document.title = "設定 | dev-docs";
  }, []);

  return (
    <div className={classes["screen"]}>
      <SkipLink />
      <Topbar
        screen="settings"
        colorScheme={colorScheme}
        onColorSchemeToggle={toggleColorScheme}
      />
      <Container component="main" id="main" tabIndex={-1} size="md" py="lg" className={classes["main"]}>
        <Stack gap="xl">
          {serving && (
            <Button
              component="a"
              href={backTo}
              variant="subtle"
              leftSection={<ArrowLeft size={16} />}
              className={classes["back"]}
              onClick={(event) => {
                event.preventDefault();
                router.history.push(backTo);
              }}
            >
              文書の画面に戻る
            </Button>
          )}
          <Title order={1} size="h2">
            設定
          </Title>
          <Stack component="section" aria-labelledby="sources-heading" gap="sm">
            <Group justify="space-between">
              <Title id="sources-heading" order={2} size="h4">
                配信元
              </Title>
              <Button
                variant="filled"
                leftSection={<Plus size={16} />}
                // 一覧が無いまま保存すると既存の配信元が失われるため、取得できている間だけ追加できる
                disabled={!query.isSuccess}
                aria-describedby={query.isError ? FETCH_FAILED_TITLE_ID : undefined}
                onClick={() => setDialog({ kind: "edit", index: null })}
              >
                配信元を追加
              </Button>
            </Group>
            {query.isError ? (
              <SourcesFailed error={query.error} onReload={() => void query.refetch()} />
            ) : (
              <SourceList sources={sources} loading={loading} onEdit={handleEdit} onRemove={handleRemove} />
            )}
          </Stack>
          <Stack component="section" aria-labelledby="keyboard-heading" gap="sm" align="flex-start">
            <Title id="keyboard-heading" order={2} size="h4">
              キーボード
            </Title>
            <Switch
              id="single-key"
              label="1 文字のショートカットを使用する"
              // 読み上げ名を見出しだけにする（label 要素が補足の文も囲む）
              aria-labelledby="single-key-label"
              attributes={{ label: { id: "single-key-label" } }}
              description="/ で検索、? でショートカットの一覧を開きます。この端末のブラウザに保存します。"
              labelPosition="left"
              checked={singleKeyShortcuts}
              classNames={{ root: classes["switchRoot"], body: classes["switchBody"] }}
              onChange={(event) => setSingleKeyShortcuts(event.currentTarget.checked)}
            />
            <Button onClick={() => setHelpOpen(true)}>ショートカットの一覧を開く</Button>
          </Stack>
        </Stack>
      </Container>
      <SourceDialogs
        dialog={dialog}
        sources={sources}
        version={query.data?.version}
        onClose={() => setDialog(null)}
      />
      <ShortcutDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        screen="settings"
        singleKey={singleKeyShortcuts}
      />
    </div>
  );
};
