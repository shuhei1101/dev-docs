import { vi } from "vitest";

type Assignments = Record<string, unknown[]>;

type CellRender = (args: { value: unknown; row: { key: string; values: Record<string, unknown> } }) => Node | string;

/**
 * mdmark のカスタム要素の偽物。代入したプロパティを `assignments` に記録し、
 * `<mdmark-table>` は列の `render` が返却した入れ物を自分の中へ配置する
 */
class FakeMdmarkElement extends HTMLElement {
  assignments: Assignments = {};

  focusRow = vi.fn();

  reloadComments = vi.fn();

  private values: Record<string, unknown> = {};

  /** プロパティの代入の回数 */
  countOf(name: string): number {
    return this.assignments[name]?.length ?? 0;
  }

  /** 最後に代入した値 */
  override valueOf(name: string): unknown {
    return this.values[name];
  }

  /** イベントを送信する */
  emit(type: string, detail: unknown): CustomEvent {
    const event = new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable: true });
    this.dispatchEvent(event);
    return event;
  }

  protected record(name: string, value: unknown) {
    (this.assignments[name] ??= []).push(value);
    this.values[name] = value;
  }
}

const TABLE_PROPS = ["columns", "rows", "features", "editCaret", "state"] as const;
const COMMENT_LIST_PROPS = ["comments", "selected", "actions", "quoteLines", "emptyText", "externalForm", "renderBody"] as const;

class FakeMdmarkTable extends FakeMdmarkElement {
  /** 列の `render` が返却した中身を、行と列の順に再配置する */
  paint() {
    const columns = (this.valueOf("columns") as { key: string; render?: CellRender }[] | undefined) ?? [];
    const rows = (this.valueOf("rows") as { key: string; values: Record<string, unknown> }[] | undefined) ?? [];
    this.replaceChildren();
    for (const row of rows) {
      const tr = document.createElement("div");
      tr.dataset["rowKey"] = row.key;
      for (const column of columns) {
        const cell = document.createElement("div");
        cell.dataset["column"] = column.key;
        const content = column.render ? column.render({ value: row.values[column.key] ?? null, row }) : String(row.values[column.key] ?? "");
        cell.append(content);
        tr.append(cell);
      }
      this.append(tr);
    }
  }
}

const defineProps = (target: typeof FakeMdmarkElement, names: readonly string[], onSet?: (el: FakeMdmarkElement) => void) => {
  for (const name of names) {
    Object.defineProperty(target.prototype, name, {
      configurable: true,
      get(this: FakeMdmarkElement) {
        return this.valueOf(name);
      },
      set(this: FakeMdmarkElement, value: unknown) {
        (this as unknown as { record: (n: string, v: unknown) => void }).record(name, value);
        onSet?.(this);
      },
    });
  }
};

defineProps(FakeMdmarkTable, TABLE_PROPS, (el) => (el as FakeMdmarkTable).paint());

/** `<mdmark-comment-list>` は `renderBody` が返却した中身を、コメントの順に自分の中へ配置する */
class FakeMdmarkCommentList extends FakeMdmarkElement {
  paint() {
    const comments = (this.valueOf("comments") as { id: string }[] | undefined) ?? [];
    const renderBody = this.valueOf("renderBody") as ((comment: { id: string }) => Node | string) | undefined;
    this.replaceChildren();
    if (renderBody === undefined) return;
    for (const comment of comments) {
      const item = document.createElement("div");
      item.dataset["commentId"] = comment.id;
      item.append(renderBody(comment));
      this.append(item);
    }
  }
}

defineProps(FakeMdmarkCommentList, COMMENT_LIST_PROPS, (el) => (el as FakeMdmarkCommentList).paint());

/** `<mdmark-table>`・`<mdmark-comment-list>` の偽物を登録する（何度呼んでも 1 回だけ） */
export const installFakeMdmarkElements = () => {
  if (customElements.get("mdmark-table") === undefined) customElements.define("mdmark-table", FakeMdmarkTable);
  if (customElements.get("mdmark-comment-list") === undefined) {
    customElements.define("mdmark-comment-list", FakeMdmarkCommentList);
  }
};

export type { FakeMdmarkElement };

/** 画面にある 1 つ目の `<mdmark-table>` */
export const tableElement = (root: ParentNode = document) => {
  const el = root.querySelector("mdmark-table");
  if (el === null) throw new Error("mdmark-table が無い");
  return el as unknown as FakeMdmarkElement;
};

/** 画面にある 1 つ目の `<mdmark-comment-list>` */
export const commentListElement = (root: ParentNode = document) => {
  const el = root.querySelector("mdmark-comment-list");
  if (el === null) throw new Error("mdmark-comment-list が無い");
  return el as unknown as FakeMdmarkElement;
};

/** `vi.mock("@/shared/adapters/mdmark", …)` の factory から呼ぶ、読み込みが解決する偽物 */
export const fakeMdmarkAdapter = async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  loadMdmark: vi.fn(async () => ({ mount: vi.fn() })),
});

/** `vi.mock("@/shared/adapters/mdmark", …)` の factory から呼ぶ、実際の読み込みを失敗に切り替えられる偽物 */
export const spyMdmarkAdapter = async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const original = await importOriginal();
  return { ...original, loadMdmark: vi.fn(original["loadMdmark"] as () => Promise<unknown>) };
};
