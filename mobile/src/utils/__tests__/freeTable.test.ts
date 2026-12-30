import { readFreeTableReply, freeTableBody, unpaidOnTable } from '../freeTable';

describe('waiter frees a table by hand', () => {
  it('a 200 reply means the table is free', () => {
    expect(readFreeTableReply(200, { _id: 't1', status: 'available' })).toEqual({ result: 'freed' });
  });

  it('an unpaid bill asks first, with the server message', () => {
    const msg = 'Table 6 has 1 bill not paid yet (₹450.00). Free it anyway?';
    expect(readFreeTableReply(409, { code: 'UNPAID_BILL', message: msg, unpaidCount: 1, unpaidTotal: 450 }))
      .toEqual({ result: 'unpaid', message: msg });
  });

  it('an open billing session is refused with a cashier hint', () => {
    expect(() => readFreeTableReply(409, { message: 'Table has an open session.', sessionId: 's1' }))
      .toThrow('Ask the cashier to bill or close it first.');
  });

  it('other errors show the server message', () => {
    expect(() => readFreeTableReply(403, { message: 'Access denied' })).toThrow('Access denied');
    expect(() => readFreeTableReply(500, {})).toThrow('Could not free the table. Try again.');
  });

  it('force is sent only after "Free anyway"', () => {
    expect(freeTableBody(false)).toEqual({ status: 'available' });
    expect(freeTableBody(true)).toEqual({ status: 'available', force: true });
  });

  it('adds what is unpaid on a table, to the paisa', () => {
    expect(unpaidOnTable([{ unpaidTotal: 0.1 }, { unpaidTotal: 0.2 }])).toBe(0.3);
    expect(unpaidOnTable([{ unpaidTotal: 450 }, {}, { unpaidTotal: 99.99 }])).toBe(549.99);
    expect(unpaidOnTable([])).toBe(0);
  });
});
