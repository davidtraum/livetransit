/**
 * Polish plural forms: one (1), few (2–4, 22–24, 32–34 …, but not 12–14) and
 * many (0, 5–21, 25–31 …). Polish texts list "one | few | many", or
 * "zero | one | few | many" with a separate text for nothing at all.
 * Returns the index of the choice to use, as vue-i18n's pluralRules expect.
 */
export function polishPlural(choice: number, choicesLength: number): number {
  const n = Math.abs(choice)
  const tens = n % 100
  const ones = n % 10
  const form = n === 1 ? 0 : ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? 1 : 2
  if (choicesLength >= 4) return n === 0 ? 0 : form + 1
  return Math.min(form, choicesLength - 1)
}
