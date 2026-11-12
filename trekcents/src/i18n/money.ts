// The one display formatter for money lives in src/domain/money.ts and is used by the app, the web and the
// worker. It groups by the currency's convention (lakh grouping only for INR, standard thousands otherwise),
// always uses Latin digits and keeps the currency's decimals ("₹2,350.00", "€1,234,567.00", "¥1,500").
// This module only re-exports it so existing screen imports keep working; do not add a second formatter here.
export { conversionText, formatMoney, formatMoneyCode } from '../domain/money';
