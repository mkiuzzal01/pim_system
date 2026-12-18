import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  exportService,
  emagService,
  type ExportHistoryEntry,
} from '../lib/api';
import {
  Upload,
  Check,
  X,
  FileText,
  Cloud,
  Package,
  ShoppingCart,
  ChevronLeft,
  ChevronRight,
  Download,
  Archive,
  RefreshCw,
  Database,
  AlertCircle,
} from 'lucide-react';
import { format } from 'date-fns';
import { createAuthenticatedSocket } from '../lib/socket';

const ITEMS_PER_PAGE = 20;

export default function ExportPage() {
  const queryClient = useQueryClient();
  const [selectedType, setSelectedType] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [exportProgress, setExportProgress] = useState<Record<string, any>>({});
  const [emagDownloading, setEmagDownloading] = useState(false);
  const [emagZipDownloading, setEmagZipDownloading] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [connectionTest, setConnectionTest] = useState<Record<string, string>>(
    {},
  );

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      return;
    }

    const socket = createAuthenticatedSocket('exports');

    socket.on('export:progress', (data: any) => {
      setExportProgress((prev) => ({
        ...prev,
        [data.exportType]: data,
      }));
    });

    socket.on('export:complete', (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['export-history'] });
      queryClient.invalidateQueries({ queryKey: ['export-stats'] });
      queryClient.invalidateQueries({ queryKey: ['export-overview'] });
      setExportProgress((prev) => {
        const updated = { ...prev };
        delete updated[data.exportType];
        return updated;
      });
    });

    socket.on('export:failed', (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['export-history'] });
      queryClient.invalidateQueries({ queryKey: ['export-stats'] });
      queryClient.invalidateQueries({ queryKey: ['export-overview'] });
      setExportProgress((prev) => {
        const updated = { ...prev };
        delete updated[data.exportType];
        return updated;
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [queryClient]);

  const {
    data: overview,
    isLoading: overviewLoading,
    refetch: refetchOverview,
  } = useQuery({
    queryKey: ['export-overview'],
    queryFn: () => exportService.getOverview(),
    refetchInterval: 30000,
  });

  const {
    data: history,
    isLoading,
    refetch: refetchHistory,
  } = useQuery({
    queryKey: ['export-history', selectedType],
    queryFn: () => exportService.getHistory(selectedType || undefined),
  });

  const stats = overview?.exportStats;

  const exportMutation = useMutation({
    mutationFn: ({
      type,
      uploadToSftp,
    }: {
      type: string;
      uploadToSftp?: boolean;
    }) => exportService.triggerExport(type as any, uploadToSftp),
    onSuccess: () => {
      setExportError(null);
      queryClient.invalidateQueries({ queryKey: ['export-history'] });
      queryClient.invalidateQueries({ queryKey: ['export-stats'] });
      queryClient.invalidateQueries({ queryKey: ['export-overview'] });
    },
    onError: (err: any) => {
      setExportError(
        err.response?.data?.message || err.message || 'Export failed',
      );
    },
  });

  const exportTypes = [
    {
      id: 'galaxus',
      name: 'Galaxus.ch',
      description: 'CSV (excl. VAT) — optional SFTP upload',
      icon: Cloud,
      color: 'blue',
      uploadToSftp: true,
    },
    {
      id: 'nalda',
      name: 'Nalda.ch',
      description: 'Galaxus-format CSV, prices incl. VAT',
      icon: Cloud,
      color: 'indigo',
      uploadToSftp: true,
    },
    {
      id: 'trendyol',
      name: 'Trendyol.com',
      description: 'API v3.0 EU (or Excel if API not configured)',
      icon: FileText,
      color: 'purple',
    },
    {
      id: 'aboutyou',
      name: 'AboutYou.com',
      description: 'Partner API product sync',
      icon: Package,
      color: 'pink',
      uploadToSftp: true,
    },
    {
      id: 'temu',
      name: 'TEMU.com (EU)',
      description: 'TEMU EU Open API',
      icon: Package,
      color: 'green',
    },
    {
      id: 'amazon',
      name: 'Amazon.com (SP-API EU)',
      description: 'Listings Items API (configure LWA tokens)',
      icon: ShoppingCart,
      color: 'orange',
    },
    {
      id: 'amorubi',
      name: 'Amorubi (WooCommerce)',
      description: 'Stock, status, prices sync',
      icon: ShoppingCart,
      color: 'gray',
    },
  ];

  const handleExport = (type: string, uploadToSftp?: boolean) => {
    if (confirm(`Start ${type} export?`)) {
      exportMutation.mutate({ type, uploadToSftp });
    }
  };

  const handleRefresh = () => {
    refetchOverview();
    refetchHistory();
  };

  const handleTestConnection = async (channelId: string) => {
    setConnectionTest((prev) => ({ ...prev, [channelId]: 'testing...' }));
    try {
      let result: { success?: boolean; message?: string };
      if (channelId === 'trendyol') {
        result = await exportService.testTrendyol();
      } else if (channelId === 'amazon') {
        result = await exportService.testAmazon();
      } else {
        setConnectionTest((prev) => ({
          ...prev,
          [channelId]: 'No test endpoint',
        }));
        return;
      }
      setConnectionTest((prev) => ({
        ...prev,
        [channelId]: result.success ? 'OK' : result.message || 'Failed',
      }));
    } catch (err: any) {
      setConnectionTest((prev) => ({
        ...prev,
        [channelId]: err.response?.data?.message || 'Connection failed',
      }));
    }
  };

  const channelConfigured = (id: string) =>
    overview?.channels.find((c) => c.id === id)?.configured ?? false;

  const handleEmagDownload = async () => {
    setEmagDownloading(true);
    try {
      await emagService.downloadXlsx();
    } catch (error) {
      console.error('eMAG download failed:', error);
      alert('Download failed. Please try again.');
    } finally {
      setEmagDownloading(false);
    }
  };

  const handleEmagZipDownload = async () => {
    setEmagZipDownloading(true);
    try {
      const result = await emagService.downloadSplitZip();
      console.log(
        `Downloaded ZIP with ${result.fileCount} files containing ${result.productCount} products`,
      );
    } catch (error) {
      console.error('eMAG ZIP download failed:', error);
      alert('Download failed. Please try again.');
    } finally {
      setEmagZipDownloading(false);
    }
  };

  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);

  const handleDownloadNaldaFile = async (filePath: string) => {
    const filename = filePath.split(/[\\/]/).pop();
    if (!filename) return;
    setDownloadingFile(filename);
    try {
      await exportService.downloadNaldaCsv(filename);
    } catch (error) {
      console.error('Failed to download Nalda file:', error);
      alert('Failed to download file. Please try again.');
    } finally {
      setDownloadingFile(null);
    }
  };

  const getStatusIcon = (success: boolean) => {
    return success ? (
      <Check className="h-5 w-5 text-green-500" />
    ) : (
      <X className="h-5 w-5 text-red-500" />
    );
  };

  const getColorClass = (color: string) => {
    const colors = {
      blue: 'bg-blue-600 hover:bg-blue-700',
      indigo: 'bg-indigo-600 hover:bg-indigo-700',
      green: 'bg-green-600 hover:bg-green-700',
      purple: 'bg-purple-600 hover:bg-purple-700',
      pink: 'bg-pink-600 hover:bg-pink-700',
      orange: 'bg-orange-600 hover:bg-orange-700',
      gray: 'bg-gray-600 hover:bg-gray-700',
    };
    return colors[color as keyof typeof colors] || colors.blue;
  };

  const historyRows: ExportHistoryEntry[] = history || [];

  return (
    <div className="space-y-6">
      <div className="bg-white shadow rounded-lg p-6">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-medium text-gray-900">
            Export dashboard
          </h2>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center text-sm text-gray-600 hover:text-gray-900"
          >
            <RefreshCw className="h-4 w-4 mr-1" />
            Refresh
          </button>
        </div>
        {overviewLoading ? (
          <div className="text-center py-4">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto" />
          </div>
        ) : overview ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="border rounded-lg p-4 flex items-start gap-3">
              <Database className="h-8 w-8 text-blue-500 shrink-0" />
              <div>
                <p className="text-sm text-gray-500">Products in PIM</p>
                <p className="text-2xl font-semibold text-gray-900">
                  {overview.products.total}
                </p>
                <p className="text-xs text-gray-500">
                  {overview.products.active} active
                </p>
              </div>
            </div>
            <div className="border rounded-lg p-4">
              <p className="text-sm text-gray-500">Exports (24h)</p>
              <p className="text-2xl font-semibold text-gray-900">
                {overview.exportStats.last24h}
              </p>
              <p className="text-xs text-gray-500">
                {overview.exportStats.successful} ok /{' '}
                {overview.exportStats.failed} failed (all time)
              </p>
            </div>
            <div className="border rounded-lg p-4">
              <p className="text-sm text-gray-500">Channels configured</p>
              <p className="text-2xl font-semibold text-gray-900">
                {overview.channels.filter((c) => c.configured).length} /{' '}
                {overview.channels.length}
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {exportError && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex gap-2">
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
          <p className="text-sm text-red-800">{exportError}</p>
        </div>
      )}

      {/* Export Progress */}
      {Object.keys(exportProgress).length > 0 && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
          <h3 className="text-lg font-medium text-yellow-900 mb-3">
            Active Exports
          </h3>
          {Object.entries(exportProgress).map(
            ([type, progress]: [string, any]) => (
              <div key={type} className="mb-3">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-sm font-medium text-gray-700">
                    {type.toUpperCase()} Export
                  </span>
                  <span className="text-sm text-gray-500">
                    {progress.current || 0} / {progress.total || 0}
                  </span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2">
                  <div
                    className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                    style={{
                      width: `${progress.total ? (progress.current / progress.total) * 100 : 0}%`,
                    }}
                  />
                </div>
                {progress.message && (
                  <p className="text-xs text-gray-500 mt-1">
                    {progress.message}
                  </p>
                )}
              </div>
            ),
          )}
        </div>
      )}

      {/* Export Stats */}
      {stats && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {exportTypes.map((type) => {
            const typeStats = stats.byType[type.id];
            return (
              <div
                key={type.id}
                className="bg-white overflow-hidden shadow rounded-lg"
              >
                <div className="px-4 py-5 sm:p-6">
                  <dt className="text-sm font-medium text-gray-500 truncate">
                    {type.name} Exports
                  </dt>
                  <dd className="mt-1 flex items-baseline justify-between">
                    <div className="text-2xl font-semibold text-gray-900">
                      {typeStats?.successful || 0} / {typeStats?.total || 0}
                    </div>
                    {typeStats?.lastExport?.startTime && (
                      <div className="text-sm text-gray-500">
                        Last:{' '}
                        {format(
                          new Date(typeStats.lastExport.startTime),
                          'dd.MM HH:mm',
                        )}
                      </div>
                    )}
                  </dd>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Manual Export */}
      <div className="bg-white shadow rounded-lg p-6">
        <h2 className="text-lg font-medium text-gray-900 mb-4">
          Manual Export
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {exportTypes.map((type) => {
            const Icon = type.icon;
            return (
              <div
                key={type.id}
                className="border rounded-lg p-4 hover:shadow-md transition-shadow"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center">
                    <Icon className="h-6 w-6 text-gray-400 mr-2" />
                    <h3 className="font-medium text-gray-900">{type.name}</h3>
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      channelConfigured(type.id)
                        ? 'bg-green-100 text-green-800'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {channelConfigured(type.id)
                      ? 'Configured'
                      : 'Not configured'}
                  </span>
                </div>
                {/*    <p className="text-sm text-gray-500 mb-3">{type.description}</p> */}
                {(type.id === 'trendyol' || type.id === 'amazon') && (
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleTestConnection(type.id)}
                      className="text-xs text-blue-600 hover:text-blue-800"
                    >
                      Test connection
                    </button>
                    {connectionTest[type.id] && (
                      <span className="text-xs text-gray-500 truncate">
                        {connectionTest[type.id]}
                      </span>
                    )}
                  </div>
                )}
                <button
                  onClick={() =>
                    handleExport(
                      type.id,
                      (type as { uploadToSftp?: boolean }).uploadToSftp,
                    )
                  }
                  disabled={exportMutation.isPending}
                  className={`w-full inline-flex justify-center items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md text-white ${getColorClass(
                    type.color,
                  )} focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50`}
                >
                  <Upload className="mr-2 h-4 w-4" />
                  Start Export
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* eMAG Download */}
      <div className="bg-white shadow rounded-lg p-6">
        <h2 className="text-lg font-medium text-gray-900 mb-4">eMAG Export</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-2xl">
          {/* Single XLSX Download */}
          <div className="border rounded-lg p-4">
            <div className="flex items-center mb-3">
              <FileText className="h-6 w-6 text-gray-400 mr-2" />
              <h3 className="font-medium text-gray-900">Single XLSX</h3>
            </div>
            <p className="text-sm text-gray-500 mb-3">
              Download all products in one XLSX file
            </p>
            <button
              onClick={handleEmagDownload}
              disabled={emagDownloading}
              className="w-full inline-flex justify-center items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 disabled:opacity-50"
            >
              {emagDownloading ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                  Generating...
                </>
              ) : (
                <>
                  <Download className="mr-2 h-4 w-4" />
                  Download XLSX
                </>
              )}
            </button>
          </div>

          {/* Split ZIP Download */}
          <div className="border rounded-lg p-4 border-green-200 bg-green-50">
            <div className="flex items-center mb-3">
              <Archive className="h-6 w-6 text-green-600 mr-2" />
              <h3 className="font-medium text-gray-900">Split ZIP (max 5MB)</h3>
            </div>
            <p className="text-sm text-gray-500 mb-3">
              Multiple XLSX files in ZIP (for eMAG 5MB upload limit)
            </p>
            <button
              onClick={handleEmagZipDownload}
              disabled={emagZipDownloading}
              className="w-full inline-flex justify-center items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-50"
            >
              {emagZipDownloading ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                  Generating...
                </>
              ) : (
                <>
                  <Archive className="mr-2 h-4 w-4" />
                  Download ZIP
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Export History */}
      <div className="bg-white shadow rounded-lg">
        <div className="px-4 py-5 sm:p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-lg font-medium text-gray-900">
              Export History
            </h2>
            <select
              className="rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              value={selectedType}
              onChange={(e) => {
                setSelectedType(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Types</option>
              {exportTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {isLoading ? (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Status
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Type
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Started
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Products
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Duration
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Message
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {historyRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-6 py-8 text-center text-sm text-gray-500"
                        >
                          No export runs yet. Start a manual export above.
                        </td>
                      </tr>
                    ) : (
                      historyRows
                        .slice(
                          (currentPage - 1) * ITEMS_PER_PAGE,
                          currentPage * ITEMS_PER_PAGE,
                        )
                        .map((log) => (
                          <tr key={log.id || `${log.type}-${log.startTime}`}>
                            <td className="px-6 py-4 whitespace-nowrap">
                              {getStatusIcon(log.success)}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                              <span className="font-medium uppercase">
                                {log.type}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                              {log.startTime
                                ? format(
                                    new Date(log.startTime),
                                    'dd.MM.yyyy HH:mm',
                                  )
                                : '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                              {log.totalProducts != null &&
                              log.totalProducts > 0
                                ? `${log.successfulProducts ?? 0}/${log.totalProducts}`
                                : '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                              {log.duration
                                ? `${Math.round(log.duration / 1000)}s`
                                : '-'}
                            </td>
                            <td className="px-6 py-4 text-sm text-gray-500">
                              <div
                                className="max-w-xs truncate"
                                title={log.message || log.error}
                              >
                                {log.message || log.error || '-'}
                              </div>
                              {log.filePath && (
                                <div className="flex items-center gap-2 mt-1">
                                  <div
                                    className="text-xs text-gray-400 truncate max-w-[180px]"
                                    title={log.filePath}
                                  >
                                    {log.filePath.split(/[\\/]/).pop()}
                                  </div>
                                  {log.type === 'nalda' && log.success && (
                                    <button
                                      onClick={() =>
                                        handleDownloadNaldaFile(log.filePath!)
                                      }
                                      disabled={
                                        downloadingFile ===
                                        log.filePath.split(/[\\/]/).pop()
                                      }
                                      className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium disabled:opacity-50"
                                      title="Download generated CSV file"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      {downloadingFile ===
                                      log.filePath.split(/[\\/]/).pop()
                                        ? 'Downloading...'
                                        : 'Download'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {historyRows.length > ITEMS_PER_PAGE && (
                <div className="flex items-center justify-between border-t border-gray-200 bg-white px-4 py-3 sm:px-6 mt-4">
                  <div className="flex flex-1 justify-between sm:hidden">
                    <button
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="relative inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Zurueck
                    </button>
                    <button
                      onClick={() =>
                        setCurrentPage((p) =>
                          Math.min(
                            Math.ceil(historyRows.length / ITEMS_PER_PAGE),
                            p + 1,
                          ),
                        )
                      }
                      disabled={
                        currentPage >=
                        Math.ceil(historyRows.length / ITEMS_PER_PAGE)
                      }
                      className="relative ml-3 inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Weiter
                    </button>
                  </div>
                  <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm text-gray-700">
                        Zeige{' '}
                        <span className="font-medium">
                          {(currentPage - 1) * ITEMS_PER_PAGE + 1}
                        </span>{' '}
                        bis{' '}
                        <span className="font-medium">
                          {Math.min(
                            currentPage * ITEMS_PER_PAGE,
                            historyRows.length,
                          )}
                        </span>{' '}
                        von{' '}
                        <span className="font-medium">
                          {historyRows.length}
                        </span>{' '}
                        Eintraegen
                      </p>
                    </div>
                    <div>
                      <nav
                        className="isolate inline-flex -space-x-px rounded-md shadow-sm"
                        aria-label="Pagination"
                      >
                        <button
                          onClick={() =>
                            setCurrentPage((p) => Math.max(1, p - 1))
                          }
                          disabled={currentPage === 1}
                          className="relative inline-flex items-center rounded-l-md px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="h-5 w-5" />
                        </button>
                        <span className="relative inline-flex items-center px-4 py-2 text-sm font-semibold text-gray-900 ring-1 ring-inset ring-gray-300">
                          Seite {currentPage} von{' '}
                          {Math.ceil(historyRows.length / ITEMS_PER_PAGE)}
                        </span>
                        <button
                          onClick={() =>
                            setCurrentPage((p) =>
                              Math.min(
                                Math.ceil(history.length / ITEMS_PER_PAGE),
                                p + 1,
                              ),
                            )
                          }
                          disabled={
                            currentPage >=
                            Math.ceil(history.length / ITEMS_PER_PAGE)
                          }
                          className="relative inline-flex items-center rounded-r-md px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <ChevronRight className="h-5 w-5" />
                        </button>
                      </nav>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
