import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import {
  ShopifyConfig,
  ShopifyProductInput,
  ShopifyProduct,
  ShopifyCollection,
  ProductCreateResponse,
  ProductUpdateResponse,
  InventorySetQuantitiesResponse,
  CollectionCreateResponse,
  LocationsQueryResponse,
} from './shopify.types';

@Injectable()
export class ShopifyApiClient {
  private readonly logger = new Logger(ShopifyApiClient.name);
  private client: AxiosInstance;
  private config: ShopifyConfig;
  private initialized = false;

  constructor(private configService: ConfigService) {
    this.initializeClient();
  }

  private initializeClient() {
    const shopName = this.configService.get<string>('SHOPIFY_SHOP_NAME');
    const accessToken = this.configService.get<string>('SHOPIFY_ACCESS_TOKEN');
    const apiVersion =
      this.configService.get<string>('SHOPIFY_API_VERSION') || '2025-01';

    if (!shopName || !accessToken) {
      this.logger.warn('Shopify credentials not configured');
      return;
    }

    this.config = {
      shopName,
      accessToken,
      apiVersion,
      locationId: this.configService.get<string>('SHOPIFY_LOCATION_ID') || '',
      margin: parseFloat(
        this.configService.get<string>('SHOPIFY_MARGIN') || '1.4',
      ),
      minPrice: parseFloat(
        this.configService.get<string>('SHOPIFY_MIN_PRICE') || '9.99',
      ),
    };

    this.client = axios.create({
      baseURL: `https://${shopName}.myshopify.com/admin/api/${apiVersion}`,
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
    });

    this.initialized = true;
    // this.logger.log(`Shopify API client initialized for shop: ${shopName}`);
  }

  isConfigured(): boolean {
    return this.initialized;
  }

  getConfig(): ShopifyConfig {
    return this.config;
  }

  // GraphQL endpoint
  async graphql<T>(query: string, variables?: Record<string, any>): Promise<T> {
    if (!this.initialized) {
      throw new Error('Shopify API client not configured');
    }

    try {
      const response = await this.client.post('/graphql.json', {
        query,
        variables,
      });

      if (response.data.errors) {
        const errorMessages = response.data.errors
          .map((e: any) => e.message)
          .join(', ');
        throw new Error(`GraphQL Error: ${errorMessages}`);
      }

      return response.data.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        this.logger.error(
          `Shopify API error: ${error.response?.status} - ${JSON.stringify(error.response?.data)}`,
        );
        throw new Error(`Shopify API error: ${error.message}`);
      }
      throw error;
    }
  }

  // Product Operations - using REST API for better compatibility
  async createProduct(
    productInput: ShopifyProductInput,
  ): Promise<ShopifyProduct> {
    // Convert GraphQL-style input to REST API format
    const restProduct: any = {
      product: {
        title: productInput.title,
        body_html: productInput.bodyHtml || '',
        vendor: productInput.vendor || '',
        product_type: productInput.productType || '',
        tags: productInput.tags?.join(', ') || '',
        status: productInput.status?.toLowerCase() || 'active',
      },
    };

    // Add images
    if (productInput.images?.length) {
      restProduct.product.images = productInput.images.map((img) => ({
        src: img.src,
      }));
    }

    // Add variants
    if (productInput.variants?.length) {
      restProduct.product.variants = productInput.variants.map((v) => ({
        sku: v.sku,
        price: v.price,
        inventory_management:
          v.inventoryManagement === 'SHOPIFY' ? 'shopify' : null,
        barcode: v.barcode || '',
        option1: v.options?.[0] || null,
        option2: v.options?.[1] || null,
        option3: v.options?.[2] || null,
      }));
    }

    // Add options
    if (productInput.options?.length) {
      restProduct.product.options = productInput.options.map((name) => ({
        name,
      }));
    }

    try {
      const response = await this.client.post('/products.json', restProduct);
      const product = response.data.product;

      // Convert to our format
      return {
        id: `gid://shopify/Product/${product.id}`,
        title: product.title,
        handle: product.handle,
        status: product.status,
        variants: {
          edges: product.variants.map((v: any) => ({
            node: {
              id: `gid://shopify/ProductVariant/${v.id}`,
              sku: v.sku,
              price: v.price,
              inventoryItem: {
                id: `gid://shopify/InventoryItem/${v.inventory_item_id}`,
              },
            },
          })),
        },
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const errorMsg = error.response?.data?.errors
          ? JSON.stringify(error.response.data.errors)
          : error.message;
        throw new Error(`Product creation failed: ${errorMsg}`);
      }
      throw error;
    }
  }

  async updateProduct(
    id: string,
    productInput: Partial<ShopifyProductInput>,
  ): Promise<ShopifyProduct> {
    const mutation = `
      mutation productUpdate($input: ProductInput!) {
        productUpdate(input: $input) {
          product {
            id
            title
            handle
            status
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const result = await this.graphql<ProductUpdateResponse>(mutation, {
      input: { id, ...productInput },
    });

    if (result.productUpdate.userErrors.length > 0) {
      const errors = result.productUpdate.userErrors
        .map((e) => `${e.field.join('.')}: ${e.message}`)
        .join(', ');
      throw new Error(`Product update failed: ${errors}`);
    }

    return result.productUpdate.product;
  }

  // Inventory Operations
  async updateInventoryLevel(
    inventoryItemId: string,
    locationId: string,
    quantity: number,
  ): Promise<void> {
    const mutation = `
      mutation inventorySetOnHandQuantities($input: InventorySetOnHandQuantitiesInput!) {
        inventorySetOnHandQuantities(input: $input) {
          inventoryAdjustmentGroup {
            createdAt
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const result = await this.graphql<InventorySetQuantitiesResponse>(
      mutation,
      {
        input: {
          reason: 'correction',
          setQuantities: [
            {
              inventoryItemId,
              locationId,
              quantity,
            },
          ],
        },
      },
    );

    if (result.inventorySetOnHandQuantities.userErrors.length > 0) {
      const errors = result.inventorySetOnHandQuantities.userErrors
        .map((e) => `${e.field.join('.')}: ${e.message}`)
        .join(', ');
      throw new Error(`Inventory update failed: ${errors}`);
    }
  }

  // Collection Operations
  async createCollection(
    title: string,
    handle?: string,
  ): Promise<ShopifyCollection> {
    const collectionHandle = handle || this.slugify(title);

    const mutation = `
      mutation collectionCreate($input: CollectionInput!) {
        collectionCreate(input: $input) {
          collection {
            id
            title
            handle
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const result = await this.graphql<CollectionCreateResponse>(mutation, {
      input: {
        title,
        handle: collectionHandle,
      },
    });

    if (result.collectionCreate.userErrors.length > 0) {
      const errors = result.collectionCreate.userErrors
        .map((e) => `${e.field.join('.')}: ${e.message}`)
        .join(', ');
      throw new Error(`Collection creation failed: ${errors}`);
    }

    return result.collectionCreate.collection;
  }

  async addProductToCollection(
    collectionId: string,
    productId: string,
  ): Promise<void> {
    const mutation = `
      mutation collectionAddProducts($id: ID!, $productIds: [ID!]!) {
        collectionAddProducts(id: $id, productIds: $productIds) {
          collection {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const result = await this.graphql<any>(mutation, {
      id: collectionId,
      productIds: [productId],
    });

    if (result.collectionAddProducts.userErrors.length > 0) {
      const errors = result.collectionAddProducts.userErrors
        .map((e: any) => `${e.field.join('.')}: ${e.message}`)
        .join(', ');
      throw new Error(`Add to collection failed: ${errors}`);
    }
  }

  // Set product status (ACTIVE, DRAFT, ARCHIVED)
  async setProductStatus(
    productId: string,
    status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED',
  ): Promise<void> {
    // Convert GraphQL ID format to numeric if needed
    const numericId = productId.replace('gid://shopify/Product/', '');

    try {
      await this.client.put(`/products/${numericId}.json`, {
        product: {
          id: numericId,
          status: status.toLowerCase(),
        },
      });
      // this.logger.log(`Product ${productId} status set to ${status}`);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(
          `Failed to set product status: ${error.response?.data?.errors || error.message}`,
        );
      }
      throw error;
    }
  }

  // Delete product from Shopify
  async deleteProduct(productId: string): Promise<void> {
    const numericId = productId.replace('gid://shopify/Product/', '');

    try {
      await this.client.delete(`/products/${numericId}.json`);
      // this.logger.log(`Product ${productId} deleted from Shopify`);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(
          `Failed to delete product: ${error.response?.data?.errors || error.message}`,
        );
      }
      throw error;
    }
  }

  // Update product metadata (tags, title, etc.) via REST API
  async updateProductMetadata(
    productId: string,
    data: {
      tags?: string;
      title?: string;
      body_html?: string;
      vendor?: string;
      product_type?: string;
    },
  ): Promise<void> {
    const numericId = productId.replace('gid://shopify/Product/', '');

    try {
      await this.client.put(`/products/${numericId}.json`, {
        product: {
          id: numericId,
          ...data,
        },
      });
      this.logger.debug(`Product ${productId} metadata updated`);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(
          `Failed to update product metadata: ${error.response?.data?.errors || error.message}`,
        );
      }
      throw error;
    }
  }

  // Find existing product by SKU
  async findProductBySku(sku: string): Promise<ShopifyProduct | null> {
    const query = `
      query findProduct($query: String!) {
        products(first: 1, query: $query) {
          edges {
            node {
              id
              title
              handle
              status
              variants(first: 100) {
                edges {
                  node {
                    id
                    sku
                    price
                    inventoryItem {
                      id
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;

    const result = await this.graphql<any>(query, { query: `sku:${sku}` });

    if (result.products.edges.length > 0) {
      return result.products.edges[0].node;
    }

    return null;
  }

  // Get locations
  async getLocations(): Promise<
    Array<{ id: string; name: string; isActive: boolean }>
  > {
    const query = `
      query {
        locations(first: 10) {
          edges {
            node {
              id
              name
              isActive
            }
          }
        }
      }
    `;

    const result = await this.graphql<LocationsQueryResponse>(query);
    return result.locations.edges.map((edge) => edge.node);
  }

  // Test connection
  async testConnection(): Promise<{
    success: boolean;
    message: string;
    shopInfo?: { name: string; locations: string[] };
  }> {
    if (!this.initialized) {
      return {
        success: false,
        message: 'Shopify API credentials not configured',
      };
    }

    try {
      const query = `
        query {
          shop {
            name
            currencyCode
          }
          locations(first: 5) {
            edges {
              node {
                id
                name
              }
            }
          }
        }
      `;

      const result = await this.graphql<any>(query);

      return {
        success: true,
        message: `Connected to shop: ${result.shop.name}`,
        shopInfo: {
          name: result.shop.name,
          locations: result.locations.edges.map(
            (e: any) => `${e.node.name} (${e.node.id})`,
          ),
        },
      };
    } catch (error) {
      return {
        success: false,
        message: `Connection failed: ${error.message}`,
      };
    }
  }

  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }
}
