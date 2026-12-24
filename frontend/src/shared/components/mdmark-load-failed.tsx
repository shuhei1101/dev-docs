import { Alert, Button, Stack, Text } from "@mantine/core";
import { CircleAlert } from "lucide-react";

import classes from "@/shared/components/mdmark-load-failed.module.css";

const DESCRIPTION = "ネットワークの接続を確認してから、再読み込みしてください。";

const reloadScreen = () => {
  window.location.reload();
};

type MdmarkLoadFailedAlertProps = {
  title: string;
  error: unknown;
  /** 省くと画面を再読み込みする */
  onReload?: () => void;
};

/** mdmark を読み込めなかったことと、原因・再読み込みを出す */
export const MdmarkLoadFailedAlert = ({
  title,
  error,
  onReload = reloadScreen,
}: MdmarkLoadFailedAlertProps) => (
  <Alert color="red" role="alert" icon={<CircleAlert aria-hidden="true" />} title={title}>
    <Stack gap="sm" align="flex-start">
      <Text size="sm">{DESCRIPTION}</Text>
      <Text size="sm" className={classes["cause"]}>
        {`原因: ${error instanceof Error ? error.message : String(error)}`}
      </Text>
      <Button className={classes["reload"]} onClick={onReload}>再読み込み</Button>
    </Stack>
  </Alert>
);

type MdmarkLoadFailedNoticeProps = {
  title: string;
  /** 出たときに読み上げるか（同じ画面に `MdmarkLoadFailedAlert` が出ていれば false） */
  announce: boolean;
};

/** mdmark を読み込めなかったことだけを出す（原因と再読み込みは持たない） */
export const MdmarkLoadFailedNotice = ({ title, announce }: MdmarkLoadFailedNoticeProps) => (
  <Alert
    color="red"
    role={announce ? "alert" : "note"}
    icon={<CircleAlert aria-hidden="true" />}
    title={title}
  >
    <Text size="sm">{DESCRIPTION}</Text>
  </Alert>
);
