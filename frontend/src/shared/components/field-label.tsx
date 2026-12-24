import { Text } from "@mantine/core";

type FieldLabelProps = { label: string; required: boolean };

/** 入力欄のラベルと、必須か任意かの表示 */
export const FieldLabel = ({ label, required }: FieldLabelProps) => (
  <>
    {label}
    <Text component="span" size="xs" c="dimmed" ml="xs">
      {required ? "必須" : "任意"}
    </Text>
  </>
);
