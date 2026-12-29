import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ErrorFallback } from "@/app/error-fallback";
import { AppError } from "@/shared/core/app-error";

const meta = {
  title: "App/ErrorFallback",
  component: ErrorFallback,
  args: { reset: fn() },
} satisfies Meta<typeof ErrorFallback>;

export default meta;
type Story = StoryObj<typeof meta>;

export const RenderFailed: Story = {
  args: { error: new Error("描画中の例外") },
};

export const ProjectIndexUnreachable: Story = {
  args: {
    error: new AppError("project-index に接続できませんでした", 503, {
      type: "about:blank",
      title: "Service Unavailable",
      status: 503,
      detail: "project-index に接続できませんでした",
      nextSteps: [],
      projectIndex: {
        address: "http://127.0.0.1:8786",
        reason: "接続を拒否されました（Connection refused）",
      },
    }),
  },
};

/** 文書の取得で、project-index が配信元を読み込み中 */
export const SourceLoading: Story = {
  args: {
    error: new AppError("配信元を読み込み中です", 503, {
      type: "about:blank",
      title: "ProjectIndexUnreachableError",
      status: 503,
      detail: "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）。しばらく待ってから、もう一度お試しください。",
      nextSteps: [],
      projectIndex: {
        address: "http://127.0.0.1:8786",
        reason: "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）",
        kind: "loading",
      },
    }),
  },
};
