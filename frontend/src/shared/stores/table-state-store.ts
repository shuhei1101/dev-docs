import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { MdmarkTableState } from "@/shared/adapters/mdmark";

type TableStateStore = {
  states: Record<string, MdmarkTableState>;
  save: (id: string, state: MdmarkTableState) => void;
};

/** 保存先のキーを受け、表ごとの状態を `localStorage` に保存するストアを作る */
export const createTableStateStore = (name: string) =>
  create<TableStateStore>()(
    persist(
      (set) => ({
        states: {},
        save: (id, state) =>
          set((current) => ({ states: { ...current.states, [id]: state } })),
      }),
      {
        name,
        version: 1,
        storage: createJSONStorage(() => localStorage),
        partialize: ({ states }) => ({ states }),
      },
    ),
  );
