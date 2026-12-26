import React, { useState, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  TextInput, ActivityIndicator, StatusBar, ScrollView, Alert,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { MaterialIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import CategoryIcon from '../components/CategoryIcon';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Category } from '../types';
import { getCategories, createCategory, updateCategory, deleteCategory, uploadImage } from '../services/api';
import { showAlert } from '../utils/alert';
import { Colors, Spacing, FontSize, BorderRadius } from '../utils/constants';

const PRESET_COLORS = [
  '#FF6B35', '#F59E0B', '#10B981', '#3B82F6', '#8B5CF6',
  '#EC4899', '#EF4444', '#06B6D4', '#84CC16', '#F97316',
  '#6366F1', '#14B8A6',
];

// Material icon names (same set the web dashboard uses) — no emoji.
const PRESET_ICONS = [
  'restaurant', 'restaurant-menu', 'ramen-dining', 'local-pizza', 'lunch-dining', 'rice-bowl',
  'set-meal', 'soup-kitchen', 'dinner-dining', 'brunch-dining', 'kebab-dining', 'tapas',
  'breakfast-dining', 'egg', 'bakery-dining', 'cake', 'icecream', 'emoji-food-beverage',
  'local-cafe', 'coffee', 'local-drink', 'liquor', 'wine-bar', 'fastfood',
];
const isMaterialIcon = (name?: string) => !!name && /^[a-z0-9-_]+$/.test(name);

const CategoriesScreen: React.FC = () => {
  const { bottom } = useSafeAreaInsets();
  const navigation = useNavigation();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [saving, setSaving] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [selectedColor, setSelectedColor] = useState(PRESET_COLORS[0]);
  const [selectedIcon, setSelectedIcon] = useState(PRESET_ICONS[0]);
  const [photo, setPhoto] = useState('');
  const [uploading, setUploading] = useState(false);
  // Goes up each time the form opens or closes, so a slow upload never lands on another category.
  const formId = useRef(0);

  const fetchCategories = useCallback(async () => {
    try {
      const data = await getCategories();
      setCategories(data);
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to load categories');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { fetchCategories(); }, [fetchCategories]));

  const openForm = () => { formId.current += 1; setUploading(false); setShowModal(true); };
  const closeForm = () => { formId.current += 1; setUploading(false); setShowModal(false); };

  const choosePhoto = async (from: 'camera' | 'gallery') => {
    const form = formId.current;
    try {
      const { status } = from === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        showAlert('Permission needed', from === 'camera'
          ? 'Please allow camera access to take a photo.'
          : 'Please allow access to your photos to pick one.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8,
      };
      const result = from === 'camera'
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets[0] || form !== formId.current) return;
      setUploading(true);
      const url = await uploadImage(result.assets[0].uri);
      if (form === formId.current) setPhoto(url);
    } catch (error: any) {
      if (form === formId.current) showAlert('Upload failed', error.message || 'Could not upload the photo. Check your connection.');
    } finally {
      if (form === formId.current) setUploading(false);
    }
  };

  const askPhotoSource = () => {
    Alert.alert('Category photo', 'Choose picture source', [
      { text: 'Camera', onPress: () => choosePhoto('camera') },
      { text: 'Gallery', onPress: () => choosePhoto('gallery') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const openAdd = () => {
    setEditing(null);
    setName('');
    setSelectedColor(PRESET_COLORS[0]);
    setSelectedIcon(PRESET_ICONS[0]);
    setPhoto('');
    openForm();
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setSelectedColor(cat.color || PRESET_COLORS[0]);
    // Old categories may hold an emoji — switch them to a proper icon on edit.
    setSelectedIcon(isMaterialIcon(cat.icon) ? cat.icon! : PRESET_ICONS[0]);
    setPhoto(cat.image || '');
    openForm();
  };

  const handleSave = async () => {
    if (!name.trim()) {
      showAlert('Required', 'Category name is required');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const updated = await updateCategory(editing._id, {
          name: name.trim(), color: selectedColor, icon: selectedIcon, image: photo,
        });
        setCategories(prev => prev.map(c => c._id === editing._id ? updated : c));
      } else {
        const created = await createCategory({
          name: name.trim(), color: selectedColor, icon: selectedIcon, image: photo,
        });
        setCategories(prev => [...prev, created]);
      }
      closeForm();
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to save category');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (cat: Category) => {
    showAlert(
      'Delete Category',
      `Delete "${cat.name}"? Items in this category will have no category.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive', onPress: async () => {
            try {
              await deleteCategory(cat._id);
              setCategories(prev => prev.filter(c => c._id !== cat._id));
            } catch (error: any) {
              showAlert('Error', error.message || 'Failed to delete');
            }
          },
        },
      ]
    );
  };

  const renderCategory = ({ item, index }: { item: Category; index: number }) => (
    <View style={styles.categoryRow}>
      <View style={styles.categoryLeft}>
        <View style={[styles.colorDot, { backgroundColor: item.color || PRESET_COLORS[index % PRESET_COLORS.length] }]}>
          <CategoryIcon icon={item.icon} image={item.image} size={18} photoSize={48} color="#fff" />
        </View>
        <View style={styles.categoryInfo}>
          <Text style={styles.categoryName}>{item.name}</Text>
          <Text style={styles.categorySortOrder}>Sort: {item.sortOrder ?? index + 1}</Text>
        </View>
      </View>
      <View style={styles.categoryActions}>
        <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(item)}>
          <MaterialIcons name="edit" size={18} color={Colors.info} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.deleteBtn} onPress={() => handleDelete(item)}>
          <MaterialIcons name="delete-outline" size={18} color={Colors.danger} />
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityLabel="Back">
          <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Categories</Text>
        <TouchableOpacity style={styles.addHeaderBtn} onPress={openAdd}>
          <MaterialIcons name="add" size={24} color={Colors.white} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : categories.length === 0 ? (
        <View style={styles.centered}>
          <MaterialIcons name="category" size={64} color={Colors.textMuted} />
          <Text style={styles.emptyTitle}>No Categories Yet</Text>
          <Text style={styles.emptySubtext}>Create categories to organize your menu</Text>
          <TouchableOpacity style={styles.emptyAddBtn} onPress={openAdd}>
            <MaterialIcons name="add" size={20} color={Colors.white} />
            <Text style={styles.emptyAddBtnText}>Add First Category</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={categories}
          renderItem={renderCategory}
          keyExtractor={item => item._id}
          contentContainerStyle={[styles.list, { paddingBottom: bottom + 100 }]}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      )}

      {/* FAB */}
      {categories.length > 0 && (
        <TouchableOpacity style={[styles.fab, { bottom: Spacing.xxl + bottom }]} onPress={openAdd} activeOpacity={0.85}>
          <MaterialIcons name="add" size={28} color={Colors.white} />
        </TouchableOpacity>
      )}

      {/* Add/Edit Modal */}
      <Modal visible={showModal} transparent animationType="slide" onRequestClose={closeForm}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { paddingBottom: Spacing.xl + bottom }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editing ? 'Edit Category' : 'New Category'}</Text>
              <TouchableOpacity onPress={closeForm}>
                <MaterialIcons name="close" size={24} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Preview */}
              <View style={styles.previewRow}>
                <View style={[styles.previewBadge, { backgroundColor: selectedColor + '30', borderColor: selectedColor }]}>
                  <CategoryIcon icon={selectedIcon} image={photo} size={22} photoSize={32} color={selectedColor} />
                  <Text style={[styles.previewName, { color: selectedColor }]}>
                    {name.trim() || 'Category Name'}
                  </Text>
                </View>
              </View>

              {/* Name */}
              <Text style={styles.fieldLabel}>Category Name *</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Starters, Main Course..."
                placeholderTextColor={Colors.textMuted}
                autoFocus
                maxLength={40}
              />

              {/* Photo (optional) */}
              <Text style={styles.fieldLabel}>Photo (optional)</Text>
              <View style={styles.photoRow}>
                <TouchableOpacity style={styles.photoBox} onPress={askPhotoSource} disabled={uploading} accessibilityLabel="Category photo">
                  {uploading
                    ? <ActivityIndicator size="small" color={Colors.primary} />
                    : <CategoryIcon image={photo} fallback="add-a-photo" size={24} photoSize={70} color={Colors.textSecondary} />}
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <TouchableOpacity style={styles.photoBtn} onPress={askPhotoSource} disabled={uploading}>
                    <Text style={styles.photoBtnText}>{uploading ? 'Uploading…' : photo ? 'Change photo' : 'Add photo'}</Text>
                  </TouchableOpacity>
                  {!!photo && !uploading && (
                    <TouchableOpacity style={styles.photoBtn} onPress={() => setPhoto('')}>
                      <Text style={[styles.photoBtnText, { color: Colors.danger }]}>Remove photo</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {/* Icon Picker */}
              <Text style={styles.fieldLabel}>{photo ? 'Icon (used if the photo is removed)' : 'Icon'}</Text>
              <View style={styles.iconGrid}>
                {PRESET_ICONS.map(icon => (
                  <TouchableOpacity
                    key={icon}
                    style={[styles.iconOption, selectedIcon === icon && { backgroundColor: selectedColor + '40', borderColor: selectedColor }]}
                    onPress={() => setSelectedIcon(icon)}
                  >
                    <MaterialIcons name={icon as any} size={22} color={selectedIcon === icon ? selectedColor : Colors.textSecondary} />
                  </TouchableOpacity>
                ))}
              </View>

              {/* Color Picker */}
              <Text style={styles.fieldLabel}>Color</Text>
              <View style={styles.colorGrid}>
                {PRESET_COLORS.map(color => (
                  <TouchableOpacity
                    key={color}
                    style={[styles.colorOption, { backgroundColor: color }, selectedColor === color && styles.colorOptionSelected]}
                    onPress={() => setSelectedColor(color)}
                  >
                    {selectedColor === color && (
                      <MaterialIcons name="check" size={16} color={Colors.white} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: selectedColor }, (saving || uploading) && { opacity: 0.7 }]}
              onPress={handleSave}
              disabled={saving || uploading}
            >
              {saving
                ? <ActivityIndicator size="small" color={Colors.white} />
                : <>
                    <MaterialIcons name={editing ? 'save' : 'add'} size={20} color={Colors.white} />
                    <Text style={styles.saveBtnText}>{editing ? 'Save Changes' : 'Create Category'}</Text>
                  </>
              }
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.lg,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  backBtn: { padding: Spacing.xs },
  headerTitle: { color: Colors.text, fontSize: FontSize.xl, fontWeight: 'bold', flex: 1, textAlign: 'center' },
  addHeaderBtn: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.primary,
    justifyContent: 'center', alignItems: 'center',
  },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.xxl },
  emptyTitle: { color: Colors.text, fontSize: FontSize.xl, fontWeight: 'bold', marginTop: Spacing.lg },
  emptySubtext: { color: Colors.textSecondary, fontSize: FontSize.md, marginTop: Spacing.xs, textAlign: 'center' },
  emptyAddBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    backgroundColor: Colors.primary, borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md, paddingHorizontal: Spacing.xl, marginTop: Spacing.xl,
  },
  emptyAddBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '600' },
  list: { padding: Spacing.lg },
  separator: { height: 1, backgroundColor: Colors.border, marginHorizontal: Spacing.sm },
  categoryRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: Colors.surface, borderRadius: BorderRadius.lg,
    padding: Spacing.md, marginBottom: Spacing.sm,
  },
  categoryLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  colorDot: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center', marginRight: Spacing.md },
  colorDotIcon: { fontSize: 22 },
  categoryInfo: { flex: 1 },
  categoryName: { color: Colors.text, fontSize: FontSize.lg, fontWeight: '600' },
  categorySortOrder: { color: Colors.textMuted, fontSize: FontSize.xs, marginTop: 2 },
  categoryActions: { flexDirection: 'row', gap: Spacing.sm },
  editBtn: { padding: Spacing.sm, backgroundColor: Colors.info + '20', borderRadius: BorderRadius.sm },
  deleteBtn: { padding: Spacing.sm, backgroundColor: Colors.danger + '20', borderRadius: BorderRadius.sm },
  fab: {
    position: 'absolute', right: Spacing.xl, bottom: Spacing.xl,
    width: 56, height: 56, borderRadius: 28, backgroundColor: Colors.primary,
    justifyContent: 'center', alignItems: 'center', elevation: 8,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 8,
  },
  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: Colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: Spacing.xl, maxHeight: '90%',
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xl },
  modalTitle: { color: Colors.text, fontSize: FontSize.xl, fontWeight: 'bold' },
  previewRow: { alignItems: 'center', marginBottom: Spacing.xl },
  previewBadge: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderWidth: 1.5, borderRadius: BorderRadius.xl, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.lg,
  },
  previewIcon: { fontSize: 20 },
  previewName: { fontSize: FontSize.lg, fontWeight: '700' },
  fieldLabel: { color: Colors.textSecondary, fontSize: FontSize.sm, fontWeight: '600', marginBottom: Spacing.sm, marginTop: Spacing.md, letterSpacing: 0.5 },
  input: {
    backgroundColor: Colors.card, borderRadius: BorderRadius.md, borderWidth: 1,
    borderColor: Colors.border, color: Colors.text, fontSize: FontSize.lg,
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
  },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  photoBox: {
    width: 72, height: 72, borderRadius: BorderRadius.md, borderWidth: 1, borderColor: Colors.border,
    backgroundColor: Colors.card, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  photoBtn: { minHeight: 36, justifyContent: 'center' },
  photoBtnText: { color: Colors.primary, fontSize: FontSize.md, fontWeight: '600' },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  iconOption: {
    width: 44, height: 44, borderRadius: BorderRadius.sm, borderWidth: 1.5,
    borderColor: Colors.border, justifyContent: 'center', alignItems: 'center',
    backgroundColor: Colors.card,
  },
  iconOptionText: { fontSize: 20 },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginBottom: Spacing.xl },
  colorOption: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  colorOptionSelected: { borderWidth: 3, borderColor: Colors.white },
  saveBtn: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: Spacing.sm,
    borderRadius: BorderRadius.md, paddingVertical: Spacing.lg, marginTop: Spacing.md,
  },
  saveBtnText: { color: Colors.white, fontSize: FontSize.lg, fontWeight: 'bold' },
});

export default CategoriesScreen;
