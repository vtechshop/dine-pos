// Support contact details: single source for every "contact us / support" link in the app.
// Keep in step with web/src/config/support.ts.
export const SUPPORT_PHONE         = '+916381356683';
export const SUPPORT_PHONE_DISPLAY = '+91 63813 56683';
export const SUPPORT_WHATSAPP      = '916381356683';
export const SUPPORT_EMAIL         = 'info@happya.in';

export function supportWhatsAppUrl(message = 'Hi, I need help with DinePOS.'): string {
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(message)}`;
}
