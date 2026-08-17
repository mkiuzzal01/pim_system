import axios from 'axios';

const API_BASE_URL = '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle auth errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const isLoginRequest = error.config?.url?.includes('/auth/login');
    if (error.response?.status === 401 && !isLoginRequest) {
      localStorage.removeItem('access_token');
      window.location.href = '/';
    }
    return Promise.reject(error);
  }
);

// Auth Service
export const authService = {
  login: async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    localStorage.setItem('access_token', response.data.access_token);
    return response.data;
  },

  logout: () => {
    localStorage.removeItem('access_token');
  },

  validateToken: async () => {
    try {
      await api.get('/auth/profile');
      return true;
    } catch {
      return false;
    }
  },

  getProfile: async () => {
    const response = await api.get('/auth/profile');
    return response.data;
  },
};

// Products Service
export const productsService = {
  getAll: async (params?: any) => {
    const response = await api.get('/products', { params });
    return response.data;
  },

  getById: async (id: string) => {
    const response = await api.get(`/products/${id}`);
    return response.data;
  },

  update: async (id: string, data: any) => {
    const response = await api.put(`/products/${id}`, data);
    return response.data;
  },

  toggleActive: async (id: string) => {
    const response = await api.post(`/products/${id}/toggle-active`);
    return response.data;
  },

  bulkToggleActive: async (productIds: string[], isActive: boolean) => {
    const response = await api.post('/products/bulk/toggle-active', {
      productIds,
      isActive,
    });
    return response.data;
  },

  getStatistics: async () => {
    const response = await api.get('/products/statistics');
    return response.data;
  },
};

// Import Service
export const importService = {
  triggerImport: async (supplierId: string) => {
    const response = await api.post(`/imports/trigger/${supplierId}`);
    return response.data;
  },

  getHistory: async (supplierId?: string) => {
    const response = await api.get('/imports/history', {
      params: { supplierId },
    });
    return response.data;
  },

  getAuditHistory: async (productId: string) => {
    const response = await api.get(`/imports/audit/product/${productId}`);
    return response.data;
  },

  getRecentChanges: async (limit = 50) => {
    const response = await api.get('/imports/audit/recent', {
      params: { limit },
    });
    return response.data;
  },
};

export type MarketplaceExportType =
  | 'galaxus'
  | 'nalda'
  | 'temu'
  | 'trendyol'
  | 'aboutyou'
  | 'aboutyou_stock'
  | 'amazon'
  | 'amorubi';

export interface ExportHistoryEntry {
  id: string;
  type: string;
  success: boolean;
  status?: string;
  message: string;
  startTime?: string;
  startedAt?: string;
  endedAt?: string;
  duration?: number;
  totalProducts?: number;
  successfulProducts?: number;
  failedProducts?: number;
  filePath?: string;
  error?: string;
}

export interface ExportTypeStats {
  total: number;
  successful: number;
  failed: number;
  lastExport: ExportHistoryEntry | null;
}

export interface ExportStatistics {
  total: number;
  last24h: number;
  successful: number;
  failed: number;
  byType: Record<string, ExportTypeStats>;
  lastExport: ExportHistoryEntry | null;
}

export interface ExportChannelOverview {
  id: string;
  name: string;
  configured: boolean;
  mode: string;
  stats: ExportTypeStats;
  lastExport: ExportHistoryEntry | null;
}

export interface ExportOverview {
  products: { total: number; active: number };
  exportStats: ExportStatistics;
  channels: ExportChannelOverview[];
  recentExports: ExportHistoryEntry[];
}

// Export Service
export const exportService = {
  triggerExport: async (type: MarketplaceExportType, uploadToSftp?: boolean) => {
    const params = uploadToSftp ? `?uploadToSftp=true` : '';
    const response = await api.post(`/exports/trigger/${type}${params}`, {});
    return response.data;
  },

  downloadNaldaCsv: async (filename: string) => {
    const response = await api.get(`/exports/nalda/download/${filename}`, {
      responseType: 'blob',
    });

    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  testTrendyol: async () => {
    const response = await api.get('/exports/trendyol/test');
    return response.data;
  },

  testAmazon: async () => {
    const response = await api.get('/exports/amazon/test');
    return response.data;
  },

  getHistory: async (type?: string) => {
    const response = await api.get('/exports/history', {
      params: { type },
    });
    return response.data;
  },

  getStatistics: async () => {
    const response = await api.get('/exports/statistics');
    return response.data as ExportStatistics;
  },

  getOverview: async () => {
    const response = await api.get('/exports/overview');
    return response.data as ExportOverview;
  },
};

// Shopify Service
export const shopifyService = {
  triggerFullExport: async (options?: { testMode?: boolean; dryRun?: boolean; supplierIds?: string[] }) => {
    const params = new URLSearchParams();
    if (options?.testMode) params.append('testMode', 'true');
    if (options?.dryRun) params.append('dryRun', 'true');
    if (options?.supplierIds?.length) params.append('supplierIds', options.supplierIds.join(','));
    const queryString = params.toString() ? `?${params.toString()}` : '';
    const response = await api.post(`/exports/shopify/full${queryString}`, {});
    return response.data;
  },

  triggerInventorySync: async (supplierIds?: string[]) => {
    const params = supplierIds?.length ? `?supplierIds=${supplierIds.join(',')}` : '';
    const response = await api.post(`/exports/shopify/inventory${params}`, {});
    return response.data;
  },

  getMappings: async (limit?: number, offset?: number) => {
    const response = await api.get('/exports/shopify/mappings', {
      params: { limit, offset },
    });
    return response.data;
  },

  testConnection: async () => {
    const response = await api.get('/exports/shopify/test');
    return response.data;
  },
};

// Categories Service
export const categoriesService = {
  getAll: async () => {
    const response = await api.get('/categories');
    return response.data;
  },

  getTree: async () => {
    const response = await api.get('/categories/tree');
    return response.data;
  },

  create: async (data: any) => {
    const response = await api.post('/categories', data);
    return response.data;
  },

  update: async (id: string, data: any) => {
    const response = await api.put(`/categories/${id}`, data);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/categories/${id}`);
    return response.data;
  },
};

// Suppliers Service
export const suppliersService = {
  getAll: async () => {
    const response = await api.get('/suppliers');
    return response.data;
  },

  getOne: async (id: string) => {
    const response = await api.get(`/suppliers/${id}`);
    return response.data;
  },

  updatePricing: async (id: string, pricingRules: {
    multiplier?: number;
    margin?: number;
    minPrice?: number;
  }) => {
    const response = await api.put(`/suppliers/${id}/pricing`, pricingRules);
    return response.data;
  },
};

// eMAG Service
export const emagService = {
  downloadXlsx: async (limit?: number) => {
    const params = limit ? `?limit=${limit}` : '';
    const response = await api.get(`/exports/emag/download${params}`, {
      responseType: 'blob',
    });

    // Create download link
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement('a');
    link.href = url;
    const date = new Date().toISOString().split('T')[0];
    link.setAttribute('download', `emag_products_${date}.xlsx`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  downloadSplitZip: async (options?: { limit?: number; maxSizeMB?: number; productsPerFile?: number }) => {
    const params = new URLSearchParams();
    if (options?.limit) params.append('limit', options.limit.toString());
    if (options?.maxSizeMB) params.append('maxSizeMB', options.maxSizeMB.toString());
    if (options?.productsPerFile) params.append('productsPerFile', options.productsPerFile.toString());
    const queryString = params.toString() ? `?${params.toString()}` : '';

    const response = await api.get(`/exports/emag/download-split${queryString}`, {
      responseType: 'blob',
    });

    // Get file info from headers
    const fileCount = response.headers['x-file-count'] || '?';
    const productCount = response.headers['x-product-count'] || '?';

    // Create download link
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement('a');
    link.href = url;
    const date = new Date().toISOString().split('T')[0];
    link.setAttribute('download', `emag_products_${date}_${fileCount}files.zip`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);

    return { fileCount, productCount };
  },

  testConnection: async () => {
    const response = await api.get('/exports/emag/test');
    return response.data;
  },

  getCategories: async () => {
    const response = await api.get('/exports/emag/categories');
    return response.data;
  },

  getSettings: async () => {
    const response = await api.get('/exports/emag/settings');
    return response.data;
  },

  updateSettings: async (settings: {
    exchangeRate: number;
    margin: number;
    minPrice: number;
  }) => {
    const response = await api.put('/exports/emag/settings', settings);
    return response.data;
  },
};

// Discounts Service
export const discountsService = {
  getAll: async () => {
    const response = await api.get('/discounts');
    return response.data;
  },

  getActive: async (supplierId?: string) => {
    const response = await api.get('/discounts/active', {
      params: { supplierId },
    });
    return response.data;
  },

  create: async (data: {
    name: string;
    minPrice: number;
    maxPrice?: number | null;
    discountPercent: number;
    supplierId?: string | null;
    isActive?: boolean;
  }) => {
    const response = await api.post('/discounts', data);
    return response.data;
  },

  update: async (id: string, data: {
    name?: string;
    minPrice?: number;
    maxPrice?: number | null;
    discountPercent?: number;
    supplierId?: string | null;
    isActive?: boolean;
  }) => {
    const response = await api.put(`/discounts/${id}`, data);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/discounts/${id}`);
    return response.data;
  },

  toggleActive: async (id: string) => {
    const response = await api.post(`/discounts/${id}/toggle-active`);
    return response.data;
  },

  calculateDiscount: async (price: number, supplierId?: string) => {
    const response = await api.get('/discounts/calculate', {
      params: { price, supplierId },
    });
    return response.data;
  },
};

export default api;