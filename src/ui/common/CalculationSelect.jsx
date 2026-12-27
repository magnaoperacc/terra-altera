import { SearchableSelect } from './SearchableSelect.jsx';

const CALCULATIONS = [
  ['ratio', 'A / B · ratio'],
  ['difference', 'A − B · difference'],
  ['percent', 'A as % of B']
];

/** The operation picker shared by Explore's comparison and Create's calculated fields. */
export function CalculationSelect({ value, onChange, disabled, yearOverYear = false }) {
  const options = yearOverYear ? [...CALCULATIONS, ['yoy', 'Year-over-year change in A']] : CALCULATIONS;
  return (
    <label className="control-label">Calculation
      <SearchableSelect aria-label="Calculation" searchPlaceholder="Search calculations…" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([id, label]) => <option key={id} value={id} disabled={!!disabled?.(id)}>{label}</option>)}
      </SearchableSelect>
    </label>
  );
}
