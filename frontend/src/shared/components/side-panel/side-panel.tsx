import { Drawer, useMantineTheme } from "@mantine/core";
import { useFocusReturn, useMediaQuery, useWindowEvent } from "@mantine/hooks";
import { type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";

import classes from "@/shared/components/side-panel/side-panel.module.css";

/** 狭い幅で下から出すときの高さの上限（`tall` は画面の 75%、`short` は 25%） */
export type SidePanelHeight = "tall" | "short";

type Props = {
  opened: boolean;
  onClose: () => void;
  title: ReactNode;
  /** 見出しの下の説明 */
  description?: ReactNode;
  /** 広い幅の幅（Mantine の Drawer の `size`） */
  size: "xs" | "sm" | "md" | "lg";
  narrowHeight: SidePanelHeight;
  /** 本文の領域に足すクラス（低い画面でパネル全体をスクロールする指定など） */
  bodyClassName?: string | undefined;
  /** 狭い幅でパネルの下に残すボタンの行（広い幅は本文の末尾に並べる） */
  footer?: ReactNode;
  /** 開いたときにフォーカスを移す要素 */
  initialFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
};

/** 画面の下に重なるパネルの高さと、画面の右に重なるパネルの幅の CSS 変数（既定の値はテーマが持つ） */
const BOTTOM_PANEL_HEIGHT = "--mantine-bottom-panel-height";
const SIDE_PANEL_WIDTH = "--mantine-side-panel-width";

/** 画面に重なっているパネルの実際の高さ（狭い幅）か幅（広い幅）を、`<html>` の CSS 変数に指定する。重なっていなければ（null）指定しない */
const useOverlapSize = ({ panel, narrow }: { panel: HTMLElement | null; narrow: boolean }) => {
  useEffect(() => {
    if (panel === null) return;
    const { style } = document.documentElement;
    const name = narrow ? BOTTOM_PANEL_HEIGHT : SIDE_PANEL_WIDTH;
    const update = () => {
      const { height, width } = panel.getBoundingClientRect();
      style.setProperty(name, `${String(narrow ? height : width)}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel, { box: "border-box" });
    return () => {
      observer.disconnect();
      style.removeProperty(name);
    };
  }, [panel, narrow]);
};

/**
 * 画面を操作したまま開いておく横のパネル（モーダルにしない）。
 * 広い幅は右に、狭い幅は下から出す。見出しと狭い幅のボタンの行を残して、間を縦にスクロールする
 */
export const SidePanel = ({
  opened,
  onClose,
  title,
  description,
  size,
  narrowHeight,
  bodyClassName,
  footer,
  initialFocus,
  children,
}: Props) => {
  // 骨格を切り替える幅（テーマの sm）未満かを、初めの描画から判定する
  const { breakpoints } = useMantineTheme();
  const narrow = !useMediaQuery(`(min-width: ${breakpoints.sm})`, true, {
    getInitialValueInEffect: false,
  });
  const position = narrow ? "bottom" : "right";
  // trapFocus={false} では Drawer の returnFocus が有効にならないため、閉じたら開く前の要素へ戻す
  const returnFocus = useFocusReturn({ opened });
  // パネル以外のダイアログの中で押した Esc はそのダイアログだけが閉じるため、パネルは閉じない
  const contentRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  useOverlapSize({ panel: opened ? content : null, narrow });
  // Mantine は見出しを描いた後の副作用で aria-labelledby を付けるため、パネルの要素が付いた時点で見出しを名前に指す
  const panelId = useId();
  const titleId = `${panelId}-title`;
  const attachContent = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;
      setContent(node);
      node?.setAttribute("aria-labelledby", titleId);
    },
    [titleId],
  );
  // パネルの上で閉じたダイアログが、閉じる途中のパネルの中へフォーカスを戻すと、パネルと一緒にフォーカスが失われる
  useWindowEvent("focusin", (event) => {
    if (!opened && event.target instanceof Node && contentRef.current?.contains(event.target)) returnFocus();
  });
  useWindowEvent(
    "keydown",
    (event) => {
      if (!opened || event.key !== "Escape" || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      // 入力欄などが自分で Esc を扱う要素（Mantine の約束）
      if (target?.getAttribute("data-mantine-stop-propagation") === "true") return;
      const dialog = target?.closest('[role="dialog"]') ?? null;
      if (dialog !== null && dialog !== contentRef.current) return;
      // 部品が Esc を処理したか（preventDefault）は、伝播が終わるまで決まらない
      setTimeout(() => {
        if (!event.defaultPrevented) onClose();
      });
    },
    // 表示中のツールチップが Esc の伝播を止めるため、止まる前に受ける
    { capture: true },
  );
  return (
    <Drawer.Root
      id={panelId}
      opened={opened}
      onClose={onClose}
      position={position}
      size={narrow ? "auto" : size}
      trapFocus={false}
      lockScroll={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      onEnterTransitionEnd={() => initialFocus?.current?.focus()}
      classNames={{ inner: narrow ? undefined : classes["innerBelowTopbar"], content: classes["content"] }}
    >
      <Drawer.Content ref={attachContent} data-position={position} data-height={narrowHeight}>
        <Drawer.Header component="div" className={classes["header"]}>
          <div>
            <Drawer.Title className={classes["title"]}>{title}</Drawer.Title>
            {description !== undefined && <div className={classes["description"]}>{description}</div>}
          </div>
          <Drawer.CloseButton aria-label="閉じる" />
        </Drawer.Header>
        <Drawer.Body tabIndex={0} className={`${classes["body"]} ${bodyClassName ?? ""}`}>
          {children}
          {!narrow && footer}
        </Drawer.Body>
        {narrow && footer !== undefined && <div className={classes["footer"]}>{footer}</div>}
      </Drawer.Content>
    </Drawer.Root>
  );
};
