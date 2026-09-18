import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { suppliersService, discountsService, emagService } from '../lib/api';
import { Settings, Percent, DollarSign, Plus, Trash2, Save, ToggleLeft, ToggleRight, RefreshCw } from 'lucide-react';

interface Supplier {
  id: string;
  name: string;
  country: string;
  isActive: boolean;
  pricingRules?: {
    multiplier?: number;
    margin?: number;
    minPrice?: number;
  };
}

interface DiscountRule {
  id: string;
  name: string;
  minPrice: number;
  maxPrice: number | null;
  discountPercent: number;
  supplierId: string | null;
  isActive: boolean;
}

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const [editingSupplier, setEditingSupplier] = useState<string | null>(null);
  const [supplierForms, setSupplierForms] = useState<Record<string, {
    margin: string;
    minPrice: string;
  }>>({});

  const [newDiscount, setNewDiscount] = useState({
    name: '',
    minPrice: '',
    maxPrice: '',
    discountPercent: '',
  });

  const [emagSettings, setEmagSettings] = useState({
    exchangeRate: '',
    margin: '',
    minPrice: '',
  });
  const [emagEditing, setEmagEditing] = useState(false);

  // Queries
  const { data: suppliers = [], isLoading: suppliersLoading } = useQuery({
    queryKey: ['suppliers'],
    queryFn: suppliersService.getAll,
  });

  const { data: discounts = [], isLoading: discountsLoading } = useQuery({
    queryKey: ['discounts'],
    queryFn: discountsService.getAll,
  });

  const { data: emagSettingsData, isLoading: emagLoading } = useQuery({
    queryKey: ['emag-settings'],
    queryFn: emagService.getSettings,
  });

  // Initialize eMAG settings form
  useEffect(() => {
    if (emagSettingsData) {
      setEmagSettings({
        exchangeRate: String(emagSettingsData.exchangeRate),
        margin: String(((parseFloat(String(emagSettingsData.margin)) - 1) * 100).toFixed(0)),
        minPrice: String(emagSettingsData.minPrice),
      });
    }
  }, [emagSettingsData]);

  // Initialize supplier forms
  useEffect(() => {
    const forms: Record<string, { margin: string; minPrice: string }> = {};
    suppliers.forEach((s: Supplier) => {
      forms[s.id] = {
        margin: String(((s.pricingRules?.margin || 1) - 1) * 100),
        minPrice: String(s.pricingRules?.minPrice || 30),
      };
    });
    setSupplierForms(forms);
  }, [suppliers]);

  // Mutations
  const updateSupplierMutation = useMutation({
    mutationFn: ({ id, pricingRules }: { id: string; pricingRules: any }) =>
      suppliersService.updatePricing(id, pricingRules),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      setEditingSupplier(null);
    },
  });

  const createDiscountMutation = useMutation({
    mutationFn: discountsService.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discounts'] });
      setNewDiscount({ name: '', minPrice: '', maxPrice: '', discountPercent: '' });
    },
  });

  const deleteDiscountMutation = useMutation({
    mutationFn: discountsService.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discounts'] });
    },
  });

  const toggleDiscountMutation = useMutation({
    mutationFn: discountsService.toggleActive,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discounts'] });
    },
  });

  const updateEmagSettingsMutation = useMutation({
    mutationFn: emagService.updateSettings,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['emag-settings'] });
      setEmagEditing(false);
    },
  });

  const handleSaveEmagSettings = () => {
    const margin = 1 + (parseFloat(emagSettings.margin) / 100);
    updateEmagSettingsMutation.mutate({
      exchangeRate: parseFloat(emagSettings.exchangeRate),
      margin,
      minPrice: parseFloat(emagSettings.minPrice),
    });
  };

  const handleSaveSupplier = (id: string) => {
    const form = supplierForms[id];
    if (!form) return;

    const margin = 1 + (parseFloat(form.margin) / 100);
    const minPrice = parseFloat(form.minPrice);

    updateSupplierMutation.mutate({
      id,
      pricingRules: { margin, minPrice },
    });
  };

  const handleCreateDiscount = () => {
    if (!newDiscount.name || !newDiscount.minPrice || !newDiscount.discountPercent) {
      return;
    }

    createDiscountMutation.mutate({
      name: newDiscount.name,
      minPrice: parseFloat(newDiscount.minPrice),
      maxPrice: newDiscount.maxPrice ? parseFloat(newDiscount.maxPrice) : null,
      discountPercent: parseFloat(newDiscount.discountPercent),
      isActive: true,
    });
  };

  if (suppliersLoading || discountsLoading || emagLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-2">
        <Settings className="h-6 w-6 text-gray-600" />
        <h1 className="text-2xl font-bold text-gray-900">Einstellungen</h1>
      </div>

      {/* Supplier Margins */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <Percent className="h-5 w-5" />
          Lieferanten Margins & Mindestpreise
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          Definiere das Margin (Aufschlag in %) und den Mindestpreis pro Lieferant.
        </p>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Lieferant</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Land</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Margin (%)</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Mindestpreis</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Aktionen</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {suppliers.map((supplier: Supplier) => (
                <tr key={supplier.id}>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="font-medium text-gray-900">{supplier.name}</span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-500">
                    {supplier.country}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {editingSupplier === supplier.id ? (
                      <input
                        type="number"
                        step="1"
                        className="w-24 px-2 py-1 border rounded text-sm"
                        value={supplierForms[supplier.id]?.margin || ''}
                        onChange={(e) => setSupplierForms({
                          ...supplierForms,
                          [supplier.id]: { ...supplierForms[supplier.id], margin: e.target.value }
                        })}
                      />
                    ) : (
                      <span className="text-sm">
                        {Math.round(((parseFloat(String(supplier.pricingRules?.margin)) || 1) - 1) * 100)}%
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {editingSupplier === supplier.id ? (
                      <input
                        type="number"
                        step="0.01"
                        className="w-24 px-2 py-1 border rounded text-sm"
                        value={supplierForms[supplier.id]?.minPrice || ''}
                        onChange={(e) => setSupplierForms({
                          ...supplierForms,
                          [supplier.id]: { ...supplierForms[supplier.id], minPrice: e.target.value }
                        })}
                      />
                    ) : (
                      <span className="text-sm">
                        {supplier.pricingRules?.minPrice || 30} EUR
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {editingSupplier === supplier.id ? (
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleSaveSupplier(supplier.id)}
                          className="text-green-600 hover:text-green-800"
                          disabled={updateSupplierMutation.isPending}
                        >
                          <Save className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => setEditingSupplier(null)}
                          className="text-gray-400 hover:text-gray-600"
                        >
                          Abbrechen
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setEditingSupplier(supplier.id)}
                        className="text-blue-600 hover:text-blue-800 text-sm"
                      >
                        Bearbeiten
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* eMAG Settings */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <RefreshCw className="h-5 w-5" />
          eMAG Export Einstellungen
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          Konfiguriere den Wechselkurs (EUR zu RON), Margin und Mindestpreis fuer den eMAG Export nach Rumaenien.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Wechselkurs (EUR zu RON)
            </label>
            {emagEditing ? (
              <input
                type="number"
                step="0.01"
                className="w-full px-3 py-2 border rounded text-sm"
                value={emagSettings.exchangeRate}
                onChange={(e) => setEmagSettings({ ...emagSettings, exchangeRate: e.target.value })}
              />
            ) : (
              <div className="px-3 py-2 bg-gray-50 rounded text-sm">
                1 EUR = <strong>{parseFloat(emagSettings.exchangeRate || '0').toFixed(4)}</strong> RON
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Margin (%)
            </label>
            {emagEditing ? (
              <input
                type="number"
                step="1"
                className="w-full px-3 py-2 border rounded text-sm"
                value={emagSettings.margin}
                onChange={(e) => setEmagSettings({ ...emagSettings, margin: e.target.value })}
              />
            ) : (
              <div className="px-3 py-2 bg-gray-50 rounded text-sm">
                <strong>{emagSettings.margin || 0}%</strong> Aufschlag
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Mindestpreis (RON)
            </label>
            {emagEditing ? (
              <input
                type="number"
                step="0.01"
                className="w-full px-3 py-2 border rounded text-sm"
                value={emagSettings.minPrice}
                onChange={(e) => setEmagSettings({ ...emagSettings, minPrice: e.target.value })}
              />
            ) : (
              <div className="px-3 py-2 bg-gray-50 rounded text-sm">
                Min. <strong>{parseFloat(emagSettings.minPrice || '0').toFixed(2)}</strong> RON
              </div>
            )}
          </div>

          <div className="flex items-end">
            {emagEditing ? (
              <div className="flex gap-2 w-full">
                <button
                  onClick={handleSaveEmagSettings}
                  disabled={updateEmagSettingsMutation.isPending}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:bg-gray-300 text-sm"
                >
                  <Save className="h-4 w-4" />
                  Speichern
                </button>
                <button
                  onClick={() => {
                    setEmagEditing(false);
                    if (emagSettingsData) {
                      setEmagSettings({
                        exchangeRate: String(emagSettingsData.exchangeRate),
                        margin: String(((parseFloat(String(emagSettingsData.margin)) - 1) * 100).toFixed(0)),
                        minPrice: String(emagSettingsData.minPrice),
                      });
                    }
                  }}
                  className="px-4 py-2 border rounded text-gray-600 hover:bg-gray-50 text-sm"
                >
                  Abbrechen
                </button>
              </div>
            ) : (
              <button
                onClick={() => setEmagEditing(true)}
                className="w-full px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 text-sm"
              >
                Bearbeiten
              </button>
            )}
          </div>
        </div>

        {/* Example calculation */}
        <div className="mt-6 p-4 bg-yellow-50 rounded-lg">
          <h4 className="text-sm font-medium text-yellow-900 mb-2">Beispielrechnung:</h4>
          <p className="text-sm text-yellow-800">
            Produkt mit EK 10 EUR:{' '}
            <strong>
              {(10 * (1 + parseFloat(emagSettings.margin || '0') / 100) * parseFloat(emagSettings.exchangeRate || '0')).toFixed(2)} RON
            </strong>
            {' '}(10 EUR x {(1 + parseFloat(emagSettings.margin || '0') / 100).toFixed(2)} Margin x {parseFloat(emagSettings.exchangeRate || '0').toFixed(4)} Kurs)
          </p>
        </div>
      </div>

      {/* Discount Rules */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <DollarSign className="h-5 w-5" />
          Rabatt-Aktionen (z.B. Black Friday)
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          Definiere Rabatte basierend auf dem Endpreis. Diese werden beim Export auf den berechneten Preis angewendet.
        </p>

        {/* Add new discount */}
        <div className="bg-gray-50 rounded-lg p-4 mb-6">
          <h3 className="text-sm font-medium text-gray-700 mb-3">Neue Rabatt-Regel hinzufuegen</h3>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Name</label>
              <input
                type="text"
                placeholder="z.B. Black Friday 5%"
                className="w-full px-3 py-2 border rounded text-sm"
                value={newDiscount.name}
                onChange={(e) => setNewDiscount({ ...newDiscount, name: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Ab Preis (EUR)</label>
              <input
                type="number"
                step="0.01"
                placeholder="50"
                className="w-full px-3 py-2 border rounded text-sm"
                value={newDiscount.minPrice}
                onChange={(e) => setNewDiscount({ ...newDiscount, minPrice: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Bis Preis (EUR, leer = unbegrenzt)</label>
              <input
                type="number"
                step="0.01"
                placeholder="100"
                className="w-full px-3 py-2 border rounded text-sm"
                value={newDiscount.maxPrice}
                onChange={(e) => setNewDiscount({ ...newDiscount, maxPrice: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Rabatt (%)</label>
              <input
                type="number"
                step="1"
                placeholder="10"
                className="w-full px-3 py-2 border rounded text-sm"
                value={newDiscount.discountPercent}
                onChange={(e) => setNewDiscount({ ...newDiscount, discountPercent: e.target.value })}
              />
            </div>
            <div className="flex items-end">
              <button
                onClick={handleCreateDiscount}
                disabled={createDiscountMutation.isPending || !newDiscount.name || !newDiscount.minPrice || !newDiscount.discountPercent}
                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-sm"
              >
                <Plus className="h-4 w-4" />
                Hinzufuegen
              </button>
            </div>
          </div>
        </div>

        {/* Existing discounts */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Preisspanne</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Rabatt</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Aktionen</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {discounts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                    Keine Rabatt-Regeln definiert
                  </td>
                </tr>
              ) : (
                discounts.map((discount: DiscountRule) => (
                  <tr key={discount.id} className={!discount.isActive ? 'bg-gray-50 opacity-60' : ''}>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-medium text-gray-900">{discount.name}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">
                      {Number(discount.minPrice).toFixed(2)} EUR
                      {discount.maxPrice
                        ? ` - ${Number(discount.maxPrice).toFixed(2)} EUR`
                        : ' +'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                        -{Math.round(parseFloat(String(discount.discountPercent)))}%
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        onClick={() => toggleDiscountMutation.mutate(discount.id)}
                        className="flex items-center gap-1 text-sm"
                      >
                        {discount.isActive ? (
                          <>
                            <ToggleRight className="h-5 w-5 text-green-600" />
                            <span className="text-green-600">Aktiv</span>
                          </>
                        ) : (
                          <>
                            <ToggleLeft className="h-5 w-5 text-gray-400" />
                            <span className="text-gray-400">Inaktiv</span>
                          </>
                        )}
                      </button>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        onClick={() => {
                          if (confirm('Rabatt-Regel wirklich loeschen?')) {
                            deleteDiscountMutation.mutate(discount.id);
                          }
                        }}
                        className="text-red-600 hover:text-red-800"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Example calculation */}
        {discounts.length > 0 && discounts.some((d: DiscountRule) => d.isActive) && (
          <div className="mt-6 p-4 bg-blue-50 rounded-lg">
            <h4 className="text-sm font-medium text-blue-900 mb-2">Aktive Rabatt-Staffelung:</h4>
            <ul className="text-sm text-blue-800 space-y-1">
              {discounts
                .filter((d: DiscountRule) => d.isActive)
                .sort((a: DiscountRule, b: DiscountRule) => Number(a.minPrice) - Number(b.minPrice))
                .map((d: DiscountRule) => (
                  <li key={d.id}>
                    {d.maxPrice
                      ? `${Number(d.minPrice).toFixed(0)} - ${Number(d.maxPrice).toFixed(0)} EUR`
                      : `ab ${Number(d.minPrice).toFixed(0)} EUR`}
                    : <strong>{Math.round(parseFloat(String(d.discountPercent)))}% Rabatt</strong>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
