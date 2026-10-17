import { looksTransposed } from '../../../src/domain/receiptTotal';
import { formatMoney, minorToDecimalString } from '../../../src/domain/money';
import { t } from '../i18n';
import { Icon } from '../components/Icon';

/**
 * Non-blocking note under the Amount field when the bill's total differs from what was typed.
 * With `explain` it also says when the total matches and when the photo had no readable total, so the check never looks like it did nothing.
 */
export function ReceiptTotalCheck({ checking, billMinor, typedMinor, code, canUse, explain = false, onUse, onKeep }: {
  checking: boolean; billMinor: number | null; typedMinor: number | null; code: string; canUse: boolean; explain?: boolean; onUse: (amountText: string) => void; onKeep: () => void;
}) {
  if (checking) return <p className="notice row" role="status"><span aria-hidden="true">…</span>{t('Checking the bill…')}</p>;
  if (explain && billMinor === null) return <p className="field-note" role="status">{t("Couldn't read a total from the photo.")}</p>;
  if (billMinor === null || typedMinor === null) return null;
  if (billMinor === typedMinor) return explain ? <p className="notice good row" role="status"><Icon name="check" size={16} />{t('Matches the bill total {0}.', [formatMoney(billMinor, code)])}</p> : null;
  const bill = formatMoney(billMinor, code), typed = formatMoney(typedMinor, code);
  return (
    <div className="notice warn" role="status">
      <p><span aria-hidden="true">! </span>{t('The bill looks like {0}; you entered {1}.', [bill, typed])}{looksTransposed(typedMinor, billMinor) ? ` ${t('The digits look swapped.')}` : ''}</p>
      <span className="actions-row">
        {canUse && <button type="button" className="btn secondary" onClick={() => onUse(minorToDecimalString(billMinor, code))}>{t('Use {0}', [bill])}</button>}
        <button type="button" className="btn secondary" onClick={onKeep}>{t('Keep mine')}</button>
      </span>
    </div>
  );
}
