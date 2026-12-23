/**
 * ฝ่าย and แผนก as two type-to-search fields (q-emp-unit-pick): a แผนก fills its ฝ่าย; a ฝ่าย keeps only its own
 * departments and drops a แผนก from elsewhere. The unit saved is the แผนก, else the ฝ่าย (AD has no departments).
 */
import type { Department } from "../api/assets";
import { type Combobox, combobox } from "./kit/combobox";

const opt = (d: Department) => ({ value: d.id, label: `${d.name} (${d.code})` });

export function unitFields(depts: Department[], current: string | null):
  { division: Combobox; department: Combobox; value(): string | null } {
  const parentOf = (id: string | null) => depts.find((d) => d.id === id)?.parent_id ?? null;
  const division: Combobox = combobox({ name: "division_id", label: "ฝ่าย", placeholder: "พิมพ์ชื่อหรือรหัสฝ่าย",
    options: () => depts.filter((d) => d.kind === "division").map(opt),
    onPick: (v) => { if (department.value && parentOf(department.value) !== v) department.set(null); } });
  const department: Combobox = combobox({ name: "department_id", label: "แผนก", placeholder: "พิมพ์ชื่อหรือรหัสแผนก",
    options: () => depts.filter((d) => d.kind === "department" && (!division.value || d.parent_id === division.value)).map(opt),
    onPick: (v) => { if (v) division.set(parentOf(v)); } });

  const at = depts.find((d) => d.id === current);
  if (at?.kind === "department") { division.set(at.parent_id); department.set(at.id); }
  else if (at?.kind === "division") division.set(at.id);
  const keep = at?.kind === "line" ? at.id : null; // a person on a line (no field for it) stays there unless a unit is picked
  return { division, department, value: () => department.value ?? division.value ?? keep };
}
