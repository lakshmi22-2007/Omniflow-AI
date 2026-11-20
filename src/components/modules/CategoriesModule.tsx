import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FolderTree, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

export interface CategoryRecord {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  hsnPrefix: string | null;
  defaultGstRate: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
}

const categoryFormSchema = z.object({
  name: z.string().min(2, 'Category name must be at least 2 characters'),
  parentId: z.string().optional(),
  hsnPrefix: z.string().max(12).optional(),
  defaultGstRate: z.string().min(1, 'Select a GST slab'),
  description: z.string().max(240).optional(),
  isActive: z.boolean(),
});

type CategoryFormValues = z.infer<typeof categoryFormSchema>;

const GST_SLABS = ['0', '5', '12', '18', '28'];

export const CategoriesModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CategoryRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['grocery-categories', activeTenantId],
    queryFn: () =>
      apiRequest<{ categories: CategoryRecord[] }>('/api/grocery/categories', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const form = useForm<CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: {
      name: '',
      parentId: '',
      hsnPrefix: '',
      defaultGstRate: '5',
      description: '',
      isActive: true,
    },
  });

  const categories = data?.categories ?? [];
  const parentNameMap = new Map(categories.map((c) => [c.id, c.name]));

  const openCreateForm = () => {
    setEditing(null);
    form.reset({
      name: '',
      parentId: '',
      hsnPrefix: '',
      defaultGstRate: '5',
      description: '',
      isActive: true,
    });
    setShowForm(true);
  };

  const openEditForm = (cat: CategoryRecord) => {
    setEditing(cat);
    form.reset({
      name: cat.name,
      parentId: cat.parentId ?? '',
      hsnPrefix: cat.hsnPrefix ?? '',
      defaultGstRate: String(Number(cat.defaultGstRate)),
      description: cat.description ?? '',
      isActive: cat.isActive,
    });
    setShowForm(true);
  };

  const onSubmit = async (values: CategoryFormValues) => {
    const payload = {
      name: values.name,
      parentId: values.parentId ? values.parentId : null,
      hsnPrefix: values.hsnPrefix || '',
      defaultGstRate: Number(values.defaultGstRate),
      description: values.description || '',
      isActive: values.isActive,
    };

    try {
      if (editing) {
        await apiRequest(`/api/grocery/categories/${editing.id}`, {
          method: 'PATCH',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Category "${values.name}" updated.`);
      } else {
        await apiRequest('/api/grocery/categories', {
          method: 'POST',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Category "${values.name}" created.`);
      }
      setShowForm(false);
      setEditing(null);
      await queryClient.invalidateQueries({ queryKey: ['grocery-categories', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save category.');
    }
  };

  const handleDelete = async (cat: CategoryRecord) => {
    setDeletingId(cat.id);
    try {
      await apiRequest(`/api/grocery/categories/${cat.id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      });
      toast.success(`Deleted category "${cat.name}".`);
      await queryClient.invalidateQueries({ queryKey: ['grocery-categories', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete category.');
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = categories.filter((cat) => {
    if (statusFilter === 'active' && !cat.isActive) return false;
    if (statusFilter === 'inactive' && cat.isActive) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      cat.name.toLowerCase().includes(q) ||
      (cat.hsnPrefix ?? '').toLowerCase().includes(q) ||
      (cat.description ?? '').toLowerCase().includes(q)
    );
  });

  const activeCount = categories.filter((c) => c.isActive).length;
  const linkedProducts = categories.reduce((sum, c) => sum + c.productCount, 0);
  const avgGst =
    categories.length > 0
      ? (
          categories.reduce((sum, c) => sum + Number(c.defaultGstRate || 0), 0) /
          categories.length
        ).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navCategories')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Organize grocery hierarchies, HSN prefixes, and default Indian GST tax slabs per category.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Category</span>
        </button>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Categories</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {categories.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {activeCount} active · {categories.length - activeCount} inactive
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Categorized SKUs</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {linkedProducts}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Products mapped to tax groups
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Average GST Slab</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
            {avgGst}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Inherited by new catalog items
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Subcategories</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {categories.filter((c) => Boolean(c.parentId)).length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Nested aisle departments
          </div>
        </div>
      </section>

      {/* Create / Edit Category Form */}
      {showForm && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {editing ? `Edit Category — ${editing.name}` : 'Create Product Category'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditing(null);
              }}
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              aria-label="Close form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={form.handleSubmit(onSubmit)} className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Category Name
              </label>
              <input
                {...form.register('name')}
                placeholder="e.g. Organic Millets & Pulses"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {form.formState.errors.name && (
                <p className="mt-1 text-xs text-red-600">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Parent Category (Optional)
              </label>
              <select
                {...form.register('parentId')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="">Top-Level Department</option>
                {categories
                  .filter((c) => c.id !== editing?.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default GST Rate (%)
              </label>
              <select
                {...form.register('defaultGstRate')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {GST_SLABS.map((slab) => (
                  <option key={slab} value={slab}>
                    {slab}% GST {slab === '0' ? '(Exempt / Fresh)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                HSN Chapter / Prefix
              </label>
              <input
                {...form.register('hsnPrefix')}
                placeholder="e.g. 1006"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Description / Merchandising Notes
              </label>
              <input
                {...form.register('description')}
                placeholder="Storage conditions, shelf aisle, or GST notes"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="md:col-span-3 flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  {...form.register('isActive')}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Active in POS and online storefront</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditing(null);
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={form.formState.isSubmitting}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {form.formState.isSubmitting
                    ? 'Saving...'
                    : editing
                      ? 'Save Changes'
                      : 'Create Category'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Categories Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category or HSN prefix..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start sm:self-auto">
            {(['all', 'active', 'inactive'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                  statusFilter === status
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Category</th>
                <th className="py-3 px-4">Parent Hierarchy</th>
                <th className="py-3 px-4">HSN Prefix</th>
                <th className="py-3 px-4 text-right">Default GST</th>
                <th className="py-3 px-4 text-right">Linked SKUs</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                    Loading categories...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center">
                    <div className="inline-flex flex-col items-center gap-2">
                      <FolderTree className="h-5 w-5 text-slate-400" />
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No categories found. Create your first department to organize inventory and GST rates.
                      </p>
                      <button
                        type="button"
                        onClick={openCreateForm}
                        className="mt-1 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
                      >
                        Create Category
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((cat) => (
                  <tr
                    key={cat.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-6">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{cat.name}</div>
                      {cat.description && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                          {cat.description}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {cat.parentId ? parentNameMap.get(cat.parentId) ?? 'Subcategory' : 'Top-Level'}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {cat.hsnPrefix || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                      {Number(cat.defaultGstRate).toFixed(0)}%
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                      {cat.productCount}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span
                        className={
                          cat.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400'
                        }
                      >
                        {cat.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(cat)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          title="Edit category"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === cat.id}
                          onClick={() => handleDelete(cat)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-40"
                          title="Delete category"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
