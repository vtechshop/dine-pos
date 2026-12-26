import { useState } from 'react';
import { useMenu } from '../../context/MenuContext.tsx';

/** The category's photo, small and square. Shows nothing when there is none or it does not load. */
function CategoryPhoto({ image }: { image?: string }) {
  const [failedUrl, setFailedUrl] = useState('');
  if (!image || image === failedUrl) return null;
  // Cloudinary sends a small square version instead of the full photo
  const src = image.includes('res.cloudinary.com') && !/\/upload\/[wc]_/.test(image)
    ? image.replace('/upload/', '/upload/w_96,h_96,c_fill,g_auto,q_auto,f_auto/')
    : image;
  return (
    <img
      src={src}
      alt=""
      width={32}
      height={32}
      className="-ml-2 h-8 w-8 rounded-lg object-cover"
      onError={() => setFailedUrl(image)}
    />
  );
}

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
              <CategoryPhoto image={cat.image} />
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
