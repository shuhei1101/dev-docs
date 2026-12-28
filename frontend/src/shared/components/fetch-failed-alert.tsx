import { Alert, Button, Stack, Text } from "@mantine/core";
import { CircleAlert } from "lucide-react";

import classes from "@/shared/components/fetch-failed-alert.module.css";
import { reasonOf } from "@/shared/core/app-error";

type FetchFailedAlertProps = {
  title: string;
  error: unknown;
  /** 省くと再読み込みのボタンを出さない */
  onReload?: () => void;
  /** 見出しの要素の id。取得できない間に押せない操作の `aria-describedby` から指す */
  titleId?: string;
};

/** 画面の API から取得できなかったことと、理由・再読み込みを出す */
export const FetchFailedAlert = ({ title, error, onReload, titleId }: FetchFailedAlertProps) => (
  <Alert
    color="red"
    role="alert"
    icon={<CircleAlert aria-hidden="true" />}
    title={<span id={titleId}>{title}</span>}
  >
    <Stack gap="sm" align="flex-start">
      <Text size="sm" className={classes["reason"]}>
        {reasonOf(error)}
      </Text>
      {onReload !== undefined && <Button onClick={onReload}>再読み込み</Button>}
    </Stack>
  </Alert>
);
