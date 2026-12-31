import { useState, useEffect, useRef } from 'react';
import { X, Loader2, ImageIcon } from 'lucide-react';
import type { Category } from '../../types';
import type { CategoryInput } from '../../api/products';
import { createCategory, updateCategory } from '../../api/products';
import { apiFetch } from '../../api/client';
import { useShortcut } from '../../hooks/useShortcut';
import { ErrorPopup } from '../ui/ErrorPopup';
import { outsideClose } from '../../utils/outsideClose';

interface Props {
  category: Category | null;
  onSave: (c: Category) => void;
  onClose: () => void;
}

const BLANK: CategoryInput = {
  name:      '',
  color:     '#805A3B',
  icon:      'restaurant',
  image:     '',
  isActive:  true,
  sortOrder: 0,
};

export function CategoryDrawer({ category, onSave, onClose }: Props) {
  const [form, setForm]     = useState<CategoryInput>(BLANK);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (category) {
      setForm({
        name:      category.name,
        color:     category.color,
        icon:      category.icon,
        image:     category.image ?? '',
        isActive:  category.isActive,
        sortOrder: category.sortOrder,
      });
    } else {
      setForm(BLANK);
    }
    setError(null);
  }, [category]);

  useShortcut('Escape', onClose);

  function set<K extends keyof CategoryInput>(key: K, val: CategoryInput[K]) {
    setForm(prev => ({ ...prev, [key]: val }));
  }

  async function handlePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const { url } = await apiFetch<{ url: string }>('/uploads/image', { method: 'POST', body: fd });
      set('image', url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function handleSave() {
    if (!form.name.trim()) {
      setError('Category name is required');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = category
        ? await updateCategory(category._id, form)
        : await createCategory(form);
      onSave(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  useShortcut('Enter', () => { void handleSave(); }, !saving);

  const field =
    'block w-full rounded-lg border border-border px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      {...outsideClose(onClose)}
    >
      <div
        className="flex h-full w-full max-w-sm flex-col bg-canvas shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border bg-ink px-5 py-3 text-white">
          <h2 className="text-sm font-semibold">
            {category ? 'Edit Category' : 'New Category'}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/40 hover:bg-white/10"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink/50">
              Name *
            </label>
            <input
              className={field}
              value={form.name}
              onChange={e => set('name', e.target.value)}
              placeholder="Category name"
              autoFocus
            />
          </div>

          <div>
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink/50">
              Photo <span className="font-normal normal-case tracking-normal text-ink/40">(shown on the POS category tile)</span>
            </span>
            <div className="flex items-center gap-3">
              <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-mist">
                {form.image
                  ? <img src={form.image} alt="Category photo" className="h-full w-full object-cover" />
                  : <ImageIcon size={20} className="text-ink/30" />}
              </span>
              <div className="flex flex-col items-start gap-1.5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-semibold text-ink/70 transition-colors hover:border-brand/40 disabled:opacity-50"
                >
                  {uploading ? <><Loader2 size={13} className="animate-spin" /> Uploading…</> : form.image ? 'Change photo' : 'Upload photo'}
                </button>
                {form.image && !uploading && (
                  <button type="button" onClick={() => set('image', '')} className="text-xs font-medium text-red-500 hover:underline">
                    Remove photo
                  </button>
                )}
                {!form.image && <span className="text-[10px] text-ink/40">JPG, PNG, WEBP · max 5 MB</span>}
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label="Category photo file"
              className="hidden"
              onChange={e => { void handlePhoto(e); }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink/50">
              Color
            </label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={form.color ?? '#FF6B35'}
                onChange={e => set('color', e.target.value)}
                className="h-10 w-16 cursor-pointer rounded-lg border border-border p-1"
              />
              <input
                className={`${field} font-mono`}
                value={form.color}
                onChange={e => set('color', e.target.value)}
                placeholder="#FF6B35"
                maxLength={7}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink/50">
                Icon
              </label>
              <input
                className={field}
                value={form.icon}
                onChange={e => set('icon', e.target.value)}
                placeholder="restaurant"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink/50">
                Sort Order
              </label>
              <input
                className={field}
                type="number"
                min={0}
                value={form.sortOrder}
                onChange={e => set('sortOrder', parseInt(e.target.value) || 0)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <span className="text-sm font-medium text-ink/70">Active</span>
            <button
              type="button"
              onClick={() => set('isActive', !form.isActive)}
              className={`relative h-5 w-9 rounded-full transition-colors ${
                form.isActive ? 'bg-brand' : 'bg-gray-200'
              }`}
            >
              <span
                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  form.isActive ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 gap-2 border-t border-border bg-mist px-5 py-3">
          <button
            onClick={onClose}
            className="flex-1 rounded-lg border border-border bg-canvas px-4 py-2 text-sm font-medium text-ink/60 transition-colors hover:bg-mist"
          >
            Cancel
          </button>
          <button
            onClick={() => { void handleSave(); }}
            disabled={saving || uploading}
            className="flex-1 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand/90 disabled:opacity-40"
          >
            {saving ? 'Saving…' : category ? 'Update' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
