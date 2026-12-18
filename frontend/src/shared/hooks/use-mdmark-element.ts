import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { loadMdmark } from "@/shared/adapters/mdmark";
import { logger } from "@/shared/lib/logger";

export type MdmarkEventHandlers = Record<string, (event: CustomEvent) => void>;

const NO_EVENTS: MdmarkEventHandlers = {};

type Binding = {
  element: HTMLElement | null;
  assigned: Map<string, unknown>;
  listeners: [string, EventListener][];
};

const detach = (binding: Binding) => {
  for (const [name, listener] of binding.listeners) {
    binding.element?.removeEventListener(name, listener);
  }
  binding.listeners = [];
};

/** mdmark の配布物を読み込み、要素へ変わったプロパティだけを代入し、要素のイベントを最新の関数で受ける */
export const useMdmarkElement = <E extends HTMLElement>(
  ref: RefObject<E | null>,
  props: { [K in keyof E]?: E[K] | undefined },
  events: MdmarkEventHandlers = NO_EVENTS,
): { error: unknown } => {
  const [error, setError] = useState<unknown>(null);
  const binding = useRef<Binding>({ element: null, assigned: new Map(), listeners: [] });
  const latestEvents = useRef(events);

  useEffect(() => {
    let cancelled = false;
    loadMdmark().catch((cause: unknown) => {
      if (cancelled) return;
      logger.error("mdmark_load_failed", { error: cause });
      setError(cause);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 描くたびに、前回代入した値と違うプロパティだけを代入し、イベント名が変わったときだけ受け取りを付け直す
  useEffect(() => {
    latestEvents.current = events;
    const current = binding.current;
    const element = ref.current;
    if (element !== current.element) {
      detach(current);
      current.element = element;
      current.assigned.clear();
    }
    if (element === null) return;
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined) continue;
      if (current.assigned.has(key) && Object.is(current.assigned.get(key), value)) continue;
      current.assigned.set(key, value);
      (element as unknown as Record<string, unknown>)[key] = value;
    }
    const names = Object.keys(events);
    const attached = current.listeners.map(([name]) => name);
    if (names.length === attached.length && names.every((name) => attached.includes(name))) return;
    detach(current);
    current.listeners = names.map((name) => {
      const listener = (event: Event) => latestEvents.current[name]?.(event as CustomEvent);
      element.addEventListener(name, listener);
      return [name, listener];
    });
  });

  useEffect(() => {
    const current = binding.current;
    return () => detach(current);
  }, []);

  return { error };
};

/** `<mdmark-table>` の列の `render` が返却し、`createPortal` でセルの中身を描く入れ物を、行と列の組ごとに保つ */
export const useCellContainers = (): ((rowKey: string, column: string) => HTMLElement) => {
  const containers = useRef(new Map<string, HTMLElement>());
  return useCallback((rowKey: string, column: string) => {
    const id = JSON.stringify([rowKey, column]);
    let container = containers.current.get(id);
    if (container === undefined) {
      container = document.createElement("div");
      container.className = "mdmark-cell-portal";
      containers.current.set(id, container);
    }
    return container;
  }, []);
};
