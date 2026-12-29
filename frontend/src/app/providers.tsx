import { MantineProvider, useComputedColorScheme } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";
import { ErrorBoundary } from "react-error-boundary";

import { ErrorFallback } from "@/app/error-fallback";
import classes from "@/app/notifications.module.css";
import { ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { preferencesColorSchemeManager } from "@/shared/stores/color-scheme-manager";
import { cssVariablesResolver, theme } from "@/shared/styles/theme";

const colorSchemeManager = preferencesColorSchemeManager();

/** mdmark の本文と部品が明暗を選ぶクラス */
const MDMARK_THEME_CLASS = { light: "mdmark-theme-light", dark: "mdmark-theme-dark" } as const;

/** 画面の明暗（OS に従うときは OS の明暗）を、mdmark が参照する `<html>` のクラスに反映する */
const useMdmarkColorScheme = (): void => {
  const computed = useComputedColorScheme("light");
  useEffect(() => {
    const root = document.documentElement.classList;
    root.remove(...Object.values(MDMARK_THEME_CLASS));
    root.add(MDMARK_THEME_CLASS[computed]);
  }, [computed]);
};

const MdmarkColorScheme = () => {
  useMdmarkColorScheme();
  return null;
};

type ThemeProps = {
  /** 利用者の選択によらず使う明暗（Storybook のツールバーで切り替える明暗） */
  forceColorScheme?: "light" | "dark";
  children: ReactNode;
};

/** Mantine のテーマ・明暗・通知を与える Provider（画面と Storybook で共通） */
export const AppThemeProvider = ({ forceColorScheme, children }: ThemeProps) => (
  <MantineProvider
    theme={theme}
    cssVariablesResolver={cssVariablesResolver}
    defaultColorScheme="auto"
    colorSchemeManager={colorSchemeManager}
    {...(forceColorScheme === undefined ? {} : { forceColorScheme })}
  >
    <MdmarkColorScheme />
    {/* 長い理由も最後まで参照できるよう、1 件ごとの高さの上限（Mantine の既定は 200px）を外す。幅は Mantine の既定の 440px に、領域の左右の余白を加えた値 */}
    <Notifications position="bottom-right" containerWidth={472} notificationMaxHeight="none" classNames={classes} />
    {children}
  </MantineProvider>
);

type Props = { queryClient: QueryClient; children: ReactNode };

/** 画面全体の Provider */
export const AppProviders = ({ queryClient, children }: Props) => (
  <AppThemeProvider>
    <ErrorBoundary
      FallbackComponent={({ error }) => <ErrorFallback error={error} />}
    >
      <QueryClientProvider client={queryClient}>
        <ConfirmDialogProvider>{children}</ConfirmDialogProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </AppThemeProvider>
);
