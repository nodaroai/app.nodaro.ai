/**
 * Where a stored setting goes when the menu that draws it does not list it: a size of another model, a length the
 * model does not make, a value a published app's creator left out. ONE rule for every place that moves one: a node's
 * quick strip, the cards of an app's page and of a component's settings, and the server, for a run of an app no page
 * starts (`app-setting-choices.ts`).
 */

type Data = Record<string, unknown>

/** One choice as a menu lists it: the value it writes, and whether it is greyed (listed, though a run with it would be refused). */
export interface SettingOption {
  readonly value: string
  readonly disabled?: boolean
}

/**
 * What a menu says of the setting it writes, as far as a value it does not list goes. Each member is described on
 * the quick strip's control, which is one (`QuickConfigControl`, frontend node-quick-configs.tsx). `Ctx` is what its
 * functions read beside the node's own settings.
 */
export interface SettingMenu<Ctx = unknown> {
  readonly field: string
  readonly numeric?: boolean
  readonly boolean?: boolean
  readonly sentinelUndefined?: string
  readonly write?: (value: string) => Data
  readonly shown?: (value: string, data: Data, ctx?: Ctx) => string
  readonly fixedReason?: (data: Data, ctx?: Ctx) => string | undefined
  readonly retainedOptions?: ReadonlyArray<SettingOption>
  readonly snap?: (value: string, data: Data, ctx?: Ctx) => string | undefined
  readonly staleFix?: (value: string, data: Data) => Data | undefined
  readonly preserveOnHide?: boolean | ((data: Data) => boolean)
  readonly customRange?: { readonly min: number; readonly max: number }
  readonly defaultValue?: string
  readonly defaultFor?: (data: Data) => string | undefined
}

/** A menu's chosen text as the node's data holds it: a number, a switch, nothing at all, or the text itself. */
export function settingValueOf(menu: Pick<SettingMenu, "sentinelUndefined" | "boolean" | "numeric">, value: string): unknown {
  if (menu.sentinelUndefined !== undefined && value === menu.sentinelUndefined) return undefined
  if (menu.boolean) return value === "true"
  if (menu.numeric) return Number(value)
  return value
}

/** Whether `value` is a number inside the menu's free range: any such value is valid, listed or not. */
export function isInSettingRange(menu: Pick<SettingMenu, "customRange">, value: string): boolean {
  if (!menu.customRange) return false
  const n = Number(value)
  return Number.isFinite(n) && n >= menu.customRange.min && n <= menu.customRange.max
}

/** What a move onto `next` writes: the menu's own patch for it, made without the node's data, or the field alone. */
export function settingMovePatch<Ctx>(menu: SettingMenu<Ctx>, next: string): Data {
  return menu.write ? menu.write(next) : { [menu.field]: settingValueOf(menu, next) }
}

/**
 * The patch that moves a stored value its menu does not list, or undefined when there is nothing to do: the value is
 * unset, listed (unless `staleFix` finds another setting stale beside it), or in the menu's free range. A menu with
 * no choice for this node clears the value, or keeps it while it only hides (`preserveOnHide`). Else the value goes
 * to the one the run makes of it (`shown`), where the menu lists that; to `snap`'s; or to the first open choice.
 */
export function staleSettingPatch<Ctx>(menu: SettingMenu<Ctx>, value: string, options: ReadonlyArray<SettingOption>, data: Data, ctx?: Ctx): Data | undefined {
  // An unset value has nothing to move; a stale sibling (HDR at the size the node renders) still gets its fix.
  if (value === "" || value == null) return menu.staleFix?.("", data)
  if (options.length === 0) {
    const keeps = typeof menu.preserveOnHide === "function" ? menu.preserveOnHide(data) : menu.preserveOnHide === true
    return keeps ? undefined : { [menu.field]: undefined }
  }
  if (options.some((o) => o.value === value) || isInSettingRange(menu, value)) return menu.staleFix?.(value, data)
  // A value the run makes as another the menu lists (`shown`): kept where the wires alone make it another, or while
  // the run fixes the setting; else moved to the one the run makes of it.
  const made = menu.shown?.(value, data, ctx)
  if (made !== undefined && options.some((o) => o.value === made)) {
    const kept = menu.fixedReason?.(data, ctx) !== undefined || menu.shown?.(value, data) === value
    return kept ? undefined : settingMovePatch(menu, made)
  }
  if (menu.retainedOptions?.some((o) => o.value === value)) return undefined
  const snapped = menu.snap?.(value, data, ctx)
  if (menu.snap && snapped === undefined) return undefined
  const next = snapped !== undefined && options.some((o) => o.value === snapped) ? snapped : (options.find((o) => !o.disabled) ?? options[0]!).value
  return settingMovePatch(menu, next)
}

/** A card over a menu, as it is drawn: the choices it lists, and the value it holds ("" when unset). */
export interface SettingCard<Ctx = unknown> {
  readonly stored: string
  /** What it lists, the publisher's restriction applied. */
  readonly options: ReadonlyArray<SettingOption>
  readonly data: Data
  readonly ctx?: Ctx
  /** The publisher's restriction, if any. */
  readonly allowedValues?: ReadonlyArray<unknown>
}

/**
 * What the card of a menu writes by itself: a value it does not list is moved ({@link staleSettingPatch}), one the
 * menu keeps though it lists it no more only where the publisher allows it. A restricted field left unset, whose
 * run would take a value the publisher ruled out, goes to the first open choice, never to a greyed one; a field with
 * a model's own default never lands on Auto by itself.
 */
export function menuCardCorrection<Ctx>(menu: SettingMenu<Ctx>, card: SettingCard<Ctx>): Data | undefined {
  const { stored, options, data, ctx, allowedValues } = card
  const allowed = !allowedValues || allowedValues.some((v) => String(v) === stored)
  const moved = staleSettingPatch(allowed ? menu : { ...menu, retainedOptions: undefined }, stored, options, data, ctx)
  if (moved || stored !== "" || !allowedValues) return moved
  const open = options.filter((o) => !o.disabled)
  const unset = menu.defaultFor?.(data) ?? menu.defaultValue ?? ""
  const runs = menu.shown ? menu.shown(unset, data, ctx) : unset
  if (open.length === 0 || open.some((o) => o.value === runs)) return undefined
  return settingMovePatch(menu, ((menu.defaultFor ? open.find((o) => o.value !== "auto") : undefined) ?? open[0]!).value)
}

/**
 * The value a card that lists its choices whole moves to, or undefined when it lists the one it holds (or lists
 * nothing): `goesTo` where that is one of them, else the first.
 */
export function listCardCorrection(value: unknown, options: ReadonlyArray<SettingOption>, goesTo?: string): string | undefined {
  if (options.length === 0 || options.some((o) => o.value === String(value ?? ""))) return undefined
  return goesTo !== undefined && options.some((o) => o.value === goesTo) ? goesTo : options[0]!.value
}
