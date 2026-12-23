import React, { useState, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { showAlert } from '../utils/alert';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  useWindowDimensions,
  Image,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RootStackParamList, Product, Category } from '../types';
import { MaterialIcons } from '@expo/vector-icons';
import { getProducts, getCategories, deleteProduct, updateProduct, uploadImage, uploadPlaceholderImage } from '../services/api';
import { applyCloudinaryTransform } from '../utils/cloudinary';
import { Colors, Spacing, FontSize, BorderRadius } from '../utils/constants';
import { useSettings } from '../context/SettingsContext';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const NO_IMAGE_KEY = '__no_image__';
const getImageUri = (image?: string): string | null =>
  applyCloudinaryTransform(image, 100, 100);

const ProductsScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const { bottom } = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const numColumns = screenWidth > 600 ? 3 : 2;
  const { settings } = useSettings();
  const sym = settings.currencySymbol || '₹';

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Stock modal
  const [stockModalVisible, setStockModalVisible] = useState(false);
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const [stockInput, setStockInput] = useState('');

  // Inline image upload per product
  const [uploadingProductId, setUploadingProductId] = useState<string | null>(null);

  const handlePickProductImage = async (product: Product) => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      showAlert('Permission needed', 'Please allow access to your photo library.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (result.canceled || !result.assets[0]) return;
    setUploadingProductId(product._id);
    try {
      const url = await uploadImage(result.assets[0].uri);
      await updateProduct(product._id, { image: url, imageSource: 'gallery', imageStatus: 'real' });
      setProducts(prev => prev.map(p => p._id === product._id ? { ...p, image: url, imageSource: 'gallery', imageStatus: 'real' } : p));
    } catch (e: any) {
      showAlert('Upload Failed', e.message || 'Could not upload image.');
    } finally {
      setUploadingProductId(null);
    }
  };

  // Auto-fill images (Pexels)
  const [pexelsModalVisible, setPexelsModalVisible] = useState(false);
  const [pexelsKey, setPexelsKey] = useState('');
  const [autoFilling, setAutoFilling] = useState(false);
  const [autoFillProgress, setAutoFillProgress] = useState('');
  const [autoFillDone, setAutoFillDone] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      const [productsData, categoriesData] = await Promise.all([
        getProducts(),
        getCategories(),
      ]);
      setProducts(productsData);
      setCategories(categoriesData);
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const handleDeleteProduct = (product: Product) => {
    showAlert(
      'Delete item',
      `Are you sure you want to delete "${product.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteProduct(product._id);
              setProducts((prev) => prev.filter((p) => p._id !== product._id));
            } catch (error: any) {
              showAlert('Error', error.message || 'Failed to delete item');
            }
          },
        },
      ]
    );
  };

  const handleToggleStock = async (product: Product) => {
    try {
      await updateProduct(product._id, {
        isAvailable: !product.isAvailable,
      });
      setProducts((prev) =>
        prev.map((p) =>
          p._id === product._id ? { ...p, isAvailable: !p.isAvailable } : p
        )
      );
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to update stock status');
    }
  };

  const openStockModal = (product: Product) => {
    setStockProduct(product);
    setStockInput(product.stock >= 0 ? product.stock.toString() : '');
    setStockModalVisible(true);
  };

  const handleSaveStock = async () => {
    if (!stockProduct) return;
    const stockValue = stockInput.trim() === '' ? -1 : parseInt(stockInput, 10);
    if (stockInput.trim() !== '' && (isNaN(stockValue) || stockValue < 0)) {
      showAlert('Error', 'Enter a valid stock number (or leave empty for unlimited)');
      return;
    }
    try {
      const isAvailable = stockValue === -1 || stockValue > 0;
      await updateProduct(stockProduct._id, { stock: stockValue, isAvailable });
      setProducts((prev) =>
        prev.map((p) =>
          p._id === stockProduct._id ? { ...p, stock: stockValue, isAvailable } : p
        )
      );
      setStockModalVisible(false);
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to update stock');
    }
  };

  const handleEditProduct = (product: Product) => {
    navigation.navigate('AddProduct', { product });
  };

  const handleAddProduct = () => {
    navigation.navigate('AddProduct', {});
  };

  const openAutoFill = async () => {
    const saved = await AsyncStorage.getItem('@pexels_api_key').catch(() => null);
    if (saved) setPexelsKey(saved);
    setAutoFillDone(false);
    setAutoFillProgress('');
    setPexelsModalVisible(true);
  };

  const runAutoFill = async () => {
    const key = pexelsKey.trim();
    if (!key) { showAlert('Pexels Key Required', 'Enter your free Pexels API key.'); return; }
    await AsyncStorage.setItem('@pexels_api_key', key).catch(() => {});

    const missing = products.filter(p => !p.image);
    if (missing.length === 0) {
      setAutoFillProgress('All items already have pictures');
      setAutoFillDone(true);
      return;
    }

    setAutoFilling(true);
    setAutoFillProgress(`Starting... (0 / ${missing.length})`);

    let done = 0;

    for (const product of missing) {
      setAutoFillProgress(`Searching "${product.name}"…  (${done} / ${missing.length})`);
      try {
        // Try product name, then name + food, then generic
        let imageUrl: string | null = null;
        for (const q of [product.name, `${product.name} food`]) {
          const res = await fetch(
            `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=3&orientation=square`,
            { headers: { Authorization: key } }
          );
          const data = await res.json();
          if (data.photos?.length > 0) {
            imageUrl = data.photos[0].src.large;
            break;
          }
        }
        if (imageUrl) {
          const cloudUrl = await uploadPlaceholderImage(imageUrl);
          await updateProduct(product._id, { image: cloudUrl, imageSource: 'pexels', imageStatus: 'placeholder' });
          setProducts(prev => prev.map(p => p._id === product._id ? { ...p, image: cloudUrl, imageSource: 'pexels', imageStatus: 'placeholder' } : p));
        }
        done++;
        setAutoFillProgress(`Done "${product.name}"  (${done} / ${missing.length})`);
      } catch {
        done++;
      }
      await new Promise(r => setTimeout(r, 400));
    }

    setAutoFillProgress(`Finished. ${done} items updated.`);
    setAutoFilling(false);
    setAutoFillDone(true);
  };

  const getCategoryName = (category: Category | string): string => {
    if (typeof category === 'string') {
      const found = categories.find((c) => c._id === category);
      return found ? found.name : 'Unknown';
    }
    return category.name;
  };

  const getCategoryId = (category: Category | string): string => {
    if (typeof category === 'string') return category;
    return category._id;
  };

  const noImageCount = products.filter(p => !p.image).length;

  const filteredProducts = products.filter((product) => {
    if (selectedCategory === NO_IMAGE_KEY) {
      if (product.image) return false;
    } else if (selectedCategory) {
      if (getCategoryId(product.category) !== selectedCategory) return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!product.name.toLowerCase().includes(q) && !product.shortCode?.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const getStockLabel = (product: Product): string => {
    if (product.stock === undefined || product.stock === -1) return 'Unlimited';
    if (product.stock === 0) return 'Out of Stock';
    return `${product.stock} left`;
  };

  const getStockColor = (product: Product): string => {
    if (product.stock === undefined || product.stock === -1) return Colors.success;
    if (product.stock === 0) return Colors.danger;
    if (product.stock <= 5) return Colors.warning;
    return Colors.success;
  };

  const isMaterialIcon = (name?: string) => !!name && /^[a-z0-9-_]+$/.test(name);

  const renderCategoryChip = ({ item }: { item: Category | { _id: null | string; name: string } }) => {
    const isSelected = item._id === selectedCategory;
    const isNoImage = item._id === NO_IMAGE_KEY;
    const iconName = 'icon' in item ? item.icon : undefined;
    const iconColor = isSelected ? '#fff' : isNoImage ? Colors.warning : Colors.textSecondary;
    return (
      <TouchableOpacity
        style={[
          styles.categoryChip,
          isNoImage && !isSelected && styles.categoryChipNoImage,
          isSelected && (isNoImage ? styles.categoryChipNoImageSelected : styles.categoryChipSelected),
        ]}
        onPress={() => setSelectedCategory(item._id === selectedCategory ? null : item._id as string | null)}
        activeOpacity={0.7}
      >
        {isNoImage
          ? <MaterialIcons name="no-photography" size={15} color={iconColor} />
          : isMaterialIcon(iconName)
            ? <MaterialIcons name={iconName as any} size={15} color={iconColor} />
            : iconName
              ? <Text style={{ fontSize: 13, lineHeight: 17 }}>{iconName}</Text>
              : null
        }
        <Text style={[styles.categoryChipText, isSelected && styles.categoryChipTextSelected, isNoImage && !isSelected && { color: Colors.warning }]}>
          {item.name}
        </Text>
      </TouchableOpacity>
    );
  };

  const cardWidth = `${Math.floor(100 / numColumns) - 2}%` as any;

  const renderProductCard = ({ item }: { item: Product }) => {
    const imageUri = getImageUri(item.image);
    return (
    <TouchableOpacity
      style={[styles.productCard, { width: cardWidth }]}
      onPress={() => handleEditProduct(item)}
      onLongPress={() => handleDeleteProduct(item)}
      activeOpacity={0.7}
    >
      {/* Image thumbnail */}
      {imageUri
        ? (
          <View style={{ position: 'relative' }}>
            <Image source={{ uri: imageUri }} style={styles.productThumb} resizeMode="cover" />
            {item.imageStatus === 'placeholder' && (
              <View style={styles.placeholderBadge}>
                <Text style={styles.placeholderBadgeText}>PLACEHOLDER</Text>
              </View>
            )}
          </View>
        )
        : (
          <TouchableOpacity
            style={styles.noImageThumb}
            onPress={() => handlePickProductImage(item)}
            activeOpacity={0.7}
          >
            {uploadingProductId === item._id
              ? <ActivityIndicator size="small" color={Colors.warning} />
              : <>
                  <MaterialIcons name="add-a-photo" size={22} color={Colors.warning} />
                  <Text style={styles.noImageText}>Add Photo</Text>
                </>
            }
          </TouchableOpacity>
        )
      }

      <View style={styles.productCardHeader}>
        <View
          style={[
            styles.vegBadge,
            { borderColor: item.isVeg ? Colors.veg : Colors.nonVeg },
          ]}
        >
          <View
            style={[
              styles.vegDot,
              { backgroundColor: item.isVeg ? Colors.veg : Colors.nonVeg },
            ]}
          />
        </View>
        <TouchableOpacity
          onPress={() => handleDeleteProduct(item)}
          style={styles.deleteButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <MaterialIcons name="delete-outline" size={18} color={Colors.danger} />
        </TouchableOpacity>
      </View>

      <Text style={styles.productName} numberOfLines={2}>
        {item.name}
      </Text>

      {/* Code and category share one line so every card keeps the same layout */}
      <Text style={styles.categoryLabel} numberOfLines={1}>
        {item.shortCode ? <Text style={styles.shortCode}>{item.shortCode} · </Text> : null}
        {getCategoryName(item.category)}
      </Text>

      {/* Pushes price and stock controls to the bottom of the card */}
      <View style={{ flexGrow: 1 }} />

      <View style={styles.productCardFooter}>
        <Text style={styles.productPrice}>{sym}{item.price.toFixed(2)}</Text>
        {item.taxPercent > 0 && (
          <Text style={styles.taxBadge}>{item.taxPercent}% tax</Text>
        )}
      </View>

      {/* Stock Info & Edit */}
      <TouchableOpacity
        style={[styles.stockRow, { borderColor: getStockColor(item) + '40' }]}
        onPress={() => openStockModal(item)}
        activeOpacity={0.7}
      >
        <View style={styles.stockInfo}>
          <MaterialIcons name="inventory" size={14} color={getStockColor(item)} />
          <Text style={[styles.stockLabel, { color: getStockColor(item) }]}>
            {getStockLabel(item)}
          </Text>
        </View>
        <MaterialIcons name="edit" size={14} color={Colors.textSecondary} />
      </TouchableOpacity>

      {/* Stock Toggle */}
      <TouchableOpacity
        style={[
          styles.stockToggle,
          { backgroundColor: item.isAvailable ? Colors.success : Colors.danger },
        ]}
        onPress={() => handleToggleStock(item)}
        activeOpacity={0.7}
      >
        <MaterialIcons
          name={item.isAvailable ? 'check-circle' : 'cancel'}
          size={14}
          color={Colors.white}
        />
        <Text style={styles.stockToggleText}>
          {item.isAvailable ? 'In Stock' : 'Out of Stock'}
        </Text>
      </TouchableOpacity>

      {!item.isAvailable && (
        <View style={styles.unavailableOverlay}>
          <Text style={styles.unavailableText}>Out of Stock</Text>
          <TouchableOpacity
            style={styles.markAvailableBtn}
            onPress={() => handleToggleStock(item)}
          >
            <Text style={styles.markAvailableText}>Mark Available</Text>
          </TouchableOpacity>
        </View>
      )}
    </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.loadingText}>Loading menu...</Text>
      </View>
    );
  }

  const allChipData: Array<Category | { _id: null | string; name: string }> = [
    { _id: null, name: 'All' } as any,
    { _id: NO_IMAGE_KEY, name: `No photo${noImageCount > 0 ? ` (${noImageCount})` : ''}` } as any,
    ...categories,
  ];

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.surface} />
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4, marginRight: 8 }}>
            <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Menu Items</Text>
            <Text style={styles.headerSub}>{products.length} item{products.length !== 1 ? 's' : ''}</Text>
          </View>
        </View>
        <View style={styles.headerActionsRow}>
          <TouchableOpacity
            style={styles.aiImportBtn}
            onPress={() => navigation.navigate('AIMenuImport')}
            activeOpacity={0.8}
          >
            <MaterialIcons name="auto-awesome" size={16} color='#7C3AED' />
            <Text style={styles.aiImportBtnText}>Import menu</Text>
          </TouchableOpacity>
          {/* Auto Image (stock-photo auto-fill) removed: it matched by name and put wrong,
              unrelated pictures on dishes. Photos are added per product or via bulk assign. */}
          <TouchableOpacity
            style={styles.catManageBtn}
            onPress={() => navigation.navigate('Categories')}
            activeOpacity={0.8}
          >
            <MaterialIcons name="category" size={16} color={Colors.primary} />
            <Text style={styles.catManageBtnText}>Categories ({categories.length})</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Bulk image assignment banner */}
      {noImageCount > 0 && (
        <TouchableOpacity
          style={styles.bulkImageBanner}
          onPress={() => navigation.navigate('BulkImageAssign')}
          activeOpacity={0.8}
        >
          <MaterialIcons name="add-photo-alternate" size={16} color={Colors.warning} />
          <Text style={styles.bulkImageBannerText}>
            {noImageCount} item{noImageCount !== 1 ? 's' : ''} without a photo. Add photos in bulk
          </Text>
          <MaterialIcons name="chevron-right" size={18} color={Colors.warning} />
        </TouchableOpacity>
      )}

      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <MaterialIcons name="search" size={20} color={Colors.textMuted} style={{ marginRight: Spacing.sm }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search menu..."
          placeholderTextColor={Colors.textMuted}
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity style={styles.clearSearch} onPress={() => setSearchQuery('')}>
            <MaterialIcons name="close" size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {/* Category Chips */}
      <FlatList
        data={allChipData}
        renderItem={renderCategoryChip}
        keyExtractor={(item) => item._id ?? 'all'}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categoryList}
        style={styles.categoryListContainer}
      />

      {/* Products Grid */}
      {filteredProducts.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.emptyText}>No items found</Text>
          <Text style={styles.emptySubText}>
            {searchQuery
              ? 'Try a different search term'
              : 'Tap + to add your first item'}
          </Text>
        </View>
      ) : (
        <FlatList
          key={numColumns}
          data={filteredProducts}
          renderItem={renderProductCard}
          keyExtractor={(item) => item._id}
          numColumns={numColumns}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.productList}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.primary}
              colors={[Colors.primary]}
            />
          }
        />
      )}

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { bottom: Spacing.xxl + bottom }]}
        onPress={handleAddProduct}
        activeOpacity={0.8}
      >
        <MaterialIcons name="add" size={22} color={Colors.white} />
        <Text style={styles.fabText}>Add item</Text>
      </TouchableOpacity>

      {/* Auto-fill Images (Pexels) Modal */}
      <Modal
        visible={pexelsModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => { if (!autoFilling) setPexelsModalVisible(false); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Auto-fill item pictures</Text>
            <Text style={[styles.modalHint, { marginBottom: Spacing.md }]}>
              Uses Pexels (free) to find food photos for all products without an image.{'\n'}
              Get your free key at{' '}
              <Text style={{ color: Colors.primary }}>pexels.com/api</Text>
            </Text>

            <TextInput
              style={styles.modalInput}
              value={pexelsKey}
              onChangeText={setPexelsKey}
              placeholder="Paste your Pexels API key here"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!autoFilling}
            />

            {!!autoFillProgress && (
              <View style={styles.progressBox}>
                {autoFilling && <ActivityIndicator size="small" color={Colors.success} style={{ marginRight: 8 }} />}
                <Text style={styles.progressText} numberOfLines={2}>{autoFillProgress}</Text>
              </View>
            )}

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setPexelsModalVisible(false)}
                disabled={autoFilling}
              >
                <Text style={styles.modalCancelText}>{autoFillDone ? 'Close' : 'Cancel'}</Text>
              </TouchableOpacity>
              {!autoFillDone && (
                <TouchableOpacity
                  style={[styles.autoFillRunBtn, autoFilling && { opacity: 0.6 }]}
                  onPress={runAutoFill}
                  disabled={autoFilling}
                >
                  {autoFilling
                    ? <ActivityIndicator size="small" color={Colors.white} />
                    : <Text style={styles.autoFillRunBtnText}>Start Auto-fill</Text>
                  }
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Stock Edit Modal */}
      <Modal
        visible={stockModalVisible}
        animationType="fade"
        transparent
        onRequestClose={() => setStockModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Update Stock</Text>
            {stockProduct && (
              <Text style={styles.modalProductName}>{stockProduct.name}</Text>
            )}
            <Text style={styles.modalHint}>
              Enter stock quantity (leave empty for unlimited)
            </Text>
            <TextInput
              style={styles.modalInput}
              value={stockInput}
              onChangeText={setStockInput}
              placeholder="e.g. 50 (empty = unlimited)"
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
              autoFocus
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setStockModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSaveBtn}
                onPress={handleSaveStock}
              >
                <Text style={styles.modalSaveText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  // Header
  header: {
    flexDirection: 'column',
    paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, paddingBottom: Spacing.sm,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTopRow: {
    flexDirection: 'row', alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  headerActionsRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
  },
  headerTitle: { color: Colors.text, fontSize: FontSize.xxl, fontWeight: '800', letterSpacing: -0.5 },
  headerSub: { color: Colors.textMuted, fontSize: FontSize.sm, marginTop: 2 },
  catManageBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    backgroundColor: Colors.primary + '18', borderWidth: 1, borderColor: Colors.primary + '50',
    borderRadius: BorderRadius.round, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md,
  },
  catManageBtnText: { color: Colors.primary, fontSize: FontSize.sm, fontWeight: '700' },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.background,
  },
  loadingText: {
    color: Colors.textSecondary,
    fontSize: FontSize.md,
    marginTop: Spacing.md,
  },
  emptyText: {
    color: Colors.text,
    fontSize: FontSize.xl,
    fontWeight: '600',
  },
  emptySubText: {
    color: Colors.textSecondary,
    fontSize: FontSize.md,
    marginTop: Spacing.sm,
  },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center',
    marginHorizontal: Spacing.lg, marginTop: Spacing.sm, marginBottom: Spacing.sm,
    backgroundColor: Colors.surface, borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.md, borderWidth: 1, borderColor: Colors.border,
  },
  searchInput: {
    flex: 1,
    paddingVertical: Spacing.md,
    fontSize: FontSize.md,
    color: Colors.text,
  },
  clearSearch: {
    padding: Spacing.xs,
  },
  clearSearchText: {
    color: Colors.textSecondary,
    fontSize: FontSize.lg,
  },
  categoryListContainer: {
    flexGrow: 0,
    minHeight: 58,
  },
  categoryList: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
    alignItems: 'center',
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 6,
    borderRadius: BorderRadius.round,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  categoryChipSelected: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 4,
  },
  categoryChipText: {
    color: Colors.textSecondary,
    fontSize: FontSize.sm,
    fontWeight: '600',
  },
  categoryChipTextSelected: {
    color: Colors.white,
    fontWeight: '700',
  },
  productList: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: 100,
  },
  row: {
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  productCard: {
    flexDirection: 'column',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    position: 'relative',
    overflow: 'hidden',
    elevation: 2,
    shadowColor: '#4A3325',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  productCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  vegBadge: {
    width: 18,
    height: 18,
    borderWidth: 2,
    borderRadius: 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  vegDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  deleteButton: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteButtonText: {
    color: Colors.textSecondary,
    fontSize: FontSize.sm,
  },
  productName: {
    color: Colors.text,
    fontSize: FontSize.lg,
    fontWeight: '600',
    lineHeight: 21,
    height: 42,               // always two lines, so short names don't shift the card
    marginBottom: Spacing.xs,
  },
  shortCode: {
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  categoryLabel: {
    color: Colors.primary,
    fontSize: FontSize.xs,
    fontWeight: '500',
    marginBottom: Spacing.sm,
  },
  productCardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  productPrice: {
    color: Colors.text,
    fontSize: FontSize.xl,
    fontWeight: '700',
  },
  taxBadge: {
    color: Colors.textSecondary,
    fontSize: FontSize.xs,
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
    overflow: 'hidden',
  },

  // Stock row
  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.sm,
    paddingVertical: 6,
    paddingHorizontal: Spacing.sm,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    backgroundColor: Colors.surface,
  },
  stockInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stockLabel: {
    fontSize: FontSize.xs,
    fontWeight: '700',
  },

  stockToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: BorderRadius.sm,
    marginTop: Spacing.sm,
    gap: 4,
  },
  stockToggleText: {
    color: Colors.white,
    fontSize: FontSize.xs,
    fontWeight: '700',
  },
  markAvailableBtn: {
    marginTop: Spacing.sm,
    backgroundColor: Colors.success,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.sm,
  },
  markAvailableText: {
    color: Colors.white,
    fontSize: FontSize.sm,
    fontWeight: '700',
  },
  unavailableOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: BorderRadius.lg,
  },
  unavailableText: {
    color: Colors.danger,
    fontSize: FontSize.md,
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    bottom: Spacing.xxl,
    right: Spacing.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.round,
    backgroundColor: Colors.primary,
    elevation: 8,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
  },
  fabText: {
    color: Colors.white,
    fontSize: FontSize.md,
    fontWeight: '700',
  },

  // Stock Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.xxl,
  },
  modalContainer: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    width: '100%',
    maxWidth: 400,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  modalTitle: {
    fontSize: FontSize.xl,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: Spacing.xs,
  },
  modalProductName: {
    fontSize: FontSize.md,
    color: Colors.primary,
    fontWeight: '600',
    marginBottom: Spacing.md,
  },
  modalHint: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    marginBottom: Spacing.md,
  },
  modalInput: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.lg,
    fontSize: FontSize.xl,
    color: Colors.text,
    borderWidth: 1,
    borderColor: Colors.border,
    textAlign: 'center',
    marginBottom: Spacing.lg,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  modalCancelText: {
    color: Colors.textSecondary,
    fontSize: FontSize.md,
    fontWeight: '600',
  },
  modalSaveBtn: {
    flex: 1,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primary,
    alignItems: 'center',
  },
  modalSaveText: {
    color: Colors.white,
    fontSize: FontSize.md,
    fontWeight: '700',
  },

  // Product image thumbnail
  productThumb: {
    width: '100%',
    height: 80,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.sm,
  },
  placeholderBadge: {
    position: 'absolute',
    bottom: Spacing.sm,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(230,81,0,0.82)',
    paddingVertical: 2,
    alignItems: 'center',
  },
  placeholderBadgeText: {
    fontSize: 8,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: 0.5,
  },
  noImageThumb: {
    width: '100%',
    height: 80,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.sm,
    backgroundColor: Colors.warning + '18',
    borderWidth: 1,
    borderColor: Colors.warning + '40',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  noImageText: {
    fontSize: FontSize.xs,
    color: Colors.warning,
    fontWeight: '600',
  },

  // AI Import button
  aiImportBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    backgroundColor: '#7C3AED18', borderWidth: 1, borderColor: '#7C3AED50',
    borderRadius: BorderRadius.round, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md,
  },
  aiImportBtnText: { color: '#7C3AED', fontSize: FontSize.sm, fontWeight: '700' },

  // Auto-fill button
  autoFillBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    backgroundColor: Colors.success + '18', borderWidth: 1, borderColor: Colors.success + '50',
    borderRadius: BorderRadius.round, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md,
  },
  autoFillBtnText: { color: Colors.success, fontSize: FontSize.sm, fontWeight: '700' },
  bulkImageBanner: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    backgroundColor: Colors.warning + '12',
    borderBottomWidth: 1, borderBottomColor: Colors.warning + '40',
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
  },
  bulkImageBannerText: { flex: 1, color: Colors.warning, fontSize: FontSize.sm, fontWeight: '600' },
  autoFillRunBtn: {
    flex: 1, paddingVertical: Spacing.md, borderRadius: BorderRadius.md,
    backgroundColor: Colors.success, alignItems: 'center', justifyContent: 'center',
  },
  autoFillRunBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
  progressBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.success + '15', borderRadius: BorderRadius.md,
    padding: Spacing.md, marginBottom: Spacing.lg,
  },
  progressText: { flex: 1, fontSize: FontSize.sm, color: Colors.text, fontWeight: '500' },

  // No Image chip
  categoryChipNoImage: {
    borderColor: Colors.warning + '80',
    backgroundColor: Colors.warning + '12',
  },
  categoryChipNoImageSelected: {
    backgroundColor: Colors.warning,
    borderColor: Colors.warning,
  },
});

export default ProductsScreen;
