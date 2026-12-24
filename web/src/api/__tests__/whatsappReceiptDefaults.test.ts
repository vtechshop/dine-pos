// Owner (24 Dec 2026): the Integrations page crashed with "Cannot read properties of undefined
// (reading 'map')" because the hotel's saved WhatsApp receipt settings had no templateVars list.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../client', () => ({ apiFetch: vi.fn() }));

describe('withReceiptDefaults', () => {
  it('fills in templateVars and the other fields when the saved settings miss them', async () => {
    const { withReceiptDefaults } = await import('../whatsappReceipts');
    expect(withReceiptDefaults({ autoSend: true } as never)).toEqual({
      autoSend: true, templateName: '', templateLanguage: 'en', templateVars: [],
    });
  });

  it('handles no saved settings at all', async () => {
    const { withReceiptDefaults } = await import('../whatsappReceipts');
    expect(withReceiptDefaults(undefined)).toEqual({
      autoSend: false, templateName: '', templateLanguage: 'en', templateVars: [],
    });
    expect(withReceiptDefaults(null).templateVars).toEqual([]);
  });

  it('keeps saved values as they are', async () => {
    const { withReceiptDefaults } = await import('../whatsappReceipts');
    const saved = { autoSend: true, templateName: 'bill_receipt', templateLanguage: 'ta', templateVars: ['customerName', 'grandTotal'] };
    expect(withReceiptDefaults(saved)).toEqual(saved);
  });
});
