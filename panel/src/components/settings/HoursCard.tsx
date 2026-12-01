"use client";

import { useState } from "react";
import { SettingsCard, useSaver, type ShowToast } from "@/components/settings/shared";
import { Button } from "@/components/ui/Button";
import { inputClass, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { hoursProblem, MAX_SHIFTS_PER_DAY, type OpeningHour } from "@/lib/business-hours";
import { DAY_NAMES } from "@/lib/format";

/** Lunes primero. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DEFAULT_SHIFT = { opensAt: "18:00", closesAt: "00:00" };

type Shift = OpeningHour & { key: number };

let nextKey = 0;
const withKey = (hour: OpeningHour): Shift => ({ ...hour, key: nextKey++ });

/**
 * Horarios de atención. Un día cerrado conserva sus turnos como inactivos (para volver a abrirlo con las mismas horas).
 * Si el cierre es igual o menor a la apertura, el turno termina al día siguiente (18:00 → 01:00).
 */
export function HoursCard({
  saved,
  version,
  canEdit,
  showToast,
  reload,
}: {
  saved: OpeningHour[];
  version: number;
  canEdit: boolean;
  showToast: ShowToast;
  reload: () => Promise<void>;
}) {
  const [shifts, setShifts] = useState<Shift[]>(() => saved.map(withKey));
  const { save, saving, errors } = useSaver(showToast, reload);
  const plain = (list: Shift[]) => list.map(({ dayOfWeek, opensAt, closesAt, isActive }) => ({ dayOfWeek, opensAt, closesAt, isActive }));
  const problem = hoursProblem(plain(shifts));
  const dirty = JSON.stringify(plain(shifts)) !== JSON.stringify(saved);

  const update = (key: number, change: Partial<OpeningHour>) => setShifts(shifts.map((s) => (s.key === key ? { ...s, ...change } : s)));

  function toggleDay(day: number, open: boolean) {
    const ofDay = shifts.filter((s) => s.dayOfWeek === day);
    if (open && ofDay.length === 0) return setShifts([...shifts, withKey({ dayOfWeek: day, ...DEFAULT_SHIFT, isActive: true })]);
    setShifts(shifts.map((s) => (s.dayOfWeek === day ? { ...s, isActive: open } : s)));
  }

  return (
    <SettingsCard
      id="horarios"
      icon="clock"
      title="Horarios de atención"
      action={
        canEdit && (
          <Button
            variant="primary"
            disabled={!dirty || saving || Boolean(problem)}
            onClick={() => void save("/api/settings/hours", "PUT", { hours: plain(shifts), version }, "Horarios guardados.")}
          >
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        )
      }
    >
      <div className="divide-y divide-border/60">
        {WEEK.map((day) => {
          // Sin reordenar mientras se escribe (los turnos llegan ordenados de la base).
          const ofDay = shifts.filter((s) => s.dayOfWeek === day);
          const open = ofDay.some((s) => s.isActive);
          return (
            <div key={day} className="py-2">
              <Toggle label={DAY_NAMES[day]!} description={open ? undefined : "Cerrado"} checked={open} onChange={(value) => toggleDay(day, value)} disabled={!canEdit} />
              {open && (
                <div className="space-y-2 pb-1">
                  {ofDay.map((shift) => (
                    <div key={shift.key} className="flex items-center gap-2">
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[day]}: abre`}
                        className={`${inputClass} tabular max-w-40`}
                        value={shift.opensAt}
                        onChange={(event) => update(shift.key, { opensAt: event.target.value })}
                        disabled={!canEdit}
                      />
                      <span className="text-muted">a</span>
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[day]}: cierra`}
                        className={`${inputClass} tabular max-w-40`}
                        value={shift.closesAt}
                        onChange={(event) => update(shift.key, { closesAt: event.target.value })}
                        disabled={!canEdit}
                      />
                      {canEdit && ofDay.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Quitar turno del ${DAY_NAMES[day]}`}
                          onClick={() => setShifts(shifts.filter((s) => s.key !== shift.key))}
                          className="grid size-11 shrink-0 place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-danger"
                        >
                          <Icon name="trash" size={18} />
                        </button>
                      )}
                    </div>
                  ))}
                  {canEdit && ofDay.length < MAX_SHIFTS_PER_DAY && (
                    <button
                      type="button"
                      onClick={() => setShifts([...shifts, withKey({ dayOfWeek: day, opensAt: "12:00", closesAt: "15:00", isActive: true })])}
                      className="flex min-h-11 items-center gap-1 text-sm font-medium text-brand hover:underline"
                    >
                      <Icon name="plus" size={16} /> Agregar turno
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(problem || errors.hours) && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {problem ?? errors.hours}
        </p>
      )}
      <p className="mt-3 text-xs text-subtle">Si el cierre es a la medianoche o después (00:00, 01:00), el turno termina al día siguiente.</p>
    </SettingsCard>
  );
}
