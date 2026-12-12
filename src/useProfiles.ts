import i18next from "i18next";
import { useCallback, useMemo } from "react";
import { useLocale } from "./i18n/useLocale";
import { activateProfile, createProfile, duplicateProfile, removeProfile, renameProfile, replaceRules, type OpResult } from "./profileOps";
import { DEFAULT_PROFILE_ID, allProfiles, parseProfiles, serializeProfiles, type ProfileRules, type ProfilesData } from "./profiles";
import { useVersionedStore } from "./useVersionedStore";

const EMPTY: ProfilesData = { profiles: [], activeId: DEFAULT_PROFILE_ID };

/** Perfiles de reglas (spec §5.16): «Predeterminado» siempre existe; los del usuario se guardan en el almacén `profiles`. */
export function useProfiles() {
  const store = useVersionedStore<ProfilesData>({ name: "profiles", label: i18next.t("profiles.storeLabel"), parse: parseProfiles, serialize: serializeProfiles, empty: EMPTY });
  const { data, change, peek } = store;
  // El nombre de «Predeterminado» se traduce al presentarlo: depende del idioma activo.
  const { locale } = useLocale();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `locale` solo fuerza recalcular el nombre traducido
  const all = useMemo(() => allProfiles(data.profiles), [data.profiles, locale]);
  const active = all.find((p) => p.id === data.activeId) ?? all[0];

  // Cada operación parte de lo último aplicado; solo se guarda si de verdad cambió algo.
  const apply = useCallback(
    (op: (d: ProfilesData) => ProfilesData): void => {
      const next = op(peek());
      if (next !== peek()) change(() => next);
    },
    [change, peek],
  );
  const applyChecked = useCallback(
    (op: (d: ProfilesData) => OpResult): string | null => {
      const r = op(peek());
      if (r.data !== peek()) change(() => r.data);
      return r.error;
    },
    [change, peek],
  );

  return {
    user: data.profiles,
    all,
    active,
    ready: store.ready,
    issue: store.issue,
    /** Crea un perfil con esas reglas y lo deja activo; devuelve el motivo si el nombre no sirve. */
    create: (name: string, rules: ProfileRules) => applyChecked((d) => createProfile(d, name, rules)),
    rename: (id: string, name: string) => applyChecked((d) => renameProfile(d, id, name)),
    duplicate: (id: string) => apply((d) => duplicateProfile(d, id)),
    remove: (id: string) => apply((d) => removeProfile(d, id)),
    updateRules: (id: string, rules: ProfileRules) => apply((d) => replaceRules(d, id, rules)),
    setActive: (id: string) => apply((d) => activateProfile(d, id)),
  };
}
export type Profiles = ReturnType<typeof useProfiles>;
