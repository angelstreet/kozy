/**
 * Monthly cash flow of a home: income minus costs and loan.
 * `missing-income`: costs or a loan are set but no income, so a result would only look like a loss.
 * `empty`: nothing is filled in.
 */
export type Cashflow = number | 'missing-income' | 'empty';

export function monthlyCashflow(income?: number | null, charges?: number | null, loan?: number | null): Cashflow {
  if (income && income > 0) return income - (charges || 0) - (loan || 0);
  return charges || loan ? 'missing-income' : 'empty';
}

export const missingIncomeHint = (fr: boolean) =>
  fr ? 'Ajoutez les revenus mensuels pour voir la trésorerie' : 'Add monthly income to see cash flow';
