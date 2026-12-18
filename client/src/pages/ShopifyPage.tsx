import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { shopifyService } from '../lib/api';
import { Store, Upload, RefreshCw, Check, X, ExternalLink, Package, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';
import io from 'socket.io-client';

export default function ShopifyPage() {
  const queryClient = useQueryClient();
  const [testMode, setTestMode] = useState(true);
  const [dryRun, setDryRun] = useState(true);
  const [selectedSuppliers, setSelectedSuppliers] = useState<string[]>([]);
  const [exportProgress, setExportProgress] = useState<any>(null);

  useEffect(() => {
    const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const wsUrl = isDev
      ? 'http://localhost:3000/exports'
      : `${window.location.origin}/exports`;

    const socket = io(wsUrl);

    socket.on('export:progress', (data: any) => {
      if (data.exportType === 'shopify') {
        setExportProgress(data);
      }
    });

    socket.on('export:complete', (data: any) => {
      if (data.exportType === 'shopify') {
        setExportProgress(null);
        queryClient.invalidateQueries({ queryKey: ['shopify-mappings'] });
        queryClient.invalidateQueries({ queryKey: ['shopify-connection'] });
      }
    });

    socket.on('export:failed', (data: any) => {
      if (data.exportType === 'shopify') {
        setExportProgress(null);
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [queryClient]);

  const { data: connectionStatus, isLoading: isTestingConnection } = useQuery({
    queryKey: ['shopify-connection'],
    queryFn: () => shopifyService.testConnection(),
    refetchInterval: false,
  });

  const { data: mappings, isLoading: isMappingsLoading } = useQuery({
    queryKey: ['shopify-mappings'],
    queryFn: () => shopifyService.getMappings(50),
  });

  const fullExportMutation = useMutation({
    mutationFn: () => shopifyService.triggerFullExport({
      testMode,
      dryRun,
      supplierIds: selectedSuppliers.length > 0 ? selectedSuppliers : undefined,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shopify-mappings'] });
    },
  });

  const inventoryMutation = useMutation({
    mutationFn: () => shopifyService.triggerInventorySync(
      selectedSuppliers.length > 0 ? selectedSuppliers : undefined
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shopify-mappings'] });
    },
  });

  const suppliers = [
    { id: 'dreamlove', name: 'Dreamlove' },
    { id: 'matterhorn', name: 'Matterhorn' },
    { id: 'mwgrosshandel', name: 'MW Grosshandel' },
  ];

  const toggleSupplier = (supplierId: string) => {
    setSelectedSuppliers(prev =>
      prev.includes(supplierId)
        ? prev.filter(id => id !== supplierId)
        : [...prev, supplierId]
    );
  };

  return (
    <div className="space-y-6">
      {/* Connection Status */}
      <div className="bg-white shadow rounded-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-medium text-gray-900 flex items-center">
            <Store className="h-5 w-5 mr-2" />
            Shopify Verbindung
          </h2>
          {isTestingConnection ? (
            <span className="text-gray-500">Teste...</span>
          ) : connectionStatus?.success ? (
            <span className="flex items-center text-green-600">
              <Check className="h-5 w-5 mr-1" />
              Verbunden mit {connectionStatus.shopInfo?.name}
            </span>
          ) : (
            <span className="flex items-center text-red-600">
              <X className="h-5 w-5 mr-1" />
              Nicht verbunden
            </span>
          )}
        </div>
        {connectionStatus?.shopInfo?.locations && (
          <div className="text-sm text-gray-500">
            Standorte: {connectionStatus.shopInfo.locations.join(', ')}
          </div>
        )}
        {!connectionStatus?.success && connectionStatus?.message && (
          <div className="mt-2 text-sm text-red-600 flex items-center">
            <AlertCircle className="h-4 w-4 mr-1" />
            {connectionStatus.message}
          </div>
        )}
      </div>

      {/* Export Progress */}
      {exportProgress && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <h3 className="text-lg font-medium text-blue-900 mb-3">Export aktiv</h3>
          <div className="flex justify-between items-center mb-1">
            <span className="text-sm font-medium text-gray-700">
              Fortschritt
            </span>
            <span className="text-sm text-gray-500">
              {exportProgress.current || 0} / {exportProgress.total || 0}
            </span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2">
            <div
              className="bg-blue-600 h-2 rounded-full transition-all duration-300"
              style={{ width: `${exportProgress.total ? (exportProgress.current / exportProgress.total) * 100 : 0}%` }}
            />
          </div>
          {exportProgress.message && (
            <p className="text-xs text-gray-500 mt-1">{exportProgress.message}</p>
          )}
        </div>
      )}

      {/* Export Controls */}
      <div className="bg-white shadow rounded-lg p-6">
        <h2 className="text-lg font-medium text-gray-900 mb-4">
          Shopify Export
        </h2>

        {/* Supplier Selection */}
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Lieferanten (leer = alle)
          </label>
          <div className="flex flex-wrap gap-2">
            {suppliers.map(supplier => (
              <button
                key={supplier.id}
                onClick={() => toggleSupplier(supplier.id)}
                className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                  selectedSuppliers.includes(supplier.id)
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {supplier.name}
              </button>
            ))}
          </div>
        </div>

        {/* Options */}
        <div className="mb-6 flex gap-4">
          <label className="flex items-center">
            <input
              type="checkbox"
              checked={testMode}
              onChange={(e) => setTestMode(e.target.checked)}
              className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="ml-2 text-sm text-gray-700">Test-Modus (max. 10 Produkte)</span>
          </label>
          <label className="flex items-center">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
              className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="ml-2 text-sm text-gray-700">Dry-Run (keine API-Aufrufe)</span>
          </label>
        </div>

        {/* Export Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="border rounded-lg p-4">
            <div className="flex items-center mb-2">
              <Upload className="h-5 w-5 text-green-600 mr-2" />
              <h3 className="font-medium text-gray-900">Vollstaendiger Sync</h3>
            </div>
            <p className="text-sm text-gray-500 mb-3">
              Erstellt neue Produkte und aktualisiert bestehende (inkl. Varianten)
            </p>
            <button
              onClick={() => fullExportMutation.mutate()}
              disabled={fullExportMutation.isPending || !connectionStatus?.success}
              className="w-full inline-flex justify-center items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-50"
            >
              {fullExportMutation.isPending ? (
                <>
                  <RefreshCw className="animate-spin h-4 w-4 mr-2" />
                  Exportiere...
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 mr-2" />
                  Full Sync starten
                </>
              )}
            </button>
          </div>

          <div className="border rounded-lg p-4">
            <div className="flex items-center mb-2">
              <Package className="h-5 w-5 text-blue-600 mr-2" />
              <h3 className="font-medium text-gray-900">Nur Lagerbestand</h3>
            </div>
            <p className="text-sm text-gray-500 mb-3">
              Aktualisiert nur den Lagerbestand bereits synchronisierter Produkte
            </p>
            <button
              onClick={() => inventoryMutation.mutate()}
              disabled={inventoryMutation.isPending || !connectionStatus?.success}
              className="w-full inline-flex justify-center items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
            >
              {inventoryMutation.isPending ? (
                <>
                  <RefreshCw className="animate-spin h-4 w-4 mr-2" />
                  Aktualisiere...
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Inventory Sync
                </>
              )}
            </button>
          </div>
        </div>

        {/* Result Messages */}
        {fullExportMutation.isSuccess && (
          <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded-md">
            <p className="text-sm text-green-800">{fullExportMutation.data?.message}</p>
          </div>
        )}
        {inventoryMutation.isSuccess && (
          <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded-md">
            <p className="text-sm text-green-800">{inventoryMutation.data?.message}</p>
          </div>
        )}
        {(fullExportMutation.isError || inventoryMutation.isError) && (
          <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-md">
            <p className="text-sm text-red-800">
              Export fehlgeschlagen. Bitte Logs pruefen.
            </p>
          </div>
        )}
      </div>

      {/* Mappings Table */}
      <div className="bg-white shadow rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-medium text-gray-900">
            Synchronisierte Produkte ({mappings?.total || 0})
          </h2>
        </div>
        {isMappingsLoading ? (
          <div className="p-8 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          </div>
        ) : (
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  PIM SKU
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Shopify Handle
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Zuletzt synchronisiert
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Link
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {mappings?.mappings?.map((mapping: any) => (
                <tr key={mapping.id}>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                    {mapping.pimSku}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {mapping.shopifyHandle}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {mapping.lastSyncedAt
                      ? format(new Date(mapping.lastSyncedAt), 'dd.MM.yyyy HH:mm')
                      : '-'}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm">
                    {mapping.shopifyHandle && (
                      <a
                        href={`https://digifun.store/products/${mapping.shopifyHandle}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-800 flex items-center"
                      >
                        <ExternalLink className="h-4 w-4 mr-1" />
                        Oeffnen
                      </a>
                    )}
                  </td>
                </tr>
              ))}
              {(!mappings?.mappings || mappings.mappings.length === 0) && (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-gray-500">
                    Noch keine Produkte synchronisiert
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
