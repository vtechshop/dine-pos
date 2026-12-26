import React from 'react';
import { useWindowDimensions, View, ActivityIndicator, Text } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { navigationRef } from '../utils/navigationRef';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RootStackParamList, TabParamList, CustomerTabParamList } from '../types';
import { Colors } from '../utils/constants';
import ErrorBoundary from '../components/ErrorBoundary';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useBadgeCount, BADGE_KEYS, formatBadge } from '../hooks/useBadgeCount';
import { SyncProvider } from '../context/SyncContext';
import { RemoteConfigProvider } from '../context/RemoteConfigContext';
import { FeatureFlagsProvider } from '../context/FeatureFlagsContext';
import { SetupProvider, useSetup } from '../context/SetupContext';
import { SetupGate } from '../components/SetupGuide';

import SplashScreen from '../screens/SplashScreen';
import ForceUpdateScreen from '../screens/ForceUpdateScreen';
import MaintenanceModeScreen from '../screens/MaintenanceModeScreen';
import RoleSelectScreen from '../screens/RoleSelectScreen';
import HomeScreen from '../screens/HomeScreen';
import ProductsScreen from '../screens/ProductsScreen';
import AddProductScreen from '../screens/AddProductScreen';
import OrdersScreen from '../screens/OrdersScreen';
import ReportsScreen from '../screens/ReportsScreen';
import SettingsScreen from '../screens/SettingsScreen';
import BillingScreen from '../screens/BillingScreen';
import QRMenuScreen from '../screens/QRMenuScreen';
import ChatScreen from '../screens/ChatScreen';
import CustomerMenuScreen from '../screens/CustomerMenuScreen';
import CustomerCartScreen from '../screens/CustomerCartScreen';
import CustomerOrderConfirmScreen from '../screens/CustomerOrderConfirmScreen';
import CustomerOrderStatusScreen from '../screens/CustomerOrderStatusScreen';
import AdminLoginScreen from '../screens/AdminLoginScreen';
import BusinessSetupScreen from '../screens/BusinessSetupScreen';
import SuperAdminLoginScreen from '../screens/SuperAdminLoginScreen';
import SuperAdminDashboardScreen from '../screens/SuperAdminDashboardScreen';
import SupportScreen from '../screens/SupportScreen';
import HotelStatusScreen from '../screens/HotelStatusScreen';
import KitchenLoginScreen from '../screens/KitchenLoginScreen';
import KitchenDisplayScreen from '../screens/KitchenDisplayScreen';
import KitchenQueueScreen from '../screens/KitchenQueueScreen';
import WaiterLoginScreen from '../screens/WaiterLoginScreen';
import WaiterDisplayScreen from '../screens/WaiterDisplayScreen';
import WaiterHomeScreen from '../screens/WaiterHomeScreen';
import WaiterTakeOrderScreen from '../screens/WaiterTakeOrderScreen';
import WaiterManagementScreen from '../screens/WaiterManagementScreen';
import CashierLoginScreen from '../screens/CashierLoginScreen';
import CashierDashboardScreen from '../screens/CashierDashboardScreen';
import CashierManagementScreen from '../screens/CashierManagementScreen';
import StaffRoleScreen from '../screens/StaffRoleScreen';
import HotelRegisterScreen from '../screens/HotelRegisterScreen';
import HotelRegisterSuccessScreen from '../screens/HotelRegisterSuccessScreen';
import CategoriesScreen from '../screens/CategoriesScreen';
import TableLayoutScreen from '../screens/TableLayoutScreen';
import ReservationScreen from '../screens/ReservationScreen';
import ExpenseScreen from '../screens/ExpenseScreen';
import CustomersScreen from '../screens/CustomersScreen';
import IngredientsScreen from '../screens/IngredientsScreen';
import SubscriptionExpiredScreen from '../screens/SubscriptionExpiredScreen';
import TrustedDevicesScreen from '../screens/TrustedDevicesScreen';
import ChangePasswordScreen from '../screens/ChangePasswordScreen';
import OnlineOrdersScreen from '../screens/OnlineOrdersScreen';
import LoyaltyProgramScreen from '../screens/LoyaltyProgramScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import AggregatorConfigScreen from '../screens/AggregatorConfigScreen';
import VendorScreen from '../screens/VendorScreen';
import PurchaseOrderScreen from '../screens/PurchaseOrderScreen';
import GoodsReceiveScreen from '../screens/GoodsReceiveScreen';
import VendorLedgerScreen from '../screens/VendorLedgerScreen';
import InventoryIntelligenceScreen from '../screens/InventoryIntelligenceScreen';
import PaymentSettingsScreen from '../screens/PaymentSettingsScreen';
import PaymentScreen from '../screens/PaymentScreen';
import AIHomeScreen from '../screens/ai/AIHomeScreen';
import MorningBriefScreen from '../screens/ai/MorningBriefScreen';
import AIReportsScreen from '../screens/ai/AIReportsScreen';
import AIChatScreen from '../screens/ai/AIChatScreen';
import ForecastScreen from '../screens/ai/ForecastScreen';
import AlertsScreen from '../screens/ai/AlertsScreen';
import RecommendationsScreen from '../screens/ai/RecommendationsScreen';
import StaffKitchenScreen from '../screens/ai/StaffKitchenScreen';
import PurchaseAssistantScreen from '../screens/ai/PurchaseAssistantScreen';
import AIMenuImportScreen from '../screens/ai/AIMenuImportScreen';
import BulkImageAssignScreen from '../screens/ai/BulkImageAssignScreen';
import CouponScreen from '../screens/CouponScreen';
import GiftVoucherScreen from '../screens/GiftVoucherScreen';
import PurchaseInvoiceScreen from '../screens/PurchaseInvoiceScreen';
import ShiftScreen from '../screens/ShiftScreen';
import CashDrawerScreen from '../screens/CashDrawerScreen';
import BillHistoryScreen from '../screens/BillHistoryScreen';
import RazorpayOAuthScreen from '../screens/RazorpayOAuthScreen';
import WhatsAppReceiptsScreen from '../screens/WhatsAppReceiptsScreen';
import TallyConfigScreen from '../screens/TallyConfigScreen';
import ModifierGroupsScreen from '../screens/ModifierGroupsScreen';
import WasteLogScreen from '../screens/WasteLogScreen';
import CampaignsScreen from '../screens/CampaignsScreen';
import AuditLogsScreen from '../screens/AuditLogsScreen';
import BranchAdminScreen from '../screens/BranchAdminScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab   = createBottomTabNavigator<TabParamList>();
const CTab  = createBottomTabNavigator<CustomerTabParamList>();

const TAB_ICONS: Record<string, keyof typeof MaterialIcons.glyphMap> = {
  Home:     'home',
  Billing:  'receipt',
  Orders:   'receipt-long',
  Reports:  'bar-chart',
  Products: 'restaurant-menu',
  Support:  'support-agent',
  Settings: 'settings',
};

const setupGate = ({ route, navigation, children }: { route: { name: string }; navigation: any; children: React.ReactElement }) => (
  <SetupGate route={route.name} navigation={navigation}>{children}</SetupGate>
);

// ── Admin Tab Navigator ───────────────────────────────────────────────────────
const TabNavigator = () => {
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const isSmall = width < 380;
  const { count: adminOrderBadge } = useBadgeCount(BADGE_KEYS.adminOrders);
  const { isOpen } = useSetup();

  return (
    <Tab.Navigator
      screenLayout={setupGate}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarIcon: ({ color, focused }) => (
          <MaterialIcons
            name={isOpen(route.name) ? TAB_ICONS[route.name] || 'circle' : 'lock'}
            size={focused ? 26 : 22}
            color={color}
          />
        ),
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textMuted,
        tabBarStyle: {
          backgroundColor: Colors.surface,
          borderTopColor: Colors.border,
          borderTopWidth: 1.5,
          height: (isSmall ? 60 : 70) + bottom,
          paddingBottom: (isSmall ? 8 : 12) + bottom,
          paddingTop: isSmall ? 4 : 6,
          shadowColor: '#8B3A1A',
          shadowOffset: { width: 0, height: -3 },
          shadowOpacity: 0.08,
          shadowRadius: 8,
          elevation: 10,
        },
        tabBarLabelStyle: {
          fontSize: isSmall ? 9 : 11,
          fontWeight: '700',
          marginTop: -2,
        },
        tabBarItemStyle: { paddingVertical: 2 },
      })}
    >
      <Tab.Screen name="Home"     component={HomeScreen}     options={{ tabBarLabel: 'Home' }} />
      <Tab.Screen name="Billing"  component={BillingScreen} options={{ tabBarLabel: 'Billing' }} />
      <Tab.Screen
        name="Orders"
        component={OrdersScreen}
        options={{
          tabBarLabel: 'Orders',
          tabBarBadge: formatBadge(adminOrderBadge),
          tabBarBadgeStyle: {
            backgroundColor: '#E53935',
            color: '#FFFFFF',
            fontSize: 10,
            fontWeight: '800',
            minWidth: 18,
            height: 18,
            lineHeight: 18,
          },
        }}
      />
      <Tab.Screen name="Reports"  component={ReportsScreen}  options={{ tabBarLabel: 'Reports' }} />
      <Tab.Screen name="Settings" component={SettingsScreen} options={{ tabBarLabel: 'Settings' }} />
    </Tab.Navigator>
  );
};

// ── Customer Tab Navigator ────────────────────────────────────────────────────
const CustomerTabNavigator = () => {
  const { itemCount } = useCart();
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const isSmall = width < 380;

  return (
    <CTab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textMuted,
        tabBarStyle: {
          backgroundColor: Colors.surface,
          borderTopColor: Colors.border,
          borderTopWidth: 1,
          height: (isSmall ? 58 : 68) + bottom,
          paddingBottom: (isSmall ? 6 : 10) + bottom,
          paddingTop: isSmall ? 4 : 6,
        },
        tabBarLabelStyle: {
          fontSize: isSmall ? 11 : 13,
          fontWeight: '700',
        },
      }}
    >
      <CTab.Screen
        name="Menu"
        component={CustomerMenuScreen}
        options={{
          tabBarLabel: 'Menu',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons name="restaurant-menu" size={focused ? 26 : 22} color={color} />
          ),
        }}
      />
      <CTab.Screen
        name="Cart"
        component={CustomerCartScreen}
        options={{
          tabBarLabel: 'Cart',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons name="shopping-cart" size={focused ? 26 : 22} color={color} />
          ),
          tabBarBadge: itemCount > 0 ? itemCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: Colors.primary,
            color: Colors.white,
            fontSize: 10,
            fontWeight: '800',
            minWidth: 18,
            height: 18,
            lineHeight: 18,
          },
        }}
      />
      <CTab.Screen
        name="OrderStatus"
        component={CustomerOrderStatusScreen}
        options={{
          tabBarLabel: 'My Order',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons name="receipt-long" size={focused ? 26 : 22} color={color} />
          ),
        }}
      />
    </CTab.Navigator>
  );
};

// ── Deep-link config — handles dinepos://razorpay/oauth callbacks ────────────
const LINKING = {
  prefixes: ['dinepos://'],
  config: {
    screens: {
      RazorpayOAuth: {
        path: 'razorpay/oauth',
        parse: {
          status: (s: string) => s,
          error:  (e: string) => decodeURIComponent(e),
        },
      },
    },
  },
};

// ── Root Navigator ────────────────────────────────────────────────────────────
const AppNavigator = () => {
  const { isLoggedIn, isAuthLoading } = useAuth();
  const { top } = useSafeAreaInsets();

  if (isAuthLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: Colors.background }}>
        <View style={{ width: 80, height: 80, borderRadius: 22, backgroundColor: Colors.primaryBg, alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
          <MaterialIcons name="restaurant" size={44} color={Colors.primary} />
        </View>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  const safeTop        = { paddingTop: top, backgroundColor: Colors.background };
  const noTopPad      = { paddingTop: 0,   backgroundColor: Colors.background };

  return (
    <RemoteConfigProvider>
    <FeatureFlagsProvider>
    <SyncProvider>
    <SetupProvider>
    <NavigationContainer ref={navigationRef} linking={LINKING}>
      <Stack.Navigator screenLayout={setupGate} screenOptions={{ headerShown: false, animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', contentStyle: { backgroundColor: Colors.background } }}>
        {!isLoggedIn ? (
          <>
            <Stack.Screen name="Splash"               component={SplashScreen}               options={{ contentStyle: safeTop }} />
            <Stack.Screen name="ForceUpdate"          component={ForceUpdateScreen}          options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="MaintenanceMode"      component={MaintenanceModeScreen}      options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="RoleSelect"           component={RoleSelectScreen}           options={{ contentStyle: { backgroundColor: Colors.primary } }} />
            <Stack.Screen name="StaffRole"            component={StaffRoleScreen}            options={{ contentStyle: { backgroundColor: Colors.primary } }} />
            <Stack.Screen name="AdminLogin"           component={AdminLoginScreen}           options={{ contentStyle: safeTop }} />
            <Stack.Screen name="BusinessSetup"        component={BusinessSetupScreen}        options={{ contentStyle: safeTop }} />
            <Stack.Screen name="SuperAdminLogin"      component={SuperAdminLoginScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="SuperAdminDashboard"  component={SuperAdminDashboardScreen}  options={{ contentStyle: safeTop }} />
            <Stack.Screen name="HotelStatus"          component={HotelStatusScreen}          options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CustomerTabs"         component={CustomerTabNavigator}       options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CustomerOrderConfirm" component={CustomerOrderConfirmScreen} options={{ contentStyle: safeTop }} />
            <Stack.Screen name="KitchenLogin"         component={KitchenLoginScreen}         options={{ contentStyle: safeTop }} />
            <Stack.Screen name="KitchenDisplay"       component={(p: any) => <ErrorBoundary><KitchenDisplayScreen {...p} /></ErrorBoundary>}       options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="WaiterLogin"          component={WaiterLoginScreen}          options={{ contentStyle: safeTop }} />
            <Stack.Screen name="WaiterDisplay"        component={(p: any) => <ErrorBoundary><WaiterDisplayScreen {...p} /></ErrorBoundary>}        options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="WaiterHome"           component={(p: any) => <ErrorBoundary><WaiterHomeScreen {...p} /></ErrorBoundary>}           options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="WaiterTakeOrder"      component={(p: any) => <ErrorBoundary><WaiterTakeOrderScreen {...p} /></ErrorBoundary>}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CashierLogin"         component={CashierLoginScreen}         options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CashierDashboard"     component={(p: any) => <ErrorBoundary><CashierDashboardScreen {...p} /></ErrorBoundary>}     options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="KitchenQueue"         component={(p: any) => <ErrorBoundary><KitchenQueueScreen {...p} /></ErrorBoundary>}         options={{ contentStyle: safeTop }} />
            <Stack.Screen name="OnlineOrders"         component={(p: any) => <ErrorBoundary><OnlineOrdersScreen {...p} /></ErrorBoundary>}         options={{ contentStyle: safeTop }} />
            <Stack.Screen name="ShiftScreen"          component={ShiftScreen}                options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CashDrawerScreen"     component={CashDrawerScreen}           options={{ contentStyle: safeTop }} />
            <Stack.Screen name="BillHistory"          component={BillHistoryScreen}          options={{ contentStyle: safeTop }} />
            <Stack.Screen name="PaymentScreen"        component={PaymentScreen}              options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="HotelRegister"        component={HotelRegisterScreen}        options={{ contentStyle: safeTop }} />
            <Stack.Screen name="HotelRegisterSuccess" component={HotelRegisterSuccessScreen} options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="Support"              component={SupportScreen}              options={{ contentStyle: safeTop }} />
          </>
        ) : (
          <>
            <Stack.Screen name="MainTabs"   component={TabNavigator}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="HotelStatus"          component={HotelStatusScreen}          options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Support"    component={SupportScreen}     options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Categories" component={CategoriesScreen}  options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Products"   component={ProductsScreen}    options={{ contentStyle: safeTop }} />
            {/* Admin also opens Bill History (Home → Today's Orders / Dine In / Takeaway). It was only in the staff stack. */}
            <Stack.Screen name="BillHistory" component={BillHistoryScreen} options={{ contentStyle: safeTop }} />
            {/* Counter payments need an open shift, so the admin can open one too (as on the web). */}
            <Stack.Screen name="ShiftScreen"      component={ShiftScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CashDrawerScreen" component={CashDrawerScreen} options={{ contentStyle: safeTop }} />
            {/* Kitchen orders for the admin (Home → Kitchen), as on the web */}
            <Stack.Screen name="KitchenDisplay" component={KitchenDisplayScreen} options={{ contentStyle: safeTop }} />
            <Stack.Screen name="TableLayout"  component={TableLayoutScreen}  options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Reservations" component={ReservationScreen}  options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Expenses"     component={ExpenseScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Customers"    component={CustomersScreen}    options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Ingredients"  component={IngredientsScreen}  options={{ contentStyle: safeTop }} />
            <Stack.Screen name="QRMenu"       component={QRMenuScreen}       options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Chat"         component={ChatScreen}         options={{ contentStyle: safeTop }} />
            <Stack.Screen name="WaiterManagement"    component={WaiterManagementScreen}    options={{ contentStyle: safeTop }} />
            <Stack.Screen name="CashierManagement"   component={CashierManagementScreen}   options={{ contentStyle: safeTop }} />
            <Stack.Screen name="TrustedDevices"      component={TrustedDevicesScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="ChangePassword"      component={ChangePasswordScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="SubscriptionExpired" component={SubscriptionExpiredScreen} options={{ contentStyle: { backgroundColor: Colors.primary }, gestureEnabled: false }} />
            <Stack.Screen name="OnlineOrders"        component={(p: any) => <ErrorBoundary><OnlineOrdersScreen {...p} /></ErrorBoundary>} options={{ contentStyle: safeTop }} />
            <Stack.Screen name="LoyaltyProgram"      component={LoyaltyProgramScreen}      options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Notifications"      component={NotificationsScreen}       options={{ contentStyle: safeTop }} />
            <Stack.Screen name="AggregatorConfig"   component={AggregatorConfigScreen}    options={{ contentStyle: safeTop }} />
            <Stack.Screen name="Vendors"            component={VendorScreen}              options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Vendors',         headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="PurchaseOrders"     component={PurchaseOrderScreen}       options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Purchase Orders',  headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="GoodsReceive"       component={GoodsReceiveScreen}        options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Receive Goods',     headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="VendorLedger"             component={VendorLedgerScreen}             options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Vendor Ledger',          headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="InventoryIntelligence"    component={InventoryIntelligenceScreen}    options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Inventory Intelligence',   headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="PaymentSettings"          component={PaymentSettingsScreen}          options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Payment Settings',          headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="PaymentScreen"            component={PaymentScreen}                  options={{ contentStyle: safeTop, gestureEnabled: false }} />
            <Stack.Screen name="AIHome"            component={AIHomeScreen}            options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Insights',        headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="MorningBrief"      component={MorningBriefScreen}      options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIReports"         component={AIReportsScreen}         options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIChat"            component={AIChatScreen}            options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIForecast"        component={ForecastScreen}          options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIAlerts"          component={AlertsScreen}            options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIRecommendations" component={RecommendationsScreen}   options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="StaffKitchen"      component={StaffKitchenScreen}      options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="PurchaseAssistant" component={PurchaseAssistantScreen} options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AIMenuImport"      component={AIMenuImportScreen}      options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="BulkImageAssign"  component={BulkImageAssignScreen}  options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="RazorpayOAuth"    component={RazorpayOAuthScreen}    options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="WhatsAppReceipts" component={WhatsAppReceiptsScreen} options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="TallyConfig"      component={TallyConfigScreen}      options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="ModifierGroups"   component={ModifierGroupsScreen}   options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="WasteLog"         component={WasteLogScreen}         options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="Campaigns"        component={CampaignsScreen}        options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="AuditLogs"        component={AuditLogsScreen}        options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="BranchAdmin"      component={BranchAdminScreen}      options={{ contentStyle: safeTop, headerShown: false }} />
            <Stack.Screen name="Coupons"        component={CouponScreen}       options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Coupons',       headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="GiftVouchers"      component={GiftVoucherScreen}      options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Gift Vouchers',      headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen name="PurchaseInvoices"  component={PurchaseInvoiceScreen}  options={{ contentStyle: noTopPad, headerShown: true, headerTitle: 'Purchase Invoices', headerStyle: { backgroundColor: Colors.surface }, headerTintColor: Colors.text }} />
            <Stack.Screen
              name="AddProduct"
              component={AddProductScreen}
              options={{
                headerShown: true,
                headerTitle: 'Menu item',
                headerStyle: { backgroundColor: Colors.surface },
                headerTintColor: Colors.text,
                animation: 'slide_from_bottom',
                contentStyle: { paddingTop: 0, backgroundColor: Colors.background },
              }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
    </SetupProvider>
    </SyncProvider>
    </FeatureFlagsProvider>
    </RemoteConfigProvider>
  );
};

export default AppNavigator;
