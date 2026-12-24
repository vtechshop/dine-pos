/**
 * Fills in any missing WhatsApp receipt fields with their defaults.
 * Older Settings records can hold a partial `whatsappReceipts` object
 * (for example without `templateVars`); `.lean()` does not apply schema
 * defaults, so the API always returns the full shape from here.
 */
export interface WhatsAppReceiptConfigShape {
  autoSend:         boolean;
  templateName:     string;
  templateLanguage: string;
  templateVars:     string[];
}

export function withReceiptDefaults(raw: unknown): WhatsAppReceiptConfigShape {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    autoSend:         c.autoSend === true,
    templateName:     typeof c.templateName === 'string' ? c.templateName : '',
    templateLanguage: typeof c.templateLanguage === 'string' && c.templateLanguage ? c.templateLanguage : 'en',
    templateVars:     Array.isArray(c.templateVars) ? c.templateVars.filter((v): v is string => typeof v === 'string') : [],
  };
}
