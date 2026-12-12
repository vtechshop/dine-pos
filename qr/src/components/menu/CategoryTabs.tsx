import { useMenu } from '../../context/MenuContext.tsx';

export function CategoryTabs() {
  const { categories, products, activeCategoryId, setActiveCategoryId } = useMenu();

  // Dishes per category — same rule the product grid uses (not deleted, has a category)
  const counts = new Map<string, number>();
  for (const p of products) {
    if (p.isDeleted || p.category == null) continue;
    counts.set(p.category._id, (counts.get(p.category._id) ?? 0) + 1);
  }

  return (
    <div className="sticky top-0 z-10 bg-[#FFF6EE] border-b border-[#E8D5C0] overflow-x-auto no-scrollbar">
      <div className="flex gap-2 px-4 py-2.5 min-w-max">
        {categories.map((cat) => {
          const active = cat._id === activeCategoryId;
          return (
            <button
              key={cat._id}
              onClick={() => setActiveCategoryId(cat._id)}
              aria-pressed={active}
              className={[
                'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-colors',
                active
                  ? 'bg-[#E8380D] text-white shadow-sm'
                  : 'bg-white text-[#1C0800] border border-[#E8D5C0]',
              ].join(' ')}
            >
              {cat.name}
              {/* Count is visual only, so the button's accessible name stays the category name */}
              <span
                aria-hidden="true"
                className={[
                  'min-w-[1.25rem] px-1.5 py-0.5 rounded-md text-[11px] font-semibold text-center',
                  active ? 'bg-white/25 text-white' : 'bg-[#FFF6EE] text-[#1C0800]/60',
                ].join(' ')}
              >
                {counts.get(cat._id) ?? 0}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
