/**
 * Owner (24 Dec 2026): the Integrations page crashed because the saved WhatsApp receipt
 * settings of a hotel had no templateVars. The settings API now always returns every field.
 */
import { withReceiptDefaults } from '../../src/utils/whatsappReceiptConfig';

describe('WhatsApp receipt settings always come back complete', () => {
  it('WA-DEF-1: a partial saved object gets templateVars and the other defaults', () => {
    expect(withReceiptDefaults({ autoSend: true })).toEqual({
      autoSend: true, templateName: '', templateLanguage: 'en', templateVars: [],
    });
  });

  it('WA-DEF-2: no saved object gives the full default shape', () => {
    expect(withReceiptDefaults(undefined)).toEqual({
      autoSend: false, templateName: '', templateLanguage: 'en', templateVars: [],
    });
    expect(withReceiptDefaults(null).templateVars).toEqual([]);
  });

  it('WA-DEF-3: saved values are kept unchanged', () => {
    const saved = { autoSend: true, templateName: 'bill_receipt', templateLanguage: 'ta', templateVars: ['customerName', 'grandTotal'] };
    expect(withReceiptDefaults(saved)).toEqual(saved);
  });

  it('WA-DEF-4: a broken templateVars value becomes an empty list', () => {
    expect(withReceiptDefaults({ templateVars: 'oops' }).templateVars).toEqual([]);
  });
});
