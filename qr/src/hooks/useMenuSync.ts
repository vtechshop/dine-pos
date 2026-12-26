import { useEffect } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL ?? 'http://localhost:5000';
const SAFETY_POLL_MS = 60_000;

/**
 * Real-time menu sync: loads the menu again when the hotel changes it, after the internet comes back,
 * and when the guest returns to this page. A slow check every minute covers a blocked socket.
 */
export function useMenuSync(hotelId: string, refresh: () => void): void {
  useEffect(() => {
    if (!hotelId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Spread out a little, so a full restaurant does not ask the server in the same instant.
    const soon = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; refresh(); }, Math.random() * 1500);
    };

    const socket = io(SOCKET_URL, { transports: ['websocket'], reconnectionDelay: 2000, reconnectionDelayMax: 30_000 });
    let connectedBefore = false;
    socket.on('connect', () => {
      socket.emit('join_menu', hotelId);
      if (connectedBefore) soon(); // changes made while offline were missed
      connectedBefore = true;
    });
    socket.on('menu_changed', soon);

    const onVisible = () => { if (document.visibilityState === 'visible') soon(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', soon);
    const poll = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, SAFETY_POLL_MS);

    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', soon);
      socket.disconnect();
    };
  }, [hotelId, refresh]);
}
