import { Alert, Button, Stack, Text } from "@mantine/core";
import { Fragment } from "react";

import classes from "@/features/docs/doc-view/components/conversion-error-alert.module.css";
import type { ConversionError } from "@/shared/api/generated/model";

type Props = {
  error: ConversionError;
  onRetry: () => void;
};

const EXPLANATIONS: Record<ConversionError["reason"], string> = {
  timeout:
    "配信元の変換のスクリプトが制限時間を超えたため、止めました。スクリプトを修正してから、再読み込みしてください。",
  exit: "配信元の変換のスクリプトが失敗して終わりました。スクリプトを修正してから、再読み込みしてください。",
  not_runnable:
    "配信元の変換のスクリプトを実行できませんでした。スクリプトを修正してから、再読み込みしてください。",
  invalid_yaml:
    "文書の YAML を読み込めませんでした。ファイルを修正してから、再読み込みしてください。",
};

/** 本文の代わりに出す変換の失敗 */
export const ConversionErrorAlert = ({ error, onRetry }: Props) => {
  const rows =
    error.reason === "invalid_yaml"
      ? [
          ["ファイル", error.file ?? ""],
          ["場所", `${error.line ?? "-"} 行 ${error.column ?? "-"} 列`],
          ["原因", error.detail],
        ]
      : [
          ["種類", error.kind],
          ["スクリプト", error.script ?? ""],
          ["原因", error.detail],
        ];
  return (
    <Alert color="red" role="alert" title="本文を変換できませんでした">
      <Stack gap="sm" align="flex-start">
        <Text size="sm">{EXPLANATIONS[error.reason]}</Text>
        <dl className={classes["fields"]}>
          {rows.map(([label, value]) => (
            <Fragment key={label}>
              <dt className={classes["term"]}>{label}</dt>
              <dd className={classes["value"]}>{value}</dd>
            </Fragment>
          ))}
        </dl>
        <Button className={classes["retry"]} onClick={onRetry}>再読み込み</Button>
      </Stack>
    </Alert>
  );
};
