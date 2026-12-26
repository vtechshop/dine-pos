// Customer mobile number rule, same as the web (web/src/components/cashier/NewOrderPanel.tsx).

/** Keep a typed / pasted mobile number to its 10 digits ("+91 98765 43210" → "9876543210"). */
export function cleanPhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

/** What is still needed before the order can be placed, or '' when name and number are fine. */
export function customerNeed(name: string, phone: string): string {
  if (name.trim() && phone.length === 10) return '';
  return phone.length > 0 && phone.length < 10
    ? `Mobile number must be 10 digits (${phone.length}/10).`
    : 'Enter the customer name and 10-digit mobile number to continue.';
}
