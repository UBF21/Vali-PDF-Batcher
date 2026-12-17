import { useId } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { pickFolder } from "../api";
import { useLocale } from "../i18n/useLocale";
import type { WatchConfig } from "./types";
import { FolderRow, Group, NumberRow, Row, SwitchRow } from "./WatchRows";

/** Opciones del temporizador (minutos); 0 = nunca. Si lo guardado no está, se añade para no perderlo. */
const MAX_WAIT_STEPS = [0, 5, 10, 15, 30, 60, 120, 240, 480, 1440];

interface Props {
  config: WatchConfig;
  profiles: { id: string; name: string }[];
  /** Con la vigilancia activa la configuración no se cambia (se detiene primero). */
  locked: boolean;
  onChange: (patch: Partial<WatchConfig>) => void;
}

function useMaxWaitOptions(current: number) {
  const { t } = useLocale();
  const steps = MAX_WAIT_STEPS.includes(current) ? MAX_WAIT_STEPS : [...MAX_WAIT_STEPS, current].sort((a, b) => a - b);
  return steps.map((m) => ({ value: String(m), label: m === 0 ? t("watch.maxWaitOff") : t("watch.minutes", { count: m }) }));
}

function WhatGroup({ config, profiles, locked, onChange }: Props) {
  const { t } = useLocale();
  const profileId = useId();
  const choose = (key: "folder" | "dest") => void pickFolder().then((dir) => dir && onChange({ [key]: dir }));
  return (
    <Group title={t("watch.groupWhat")}>
      <FolderRow label={t("watch.folder")} help={t("watch.folderHelp")} value={config.folder} disabled={locked} onPick={() => choose("folder")} />
      <SwitchRow label={t("watch.recursive")} help={t("watch.recursiveHelp")} checked={config.recursive} disabled={locked} onChange={(recursive) => onChange({ recursive })} />
      <Row label={t("watch.profile")} help={t("watch.profileHelp")} htmlFor={profileId}>
        <OptionSelect id={profileId} ariaLabel={t("watch.profile")} className="w-56" value={config.profileId} disabled={locked} onChange={(id) => onChange({ profileId: id })} options={profiles.map((p) => ({ value: p.id, label: p.name }))} />
      </Row>
      <FolderRow label={t("watch.dest")} help={t("watch.destHelp")} value={config.dest} disabled={locked} onPick={() => choose("dest")} />
    </Group>
  );
}

function WhenGroup({ config, locked, onChange }: Omit<Props, "profiles">) {
  const { t } = useLocale();
  const waitId = useId();
  const options = useMaxWaitOptions(config.maxWaitMins);
  return (
    <Group title={t("watch.groupWhen")}>
      <NumberRow label={t("watch.quiet", { secs: config.quietSecs })} help={t("watch.quietHelp")} value={config.quietSecs} min={5} max={600} disabled={locked} onChange={(quietSecs) => onChange({ quietSecs })} />
      <NumberRow label={t("watch.minDocs")} help={t("watch.minDocsHelp")} value={config.minDocs} min={1} max={1000} disabled={locked} onChange={(minDocs) => onChange({ minDocs })} />
      <Row label={t("watch.maxWait")} help={t("watch.maxWaitHelp")} htmlFor={waitId}>
        <OptionSelect id={waitId} ariaLabel={t("watch.maxWait")} className="w-40" value={String(config.maxWaitMins)} disabled={locked} onChange={(v) => onChange({ maxWaitMins: Number(v) })} options={options} />
      </Row>
    </Group>
  );
}

function AfterGroup({ config, onChange }: Pick<Props, "config" | "onChange">) {
  const { t } = useLocale();
  return (
    <Group title={t("watch.groupAfter")}>
      <SwitchRow label={t("watch.notify")} help={t("watch.notifyHelp")} checked={config.notify} onChange={(notify) => onChange({ notify })} />
      <SwitchRow label={t("watch.autostart")} help={t("watch.autostartHelp")} checked={config.autostart} onChange={(autostart) => onChange({ autostart })} />
    </Group>
  );
}

/** Configuración de la carpeta vigilada (spec G §2.1). Avisar y reanudar al abrir se pueden cambiar aunque esté activa. */
export function WatchForm(p: Props) {
  return (
    <>
      <WhatGroup {...p} />
      <WhenGroup config={p.config} locked={p.locked} onChange={p.onChange} />
      <AfterGroup config={p.config} onChange={p.onChange} />
    </>
  );
}
