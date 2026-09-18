import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { importService } from '../lib/api';
import { RefreshCw, Check, X, Clock, Wifi, WifiOff, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';
import { useImportProgress } from '../hooks/useImportProgress';
import ImportProgressBar from '../components/ImportProgressBar';
import ErrorDetailsModal from '../components/ErrorDetailsModal';

export default function ImportPage() {
  const queryClient = useQueryClient();
  const [selectedSupplier, setSelectedSupplier] = useState('');
  const [errorModalData, setErrorModalData] = useState<{
    isOpen: boolean;
    supplierId: string;
    totalErrors: number;
    errorDetails: any[];
    importDate: string;
  }>({
    isOpen: false,
    supplierId: '',
    totalErrors: 0,
    errorDetails: [],
    importDate: '',
  });
  const { connected, activeImports, subscribeToImport } = useImportProgress();

  const { data: history, isLoading } = useQuery({
    queryKey: ['import-history', selectedSupplier],
    queryFn: () => importService.getHistory(selectedSupplier || undefined),
  });

  const importMutation = useMutation({
    mutationFn: (supplierId: string) => importService.triggerImport(supplierId),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['import-history'] });
      // Subscribe to the new import's progress
      if (data?.id) {
        subscribeToImport(data.id);
      }
    },
  });

  const suppliers = [
    { id: 'dreamlove', name: 'Dreamlove', country: 'Spain' },
    { id: 'matterhorn', name: 'Matterhorn Moda', country: 'Poland' },
    { id: 'mwgrosshandel', name: 'MW Grosshandel', country: 'Poland' },
  ];

  const handleImport = (supplierId: string) => {
    if (confirm(`Start import for ${supplierId}?`)) {
      importMutation.mutate(supplierId);
    }
  };

  const handleShowErrors = (log: any) => {
    setErrorModalData({
      isOpen: true,
      supplierId: log.supplierId,
      totalErrors: log.errors || 0,
      errorDetails: log.errorDetails || [],
      importDate: format(new Date(log.startedAt), 'dd.MM.yyyy HH:mm'),
    });
  };

  const closeErrorModal = () => {
    setErrorModalData(prev => ({ ...prev, isOpen: false }));
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'COMPLETED':
        return <Check className="h-5 w-5 text-green-500" />;
      case 'FAILED':
        return <X className="h-5 w-5 text-red-500" />;
      case 'PROCESSING':
        return <RefreshCw className="h-5 w-5 text-blue-500 animate-spin" />;
      default:
        return <Clock className="h-5 w-5 text-gray-500" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* WebSocket Connection Status */}
      <div className="flex items-center justify-end space-x-2 text-sm">
        {connected ? (
          <>
            <Wifi className="h-4 w-4 text-green-500" />
            <span className="text-green-600">Live updates connected</span>
          </>
        ) : (
          <>
            <WifiOff className="h-4 w-4 text-red-500" />
            <span className="text-red-600">Live updates disconnected</span>
          </>
        )}
      </div>

      {/* Active Imports */}
      {activeImports.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-lg font-medium text-gray-900">Active Imports</h3>
          {activeImports.map((importProgress) => (
            <ImportProgressBar key={importProgress.importId} progress={importProgress} />
          ))}
        </div>
      )}

      <div className="bg-white shadow rounded-lg p-6">
        <h2 className="text-lg font-medium text-gray-900 mb-4">
          Manual Import
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {suppliers.map((supplier) => (
            <div
              key={supplier.id}
              className="border rounded-lg p-4 hover:shadow-md transition-shadow"
            >
              <h3 className="font-medium text-gray-900">{supplier.name}</h3>
              <p className="text-sm text-gray-500 mb-3">{supplier.country}</p>
              <button
                onClick={() => handleImport(supplier.id)}
                disabled={importMutation.isPending}
                className="w-full inline-flex justify-center items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                Start Import
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white shadow rounded-lg">
        <div className="px-4 py-5 sm:p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-lg font-medium text-gray-900">
              Import History
            </h2>
            <select
              className="rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              value={selectedSupplier}
              onChange={(e) => setSelectedSupplier(e.target.value)}
            >
              <option value="">All Suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {isLoading ? (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Supplier
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Started
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Duration
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Products
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Results
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {history?.map((log: any) => (
                    <tr key={log.id}>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {getStatusIcon(log.status)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {log.supplierId}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {format(new Date(log.startedAt), 'dd.MM.yyyy HH:mm')}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {log.completedAt
                          ? `${Math.round(
                              (new Date(log.completedAt).getTime() -
                                new Date(log.startedAt).getTime()) /
                                1000
                            )}s`
                          : '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {log.totalProducts || 0}
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-500">
                        <div>
                          <span className="text-green-600">
                            {log.imported || 0} new
                          </span>
                          ,{' '}
                          <span className="text-blue-600">
                            {log.updated || 0} updated
                          </span>
                          ,{' '}
                          <span className="text-red-600">
                            {log.deactivated || 0} deactivated
                          </span>
                          {log.errors > 0 && (
                            <>
                              ,{' '}
                              <button
                                onClick={() => handleShowErrors(log)}
                                className="inline-flex items-center text-red-600 font-semibold hover:text-red-800 hover:underline"
                              >
                                <AlertCircle className="h-4 w-4 mr-1" />
                                {log.errors} error{log.errors !== 1 ? 's' : ''}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ErrorDetailsModal
        isOpen={errorModalData.isOpen}
        onClose={closeErrorModal}
        supplierId={errorModalData.supplierId}
        totalErrors={errorModalData.totalErrors}
        errorDetails={errorModalData.errorDetails}
        importDate={errorModalData.importDate}
      />
    </div>
  );
}