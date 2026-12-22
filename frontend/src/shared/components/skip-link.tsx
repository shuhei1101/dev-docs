import classes from "@/shared/components/skip-link.module.css";

/** キーボードでフォーカスしたときだけ見える、本文の領域へフォーカスを移すリンク */
export const SkipLink = () => (
  <a
    href="#main"
    onClick={(event) => {
      event.preventDefault();
      document.getElementById("main")?.focus();
    }}
    className={classes["link"]}
  >
    本文へスキップ
  </a>
);
