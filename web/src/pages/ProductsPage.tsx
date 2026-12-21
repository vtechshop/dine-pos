import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ScrollRow } from '../components/ui/ScrollRow';
import { categoryEmoji } from '../utils/categoryEmoji';
import { Plus, Search, RefreshCw, Download, Upload, Edit2, Trash2, FileText, UtensilsCrossed, LayoutGrid, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Product, Category } from '../types';
import { useSettings } from '../context/SettingsContext';
import {
  fetchProducts,
  fetchCategories,
  updateProduct,
  deleteProduct,
  createProduct,
  deleteCategory,
} from '../api/products';
import { ProductDrawer } from '../components/products/ProductDrawer';
import { CategoryDrawer } from '../components/products/CategoryDrawer';
import { Spinner } from '../components/ui/Spinner';
import { useShortcut } from '../hooks/useShortcut';
import { istDateString } from '../utils/istDate';

type Tab = 'products' | 'categories';
type VegFilter = 'all' | 'veg' | 'nonveg';
const PAGE_SIZE = 20;   // items per page in the menu list

// ── CSV helpers ───────────────────────────────────────────────────────────────

function buildCSV(products: Product[]): string {
  const header = [
    'name', 'price', 'category', 'taxPercent', 'isVeg',
    'isAvailable', 'shortCode', 'description', 'stock', 'hsnCode',
  ];
  const rows = products.map(p => [
    p.name,
    p.price,
    p.category?.name ?? '',
    p.taxPercent,
    p.isVeg,
    p.isAvailable,
    p.shortCode,
    (p.description ?? '').replace(/,/g, ';'),
    p.stock,
    p.hsnCode,
  ]);
  return [header, ...rows]
    .map(row =>
      row.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','),
    )
    .join('\n');
}

function downloadCSV(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function parseCSVRow(line: string): string[] {
  const cells: string[] = [];
  let cur = ''; let inQ = false;
  for (const ch of line) {
    if (ch === '"') { inQ = !inQ; }
    else if (ch === ',' && !inQ) { cells.push(cur.trim()); cur = ''; }
    else { cur += ch; }
  }
  cells.push(cur.trim());
  return cells.map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"'));
}

// ── Root page ─────────────────────────────────────────────────────────────────

export function ProductsPage() {
  // ?tab=categories opens the Categories tab (the Get started steps link there)
  const [tab, setTab] = useState<Tab>(() => new URLSearchParams(window.location.search).get('tab') === 'categories' ? 'categories' : 'products');
  // A link to /products or /products?tab=categories while already here (the setup guide's
  // "Next" button) switches tab too.
  const location = useLocation();
  const navigate = useNavigate();
  const firstLocation = useState(location.key)[0];
  useEffect(() => {
    if (location.key === firstLocation) return;
    setTab(new URLSearchParams(location.search).get('tab') === 'categories' ? 'categories' : 'products');
  }, [location.key, location.search, firstLocation]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [catLoading, setCatLoading] = useState(false);
  const [catError, setCatError]     = useState<string | null>(null);

  const loadCategories = useCallback(async () => {
    setCatLoading(true);
    setCatError(null);
    try {
      setCategories(await fetchCategories());
    } catch (err) {
      setCatError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setCatLoading(false);
    }
  }, []);

  useEffect(() => { void loadCategories(); }, [loadCategories]);

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* Page header + tabs */}
      <div className="flex shrink-0 flex-col border-b border-border bg-canvas">
        <div className="px-5 py-3">
          <h1 className="text-xl font-semibold text-ink">Menu</h1>
        </div>
        <div className="flex gap-0 px-5">
          {(['products', 'categories'] as Tab[]).map(t => (
            <button
              key={t}
              data-coach={t === 'categories' ? 'tab-categories' : 'tab-items'}
              onClick={() => { setTab(t); navigate(t === 'categories' ? '/products?tab=categories' : '/products', { replace: true }); }}
              aria-current={tab === t ? 'true' : undefined}
              className={`-mb-px border-b-2 px-5 py-2.5 text-base font-medium capitalize transition-colors ${
                tab === t
                  ? 'border-brand text-brand'
                  : 'border-transparent text-ink/50 hover:text-ink/70'
              }`}
            >
              {t === 'products' ? 'Items' : 'Categories'}
              {t === 'categories' && !catLoading && (
                <span className="ml-1.5 rounded-full bg-border/40 px-2 py-0.5 text-xs text-ink/50">
                  {categories.length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {catError && (
        <div className="shrink-0 border-b border-red-100 bg-red-50 px-5 py-2 text-xs text-red-600">{catError}</div>
      )}

      {/* Tab panels — conditional mount means shortcuts don't conflict */}
      <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
        {tab === 'products' && (
          <ProductsPanel categories={categories} />
        )}
        {tab === 'categories' && (
          <CategoriesPanel categories={categories} onRefresh={loadCategories} />
        )}
      </div>
    </div>
  );
}

// ── Products panel ────────────────────────────────────────────────────────────

function ProductsPanel({ categories }: { categories: Category[] }) {
  const { settings }                  = useSettings();
  const sym                           = settings?.currencySymbol ?? '₹';
  const [products, setProducts]       = useState<Product[]>([]);
  const [loading, setLoading]         = useState(true);
  const [error, setError]             = useState<string | null>(null);
  const [alertMsg, setAlertMsg]       = useState<string | null>(null);
  const [search, setSearch]           = useState('');
  const [catFilter, setCatFilter]     = useState('');
  const [vegFilter, setVegFilter]     = useState<VegFilter>('all');
  const [availFilter, setAvailFilter] = useState<boolean | null>(null);
  const [editing, setEditing]         = useState<Product | 'new' | null>(null);
  const [toggling, setToggling]       = useState<Set<string>>(new Set());
  const [importMsg, setImportMsg]     = useState('');
  const [importing, setImporting]     = useState(false);
  const fileInputRef                  = useRef<HTMLInputElement>(null);
  const searchRef                     = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProducts(await fetchProducts());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load products');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Keyboard shortcuts — F1 search, F2 new, Escape clear
  useShortcut('F1', () => searchRef.current?.focus(), editing === null);
  useShortcut('F2', () => setEditing('new'),          editing === null);

  const visible = useMemo(() => {
    let ps = products;
    if (catFilter)              ps = ps.filter(p => p.category?._id === catFilter);
    if (vegFilter === 'veg')    ps = ps.filter(p => p.isVeg);
    if (vegFilter === 'nonveg') ps = ps.filter(p => !p.isVeg);
    if (availFilter !== null)   ps = ps.filter(p => p.isAvailable === availFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      ps = ps.filter(
        p =>
          p.name.toLowerCase().includes(q) ||
          (p.shortCode ?? '').toLowerCase().includes(q),
      );
    }
    return ps;
  }, [products, catFilter, vegFilter, availFilter, search]);

  // Pages of the list; a new search / filter starts again at page 1
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [catFilter, vegFilter, availFilter, search]);

  async function toggleAvail(p: Product) {
    if (toggling.has(p._id)) return;
    setToggling(prev => new Set([...prev, p._id]));
    // Optimistic: flip immediately, reconcile with the server's copy, revert on error.
    const next = !p.isAvailable;
    setProducts(prev => prev.map(x => (x._id === p._id ? { ...x, isAvailable: next } : x)));
    try {
      const updated = await updateProduct(p._id, { isAvailable: next });
      setProducts(prev => prev.map(x => (x._id === updated._id ? updated : x)));
    } catch (err) {
      setProducts(prev => prev.map(x => (x._id === p._id ? { ...x, isAvailable: p.isAvailable } : x)));
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setToggling(prev => {
        const n = new Set(prev);
        n.delete(p._id);
        return n;
      });
    }
  }

  async function handleDelete(p: Product) {
    if (!confirm(`Delete "${p.name}"? This will mark it unavailable.`)) return;
    try {
      await deleteProduct(p._id);
      setProducts(prev => prev.filter(x => x._id !== p._id));
    } catch (e) {
      setAlertMsg(e instanceof Error ? e.message : 'Delete failed');
    }
  }

  function handleExport() {
    downloadCSV(
      buildCSV(products),
      `products-${istDateString()}.csv`,
    );
  }

  async function handleExportPDF(scope: 'all' | 'filtered') {
    const rows = scope === 'all' ? products : visible;
    const { default: jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const date = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const hotelName = settings?.hotelName ?? '';

    // Header: hotel name (if available), title, date
    let y = 12;
    if (hotelName) {
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text(hotelName, 14, y);
      y += 7;
    }
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('Product Catalogue', 14, y);
    y += 6;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Generated: ${date}  ·  ${rows.length} product${rows.length !== 1 ? 's' : ''}${scope === 'filtered' ? ' (filtered)' : ''}`,
      14, y,
    );
    y += 4;

    autoTable(doc, {
      startY: y,
      head: [['Name', 'Category', 'Type', `Price (${sym})`, 'Tax %', 'HSN', 'Stock', 'Available']],
      body: rows.map(p => [
        p.name,
        p.category?.name ?? '—',
        p.isVeg ? 'Veg' : 'Non-veg',
        p.price.toFixed(2),
        p.taxPercent,
        p.hsnCode || '—',
        p.stock < 0 ? '—' : p.stock,
        p.isAvailable ? 'Yes' : 'No',
      ]),
      styles: { fontSize: 8, cellPadding: 3 },
      headStyles: { fillColor: [30, 30, 30], fontSize: 8, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 248, 248] },
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'center' },
        5: { halign: 'center' },
        6: { halign: 'center' },
        7: { halign: 'center' },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      didDrawPage: (data: any) => {
        const pageCount = (doc as any).internal.getNumberOfPages();
        const str = `Page ${data.pageNumber} of ${pageCount}`;
        doc.setFontSize(8);
        doc.text(str, doc.internal.pageSize.getWidth() - 14 - doc.getTextWidth(str), doc.internal.pageSize.getHeight() - 8);
      },
    });
    doc.save(`products-${istDateString()}.pdf`);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportMsg('');
    const text = await file.text();
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
    const [, ...dataLines] = lines;
    const catMap = new Map(categories.map(c => [c.name.toLowerCase(), c._id]));
    let ok = 0; let fail = 0;
    for (const line of dataLines) {
      const [
        name, price, cat, taxPct, isVeg,
        isAvail, shortCode, desc, stock, hsnCode,
      ] = parseCSVRow(line);
      const catId = catMap.get((cat ?? '').toLowerCase());
      if (!name || !catId) { fail++; continue; }
      try {
        const created = await createProduct({
          name,
          price:       parseFloat(price)   || 0,
          category:    catId,
          taxPercent:  parseFloat(taxPct)  || 5,
          isVeg:       (isVeg  ?? 'true').toLowerCase() !== 'false',
          isAvailable: (isAvail ?? 'true').toLowerCase() !== 'false',
          shortCode:   shortCode ?? '',
          description: desc      ?? '',
          stock:       stock ? parseInt(stock, 10) : -1,
          hsnCode:     hsnCode   ?? '',
        });
        setProducts(prev => [...prev, created]);
        ok++;
      } catch {
        fail++;
      }
    }
    setImportMsg(`Imported ${ok}${fail > 0 ? `, ${fail} failed` : ''}`);
    setImporting(false);
    if (e.target) e.target.value = '';
  }

  const hasFilter = catFilter || vegFilter !== 'all' || availFilter !== null || search;

  // Item count per category for the cards (all items, whatever the other filters are)
  const countByCat = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) if (p.category?._id) m.set(p.category._id, (m.get(p.category._id) ?? 0) + 1);
    return m;
  }, [products]);
  const activeCat = categories.find(c => c._id === catFilter) ?? null;

  const pages     = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const pageSafe  = Math.min(page, pages);
  const firstRow  = (pageSafe - 1) * PAGE_SIZE;
  const pageRows  = visible.slice(firstRow, firstRow + PAGE_SIZE);
  const plural    = (n: number) => `${n} item${n !== 1 ? 's' : ''}`;

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-y-auto bg-mist/40">
      <div className="space-y-4 px-5 py-4">
        {/* Search + actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] max-w-sm flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/40" />
            <label htmlFor="products-search" className="sr-only">Search products</label>
            <input
              id="products-search"
              ref={searchRef}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search your menu… (F1)"
              className="search-input h-9 w-full pl-9 pr-3 text-sm"
            />
          </div>

          {importMsg && <span className="text-xs text-ink/50">{importMsg}</span>}

          <button
            onClick={() => void load()}
            disabled={loading}
            aria-label="Reload menu"
            title="Reload"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-canvas text-ink/50 hover:bg-mist disabled:opacity-40"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
          {/* Export: CSV, or PDF of everything / of the current filter */}
          <div className="group relative">
            <button className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 text-xs font-medium text-ink/70 hover:bg-mist">
              <Download size={13} />Export
            </button>
            <div className="absolute right-0 top-full z-20 hidden w-52 whitespace-nowrap pt-1 group-hover:block group-focus-within:block">
              <div className="rounded-xl border border-border bg-canvas py-1 shadow-lg">
                <button onClick={handleExport} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist">
                  <Download size={12} />Export CSV
                </button>
                <button onClick={() => void handleExportPDF('all')} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist">
                  <FileText size={12} />PDF: All Products ({products.length})
                </button>
                <button onClick={() => void handleExportPDF('filtered')} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist">
                  <FileText size={12} />PDF: Current Filter ({visible.length})
                </button>
              </div>
            </div>
          </div>
          <label
            className={`flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 text-xs font-medium text-ink/70 hover:bg-mist ${
              importing ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <Upload size={13} />
            {importing ? 'Importing…' : 'Import CSV'}
            <input ref={fileInputRef} type="file" accept=".csv" className="sr-only" onChange={e => { void handleImportFile(e); }} />
          </label>
          <button
            onClick={() => setEditing('new')}
            data-coach="items"
            className="flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand/90"
          >
            <Plus size={15} />Add item (F2)
          </button>
        </div>

        {/* Category cards — pick one to see its items */}
        <ScrollRow label="Categories" className="gap-3 p-0.5 pb-1">
          {[{ _id: '', name: 'All items', color: '' }, ...categories].map(c => {
            const on = catFilter === c._id;
            const n  = c._id ? (countByCat.get(c._id) ?? 0) : products.length;
            return (
              <button
                key={c._id || 'all'}
                type="button"
                onClick={() => setCatFilter(c._id)}
                aria-pressed={on}
                className={`flex min-w-[11rem] shrink-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  on ? 'border-brand bg-brand text-white shadow-sm' : 'border-border bg-canvas text-ink hover:border-brand/40'
                }`}
              >
                <span
                  aria-hidden
                  className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg ${on ? 'bg-white/20' : 'bg-mist'}`}
                  style={!on && c.color ? { backgroundColor: `${c.color}1f`, color: c.color } : undefined}
                >
                  {!c._id
                    ? <LayoutGrid size={16} />
                    : (c as Partial<Category>).image
                      ? <img src={(c as Partial<Category>).image} alt="" className="h-full w-full object-cover" />
                      : <span className="text-xl leading-none text-black">{categoryEmoji(c.name)}</span>}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{c.name}</span>
                  <span className={`block text-xs ${on ? 'text-white/80' : 'text-ink/50'}`}>{plural(n)}</span>
                </span>
              </button>
            );
          })}
        </ScrollRow>

        {/* Heading of the list + quick filters */}
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-ink">{activeCat ? activeCat.name : 'All items'}</h2>
          <span className="text-sm text-ink/50">
            {visible.length} of {plural(products.length)}
          </span>
          {hasFilter && (
            <button
              onClick={() => { setSearch(''); setCatFilter(''); setVegFilter('all'); setAvailFilter(null); }}
              className="text-xs font-medium text-brand hover:underline"
            >
              Clear filters
            </button>
          )}
          <div className="flex-1" />
          <div className="flex overflow-hidden rounded-lg border border-border bg-canvas">
            {(['all', 'veg', 'nonveg'] as VegFilter[]).map(v => (
              <button
                key={v}
                onClick={() => setVegFilter(v)}
                aria-pressed={vegFilter === v}
                className={`h-8 px-3 text-xs font-medium transition-colors ${
                  vegFilter === v ? 'bg-ink text-white' : 'text-ink/60 hover:bg-mist'
                }`}
              >
                {v === 'all' ? 'All' : v === 'veg' ? '● Veg' : '● Non-veg'}
              </button>
            ))}
          </div>
          <button
            onClick={() => setAvailFilter(availFilter === true ? null : true)}
            aria-pressed={availFilter === true}
            className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors ${
              availFilter === true ? 'border-ink bg-ink text-white' : 'border-border bg-canvas text-ink/60 hover:bg-mist'
            }`}
          >
            Available only
          </button>
        </div>

        {alertMsg && (
          <div role="alert" className="flex justify-between rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <span>{alertMsg}</span>
            <button onClick={() => setAlertMsg(null)} className="ml-2 text-red-400 hover:text-red-600">✕</button>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-600">{error}</div>
        )}

        {/* Item list */}
        <div className="overflow-hidden rounded-xl border border-border bg-canvas">
          {loading && products.length === 0 ? (
            <div className="flex h-48 items-center justify-center"><Spinner size="lg" /></div>
          ) : visible.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-ink/40">
              <p className="text-sm">{hasFilter ? 'No products match the filters' : 'No products yet'}</p>
              {!hasFilter && (
                <button
                  onClick={() => setEditing('new')}
                  className="mt-3 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90"
                >
                  Add First Product
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-mist/70 text-left text-[11px] font-semibold uppercase tracking-wide text-ink/50">
                    <th className="px-4 py-3">Item name</th>
                    <th className="w-28 px-3 py-3 text-right">Price</th>
                    <th className="w-40 px-3 py-3">Category</th>
                    <th className="w-16 px-3 py-3 text-center">Tax</th>
                    <th className="w-16 px-3 py-3 text-center">Stock</th>
                    <th className="w-24 px-3 py-3 text-center">Available</th>
                    <th className="w-36 px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map(p => (
                    <tr key={p._id} className={`border-b border-border last:border-b-0 ${p.isAvailable ? '' : 'bg-mist/40'}`}>
                      {/* Photo, veg mark, name, description */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {p.image ? (
                            <img src={p.image} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                          ) : (
                            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-mist text-ink/25">
                              <UtensilsCrossed size={18} />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border-2 ${p.isVeg ? 'border-green-600' : 'border-red-600'}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${p.isVeg ? 'bg-green-600' : 'bg-red-600'}`} />
                              </span>
                              <span className="sr-only">{p.isVeg ? 'Veg' : 'Non-veg'}</span>
                              <span className="truncate font-semibold text-ink">{p.name}</span>
                              {p.shortCode && (
                                <span className="shrink-0 rounded bg-mist px-1.5 py-0.5 font-mono text-[10px] text-ink/50">{p.shortCode}</span>
                              )}
                            </div>
                            {p.description && (
                              <p className="mt-0.5 line-clamp-2 max-w-md text-xs leading-snug text-ink/50">{p.description}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink">{sym}{p.price.toFixed(2)}</td>
                      <td className="px-3 py-3">
                        <span className="inline-flex max-w-[9rem] items-center gap-1.5 text-xs text-ink/70">
                          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.category?.color ?? '#999' }} />
                          <span className="truncate">{p.category?.name ?? '—'}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center text-xs text-ink/60">{p.taxPercent}%</td>
                      <td className="px-3 py-3 text-center text-xs">
                        {p.stock === -1 ? (
                          <span className="text-ink/25">—</span>
                        ) : (
                          <span className={p.stock <= 5 ? 'font-semibold text-orange-600' : 'text-ink/70'}>{p.stock}</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={p.isAvailable}
                          aria-label={`${p.name} available`}
                          title={p.isAvailable ? 'Available — click to hide from the POS' : 'Hidden — click to make available'}
                          onClick={() => { void toggleAvail(p); }}
                          disabled={toggling.has(p._id)}
                          className={`relative inline-flex h-5 w-9 rounded-full transition-colors ${p.isAvailable ? 'bg-green-600' : 'bg-ink/20'}`}
                        >
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${p.isAvailable ? 'translate-x-4' : 'translate-x-0.5'}`} />
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setEditing(p)}
                            aria-label={`Edit ${p.name}`}
                            className="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-ink/70 hover:bg-mist"
                          >
                            <Edit2 size={12} />Edit
                          </button>
                          <button
                            onClick={() => { void handleDelete(p); }}
                            aria-label={`Delete ${p.name}`}
                            title="Delete"
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pages */}
          {visible.length > PAGE_SIZE && (
            <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-ink/60">
              <span>
                Showing <b className="text-ink">{firstRow + 1}</b> to <b className="text-ink">{Math.min(firstRow + PAGE_SIZE, visible.length)}</b> of <b className="text-ink">{visible.length}</b> results
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage(pageSafe - 1)}
                  disabled={pageSafe === 1}
                  aria-label="Previous page"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border hover:bg-mist disabled:opacity-40"
                >
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: pages }, (_, i) => i + 1).map(n => (
                  <button
                    key={n}
                    onClick={() => setPage(n)}
                    aria-current={n === pageSafe ? 'page' : undefined}
                    className={`h-8 min-w-[2rem] rounded-lg border px-2 font-medium ${
                      n === pageSafe ? 'border-ink bg-ink text-white' : 'border-border hover:bg-mist'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <button
                  onClick={() => setPage(pageSafe + 1)}
                  disabled={pageSafe === pages}
                  aria-label="Next page"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border hover:bg-mist disabled:opacity-40"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </nav>
          )}
        </div>
      </div>

      {editing !== null && (
        <ProductDrawer
          product={editing === 'new' ? null : editing}
          categories={categories}
          onSave={saved => {
            setProducts(prev => {
              const idx = prev.findIndex(x => x._id === saved._id);
              return idx >= 0
                ? prev.map(x => (x._id === saved._id ? saved : x))
                : [saved, ...prev];
            });
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// ── Categories panel ──────────────────────────────────────────────────────────

function CategoriesPanel({
  categories,
  onRefresh,
}: {
  categories: Category[];
  onRefresh: () => void;
}) {
  const [editing, setEditing]   = useState<Category | 'new' | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [search, setSearch]     = useState('');
  const [counts, setCounts]     = useState<Map<string, number> | null>(null);

  useShortcut('F2', () => setEditing('new'), editing === null);

  // Item count per category (all items, available or not)
  useEffect(() => {
    let live = true;
    fetchProducts()
      .then(list => {
        if (!live) return;
        const m = new Map<string, number>();
        for (const p of list) if (p.category?._id) m.set(p.category._id, (m.get(p.category._id) ?? 0) + 1);
        setCounts(m);
      })
      .catch(() => { if (live) setCounts(null); });
    return () => { live = false; };
  }, [categories]);

  async function handleDelete(c: Category) {
    if (
      !confirm(
        `Delete category "${c.name}"? Products in this category must be reassigned first.`,
      )
    )
      return;
    setDeleting(c._id);
    try {
      await deleteCategory(c._id);
      onRefresh();
    } catch (e) {
      setAlertMsg(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setDeleting(null);
    }
  }

  const q = search.trim().toLowerCase();
  const shown = q ? categories.filter(c => c.name.toLowerCase().includes(q)) : categories;

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 border-b border-border bg-canvas px-5 py-3">
        <div className="relative w-full max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/35" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search categories…"
            aria-label="Search categories"
            className="w-full rounded-lg border border-border bg-canvas py-2 pl-9 pr-3 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
          />
        </div>
        <span className="text-sm text-ink/50">{categories.length} categories</span>
        <button
          onClick={() => setEditing('new')}
          data-coach="categories"
          className="ml-auto flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90"
        >
          <Plus size={15} />Add category (F2)
        </button>
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-canvas scrollbar-hide">
        {alertMsg && <div role="alert" className="m-5 mb-0 p-3 bg-red-50 border border-red-200 rounded text-sm text-red-700 flex justify-between"><span>{alertMsg}</span><button onClick={() => setAlertMsg(null)} className="ml-2 text-red-400 hover:text-red-600">✕</button></div>}
        {categories.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-ink/40">
            <p className="text-sm">No categories yet</p>
            <button
              onClick={() => setEditing('new')}
              className="mt-3 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90"
            >
              Add First Category
            </button>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-mist text-left text-xs font-semibold uppercase tracking-wide text-ink/50">
              <tr>
                <th scope="col" className="px-5 py-3">Category</th>
                <th scope="col" className="px-3 py-3">Menu items</th>
                <th scope="col" className="px-3 py-3">Order</th>
                <th scope="col" className="px-3 py-3">Status</th>
                <th scope="col" className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.map(c => {
                const n = counts?.get(c._id);
                return (
                  <tr key={c._id} className="hover:bg-mist/50">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg" style={{ backgroundColor: `${c.color}26`, boxShadow: `inset 0 0 0 2px ${c.color}` }}>
                          {c.image
                            ? <img src={c.image} alt="" className="h-full w-full object-cover" />
                            : <span className="text-base leading-none text-black">{categoryEmoji(c.name)}</span>}
                        </span>
                        <span className="font-semibold text-ink">{c.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-ink/70">{n === undefined ? (counts ? '0 items' : '—') : `${n} ${n === 1 ? 'item' : 'items'}`}</td>
                    <td className="px-3 py-3 text-ink/50">#{c.sortOrder}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.isActive ? 'bg-green-50 text-green-700' : 'bg-border/40 text-ink/50'}`}>
                        {c.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => setEditing(c)}
                          aria-label={`Edit ${c.name}`}
                          className="flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-semibold text-ink/70 hover:bg-mist"
                        >
                          <Edit2 size={13} />Edit
                        </button>
                        <button
                          onClick={() => { void handleDelete(c); }}
                          disabled={deleting === c._id}
                          aria-label={`Delete ${c.name}`}
                          className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100 disabled:opacity-40"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr><td colSpan={5} className="px-5 py-10 text-center text-sm text-ink/40">No category matches “{search}”.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {editing !== null && (
        <CategoryDrawer
          category={editing === 'new' ? null : editing}
          onSave={() => { onRefresh(); setEditing(null); }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
