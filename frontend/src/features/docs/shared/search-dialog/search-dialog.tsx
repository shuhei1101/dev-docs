import {
  Badge,
  Box,
  Combobox,
  Group,
  Mark,
  Modal,
  SegmentedControl,
  Switch,
  Text,
  TextInput,
  VisuallyHidden,
  useCombobox,
  useMantineTheme,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useQueries } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";

import classes from "@/features/docs/shared/search-dialog/search-dialog.module.css";
import { splitHighlight } from "@/features/docs/shared/search-dialog/highlight";
import { AppError } from "@/shared/core/app-error";
import { getViewSearchPageQueryOptions } from "@/shared/api/generated/view/view";
import type { ScreenSearchItem } from "@/shared/api/generated/model";

const DEBOUNCE_MS = 200;

/** 画面の検索の `limit` の上限 */
const SEARCH_LIMIT = 100;

type Scope = "current" | "all";
type Order = "matches" | "name";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: string;
  ref?: string;
  /** 全ての配信元の検索で問い合わせる配信中の配信元の ID */
  sources?: string[];
  /** 全ての配信元の検索で、問い合わせずに検索できなかった配信元に並べる配信していない配信元と理由 */
  unavailable?: Failure[];
  onResultSelect: (path: string, source: string) => void;
};

/** 結果の行。`matches` は一致した行の数 */
type Row = ScreenSearchItem & { source: string; matches: number };

type Failure = { source: string; reason: string };

const reasonOf = (error: unknown) =>
  error instanceof AppError
    ? (error.problem?.detail ?? error.message)
    : String(error);

type StatusProps = {
  sent: string;
  pending: boolean;
  error: string | undefined;
  total: number | undefined;
  shown: number;
  excludedCount: number | undefined;
  revision: string | undefined;
  /** 全ての配信元の検索で、まだ応答の無い配信元の数 */
  waiting: number;
};

/** 件数・読み込み中・失敗・一致なしの文言（変わるたびに支援技術へ通知する） */
const SearchStatus = ({
  sent,
  pending,
  error,
  total,
  shown,
  excludedCount,
  revision,
  waiting,
}: StatusProps) => {
  let text = "";
  if (sent !== "") {
    if (error) text = error;
    else if (pending && total === undefined) text = "検索しています";
    else if (total === 0 && excludedCount)
      text = `該当する文書はありません。配信元の設定で検索から除外した文書を含めると ${excludedCount} 件あります。`;
    else if (total === 0)
      text = "該当する文書はありません。別の条件を試してください。";
    else if (total !== undefined) {
      text = `${total} 件${revision ? `（リビジョン ${revision}）` : ""}`;
      if (shown < total) text += `のうち ${shown} 件を表示`;
      if (excludedCount) text += `・検索から除外 ${excludedCount} 件`;
      if (waiting > 0) text += `・${waiting} 件の配信元を検索しています`;
    }
  }
  return (
    <Text role="status" size="xs" c="dimmed" className={classes.status}>
      {text}
    </Text>
  );
};

type SegmentProps<T extends string> = {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
};

/** 横に並べた択一の切り替え（Tab で入り、矢印キーで選ぶ） */
const Segment = <T extends string>({ label, value, options, onChange }: SegmentProps<T>) => (
  <Group gap="xs" wrap="nowrap" className={classes.segment}>
    <Text size="xs" c="dimmed" aria-hidden="true" className={classes.noShrink}>
      {label}
    </Text>
    <SegmentedControl
      aria-label={label}
      size="xs"
      value={value}
      data={options}
      onChange={(next) => onChange(next as T)}
    />
  </Group>
);

type SearchState = {
  data?: {
    totalCount: number;
    items: ScreenSearchItem[];
    excludedCount?: number;
  };
  error: unknown;
};

type SummarizeInput = {
  searches: SearchState[];
  targets: string[];
  sent: string;
  scope: Scope;
  order: Order;
  includeExcluded: boolean;
  unavailable: Failure[];
};

const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, "ja");

/** 一致した行の数の多い順。数が同じ結果は名前の順に並べる */
const byMatches = (a: Row, b: Row) => b.matches - a.matches || byName(a, b);

const compareRows = (order: Order) => (order === "name" ? byName : byMatches);

/** 配信元ごとの検索の結果を、並べた行・件数・検索できなかった配信元にまとめる */
const summarize = ({
  searches,
  targets,
  sent,
  scope,
  order,
  includeExcluded,
  unavailable,
}: SummarizeInput) => {
  const settled = searches.flatMap((search) =>
    search.data ? [search.data] : [],
  );
  const failures: Failure[] = [
    ...(scope === "all" ? unavailable : []),
    ...searches.flatMap((search, index) =>
      search.error
        ? [{ source: targets[index] ?? "", reason: reasonOf(search.error) }]
        : [],
    ),
  ];
  const rows: Row[] =
    sent === ""
      ? []
      : searches
          .flatMap((search, index) =>
            (search.data?.items ?? []).map((item) => ({
              ...item,
              source: targets[index] ?? "",
              matches: item.matchCount,
            })),
          )
          .sort(compareRows(order));
  const sum = (pick: (data: (typeof settled)[number]) => number) =>
    settled.reduce((total, data) => total + pick(data), 0);
  return {
    failures,
    rows,
    waiting:
      sent === ""
        ? 0
        : searches.filter((search) => !search.data && !search.error).length,
    total:
      sent === "" || settled.length === 0
        ? undefined
        : sum((data) => data.totalCount),
    excludedCount: includeExcluded
      ? undefined
      : sum((data) => data.excludedCount ?? 0),
  };
};

/** 配信元の文書を単語で検索するダイアログ（開いている配信元か、全ての配信元） */
export const SearchDialog = ({
  open,
  onOpenChange,
  source,
  ref: revision,
  sources = [],
  unavailable = [],
  onResultSelect,
}: Props) => {
  const [query, setQuery] = useState("");
  const [sent, setSent] = useState("");
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [scope, setScope] = useState<Scope>("current");
  const [order, setOrder] = useState<Order>("matches");

  // 入力の 200 ミリ秒の待ちの後に問い合わせる
  useEffect(() => {
    const timer = setTimeout(() => setSent(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const targets =
    scope === "all" ? Array.from(new Set([source, ...sources])) : [source];
  /* eslint-disable react-hooks/refs -- `ref` は React の ref でなくリビジョンを指す props */
  const searches = useQueries({
    queries: targets.map((id) => ({
      ...getViewSearchPageQueryOptions(id, {
        q: sent,
        // 全ての配信元の検索は、各配信元の default_ref を検索する
        ref: scope === "all" ? undefined : revision,
        limit: SEARCH_LIMIT,
        include_excluded: includeExcluded || undefined,
      }),
      enabled: open && sent !== "",
    })),
  });
  /* eslint-enable react-hooks/refs */

  const { failures, rows, waiting, total, excludedCount } = summarize({
    searches,
    targets,
    sent,
    scope,
    order,
    includeExcluded,
    unavailable,
  });
  // 開いている配信元の検索の失敗は件数の場所の文言にし、全ての配信元の検索の失敗は配信元ごとに並べる
  const error =
    scope === "current" && failures[0] ? failures[0].reason : undefined;

  // 骨格を切り替える幅（テーマの sm）未満かを、初めの描画から判定する
  const { breakpoints } = useMantineTheme();
  const narrow = !useMediaQuery(`(min-width: ${breakpoints.sm})`, true, {
    getInitialValueInEffect: false,
  });
  // 結果が変わったら 1 件目を選び、矢印キーで結果を移る
  const combobox = useCombobox();
  const resultKey = rows.map((row) => `${row.source}:${row.path}`).join("\n");
  // 一覧は常に出すため、結果がある間は開いた状態にして、入力に一覧の選んだ結果を読み上げさせる
  useEffect(() => {
    if (resultKey === "") {
      combobox.closeDropdown();
      return;
    }
    combobox.openDropdown();
    combobox.selectFirstOption();
  }, [resultKey, combobox]);

  return (
    <Modal
      opened={open}
      onClose={() => onOpenChange(false)}
      title="文書を検索"
      size="48rem"
      yOffset="3rem"
      fullScreen={narrow}
      classNames={{ content: classes.content, body: classes.body }}
    >
      <Combobox
        store={combobox}
        onOptionSubmit={(value) => {
          const row = rows.find((item) => `${item.source}:${item.path}` === value);
          if (row === undefined) return;
          onResultSelect(row.path, row.source);
          onOpenChange(false);
        }}
      >
        <Combobox.EventsTarget withExpandedAttribute>
          <TextInput
            aria-label="文書を検索"
            aria-describedby="search-dialog-description"
            placeholder="文書を検索"
            leftSection={<Search size={16} />}
            value={query}
            data-autofocus
            onChange={(event) => setQuery(event.currentTarget.value)}
            // 一覧が開いた状態でも、Escape の 1 回でダイアログを閉じる
            onKeyDown={(event) => {
              if (event.key === "Escape") onOpenChange(false);
            }}
          />
        </Combobox.EventsTarget>
        <VisuallyHidden id="search-dialog-description">単語を入力して文書を探します</VisuallyHidden>
        <div className={classes.filters}>
          <Segment
            label="検索の範囲"
            value={scope}
            options={[
              { value: "current", label: `この配信元（${source}）` },
              { value: "all", label: "全ての配信元" },
            ]}
            onChange={setScope}
          />
          <Segment
            label="並び順"
            value={order}
            options={[
              { value: "matches", label: "一致した行の数" },
              { value: "name", label: "名前" },
            ]}
            onChange={setOrder}
          />
          <Switch
            size="xs"
            label="配信元の設定で検索から除外した文書も含める"
            checked={includeExcluded}
            classNames={{ label: classes.switchLabel }}
            onChange={(event) => setIncludeExcluded(event.currentTarget.checked)}
          />
        </div>
        <SearchStatus
          sent={sent}
          pending={searches.some((search) => search.isFetching)}
          error={error}
          total={total}
          shown={rows.length}
          excludedCount={excludedCount}
          revision={scope === "all" ? undefined : revision}
          waiting={scope === "all" ? waiting : 0}
        />
        {scope === "all" && sent !== "" && failures.length > 0 && (
          <ul aria-label="検索できなかった配信元" className={classes.failures}>
            {failures.map((failure) => (
              <li key={failure.source}>
                <span className={classes.mono}>{failure.source}</span>
                を検索できませんでした。{failure.reason}
              </li>
            ))}
          </ul>
        )}
        {/* 結果が多いときにキーボードでもスクロールできるよう、スクロールする領域にフォーカスを置ける */}
        <Box className={classes.results} tabIndex={0}>
          <Combobox.Options aria-label="検索の結果">
            {rows.map((row) => (
              <Combobox.Option
                key={`${row.source}:${row.path}`}
                value={`${row.source}:${row.path}`}
                className={classes.option}
              >
                <span className={classes.line}>
                  <span className={classes.name} title={row.name}>
                    {row.name}
                  </span>
                  {row.excluded && (
                    <Badge variant="outline" className={classes.noShrink}>
                      検索から除外
                    </Badge>
                  )}
                  <Text component="span" size="xs" c="dimmed" className={classes.count}>
                    一致 {row.matches} 行
                  </Text>
                </span>
                <span className={classes.line}>
                  {scope === "all" && (
                    <Badge variant="light" color="gray" className={`${classes.noShrink} ${classes.mono}`}>
                      {row.source}
                    </Badge>
                  )}
                  <code className={classes.path} title={row.path}>
                    {row.path}
                  </code>
                </span>
                {row.snippets.slice(0, 1).map((snippet) => (
                  <Text key={snippet} component="span" size="xs" c="dimmed" className={classes.snippet}>
                    {splitHighlight(snippet, sent).map((part, index) =>
                      part.match ? (
                        <Mark key={index} color="yellow">
                          {part.text}
                        </Mark>
                      ) : (
                        <span key={index}>{part.text}</span>
                      ),
                    )}
                  </Text>
                ))}
              </Combobox.Option>
            ))}
          </Combobox.Options>
        </Box>
      </Combobox>
    </Modal>
  );
};
