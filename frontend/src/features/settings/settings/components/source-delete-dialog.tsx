import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { saveFailureMessage } from "@/features/settings/settings/problem-errors";
import { useSaveSources } from "@/features/settings/settings/queries";
import {
  findSource,
  removeSource,
  sourceKey,
} from "@/features/settings/settings/form";
import type { SettingsSourceRow } from "@/shared/api/generated/model";
import { AppError, VersionConflictError, reasonOf } from "@/shared/core/app-error";
import { handleAppError } from "@/shared/core/handle-app-error";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: SettingsSourceRow[];
  index: number;
  /** 端末の設定の取得の `version`（保存の `expectedVersion` にする） */
  version?: string | null | undefined;
};

const folderOf = (file: string | undefined): string =>
  file === undefined ? "" : file.slice(0, Math.max(file.lastIndexOf("/"), 0));

/** 削除の確認のダイアログ。確定で、その行を除いた `sources[]` を保存する */
export const SourceDeleteDialog = ({
  open,
  onOpenChange,
  sources,
  index,
  version,
}: Props) => {
  const save = useSaveSources();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  // 設定画面は閉じると描画から除くため、描いたときにフォーカスがあった要素へ、除くときに戻す
  const [returnTo] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (returnTo instanceof HTMLElement) window.setTimeout(() => returnTo.focus());
    },
    [returnTo],
  );
  const [conflict, setConflict] = useState(false);
  // 一覧を取得し直して行の位置がずれても同じ配信元を指すよう、開いたときの行を値で持つ
  const [target] = useState(() => {
    const source = sources[index];
    return {
      key: source === undefined ? null : sourceKey(source),
      name: source?.id ?? `${index + 1} 行目`,
      folder: folderOf(source?.config[0]),
    };
  });
  const position = target.key === null ? -1 : findSource(sources, target.key);
  // 削除する配信元が他のプロセスに削除されたか
  const gone = position === -1;

  const remove = async () => {
    setFailure(null);
    setConflict(false);
    if (gone) return;
    try {
      await save.mutateAsync(removeSource(sources, position), version);
      onOpenChange(false);
    } catch (error) {
      if (error instanceof VersionConflictError) {
        // 一覧を最新の内容にし、確認してからもう一度削除させる
        setConflict(true);
        await queryClient.invalidateQueries({ refetchType: "all" });
        return;
      }
      setFailure(
        error instanceof AppError
          ? reasonOf(error)
          : "端末の設定を保存できませんでした。",
      );
      handleAppError(error, { message: saveFailureMessage(error) });
    }
  };

  return (
    <Modal
      opened={open}
      onClose={() => onOpenChange(false)}
      title={`${target.name} を削除しますか?`}
      // 応答を待つ間は閉じない
      closeOnClickOutside={!save.isPending}
      closeOnEscape={!save.isPending}
      withCloseButton={false}
    >
      <Stack gap="md">
        <Text id="source-delete-description" size="sm" c="dimmed">
          端末の設定から {target.name} の行を削除し、配信から除外します。フォルダ {target.folder} と文書は削除しません。
        </Text>
        {gone && (
          <Alert role="alert" title="配信元が削除されたため削除できませんでした">
            この画面を開いた後に、他のプロセスがこの配信元を端末の設定から削除しました。一覧を確認してください。
          </Alert>
        )}
        {conflict && !gone && (
          <Alert role="alert" title="他の変更があったため削除できませんでした">
            この画面を開いた後に、他のプロセスが端末の設定を変更しました。一覧を最新の内容にしました。内容を確認し、もう一度削除してください。
          </Alert>
        )}
        {failure !== null && <Alert color="red">{failure}</Alert>}
        <Group justify="flex-end" gap="xs">
          {/* 取り消せない操作なので、開いたときはキャンセルへフォーカスを置く */}
          <Button data-autofocus onClick={() => onOpenChange(false)}>
            キャンセル
          </Button>
          <Button variant="filled" color="red" loading={save.isPending} disabled={gone} onClick={() => void remove()}>
            削除
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
