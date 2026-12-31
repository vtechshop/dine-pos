import { describe, it, expect } from 'vitest';
import { mergeDraft } from '../draft';

const base = { name: 'Old', phone: '', tier: { gold: 1 } };

describe('mergeDraft — typing survives a background reload', () => {
  it('keeps typed fields when the same settings load again', () => {
    expect(mergeDraft({ ...base, phone: '98765' }, base, { ...base, tier: { gold: 1 } })).toEqual({ ...base, phone: '98765' });
  });
  it('untouched fields take the new saved value', () => {
    expect(mergeDraft({ ...base, phone: '98765' }, base, { ...base, name: 'New' })).toEqual({ ...base, name: 'New', phone: '98765' });
  });
  it('a field the admin emptied stays empty', () => {
    expect(mergeDraft({ ...base, name: '' }, base, { ...base }).name).toBe('');
  });
  it('after saving, shows the value the server cleaned up', () => {
    const draft = { ...base, name: ' New ' };
    expect(mergeDraft(draft, base, { ...base, name: 'New' }, draft).name).toBe('New');
  });
  it('typing done while the save was running is kept', () => {
    const sent = { ...base, name: 'New' };
    expect(mergeDraft({ ...sent, name: 'New Hotel' }, base, sent, sent).name).toBe('New Hotel');
  });
  it('keeps an edited nested value', () => {
    expect(mergeDraft({ ...base, tier: { gold: 5 } }, base, { ...base, tier: { gold: 1 } }).tier).toEqual({ gold: 5 });
  });
});
