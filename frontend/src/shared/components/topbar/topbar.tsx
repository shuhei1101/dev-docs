import { ActionIcon, type ActionIconProps, Button, Group, Indicator, Kbd, Menu, Text, Tooltip } from "@mantine/core";
import {
  BookOpen,
  ChevronDown,
  Database,
  EllipsisVertical,
  FilePen,
  GitBranch,
  GitCompare,
  MessageSquare,
  Moon,
  PanelLeft,
  Search,
  Settings,
  Sun,
  SunMoon,
} from "lucide-react";
import { clsx } from "clsx";
import { type Ref, useRef } from "react";

import type { RefsResponse } from "@/shared/api/generated/model";
import classes from "@/shared/components/topbar/topbar.module.css";
import type { ScreenId } from "@/shared/core/shortcuts";
import type { ColorScheme } from "@/shared/stores/preferences";
import { ActionIconLink, ButtonLink, MenuItemLink, UnstyledLink } from "@/shared/components/router-link/router-link";

type Props = {
  screen: ScreenId;
  sources?: { id: string; writable: boolean }[];
  currentSource?: string | undefined;
  refs?: RefsResponse | undefined;
  currentRef?: string | undefined;
  commentCount?: number;
  /** 開いている配信元の編集中の変更の件数 */
  pendingEditCount?: number | undefined;
  colorScheme: ColorScheme;
  onSourceSelect?: (id: string) => void;
  onRefSelect?: (ref: string) => void;
  onCompareStart?: () => void;
  onSearchOpen?: () => void;
  onCommentPanelToggle?: () => void;
  onPendingPanelToggle?: (() => void) | undefined;
  onSidebarOpen?: () => void;
  onColorSchemeToggle: () => void;
};

/** 明暗の状態ごとの、ボタンのアイコンと読み上げ・ツールチップの文言（押すと次の状態へ進む） */
const SCHEME_BUTTON = {
  auto: { icon: SunMoon, label: "明暗: OS に従う（押すとライト）" },
  light: { icon: Sun, label: "明暗: ライト（押すとダーク）" },
  dark: { icon: Moon, label: "明暗: ダーク（押すと OS に従う）" },
} as const satisfies Record<ColorScheme, { icon: typeof Sun; label: string }>;

const ICON_SIZE = 16;

type SourceMenuProps = Pick<
  Props,
  "sources" | "currentSource" | "onSourceSelect"
>;

const SourceMenu = ({
  sources = [],
  currentSource,
  onSourceSelect,
}: SourceMenuProps) => (
  <Menu classNames={{ itemLabel: classes["itemLabel"] }} withInitialFocusPlaceholder={false}>
    <Menu.Target>
      <Button
        aria-label={`配信元を切り替える${currentSource ? `。今は ${currentSource}` : ""}`}
        className={`${classes["compact"]} ${classes["shrinkable"]}`}
        rightSection={<ChevronDown size={ICON_SIZE} className={classes["wideOnly"]} />}
        classNames={{ inner: classes["inner"], label: classes["sourceLabel"], section: classes["collapsibleSection"] }}
      >
        <span className={classes["truncate"]}>{currentSource ?? "配信元"}</span>
      </Button>
    </Menu.Target>
    <Menu.Dropdown className={`${classes["menu"]} ${classes["scrollMenu"]}`}>
      <Menu.Label>配信元</Menu.Label>
      {sources.map((source) => (
        <Menu.Item
          key={source.id}
          aria-current={source.id === currentSource ? "true" : undefined}
          rightSection={
            <Text size="xs" c="dimmed" className={classes["nowrap"]}>
              {source.writable ? "読み書き" : "読み取りだけ"}
            </Text>
          }
          onClick={() => onSourceSelect?.(source.id)}
        >
          <span className={classes["mono"]} title={source.id}>
            {source.id}
          </span>
        </Menu.Item>
      ))}
    </Menu.Dropdown>
  </Menu>
);

type RefMenuProps = Required<Pick<Props, "screen">> & { refs: RefsResponse } &
  Pick<Props, "currentRef" | "onRefSelect" | "onCompareStart">;

const RefMenu = ({
  refs,
  screen,
  currentRef,
  onRefSelect,
  onCompareStart,
}: RefMenuProps) => {
  const branches = [
    refs.defaultRef,
    ...(refs.branches ?? []).map((item) => item.name),
  ].filter((name, index, all) => all.indexOf(name) === index);
  const current = currentRef ?? refs.defaultRef;
  const tags = refs.tags ?? [];
  const commits = refs.commits ?? [];
  return (
    <Menu classNames={{ itemLabel: classes["itemLabel"] }} withInitialFocusPlaceholder={false}>
      <Menu.Target>
        <Button
          aria-label={`リビジョンを切り替える。今は ${current}`}
          className={`${classes["compact"]} ${classes["shrinkable"]}`}
          leftSection={<GitBranch size={ICON_SIZE} />}
          rightSection={<ChevronDown size={ICON_SIZE} className={classes["wideOnly"]} />}
          classNames={{ inner: classes["inner"], label: classes["refLabel"], section: classes["collapsibleSection"] }}
        >
          <span className={classes["truncate"]}>{current}</span>
        </Button>
      </Menu.Target>
      <Menu.Dropdown className={`${classes["menu"]} ${classes["scrollMenu"]}`}>
        <Menu.Label>ブランチ</Menu.Label>
        {branches.map((name) => (
          <Menu.Item
            key={`b:${name}`}
            aria-current={name === current ? "true" : undefined}
            onClick={() => onRefSelect?.(name)}
          >
            <span className={classes["mono"]} title={name}>
              {name}
            </span>
          </Menu.Item>
        ))}
        {tags.length > 0 && (
          <>
            <Menu.Divider />
            <Menu.Label>タグ</Menu.Label>
            {tags.map((tag) => (
              <Menu.Item
                key={`t:${tag.name}`}
                aria-current={tag.name === current ? "true" : undefined}
                onClick={() => onRefSelect?.(tag.name)}
              >
                <span className={classes["mono"]} title={tag.name}>
                  {tag.name}
                </span>
              </Menu.Item>
            ))}
          </>
        )}
        {commits.length > 0 && (
          <>
            <Menu.Divider />
            <Menu.Label>最近の commit</Menu.Label>
            {commits.map((commit) => (
              <Menu.Item
                key={`c:${commit.commit}`}
                aria-current={commit.commit === current ? "true" : undefined}
                onClick={() => onRefSelect?.(commit.commit)}
              >
                <span className={classes["commit"]}>
                  <span className={classes["mono"]}>{commit.commit}</span>
                  <Text component="span" size="xs" c="dimmed" className={classes["subject"]} title={commit.subject}>
                    {commit.subject}
                  </Text>
                </span>
              </Menu.Item>
            ))}
          </>
        )}
        {screen === "doc-view" && (
          <>
            <Menu.Divider />
            <Menu.Item leftSection={<GitCompare size={ICON_SIZE} />} onClick={onCompareStart}>
              別のリビジョンと比較
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
};

/** レビュー中のパネルを開く操作の読み上げ名 */
const pendingLabel = (count: number): string => (count > 0 ? `レビュー中 ${count} 件` : "レビュー中");

type MetadataButtonsProps = {
  screen: ScreenId;
  currentSource?: string | undefined;
  pendingEditCount?: number | undefined;
  onPendingPanelToggle?: (() => void) | undefined;
};

/** 文書の画面とメタデータの画面で出す、メタデータの画面を開くボタンとレビュー中のパネルを開くボタン */
const MetadataButtons = ({
  screen,
  currentSource,
  pendingEditCount = 0,
  onPendingPanelToggle,
}: MetadataButtonsProps) => {
  if (screen !== "doc-view" && screen !== "metadata") return null;
  if (currentSource === undefined) return null;
  return (
    <>
      <Tooltip label="メタデータ" hiddenFrom="md">
        <ButtonLink
          variant="subtle"
          color="gray"
          aria-label="メタデータ"
          className={clsx(classes["compact"], classes["inlineAction"])}
          aria-current={screen === "metadata" ? "page" : undefined}
          to="/$source/_metadata"
          params={{ source: currentSource }}
          leftSection={<Database size={ICON_SIZE} />}
          classNames={{ section: classes["iconSection"], label: classes["wideOnly"] }}
        >
          メタデータ
        </ButtonLink>
      </Tooltip>
      <Tooltip label="レビュー中" hiddenFrom="md">
        <Button
          variant="subtle"
          color="gray"
          aria-label={pendingLabel(pendingEditCount)}
          className={clsx(classes["compact"], classes["inlineAction"])}
          leftSection={<FilePen size={ICON_SIZE} />}
          rightSection={pendingEditCount > 0 ? <Text size="xs">{pendingEditCount}</Text> : undefined}
          classNames={{ section: classes["iconSection"], label: classes["wideOnly"] }}
          onClick={onPendingPanelToggle}
        >
          レビュー中
        </Button>
      </Tooltip>
    </>
  );
};

/** 狭い幅で操作をメニューへまとめる画面か（ほかの画面は、狭い幅でも全ての操作が並ぶ） */
const isCollapsible = (screen: ScreenId, currentSource: string | undefined): currentSource is string =>
  screen === "doc-view" && currentSource !== undefined;

type OverflowButtonProps = ActionIconProps & {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  hasPending: boolean;
};

/**
 * まとめたメニューを開くボタン。
 * Menu.Target が子に付ける属性（開閉の状態・id・押したときの処理）を Tooltip は子へ引き渡さないため、この部品がボタンへ渡す
 */
const OverflowButton = ({ label, hasPending, className, ...others }: OverflowButtonProps) => (
  <Tooltip label={label}>
    <ActionIcon {...others} aria-label={label} className={clsx(classes["overflowButton"], className)}>
      <Indicator disabled={!hasPending} size={8} className={classes["overflowIndicator"]}>
        <EllipsisVertical size={ICON_SIZE} />
      </Indicator>
    </ActionIcon>
  </Tooltip>
);

type OverflowMenuProps = {
  screen: ScreenId;
  currentSource?: string | undefined;
  pendingEditCount?: number | undefined;
  colorScheme: ColorScheme;
  onPendingPanelToggle?: (() => void) | undefined;
  onColorSchemeToggle: () => void;
};

/** 文書の画面の狭い幅で、並べると収まらない操作をまとめるメニュー */
const OverflowMenu = ({
  screen,
  currentSource,
  pendingEditCount = 0,
  colorScheme,
  onPendingPanelToggle,
  onColorSchemeToggle,
}: OverflowMenuProps) => {
  const button = useRef<HTMLButtonElement>(null);
  if (!isCollapsible(screen, currentSource)) return null;
  const scheme = SCHEME_BUTTON[colorScheme];
  const SchemeIcon = scheme.icon;
  const hasPending = pendingEditCount > 0;
  const label = hasPending ? `その他の操作。${pendingLabel(pendingEditCount)}` : "その他の操作";
  return (
    <Menu position="bottom-end" withInitialFocusPlaceholder={false}>
      <Menu.Target>
        <OverflowButton ref={button} label={label} hasPending={hasPending} />
      </Menu.Target>
      <Menu.Dropdown className={classes["menu"]}>
        <MenuItemLink
          to="/$source/_metadata"
          params={{ source: currentSource }}
          leftSection={<Database size={ICON_SIZE} />}
        >
          メタデータ
        </MenuItemLink>
        <Menu.Item
          aria-label={pendingLabel(pendingEditCount)}
          leftSection={<FilePen size={ICON_SIZE} />}
          rightSection={hasPending ? <Text size="xs">{pendingEditCount}</Text> : undefined}
          onClick={() => {
            // パネルは開く前にフォーカスしていた要素へ戻すため、閉じて無くなる項目からボタンへ移してから開く
            button.current?.focus();
            onPendingPanelToggle?.();
          }}
        >
          レビュー中
        </Menu.Item>
        <Menu.Divider />
        <MenuItemLink to="/_settings" leftSection={<Settings size={ICON_SIZE} />}>
          設定
        </MenuItemLink>
        <Menu.Item closeMenuOnClick={false} leftSection={<SchemeIcon size={ICON_SIZE} />} onClick={onColorSchemeToggle}>
          {scheme.label}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
};

const HomeLabel = () => (
  <>
    <BookOpen size={ICON_SIZE} aria-hidden="true" />
    <span className={classes["homeName"]}>dev-docs</span>
  </>
);

const HomeLink = ({ currentSource }: { currentSource?: string | undefined }) =>
  currentSource !== undefined ? (
    <UnstyledLink to="/$source" params={{ source: currentSource }} className={classes["home"]}>
      <HomeLabel />
    </UnstyledLink>
  ) : (
    <UnstyledLink to="/" className={classes["home"]}>
      <HomeLabel />
    </UnstyledLink>
  );

/** 3 画面に共通のトップバー。配信元・リビジョンの切り替え、検索、コメント、設定、明暗の切り替え */
export const Topbar = (props: Props) => {
  const { screen, currentSource, refs, commentCount = 0, colorScheme } = props;

  const settings = screen === "settings";
  const showRefs =
    !settings && currentSource !== undefined && refs?.git === true;
  const scheme = SCHEME_BUTTON[colorScheme];
  const SchemeIcon = scheme.icon;
  return (
    <header className={classes["topbar"]} data-collapsible={isCollapsible(screen, currentSource)}>
      {screen === "doc-view" && (
        <Tooltip label="文書の一覧を開く">
          <ActionIcon aria-label="文書の一覧を開く" hiddenFrom="sm" onClick={props.onSidebarOpen}>
            <PanelLeft size={ICON_SIZE} />
          </ActionIcon>
        </Tooltip>
      )}
      <HomeLink currentSource={currentSource} />
      {settings && (
        <Text size="sm" c="dimmed">
          設定
        </Text>
      )}
      {!settings && <SourceMenu {...props} />}
      {showRefs && refs && <RefMenu {...props} refs={refs} />}
      <Group gap="xs" wrap="nowrap" className={classes["actions"]}>
        {!settings && (
          <Button
            aria-label="検索 Ctrl K"
            aria-keyshortcuts="Control+K /"
            className={classes["compact"]}
            leftSection={<Search size={ICON_SIZE} />}
            rightSection={<Kbd size="xs">Ctrl K</Kbd>}
            classNames={{ label: classes["wideOnly"], section: classes["collapsibleSection"] }}
            onClick={props.onSearchOpen}
          >
            <Text component="span" size="xs" c="dimmed">
              検索
            </Text>
          </Button>
        )}
        {screen === "doc-view" && (
          <Tooltip label="コメント">
            <Button
              variant="subtle"
              color="gray"
              aria-label={`コメント ${commentCount} 件`}
              className={classes["compact"]}
              leftSection={<MessageSquare size={ICON_SIZE} />}
              classNames={{ section: classes["iconSection"] }}
              onClick={props.onCommentPanelToggle}
            >
              {commentCount > 0 ? commentCount : null}
            </Button>
          </Tooltip>
        )}
        <MetadataButtons
          screen={screen}
          currentSource={currentSource}
          pendingEditCount={props.pendingEditCount}
          onPendingPanelToggle={props.onPendingPanelToggle}
        />
        {!settings && (
          <Tooltip label="設定">
            <ActionIconLink aria-label="設定" to="/_settings" className={classes["inlineAction"]}>
              <Settings size={ICON_SIZE} />
            </ActionIconLink>
          </Tooltip>
        )}
        <Tooltip label={scheme.label}>
          <ActionIcon
            aria-label={scheme.label}
            className={classes["inlineAction"]}
            onClick={props.onColorSchemeToggle}
          >
            <SchemeIcon size={ICON_SIZE} />
          </ActionIcon>
        </Tooltip>
        <OverflowMenu {...props} />
      </Group>
    </header>
  );
};
