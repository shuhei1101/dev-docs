import {
  Alert,
  Anchor,
  Button,
  Code,
  Group,
  List,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { type Control, Controller } from "react-hook-form";

import classes from "@/features/settings/settings/components/source-edit-dialog.module.css";
import { useSourceForm } from "@/features/settings/settings/hooks/use-source-form";
import { fieldOf } from "@/features/settings/settings/problem-errors";
import {
  type SourceFormValues,
  type StorageChoice,
  type StorageType,
  storedStorage,
} from "@/features/settings/settings/form";
import type { SettingsSourceRow } from "@/shared/api/generated/model";
import type { ConfirmRequest } from "@/shared/components/confirm-dialog";
import { useDiscardGuard } from "@/shared/hooks/use-discard-guard";
import { useLeaveGuard } from "@/shared/hooks/use-leave-guard";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: SettingsSourceRow[];
  index: number | null;
  /** 端末の設定の取得の `version`（`useSourceForm` へ渡す） */
  version?: string | null | undefined;
};

type FailureSummaryProps = {
  summary: { path: string; message: string }[];
  invalidCount: number;
  /** 違反の行を押したときに、その入力欄へフォーカスを移す */
  onFocusField: (name: keyof SourceFormValues) => void;
  rowIndex: number;
};

/** 末尾の句点と修正方法（最初の句点より後ろ）を除いた違反の文言 */
const headline = (message: string): string => message.replace(/。.*$/s, "");

/** 保存の失敗のまとめ（入力チェックに引っかかったときと、保存の 422 のとき） */
const FailureSummary = ({
  summary,
  invalidCount,
  onFocusField,
  rowIndex,
}: FailureSummaryProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const visible = summary.length > 0 || invalidCount > 0;
  // まとめが出たときにフォーカスを移す
  useEffect(() => {
    if (visible) ref.current?.focus();
  }, [visible]);
  if (!visible) return null;
  return (
    <Alert
      color="red"
      role="alert"
      tabIndex={-1}
      ref={ref}
      title={`保存できませんでした（${summary.length || invalidCount} 件）`}
    >
      {summary.length > 0 && (
        <List size="sm">
          {summary.map((item) => {
            const name = fieldOf(item.path, rowIndex);
            return (
              <List.Item key={`${item.path}:${item.message}`}>
                {name ? (
                  <Anchor component="button" type="button" size="sm" onClick={() => onFocusField(name)}>
                    {headline(item.message)}
                  </Anchor>
                ) : (
                  headline(item.message)
                )}{" "}
                <Code>{item.path}</Code>
              </List.Item>
            );
          })}
        </List>
      )}
    </Alert>
  );
};

const STORAGE_OPTIONS: { value: StorageChoice; label: string }[] = [
  { value: "auto", label: "自動" },
  { value: "git", label: "Git" },
  { value: "disk", label: "ディスク" },
];

type StorageFieldProps = {
  control: Control<SourceFormValues>;
  /** 開いた行の保存済みの読み書きの方法（追加・保存済みの値が無い行は null） */
  stored: StorageType | null;
};

/** 読み書きの方法のセレクト。保存済みの値を持つ行は自動を選べない */
const StorageField = ({ control, stored }: StorageFieldProps) => {
  const options = STORAGE_OPTIONS.filter(
    (option) => stored === null || option.value !== "auto",
  );
  return (
    <Controller
      control={control}
      name="storage"
      render={({ field }) => (
        <Select
          id="source-storage"
          label="読み書きの方法"
          description={
            stored === null
              ? "自動は、フォルダが Git の作業ツリーの中なら Git、外ならディスクで読み書きします。コミットしないフォルダはディスクを選択します。"
              : "Git はコミットから読み、ディスクはフォルダのファイルをそのまま読みます。保存済みの読み書きの方法は自動に戻せません。"
          }
          inputWrapperOrder={["label", "input", "description", "error"]}
          data={options}
          allowDeselect={false}
          value={field.value ?? "auto"}
          onChange={(next) => next !== null && field.onChange(next)}
        />
      )}
    />
  );
};

type LinesFieldProps = {
  id: string;
  control: Control<SourceFormValues>;
  name: "config" | "read" | "write";
  label: string;
  description: string;
  required?: boolean;
  placeholder?: string;
  /** ダイアログを開いたときに初めにフォーカスするか */
  autoFocused?: boolean;
};

/** 1 行に 1 つの値を入力する欄 */
const LinesField = ({
  id,
  control,
  name,
  label,
  description,
  required = false,
  placeholder,
  autoFocused = false,
}: LinesFieldProps) => (
  <Controller
    control={control}
    name={name}
    render={({ field, fieldState }) => (
      <Textarea
        id={id}
        label={label}
        withAsterisk={required}
        aria-required={required || undefined}
        description={description}
        inputWrapperOrder={["label", "input", "description", "error"]}
        error={fieldState.error?.message}
        {...(placeholder === undefined ? {} : { placeholder })}
        autosize
        minRows={2}
        data-autofocus={autoFocused || undefined}
        {...field}
      />
    )}
  />
);

type FooterProps = {
  editing: boolean;
  saving: boolean;
  disabled: boolean;
  onCancel: () => void;
};

/** キャンセルと、保存を待つ間は回る表示を出す追加・保存のボタン */
const EditDialogFooter = ({ editing, saving, disabled, onCancel }: FooterProps) => (
  <Group justify="flex-end" gap="xs">
    <Button type="button" onClick={onCancel} disabled={saving}>
      キャンセル
    </Button>
    <Button type="submit" variant="filled" loading={saving} disabled={disabled}>
      {editing ? "保存" : "追加"}
    </Button>
  </Group>
);

type SwitchGroupProps = {
  id: string;
  control: Control<SourceFormValues>;
  name: "enabled" | "outsideRead";
  heading: string;
  label: string;
  hint: string;
};

/** 見出しと、オン・オフのスイッチと補足のまとまり */
const SwitchGroup = ({ id, control, name, heading, label, hint }: SwitchGroupProps) => (
  <Stack role="group" aria-labelledby={`${id}-heading`} gap="xs">
    <Text id={`${id}-heading`} size="sm" className={classes["heading"]}>
      {heading}
    </Text>
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Switch
          id={id}
          label={label}
          labelPosition="left"
          checked={field.value}
          classNames={{ body: classes["switchBody"] }}
          onChange={(event) => field.onChange(event.currentTarget.checked)}
        />
      )}
    />
    <Text size="xs" c="dimmed">
      {hint}
    </Text>
  </Stack>
);

/** 入力したまま画面の中で移る前に出す確認のダイアログの文面 */
const LEAVE_CONFIRM: ConfirmRequest = {
  title: "入力した内容を破棄して移動しますか?",
  description: "配信元のダイアログに入力した内容は保存されていません。",
  confirmText: "破棄して移動",
  variant: "destructive",
};

/** 入力したままダイアログを閉じる前に出す確認のダイアログの文面 */
const DISCARD_CONFIRM: ConfirmRequest = {
  ...LEAVE_CONFIRM,
  title: "入力した内容を破棄して閉じますか?",
  confirmText: "破棄して閉じる",
};

/** 配信元の追加・編集のダイアログ */
export const SourceEditDialog = ({
  open,
  onOpenChange,
  sources,
  index,
  version,
}: Props) => {
  const { form, errors, submit, summary, conflict, failure, gone, saving } =
    useSourceForm({
      sources,
      index,
      onSaved: () => onOpenChange(false),
      version,
    });
  const editing = index !== null;
  // 入力はどこにも残らないので、タブを閉じる・再読み込みに加えて画面の中の移動も止める
  useLeaveGuard(open && form.formState.isDirty, { navigation: LEAVE_CONFIRM });
  const { requestClose, overlayProps } = useDiscardGuard({
    dirty: form.formState.isDirty,
    discard: DISCARD_CONFIRM,
    onClose: () => { onOpenChange(false); },
  });
  // 一覧を取得し直しても見出しの配信元が変わらないよう、開いたときの名前を持つ
  const [name] = useState(() =>
    index === null ? "" : (sources[index]?.id ?? ""),
  );
  // 設定画面は閉じると描画から除くため、描いたときにフォーカスがあった要素へ、除くときに戻す
  const [returnTo] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (returnTo instanceof HTMLElement) window.setTimeout(() => returnTo.focus());
    },
    [returnTo],
  );
  const invalidCount = Object.keys(errors).length;
  // 保存済みの読み書きの方法は、project-index が今の値で埋め直すため自動に戻せない
  const [stored] = useState(() =>
    index === null ? null : storedStorage(sources[index] ?? null),
  );

  return (
    <Modal
      opened={open}
      onClose={requestClose}
      title={editing ? "配信元を編集" : "配信元を追加"}
      overlayProps={overlayProps}
      // 保存の応答を待つ間は閉じない
      closeOnClickOutside={!saving}
      closeOnEscape={!saving}
      // 指定するとテーマの既定（読み上げ名）が置き換わるため、名前も指定する
      closeButtonProps={{ "aria-label": "閉じる", disabled: saving }}
      size="lg"
    >
      <form onSubmit={submit} noValidate>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {editing ? `配信元 ${name}` : "端末の設定に配信元を追加します。"}
          </Text>
          {gone && (
            <Alert role="alert" title="配信元が削除されたため保存できませんでした">
              この画面を開いた後に、他のプロセスがこの配信元を端末の設定から削除しました。一覧を確認してください。
            </Alert>
          )}
          {conflict && !gone && (
            <Alert role="alert" title="他の変更があったため保存できませんでした">
              この画面を開いた後に、他のプロセスが端末の設定を変更しました。一覧を最新の内容にしました。入力した内容を確認し、もう一度保存してください。
            </Alert>
          )}
          <FailureSummary
            summary={summary}
            invalidCount={invalidCount}
            rowIndex={index ?? sources.length}
            onFocusField={(field) => form.setFocus(field)}
          />
          {!editing && (
            <Controller
              control={form.control}
              name="id"
              render={({ field, fieldState }) => (
                <TextInput
                  id="source-id"
                  label="配信元の ID"
                  withAsterisk
                  aria-required
                  description="画面の URL と文書の MCP の source に使用します。英小文字・数字・ハイフンで入力します。"
                  inputWrapperOrder={["label", "input", "description", "error"]}
                  error={fieldState.error?.message}
                  autoComplete="off"
                  data-autofocus
                  {...field}
                />
              )}
            />
          )}
          <LinesField
            id="source-config"
            control={form.control}
            name="config"
            label="設定ファイル"
            required
            description="1 行に 1 つ。後のファイルが前のファイルの同じキーを上書きします。"
            placeholder="~/repo/sample-docs/project-index.yaml"
            autoFocused={editing}
          />
          <SwitchGroup
            id="source-enabled"
            control={form.control}
            name="enabled"
            heading="配信"
            label="配信する"
            hint="オフにすると、設定を残したまま配信を止めます。"
          />
          <LinesField
            id="source-read"
            control={form.control}
            name="read"
            label="読み取りの範囲"
            required
            description="glob を 1 行に 1 つ。当たる作業場所から、この配信元の文書を参照できます。"
            placeholder="~/repo/**"
          />
          <SwitchGroup
            id="source-outside-read"
            control={form.control}
            name="outsideRead"
            heading="範囲の外からの参照"
            label="範囲の外から参照できるようにする"
            hint="オフにすると、読み取りの範囲に当たらない作業場所からは参照できません。"
          />
          <StorageField control={form.control} stored={stored} />
          <LinesField
            id="source-write"
            control={form.control}
            name="write"
            label="書き込みの範囲"
            description="glob を 1 行に 1 つ。当たる作業場所から、この配信元の文書へ書き込めます。"
          />
          {/* 押したボタンの近くに出し、長い入力欄をスクロールした位置でも参照できるようにする */}
          {failure !== null && (
            <Alert color="red" role="alert">
              {failure}
            </Alert>
          )}
          <EditDialogFooter
            editing={editing}
            saving={saving}
            disabled={saving || gone}
            onCancel={requestClose}
          />
        </Stack>
      </form>
    </Modal>
  );
};
