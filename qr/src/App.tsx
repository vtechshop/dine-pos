import { Component, type ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { MenuProvider } from './context/MenuContext.tsx';
import { CartProvider } from './context/CartContext.tsx';
import { GuestProvider } from './context/GuestContext.tsx';
import { MenuPage } from './pages/MenuPage.tsx';
import { OrderStatusPage } from './pages/OrderStatusPage.tsx';
import { BillPage } from './pages/BillPage.tsx';
import { ErrorPage } from './pages/ErrorPage.tsx';
import { setQrQuery } from './utils/qrLink.ts';

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorPage
          title="Something went wrong"
          message="An unexpected error occurred. Please scan the QR code again."
        />
      );
    }
    return this.props.children;
  }
}

// Inner pages (/orders, /bill) have no query string, so a refresh there would lose the
// hotel and table. Remember the scanned QR for this browser tab and fall back to it only
// when the URL carries neither value.
const QR_CONTEXT_KEY = 'qr_context';

function readQrContext(): { hotelId: string; tableNumber: string } {
  const params = new URLSearchParams(window.location.search);
  const hotelId     = params.get('hotel') ?? '';
  const tableNumber = params.get('table') ?? '';
  try {
    if (hotelId && tableNumber) {
      sessionStorage.setItem(QR_CONTEXT_KEY, JSON.stringify({ hotelId, tableNumber }));
    } else if (!hotelId && !tableNumber) {
      const saved = JSON.parse(sessionStorage.getItem(QR_CONTEXT_KEY) ?? 'null') as
        { hotelId?: unknown; tableNumber?: unknown } | null;
      if (typeof saved?.hotelId === 'string' && typeof saved?.tableNumber === 'string') {
        return { hotelId: saved.hotelId, tableNumber: saved.tableNumber };
      }
    }
  } catch { /* storage blocked: behave as before */ }
  return { hotelId, tableNumber };
}

export default function App() {
  const { hotelId, tableNumber } = readQrContext();

  if (!hotelId || !tableNumber) {
    return (
      <ErrorBoundary>
        <ErrorPage
          title="Invalid QR code"
          message="The QR code is missing hotel or table information. Please ask staff for a new QR code."
        />
      </ErrorBoundary>
    );
  }

  setQrQuery(hotelId, tableNumber);

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <MenuProvider hotelId={hotelId}>
          <CartProvider>
            <GuestProvider hotelId={hotelId} tableId={tableNumber}>
              <Routes>
                <Route
                  path="/"
                  element={<MenuPage hotelId={hotelId} tableNumber={tableNumber} />}
                />
                <Route
                  path="/orders"
                  element={<OrderStatusPage hotelId={hotelId} tableNumber={tableNumber} />}
                />
                <Route
                  path="/bill"
                  element={<BillPage hotelId={hotelId} />}
                />
                <Route
                  path="*"
                  element={<ErrorPage title="Page not found" message="Please scan the QR code again." />}
                />
              </Routes>
            </GuestProvider>
          </CartProvider>
        </MenuProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
