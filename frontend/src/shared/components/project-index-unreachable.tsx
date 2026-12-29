import { Alert, Button, Stack, Text } from "@mantine/core";
import { CircleAlert } from "lucide-react";

import classes from "@/shared/components/project-index-unreachable.module.css";
import { AppError } from "@/shared/core/app-error";
import { ProjectIndexUnreachableSchema } from "@/shared/core/schema";

/** 表示できない理由の種類（接続を断られた・応答が無かった・配信元を読み込み中・project-index が処理に失敗した） */
export type ProjectIndexFailureKind = "unreachable" | "timeout" | "loading" | "failed";

export type ProjectIndexUnreachable = {
  address: string;
  reason: string;
  kind: ProjectIndexFailureKind;
};

const MESSAGES: Record<
  ProjectIndexFailureKind,
  { title: string; description: string }
> = {
  unreachable: {
    title: "project-index に接続できませんでした",
    description: "project-index を起動してから、再読み込みしてください。",
  },
  timeout: {
    title: "project-index から応答がありませんでした",
    description:
      "project-index が配信元を初めて読み込む間は、時間がかかることがあります。しばらく待ってから、再読み込みしてください。",
  },
  loading: {
    title: "project-index が配信元を読み込み中です",
    description: "読み込みが終わると表示できます。しばらく待ってから、再読み込みしてください。",
  },
  failed: {
    title: "project-index が要求を処理できませんでした",
    description:
      "時間をおいて再読み込みすると、開けることがあります。続くときは、project-index のログで原因を確認してください。",
  },
};

/** 画面の API の 503・502 から、project-index のアドレス・理由・理由の種類を取り出す */
export const toProjectIndexUnreachable = (
  error: unknown,
): ProjectIndexUnreachable | null => {
  if (!(error instanceof AppError)) return null;
  if (error.status !== 503 && error.status !== 502) return null;
  const parsed = ProjectIndexUnreachableSchema.safeParse(error.problem);
  return parsed.success ? parsed.data.projectIndex : null;
};

type Props = Omit<ProjectIndexUnreachable, "kind"> & {
  /** 表示できない理由の種類。省くと接続できなかったときの文言 */
  kind?: ProjectIndexFailureKind;
  onReload: () => void;
  /** 見出しの要素の id。接続できない間に押せない操作の `aria-describedby` から指す */
  titleId?: string;
};

/** project-index から文書を受け取れなかったことと、接続先・理由・再読み込みを出す */
export const ProjectIndexUnreachableAlert = ({
  kind = "unreachable",
  address,
  reason,
  onReload,
  titleId,
}: Props) => (
  <Alert
    color="red"
    icon={<CircleAlert aria-hidden="true" />}
    title={<span id={titleId}>{MESSAGES[kind].title}</span>}
  >
    <Stack gap="sm" align="flex-start">
      <Text size="sm">{MESSAGES[kind].description}</Text>
      <dl className={classes["fields"]}>
        <dt className={classes["term"]}>接続先</dt>
        <dd className={`${classes["value"]} ${classes["address"]}`}>{address}</dd>
        <dt className={classes["term"]}>理由</dt>
        <dd className={classes["value"]}>{reason}</dd>
      </dl>
      <Button onClick={onReload}>再読み込み</Button>
    </Stack>
  </Alert>
);
