import i18next from "i18next";
import { DEFAULT_PROFILE_ID, allProfiles, isBuiltInId, sanitizeRules, uniqueCopyName, validateName, type Profile, type ProfileRules, type ProfilesData } from "./profiles";
import { fold, newId } from "./versioned";

/** Resultado de una operación sobre los perfiles: los datos nuevos (los mismos si no cambió nada) y el motivo si se rechazó. */
export interface OpResult {
  data: ProfilesData;
  error: string | null;
}

const ok = (data: ProfilesData): OpResult => ({ data, error: null });
const rejected = (data: ProfilesData, error: string): OpResult => ({ data, error });
const isUser = (id: string) => !isBuiltInId(id);
const withProfile = (d: ProfilesData, p: Profile): ProfilesData => ({ profiles: [...d.profiles, p], activeId: p.id });
const mapProfile = (d: ProfilesData, id: string, edit: (p: Profile) => Profile): ProfilesData => ({ ...d, profiles: d.profiles.map((p) => (p.id === id ? edit(p) : p)) });

/** Crea un perfil con esas reglas y lo deja activo. */
export function createProfile(d: ProfilesData, name: string, rules: ProfileRules): OpResult {
  const error = validateName(name, d.profiles);
  if (error) return rejected(d, error);
  return ok(withProfile(d, { id: newId(), name: name.trim(), rules: sanitizeRules(rules), updatedAt: Date.now() }));
}

export function renameProfile(d: ProfilesData, id: string, name: string): OpResult {
  if (!isUser(id)) return rejected(d, i18next.t("profiles.err.defaultFixed", { name: allProfiles(d.profiles).find((p) => p.id === id)?.name ?? "" }));
  const error = validateName(name, d.profiles, id);
  if (error) return rejected(d, error);
  return ok(mapProfile(d, id, (p) => ({ ...p, name: name.trim(), updatedAt: Date.now() })));
}

/** Copia con las mismas reglas (también del predeterminado y de los de fábrica); la copia queda activa. */
export function duplicateProfile(d: ProfilesData, id: string): ProfilesData {
  const source = allProfiles(d.profiles).find((p) => p.id === id);
  if (!source) return d;
  return withProfile(d, { id: newId(), name: uniqueCopyName(source.name, d.profiles), rules: source.rules, updatedAt: Date.now() });
}

/** Borra un perfil del usuario; si era el activo, vuelve al predeterminado. «Predeterminado» y los de fábrica no se borran. */
export function removeProfile(d: ProfilesData, id: string): ProfilesData {
  if (!isUser(id) || !d.profiles.some((p) => p.id === id)) return d;
  return { profiles: d.profiles.filter((p) => p.id !== id), activeId: d.activeId === id ? DEFAULT_PROFILE_ID : d.activeId };
}

/** Reemplaza las reglas de un perfil del usuario (las actuales del panel). */
export function replaceRules(d: ProfilesData, id: string, rules: ProfileRules): ProfilesData {
  if (!isUser(id) || !d.profiles.some((p) => p.id === id)) return d;
  return mapProfile(d, id, (p) => ({ ...p, rules: sanitizeRules(rules), updatedAt: Date.now() }));
}

/** Recuerda el último perfil aplicado; un id desconocido se ignora. */
export function activateProfile(d: ProfilesData, id: string): ProfilesData {
  return id !== d.activeId && allProfiles(d.profiles).some((p) => p.id === id) ? { ...d, activeId: id } : d;
}

/** El perfil con ese nombre, sin distinguir mayúsculas ni acentos (como al validar nombres); para `--profile` (spec E §2). */
export function findProfileByName(all: Profile[], name: string): Profile | undefined {
  const key = fold(name.trim());
  if (key === "") return undefined;
  // Un perfil propio guardado antes con el nombre de uno de fábrica gana: es el que la persona creó.
  const same = all.filter((p) => fold(p.name) === key);
  return same.find((p) => !isBuiltInId(p.id)) ?? same[0];
}

/** Las reglas del perfil con ese id (también «Predeterminado»); `null` si ya no existe (la carpeta vigilada se pausa, spec G §3.3). */
export function resolveProfileRules(all: Profile[], id: string): ProfileRules | null {
  return all.find((p) => p.id === id)?.rules ?? null;
}
