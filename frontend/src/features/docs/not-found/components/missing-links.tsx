import { Group } from "@mantine/core";

import classes from "@/features/docs/not-found/components/missing-links.module.css";
import type { MissingDescription } from "@/features/docs/not-found/missing";
import type { ServingSource } from "@/features/docs/shared/serving-sources";
import { AnchorLink, ButtonLink } from "@/shared/components/router-link/router-link";

type Props = {
  missing: MissingDescription;
  source?: string | undefined;
  rev?: string | undefined;
  serving: ServingSource[];
};

/** 次のリンク（配信元のトップ・設定画面）と、代わりに開ける配信中の配信元 */
export const MissingLinks = ({ missing, source, rev, serving }: Props) => {
  const primary = missing.kind === "source" || missing.kind === "not_served";
  const hasTop =
    (missing.kind === "doc" || missing.kind === "ref") && source !== undefined;
  return (
    <>
      <Group gap="xs">
        {hasTop && (
          <ButtonLink
            variant="filled"
            size="sm"
            to="/$source"
            params={{ source }}
            search={missing.kind === "doc" ? { rev } : {}}
          >
            {source} のトップを開く
          </ButtonLink>
        )}
        <ButtonLink variant={primary ? "filled" : "default"} size="sm" to="/_settings">
          設定を開く
        </ButtonLink>
      </Group>
      {primary && serving.length > 0 && (
        <ul aria-label="配信中の配信元" className={classes["sources"]}>
          {serving.map((item) => (
            <li key={item.id}>
              <AnchorLink to="/$source" params={{ source: item.id }} size="sm" className={classes["mono"]}>
                {item.id}
              </AnchorLink>
            </li>
          ))}
        </ul>
      )}
    </>
  );
};
