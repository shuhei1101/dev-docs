import { Container, Stack, Text, Title } from "@mantine/core";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useEffect, useState } from "react";

import classes from "@/features/docs/not-found/not-found-screen.module.css";

import { MissingLinks } from "@/features/docs/not-found/components/missing-links";
import { useMissingView } from "@/features/docs/not-found/hooks/use-missing-view";
import { SearchDialog } from "@/features/docs/shared/search-dialog/search-dialog";
import { ShortcutDialog } from "@/shared/components/shortcut-dialog/shortcut-dialog";
import { SkipLink } from "@/shared/components/skip-link";
import { Topbar } from "@/shared/components/topbar/topbar";
import { useShortcut } from "@/shared/hooks/use-shortcut";
import { useColorSchemeToggle } from "@/shared/hooks/use-color-scheme-toggle";
import { usePreferencesStore } from "@/shared/stores/preferences";

type Props = {
  /** `notFound` の `data`（文書の取得の problem） */
  data?: unknown;
};

/** 見つからない画面。URL を変えずに、見つからなかったものと次のリンクを出す */
export const NotFoundScreen = ({ data }: Props) => {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"search" | "help" | null>(null);
  const singleKeyShortcuts = usePreferencesStore((state) => state.singleKeyShortcuts);
  const { colorScheme, toggle: toggleColorScheme } = useColorSchemeToggle();
  const { source, urlSource, rev, refs, missing, serving, unserved } =
    useMissingView(data);

  useEffect(() => {
    document.title = "見つかりません | dev-docs";
  }, []);

  const idle = dialog === null;
  useShortcut("search", () => setDialog("search"), {
    enabled: source !== undefined && idle,
  });
  useShortcut("help", () => setDialog("help"), { enabled: idle });

  return (
    <div className={classes["screen"]}>
      <SkipLink />
      <Topbar
        screen="not-found"
        sources={serving}
        currentSource={source}
        refs={source ? refs : undefined}
        currentRef={rev}
        colorScheme={colorScheme}
        onSourceSelect={(id) =>
          void navigate({ to: "/$source", params: { source: id } })
        }
        onRefSelect={(rev) =>
          source &&
          void navigate({ to: "/$source", params: { source }, search: { rev } })
        }
        onSearchOpen={() => setDialog("search")}
        onColorSchemeToggle={toggleColorScheme}
      />
      <Container component="main" id="main" tabIndex={-1} size="sm" py="xl" className={classes["main"]}>
        <Stack gap="md">
          <Title order={1} size="h2">
            {missing.heading}
          </Title>
          <Text c="dimmed">{missing.description}</Text>
          {missing.details.length > 0 && (
            <dl className={classes["details"]}>
              {missing.details.map((detail, index) => (
                <Fragment key={`${detail.label}:${index}`}>
                  <dt className={classes["term"]}>{detail.label}</dt>
                  <dd className={classes["value"]}>{detail.value}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          <MissingLinks missing={missing} source={urlSource} rev={rev} serving={serving} />
        </Stack>
      </Container>
      {source !== undefined && (
        <SearchDialog
          open={dialog === "search"}
          onOpenChange={(open) => setDialog(open ? "search" : null)}
          source={source}
          ref={missing.kind === "ref" ? undefined : rev}
          sources={serving.map((item) => item.id)}
          unavailable={unserved}
          onResultSelect={(path, resultSource) =>
            void navigate({
              to: "/$source/$",
              params: { source: resultSource, _splat: path },
              search: { rev: resultSource === source ? rev : undefined },
            })
          }
        />
      )}
      <ShortcutDialog
        open={dialog === "help"}
        onOpenChange={(open) => setDialog(open ? "help" : null)}
        screen="not-found"
        singleKey={singleKeyShortcuts}
      />
    </div>
  );
};
