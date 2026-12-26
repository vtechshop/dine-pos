import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Category, FeatureFlags, Product } from '@dinepos/shared/types';
import { fetchMenu, type MenuResponse } from '../api/menu.ts';
import { ApiError } from '../api/client.ts';
import { useMenuSync } from '../hooks/useMenuSync.ts';

interface HotelInfo {
  _id:             string;
  name:            string;
  currencySymbol:  string;
  businessType:    'veg' | 'non-veg' | 'both';
}

interface MenuState {
  loading:       boolean;
  error:         string | null;
  hotel:         HotelInfo | null;
  features:      FeatureFlags | null;
  categories:    Category[];
  products:      Product[];
  bestsellerIds: string[];
  activeCategoryId: string | null;
  setActiveCategoryId: (id: string) => void;
}

const MenuContext = createContext<MenuState | null>(null);

export function MenuProvider({
  hotelId,
  children,
}: {
  hotelId: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<Omit<MenuState, 'setActiveCategoryId'>>({
    loading:          true,
    error:            null,
    hotel:            null,
    features:         null,
    categories:       [],
    products:         [],
    bestsellerIds:    [],
    activeCategoryId: null,
  });

  const load = useCallback(() => {
    if (!hotelId) return;

    fetchMenu(hotelId)
      .then((data: MenuResponse) => {
        setState((prev) => ({
          ...prev,
          loading: false,
          error:   null,
          hotel: {
            _id:            data.hotel._id,
            name:           data.hotel.name,
            currencySymbol: data.hotel.currencySymbol ?? '₹',
            businessType:   data.hotel.businessType ?? 'both',
          },
          features:         data.hotel.features,
          categories:       data.categories,
          products:         data.products,
          bestsellerIds:    data.bestsellerIds,
          // Keep the category the guest is reading, unless it is gone
          activeCategoryId: data.categories.some((c) => c._id === prev.activeCategoryId)
            ? prev.activeCategoryId
            : data.categories[0]?._id ?? null,
        }));
      })
      .catch((err: unknown) => {
        // A failed refresh keeps the menu already on screen
        setState((prev) => prev.hotel ? prev : ({
          ...prev,
          loading: false,
          error: err instanceof ApiError && (err.status === 400 || err.status === 404)
            ? 'This QR code is not valid. Please ask staff for a new QR code.'
            : err instanceof Error ? err.message : 'The menu could not be loaded. Please try again.',
        }));
      });
  }, [hotelId]);

  useEffect(() => { load(); }, [load]);
  useMenuSync(hotelId, load);

  const setActiveCategoryId = (id: string) =>
    setState((prev) => ({ ...prev, activeCategoryId: id }));

  return (
    <MenuContext.Provider value={{ ...state, setActiveCategoryId }}>
      {children}
    </MenuContext.Provider>
  );
}

export function useMenu(): MenuState {
  const ctx = useContext(MenuContext);
  if (!ctx) throw new Error('useMenu must be used inside <MenuProvider>');
  return ctx;
}
