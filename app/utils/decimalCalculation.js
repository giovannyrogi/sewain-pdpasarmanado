import Decimal from "decimal.js";

// Isolate financial precision from any other library's Decimal configuration.
const FinancialDecimal = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const decimalValue = (value = 0) => new FinancialDecimal(String(value));
export const roundDecimal = (value, places = 2) =>
  decimalValue(value).toDecimalPlaces(places).toNumber();
