import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Product } from '../../database/entities';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { classifyError } from '../export-error';

@Injectable()
export class TemuExporter {
  private readonly logger = new Logger(TemuExporter.name);
  private readonly apiUrl: string;
  private readonly appKey: string;
  private readonly appSecret: string;
  private readonly accessToken: string;

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private httpService: HttpService,
    private configService: ConfigService,
  ) {
    this.apiUrl = this.configService.get('temu.apiUrl');
    this.appKey = this.configService.get('temu.appKey');
    this.appSecret = this.configService.get('temu.appSecret');
    this.accessToken = this.configService.get('temu.accessToken');
  }

  async export(): Promise<{ success: boolean; message: string; stats?: any }> {
    try {
      // this.logger.log('Starting TEMU export');

      // Get only products from Poland (Matterhorn only - MW Grosshandel is Germany)
      // Export 10 products for initial publishing
      const products = await this.productRepository.find({
        where: { supplierId: 'matterhorn', isActive: true },
        take: 10, // Export 10 products
      });

      // this.logger.log(
      //   `Found ${products.length} products from Matterhorn for TEMU (limited to 10)`,
      // );
      // console.log('from product log:', products);

      const stats = {
        total: products.length,
        created: 0,
        updated: 0,
        failed: 0,
        errors: [],
      };

      // Process products in batches
      const batchSize = 50;
      for (let i = 0; i < products.length; i += batchSize) {
        const batch = products.slice(i, i + batchSize);
        await this.processBatch(batch, stats);
      }

      return {
        success: stats.failed === 0,
        message: `TEMU export completed: ${stats.created} created, ${stats.updated} updated, ${stats.failed} failed`,
        stats,
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(`TEMU export failed [${errorType}]: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
      };
    }
  }

  private async processBatch(products: Product[], stats: any) {
    for (const product of products) {
      if (!product.ean) {
        this.logger.warn(
          `Skipping product ${product.internalSku}: no EAN for TEMU`,
        );
        stats.skipped = (stats.skipped || 0) + 1;
        continue;
      }
      try {
        const temuProduct = await this.transformToTemuFormat(product);
        const result = await this.upsertProduct(temuProduct, product);

        if (result.success) {
          if (result.created) {
            stats.created++;
            // Save TEMU goods ID to database
            if (result.goodsId) {
              await this.productRepository.update(product.id, {
                temuGoodsId: result.goodsId,
              });
              // this.logger.log(
              //   `Saved TEMU goods ID ${result.goodsId} for ${product.internalSku}`,
              // );
            }
          } else {
            stats.updated++;
          }
        } else {
          stats.failed++;
          stats.errors.push({
            sku: product.internalSku,
            error: result.error,
          });
        }
      } catch (error) {
        stats.failed++;
        stats.errors.push({
          sku: product.internalSku,
          error: error.message,
        });
      }
    }
  }

  private async getCategoryTemplate(catId: number): Promise<any> {
    try {
      const response = await this.makeApiCall('bg.local.goods.template.get', {
        catId,
      });
      return response?.result || null;
    } catch (error) {
      this.logger.error(`Failed to get category template: ${error.message}`);
      return null;
    }
  }

  private async generateCustomSpecId(
    parentSpecId: number,
    specValue: string,
  ): Promise<number | null> {
    try {
      // this.logger.log(
      //   `Generating custom spec ID with parentSpecId: ${parentSpecId}, specValue: ${specValue}`,
      // );
      const response = await this.makeApiCall('bg.local.goods.spec.id.get', {
        parentSpecId: String(parentSpecId), // Convert to string
        specValue,
      });

      if (response?.result?.specId) {
        // this.logger.log(
        //   `Successfully generated spec ID: ${response.result.specId}`,
        // );
        return response.result.specId;
      }

      this.logger.warn(`No spec ID in response: ${JSON.stringify(response)}`);
      return null;
    } catch (error) {
      this.logger.error(`Failed to generate custom spec ID: ${error.message}`);
      return null;
    }
  }

  private async transformToTemuFormat(product: Product): Promise<any> {
    const temuPrice = this.calculateTemuPrice(product);
    // Convert EUR to PLN (exchange rate: 1 EUR = 5 PLN)
    const EUR_TO_PLN = 5;
    const basePricePLN = (temuPrice * EUR_TO_PLN).toFixed(2);
    const listPricePLN = (temuPrice * 1.5 * EUR_TO_PLN).toFixed(2);

    // Get category template to determine spec requirements
    // Using catId: 29069 (Women's T-Shirts) - documented as working test category
    const catId = 29069;
    const categoryTemplate = await this.getCategoryTemplate(catId);

    // Upload images to TEMU CDN first (after we know the category for proper scaling)
    let temuImageUrls: string[] = [];

    if (product.images && product.images.length > 0) {
      try {
        // Filter and upload product images
        const validImages = product.images.filter(
          (img) => img && img.trim() !== '',
        );
        if (validImages.length > 0) {
          temuImageUrls = await this.uploadImages(validImages, catId);
        }
      } catch (error) {
        this.logger.warn(`Failed to upload product images: ${error.message}`);
      }
    }

    // Fallback: Use placeholder if no images uploaded successfully
    if (temuImageUrls.length === 0) {
      this.logger.warn(
        `No TEMU images available for ${product.internalSku}, using placeholder`,
      );
      // Try to upload a placeholder image
      try {
        temuImageUrls = await this.uploadImages(
          ['https://via.placeholder.com/800x800.png'],
          catId,
        );
      } catch (error) {
        this.logger.error(
          `Failed to upload placeholder image: ${error.message}`,
        );
        // If even placeholder fails, we cannot create the product
        throw new Error('No valid images available for TEMU product creation');
      }
    }

    let specIdList: number[] = [];

    if (categoryTemplate) {
      // this.logger.log(
      //   `Category template inputMaxSpecNum: ${categoryTemplate.inputMaxSpecNum}`,
      // );

      // Check templateInfo for goodsSpecProperties (variant specifications)
      const templateInfo = categoryTemplate.templateInfo;

      if (
        templateInfo?.goodsSpecProperties &&
        Array.isArray(templateInfo.goodsSpecProperties)
      ) {
        // Use predefined variant specs from templateInfo
        // this.logger.log(
        //   `Found ${templateInfo.goodsSpecProperties.length} spec properties in templateInfo`,
        // );

        // Take all specs from each property and collect their specIds
        for (const specProp of templateInfo.goodsSpecProperties) {
          if (
            specProp.values &&
            Array.isArray(specProp.values) &&
            specProp.values.length > 0
          ) {
            // Use first value from each spec property
            const firstValue = specProp.values[0];
            const specId = firstValue.specId || firstValue.vid;

            if (specId) {
              specIdList.push(specId);
              // this.logger.log(
              //   `Added spec from ${specProp.specName}: specId=${specId}, value=${firstValue.value}`,
              // );
            }
          }
        }
      } else if (
        categoryTemplate.inputMaxSpecNum > 0 &&
        categoryTemplate.userInputParentSpecList?.length > 0
      ) {
        // Fallback: Generate custom spec if no predefined specs
        const parentSpec = categoryTemplate.userInputParentSpecList[0];
        // this.logger.log(
        //   `Using custom spec generation with parent: ${JSON.stringify(parentSpec)}`,
        // );

        const customSpecId = await this.generateCustomSpecId(
          parentSpec.parentSpecId,
          'Default',
        );

        if (customSpecId) {
          specIdList = [customSpecId];
          // this.logger.log(`Generated custom spec ID: ${customSpecId}`);
        }
      }

      // this.logger.log(`Final specIdList: ${JSON.stringify(specIdList)}`);
    }

    // Build goodsProperties from category template
    // IMPORTANT: Only add REQUIRED properties (required=true) from goodsProperties
    // This is different from goodsSpecProperties (which are for size/color variants)
    const goodsProperties = [];

    if (
      categoryTemplate?.templateInfo?.goodsProperties &&
      Array.isArray(categoryTemplate.templateInfo.goodsProperties)
    ) {
      // Add only required properties (like Material)
      for (const prop of categoryTemplate.templateInfo.goodsProperties) {
        // Check if this property is required
        if (prop.required === true) {
          // this.logger.log(
          //   `Found required goods property: templatePid=${prop.templatePid}, refPid=${prop.refPid}`,
          // );

          if (
            prop.values &&
            Array.isArray(prop.values) &&
            prop.values.length > 0
          ) {
            // Use first available value as default
            const defaultValue = prop.values[0];

            const goodsProp: any = {
              vid: defaultValue.vid,
              value: defaultValue.value || 'Other',
              templatePid: prop.templatePid,
              refPid: prop.refPid,
            };

            // Add parentSpecId and specId if they exist
            if (prop.parentSpecId) {
              goodsProp.parentSpecId = String(prop.parentSpecId);
            }
            if (defaultValue.specId) {
              goodsProp.specId = String(defaultValue.specId);
            }

            goodsProperties.push(goodsProp);
            // this.logger.log(
            //   `Added required goods property: ${JSON.stringify(goodsProp)}`,
            // );
          }
        }
      }
    }

    // TEMU API format - Tested and working structure
    return {
      // Required: goodsBasic (with productId for EAN)
      goodsBasic: {
        goodsName: product.title,
        catId,
        outGoodsSn: product.internalSku,
        productIdType: 'EAN',
        productId: product.ean,
      },

      // Required: goodsServicePromise
      goodsServicePromise: {
        shipmentLimitDay: 2,
        fulfillmentType: 1,
        costTemplateId: 'LFT-16021017286492391479', // Alle Matterhorn Produkte
      },

      // Required: goodsProperty - Add keyword properties like Material
      goodsProperty: {
        goodsProperties,
      },

      // Extension info: Certification, GPSR, Origin, Brand, Size Chart
      goodsExtensionInfo: {
        certificationInfo: {
          extraTemplate: {
            extraTemplateDetailList: [
              {
                templateId: 51,
                inputText: {
                  '1100100115': {
                    multiLineInputs: [
                      {
                        name: product.internalSku, // Product identification
                      },
                    ],
                  },
                },
              },
            ],
          },
          gpsrInfo: {
            manufacturerList: [
              {
                repType: 3,
                repName: 'Matterhorn Moda',
                repAddressInfo: {
                  regionName: 'Poland',
                  regionNameShort: 'PL',
                  city: 'Mysłowice',
                  stateName: 'Śląskie',
                  addressLineOne: 'Katowicka 51',
                  addressLineTwo: '51',
                  isEu: true,
                },
              },
            ],
          },
        },
        goodsTrademark: {
          notSelectBrand: true, // Dieses Produkt hat keine Marke
        },
        goodsSizeChartList: {
          goodsSizeChartList: [
            {
              sizeChartId: '35184374193537',
              sizeSpecInfo: {
                classId: 5,
                generalSizeType: 1,
                localSizeSource: 2,
                meta: {
                  groups: [
                    { id: 1, name: 'Size' },
                    { id: 17, name: 'PL' },
                  ],
                  elements: [
                    { id: 10002, name: 'Brust', unit: 2 },
                    { id: 10003, name: 'Länge', unit: 2 },
                  ],
                },
                records: [
                  {
                    values: [
                      { id: 17, value: 'XXS', unitValue: 'cm' }, // PL-Größe
                      { id: 1, value: 'XXS', unitValue: 'cm' }, // Size
                      { id: 10002, value: '1', unitValue: 'cm' }, // Brust
                      { id: 10003, value: '1', unitValue: 'cm' }, // Länge
                    ],
                  },
                ],
              },
            },
          ],
        },
        goodsOriginInfo: {
          originRegionName1: 'Poland',
        },
      },

      // Required: skuList (images from TEMU CDN)
      skuList: [
        {
          price: {
            basePrice: {
              amount: basePricePLN,
              currency: 'PLN',
            },
            listPrice: {
              amount: listPricePLN,
              currency: 'PLN',
            },
          },
          quantity: product.stock || 0,
          specIdList, // Use dynamically determined spec IDs from category template
          weight: '100',
          weightUnit: 'g',
          length: '10',
          width: '8',
          height: '2',
          volumeUnit: 'cm',
          images: temuImageUrls, // TEMU CDN URLs from upload API
          outSkuSn: `${product.internalSku}-SKU`,
        },
      ],
    };
  }

  private calculateTemuPrice(product: Product): number {
    // TEMU-specific pricing rules for Matterhorn
    const margin = 1.2; // 20% margin for Matterhorn
    const minPrice = 39; // Minimum price for TEMU

    let finalPrice = product.price * margin;
    return Math.max(finalPrice, minPrice);
  }

  private mapToTemuCategory(product: Product): string {
    // Map internal categories to TEMU categories
    // This is a simplified mapping - in production you'd have a proper mapping table
    const categoryName = product.categories?.[0]?.name?.toLowerCase() || '';

    if (categoryName.includes('clothing') || categoryName.includes('fashion')) {
      return 'FASHION';
    }
    if (
      categoryName.includes('electronic') ||
      categoryName.includes('gadget')
    ) {
      return 'ELECTRONICS';
    }
    if (categoryName.includes('home') || categoryName.includes('decor')) {
      return 'HOME';
    }

    return 'GENERAL';
  }

  private async upsertProduct(
    temuProduct: any,
    product: Product,
  ): Promise<any> {
    try {
      // First check if we have a saved TEMU goods ID in our database
      if (product.temuGoodsId) {
        // this.logger.log(
        //   `Product ${product.internalSku} already has TEMU ID: ${product.temuGoodsId}, updating...`,
        // );
        return await this.updateProduct(temuProduct, product.temuGoodsId);
      }

      // If no saved ID, check if product exists on TEMU by SKU
      const existingProduct = await this.getProduct(
        temuProduct.goodsBasic.outGoodsSn,
      );

      if (existingProduct && existingProduct.exists) {
        // Product exists on TEMU but we don't have the ID saved
        // this.logger.log(
        //   `Found existing product on TEMU with ID: ${existingProduct.goodsId}`,
        // );
        // Save the ID for future updates
        await this.productRepository.update(product.id, {
          temuGoodsId: existingProduct.goodsId,
        });
        return await this.updateProduct(temuProduct, existingProduct.goodsId);
      } else {
        // Create new product
        return await this.createProduct(temuProduct);
      }
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  private async uploadImages(
    imageUrls: string[],
    catId: number,
  ): Promise<string[]> {
    const uploadedImages: string[] = [];

    // Determine scaling type and aspect ratio based on category
    // catId 29069 is Women's T-Shirts (Apparel) - needs 3:4 ratio
    // scalingType: 0 = no scaling (keeps original), 1 = 800x800 (1:1), 2 = 1350x1800 (3:4), 3 = 480x480 thumbnail
    // For apparel: scalingType 2 = 1350x1800 (3:4)
    // For non-apparel: scalingType 1 = 800x800 (1:1)
    const isApparel = catId === 29069; // Women's T-Shirts category
    const scalingType = isApparel ? 2 : 1;
    const aspectRatio = isApparel ? '3:4' : '1:1';

    // this.logger.log(
    //   `Uploading images for category ${catId}, isApparel=${isApparel}, scalingType=${scalingType}, aspectRatio=${aspectRatio}`,
    // );

    for (const url of imageUrls) {
      try {
        // this.logger.log(`Processing image: ${url}`);

        // Use our image proxy to convert the image to the correct aspect ratio
        // TEMU will download from this URL
        const proxyUrl = `https://pim.digifun.store/api/img?url=${encodeURIComponent(url)}&ratio=${aspectRatio}`;

        // this.logger.log(`Using proxy URL: ${proxyUrl}`);

        const uploadParams = {
          fileUrl: proxyUrl,
          scalingType, // 2 = 1350x1800 (3:4) for apparel, 1 = 800x800 (1:1) for non-apparel
          compressionType: 0, // 0 = no compression
          formatConversionType: 1, // 1 = jpg, 2 = png
        };

        // this.logger.log(`Uploading image to TEMU...`);
        const response = await this.makeApiCall(
          'bg.local.goods.image.upload',
          uploadParams,
        );

        if (response?.result?.url) {
          uploadedImages.push(response.result.url);
          // this.logger.log(
          //   `Image uploaded successfully: ${response.result.url}`,
          // );
        } else {
          this.logger.warn(
            `Failed to upload image ${url}: ${JSON.stringify(response)}`,
          );
        }
      } catch (error) {
        this.logger.error(`Error uploading image ${url}: ${error.message}`);
      }
    }

    return uploadedImages;
  }

  private async getProduct(outGoodsSn: string): Promise<any> {
    try {
      const response = await this.makeApiCall('bg.local.goods.out.sn.check', {
        outGoodsSn,
      });

      if (response?.result?.goodsId) {
        return { exists: true, goodsId: response.result.goodsId };
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  private async createProduct(product: any): Promise<any> {
    try {
      // Log the full request for debugging
      // this.logger.log(
      //   `TEMU Product Request: ${JSON.stringify(product, null, 2)}`,
      // );

      const response = await this.makeApiCall('bg.local.goods.add', product);

      if (response?.result?.goodsId) {
        // this.logger.log(
        //   `Product created successfully: ${response.result.goodsId}`,
        // );
        return {
          success: true,
          created: true,
          goodsId: response.result.goodsId,
        };
      }

      return {
        success: false,
        created: false,
        error:
          response?.errorMsg ||
          response?.error_msg ||
          response?.err_msg ||
          'Unknown error',
      };
    } catch (error) {
      this.logger.error(`Create product failed: ${error.message}`);
      return {
        success: false,
        created: false,
        error: error.message,
      };
    }
  }

  private async updateProduct(product: any, goodsId: string): Promise<any> {
    try {
      // For TEMU edit API, we need to send the complete product structure with goodsId
      const updateData = {
        goodsId,
        ...product, // Include all product data (goodsBasic, skuList, goodsProperty, etc.)
      };

      const response = await this.makeApiCall(
        'bg.local.goods.update',
        updateData,
      );

      return {
        success: response?.success !== false,
        created: false,
        goodsId,
        error: response?.errorMsg || response?.error_msg || response?.err_msg,
      };
    } catch (error) {
      this.logger.error(`Update product failed: ${error.message}`);
      return {
        success: false,
        created: false,
        error: error.message,
      };
    }
  }

  private async makeApiCall(
    method: string,
    dataParams: any = {},
  ): Promise<any> {
    const timestamp = Math.floor(Date.now() / 1000);

    const requestParams = {
      type: method,
      app_key: this.appKey,
      timestamp,
      data_type: 'JSON',
      access_token: this.accessToken,
      ...dataParams,
    };

    const sign = this.generateSignature(requestParams);
    requestParams['sign'] = sign;

    // this.logger.log(`TEMU API call: ${method}`);

    try {
      const response = await firstValueFrom(
        this.httpService.post(this.apiUrl, requestParams, {
          headers: {
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }),
      );

      // this.logger.log(
      //   `TEMU API response: ${JSON.stringify(response.data).substring(0, 200)}`,
      // );

      if (response.data.success === false) {
        const errorMsg =
          response.data.error_msg ||
          response.data.err_msg ||
          JSON.stringify(response.data);
        throw new Error(errorMsg);
      }

      return response.data;
    } catch (error) {
      this.logger.error(`TEMU API call failed: ${error.message}`);
      if (error.response?.data) {
        this.logger.error(
          `API Error Response: ${JSON.stringify(error.response.data)}`,
        );
      }
      throw error;
    }
  }

  private generateSignature(params: any): string {
    // Remove 'sign' from params if it exists
    const { sign, ...paramsWithoutSign } = params;

    // Convert nested objects/arrays to JSON strings for signing (like PHP example)
    const preparedParams = {};
    Object.keys(paramsWithoutSign).forEach((key) => {
      const value = paramsWithoutSign[key];
      if (typeof value === 'object' && value !== null) {
        preparedParams[key] = JSON.stringify(value);
      } else {
        preparedParams[key] = String(value);
      }
    });

    // Sort parameters alphabetically
    const sortedKeys = Object.keys(preparedParams).sort();

    // Build signature string: appSecret + key1value1 + key2value2 + ... + appSecret
    let signString = this.appSecret;
    sortedKeys.forEach((key) => {
      signString += key + preparedParams[key];
    });
    signString += this.appSecret;

    // Generate MD5 hash
    return crypto
      .createHash('md5')
      .update(signString)
      .digest('hex')
      .toUpperCase();
  }
}
