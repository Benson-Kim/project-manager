/**
 * One choice in a governance picker: the row's id and the single line the dropdown shows for it.
 * The page builds these from whichever module owns the records, so a view never reaches into
 * another module's row shape.
 */
export interface PickerOption {
  id: number;
  label: string;
}
