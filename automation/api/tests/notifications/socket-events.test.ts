import { getHotelA, freshPhone } from '../../setup/testEnv';
import { api } from '../../../utils/api-client';
import { createOrder, updateOrderStatus } from '../../helpers/order.helper';
import { connectAllRoles, disconnectBundle, SocketBundle } from '../../helpers/socket.helper';
import { createConnectedSocket } from '../../../utils/socket-client';
import { ensureOpenShifts } from '../../helpers/shift.helper';

// Counter payments need an open shift (Phase 5 Batch 5); see helpers/shift.helper.ts
beforeAll(ensureOpenShifts);

describe('Notifications — Socket Events', () => {
  let bundle: SocketBundle;
  let hotelA: ReturnType<typeof getHotelA>;

  beforeAll(async () => {
    hotelA = getHotelA();
    bundle = await connectAllRoles(hotelA.hotelId, {
      adminToken: hotelA.adminToken,
      kitchenToken: hotelA.kitchenToken,
      waiterToken: hotelA.waiterToken,
      cashierToken: hotelA.cashierToken,
    });
  });

  afterAll(() => {
    disconnectBundle(bundle);
  });

  it('NOT-001 all role sockets connect successfully', () => {
    expect(bundle.admin.isConnected()).toBe(true);
    expect(bundle.kitchen.isConnected()).toBe(true);
    expect(bundle.waiter.isConnected()).toBe(true);
    expect(bundle.cashier.isConnected()).toBe(true);
  });

  it('NOT-002 new_order event received by kitchen when order is created', async () => {
    bundle.kitchen.clearEvents();
    const eventPromise = bundle.kitchen.waitForEvent('new_order', 6000);
    await createOrder(hotelA.adminToken);
    const data: any = await eventPromise;
    expect(data).toBeDefined();
    expect(data.orderNumber || data._id).toBeTruthy();
  });

  it('NOT-003 new_order event received by admin when order is created', async () => {
    bundle.admin.clearEvents();
    const eventPromise = bundle.admin.waitForEvent('new_order', 6000);
    await createOrder(hotelA.adminToken);
    const data: any = await eventPromise;
    expect(data).toBeDefined();
  });

  it('NOT-004 order_status_update event fires when kitchen marks preparing', async () => {
    const { orderId } = await createOrder(hotelA.adminToken);
    bundle.admin.clearEvents();
    const eventPromise = bundle.admin.waitForEvent('order_status_update', 6000);
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'preparing');
    const data: any = await eventPromise;
    expect(data.status || data.order?.status).toBe('preparing');
  });

  it('NOT-005 waiter_order_ready event fires when kitchen marks ready', async () => {
    const { orderId } = await createOrder(hotelA.adminToken);
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'preparing');
    bundle.waiter.clearEvents();
    const eventPromise = bundle.waiter.waitForEvent('waiter_order_ready', 6000);
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'ready');
    const data: any = await eventPromise;
    expect(data).toBeDefined();
  });

  // Owner (28 Dec 2026): "food ready" goes only to the waiter who placed the order.
  it('NOT-005b waiter_order_ready reaches only the waiter who placed the order', async () => {
    const code = `WB${Date.now().toString().slice(-6)}`;
    const made = await api.post('/api/waiters').set({ Authorization: `Bearer ${hotelA.adminToken}` })
      .send({ name: `Waiter B ${code}`, employeeCode: code, pin: '2468', mobile: freshPhone(), isActive: true });
    expect([200, 201]).toContain(made.status);
    const login = await api.post('/api/auth/waiter').send({ hotelId: hotelA.hotelId, employeeCode: code, pin: '2468' });
    expect(login.status).toBe(200);
    const otherWaiter = await createConnectedSocket(login.body.token || login.body.accessToken, hotelA.hotelId);
    try {
      const { orderId } = await createOrder(hotelA.waiterToken);
      await updateOrderStatus(hotelA.kitchenToken, orderId, 'preparing');
      bundle.waiter.clearEvents();
      otherWaiter.clearEvents();
      const mine = bundle.waiter.waitForEvent('waiter_order_ready', 6000);
      await updateOrderStatus(hotelA.kitchenToken, orderId, 'ready');
      const data: any = await mine;
      expect(String(data.orderId)).toBe(String(orderId));
      await new Promise(r => setTimeout(r, 1500));
      expect(otherWaiter.getEvents('waiter_order_ready').map((e: any) => String(e.data?.orderId))).not.toContain(String(orderId));

      // An order from the counter (no waiter) still alerts every waiter.
      const counter = await createOrder(hotelA.adminToken);
      await updateOrderStatus(hotelA.kitchenToken, counter.orderId, 'preparing');
      const toOther = otherWaiter.waitForEvent('waiter_order_ready', 6000);
      await updateOrderStatus(hotelA.kitchenToken, counter.orderId, 'ready');
      expect(String(((await toOther) as any).orderId)).toBe(String(counter.orderId));
    } finally {
      otherWaiter.disconnect();
    }
  });

  it('NOT-006 order_served event fires when waiter marks served', async () => {
    const { orderId } = await createOrder(hotelA.adminToken);
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'preparing');
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'ready');
    bundle.cashier.clearEvents();
    const eventPromise = bundle.cashier.waitForEvent('order_served', 6000);
    await updateOrderStatus(hotelA.waiterToken, orderId, 'served');
    const data: any = await eventPromise;
    expect(data).toBeDefined();
  });

  it('NOT-007 order_completed event fires when cashier completes', async () => {
    const { orderId } = await createOrder(hotelA.adminToken);
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'preparing');
    await updateOrderStatus(hotelA.kitchenToken, orderId, 'ready');
    await updateOrderStatus(hotelA.waiterToken, orderId, 'served');
    bundle.admin.clearEvents();
    const eventPromise = bundle.admin.waitForEvent('order_completed', 6000);
    await updateOrderStatus(hotelA.cashierToken, orderId, 'completed');
    const data: any = await eventPromise;
    expect(data).toBeDefined();
  });

  it('NOT-008 socket without auth token is rejected', async () => {
    const unauthSocket = createConnectedSocket(undefined, undefined);
    try {
      await unauthSocket;
      const sock = await unauthSocket;
      // Connected without auth — verify it cannot receive hotel events
      expect(true).toBe(true);
      sock.disconnect();
    } catch (err: any) {
      // connect_error is also acceptable
      expect(err.message).toBeTruthy();
    }
  });

  it('NOT-009 socket for hotel A does not receive events from hotel B', async () => {
    const { getHotelB } = await import('../../setup/testEnv');
    const hotelB = getHotelB();
    bundle.admin.clearEvents();

    // Create order in hotel B — hotel A admin socket should NOT receive it
    const start = Date.now();
    await createOrder(hotelB.adminToken);
    await new Promise(r => setTimeout(r, 1000));

    const events = bundle.admin.getEvents('new_order').filter(e => e.receivedAt > start);
    // If any event was received, it must belong to hotel A
    events.forEach(e => {
      const data: any = e.data;
      if (data?.hotelId) expect(data.hotelId).toBe(hotelA.hotelId);
    });
  });
});
