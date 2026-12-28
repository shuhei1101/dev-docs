import { Button, Container, Stack, Text, Title } from "@mantine/core";
import { useEffect } from "react";

import {
  ProjectIndexUnreachableAlert,
  toProjectIndexUnreachable,
} from "@/shared/components/project-index-unreachable";
import { NoResponseError } from "@/shared/core/app-error";
import { logger } from "@/shared/lib/logger";

type Props = {
  error: unknown;
  reset?: () => void;
};

/** 描画中の例外の表示。ErrorBoundary とルートの `errorComponent` が使用する。project-index に接続できなかったときは、接続先と理由を出す */
export const ErrorFallback = ({ error, reset }: Props) => {
  useEffect(() => {
    const target = toProjectIndexUnreachable(error);
    if (target) logger.error("project_index_unreachable", target);
    else logger.error("render_failed", { error });
  }, [error]);
  const unreachable = toProjectIndexUnreachable(error);
  const reload = reset ?? (() => location.reload());

  if (unreachable) {
    return (
      <Container size="sm" py="xl">
        <ProjectIndexUnreachableAlert {...unreachable} onReload={reload} />
      </Container>
    );
  }
  return (
    <Container size="sm" py="xl">
      <Stack role="alert" gap="md" align="flex-start">
        <Title order={1} size="h4">
          画面を表示できませんでした。
        </Title>
        {error instanceof NoResponseError && <Text size="sm">{error.message}</Text>}
        <Button onClick={reload}>再読み込み</Button>
      </Stack>
    </Container>
  );
};
