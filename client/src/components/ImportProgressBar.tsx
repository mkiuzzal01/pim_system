import React from 'react';
import { CheckCircle, XCircle, Loader, Download, FileText, Database } from 'lucide-react';
import { ImportProgress } from '../hooks/useImportProgress';

interface ImportProgressBarProps {
  progress: ImportProgress;
}

const ImportProgressBar: React.FC<ImportProgressBarProps> = ({ progress }) => {
  const getStatusIcon = () => {
    switch (progress.status) {
      case 'downloading':
        return <Download className="h-5 w-5 animate-pulse text-blue-500" />;
      case 'parsing':
        return <FileText className="h-5 w-5 animate-pulse text-yellow-500" />;
      case 'importing':
        return <Database className="h-5 w-5 animate-pulse text-indigo-500" />;
      case 'completed':
        return <CheckCircle className="h-5 w-5 text-green-500" />;
      case 'failed':
        return <XCircle className="h-5 w-5 text-red-500" />;
      default:
        return <Loader className="h-5 w-5 animate-spin text-gray-500" />;
    }
  };

  const getStatusColor = () => {
    switch (progress.status) {
      case 'downloading':
        return 'bg-blue-500';
      case 'parsing':
        return 'bg-yellow-500';
      case 'importing':
        return 'bg-indigo-500';
      case 'completed':
        return 'bg-green-500';
      case 'failed':
        return 'bg-red-500';
      default:
        return 'bg-gray-500';
    }
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center space-x-2">
          {getStatusIcon()}
          <span className="font-medium text-gray-900">
            {progress.supplierId.charAt(0).toUpperCase() + progress.supplierId.slice(1)}
          </span>
          <span className="text-sm text-gray-500">
            {progress.status === 'importing' && progress.current && progress.total
              ? `(${progress.current} / ${progress.total})`
              : ''}
          </span>
        </div>
        {progress.percentage !== undefined && (
          <span className="text-sm font-medium text-gray-700">
            {progress.percentage}%
          </span>
        )}
      </div>

      <div className="text-sm text-gray-600 mb-2">{progress.message}</div>

      {progress.percentage !== undefined && (
        <div className="w-full bg-gray-200 rounded-full h-2 mb-2">
          <div
            className={`h-2 rounded-full transition-all duration-300 ${getStatusColor()}`}
            style={{ width: `${Math.min(progress.percentage, 100)}%` }}
          />
        </div>
      )}

      {progress.details && (
        <div className="grid grid-cols-4 gap-2 text-xs mt-3 pt-3 border-t">
          {progress.details.imported !== undefined && (
            <div className="flex flex-col">
              <span className="text-gray-500">Imported</span>
              <span className="font-semibold text-green-600">
                {progress.details.imported}
              </span>
            </div>
          )}
          {progress.details.updated !== undefined && (
            <div className="flex flex-col">
              <span className="text-gray-500">Updated</span>
              <span className="font-semibold text-blue-600">
                {progress.details.updated}
              </span>
            </div>
          )}
          {progress.details.errors !== undefined && progress.details.errors > 0 && (
            <div className="flex flex-col">
              <span className="text-gray-500">Errors</span>
              <span className="font-semibold text-red-600">
                {progress.details.errors}
              </span>
            </div>
          )}
          {progress.details.deactivated !== undefined && progress.details.deactivated > 0 && (
            <div className="flex flex-col">
              <span className="text-gray-500">Deactivated</span>
              <span className="font-semibold text-orange-600">
                {progress.details.deactivated}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ImportProgressBar;