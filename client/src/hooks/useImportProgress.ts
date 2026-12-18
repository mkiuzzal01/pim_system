import { useEffect, useState, useRef } from 'react';
import { Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { createAuthenticatedSocket } from '../lib/socket';

export interface ImportProgress {
  importId: string;
  supplierId: string;
  status: 'downloading' | 'parsing' | 'importing' | 'completed' | 'failed';
  message: string;
  current?: number;
  total?: number;
  percentage?: number;
  details?: {
    imported?: number;
    updated?: number;
    errors?: number;
    deactivated?: number;
  };
}

export const useImportProgress = (importId?: string) => {
  const [connected, setConnected] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [activeImports, setActiveImports] = useState<Map<string, ImportProgress>>(new Map());
  const socketRef = useRef<Socket | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      return;
    }

    const socket = createAuthenticatedSocket('imports');
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('Connected to import updates');
      setConnected(true);

      // Subscribe to specific import if provided
      if (importId) {
        socket.emit('subscribe-import', importId);
      }
    });

    socket.on('disconnect', () => {
      console.log('Disconnected from import updates');
      setConnected(false);
    });

    socket.on('connected', (data) => {
      console.log('Server acknowledged connection:', data);
    });

    // Listen for progress updates
    socket.on('import-progress', (data: ImportProgress) => {
      console.log('Import progress:', data);
      setProgress(data);

      // Update active imports map
      setActiveImports((prev) => {
        const updated = new Map(prev);
        if (data.status === 'completed' || data.status === 'failed') {
          updated.delete(data.importId);

          // Invalidate import history queries to refresh the table
          // Add a small delay to ensure the database has been updated
          setTimeout(() => {
            queryClient.invalidateQueries({ queryKey: ['import-history'] });
          }, 500);
        } else {
          updated.set(data.importId, data);
        }
        return updated;
      });
    });

    // Listen for general import updates (for dashboard)
    socket.on('import-update', (data) => {
      console.log('Import update:', data);

      // Update active imports map
      setActiveImports((prev) => {
        const updated = new Map(prev);
        if (data.status === 'completed' || data.status === 'failed') {
          updated.delete(data.importId);

          // Invalidate import history queries to refresh the table
          // Add a small delay to ensure the database has been updated
          setTimeout(() => {
            queryClient.invalidateQueries({ queryKey: ['import-history'] });
          }, 500);
        } else {
          if (!updated.has(data.importId)) {
            updated.set(data.importId, {
              importId: data.importId,
              supplierId: data.supplierId,
              status: data.status,
              message: `Import ${data.status} for ${data.supplierId}`,
            });
          }
        }
        return updated;
      });
    });

    return () => {
      if (importId && socket.connected) {
        socket.emit('unsubscribe-import', importId);
      }
      socket.disconnect();
    };
  }, [importId]);

  const subscribeToImport = (id: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('subscribe-import', id);
    }
  };

  const unsubscribeFromImport = (id: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('unsubscribe-import', id);
    }
  };

  return {
    connected,
    progress,
    activeImports: Array.from(activeImports.values()),
    subscribeToImport,
    unsubscribeFromImport,
  };
};