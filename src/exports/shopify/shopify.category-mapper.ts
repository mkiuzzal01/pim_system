import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category } from '../../database/entities';
import { ShopifyCollectionMapping } from '../../database/entities/shopify-collection-mapping.entity';
import { ShopifyApiClient } from './shopify.api.client';

@Injectable()
export class ShopifyCategoryMapper {
  private readonly logger = new Logger(ShopifyCategoryMapper.name);

  // Predefined category mappings for different suppliers
  private readonly defaultMappings: Record<string, string> = {
    // Dreamlove (Spanish)
    'lenceria sexy': 'Lingerie',
    lenceria: 'Lingerie',
    'juguetes eroticos': 'Toys',
    juguetes: 'Toys',
    'cosmetica erotica': 'Cosmetics',
    cosmetica: 'Cosmetics',
    accesorios: 'Accessories',
    'ropa interior': 'Lingerie',
    disfraces: 'Costumes',
    vibradores: 'Vibrators',
    dildos: 'Dildos',
    lubricantes: 'Lubricants',

    // Matterhorn (Polish)
    bielizna: 'Lingerie',
    sukienki: 'Dresses',
    bluzy: 'Tops',
    spodnie: 'Pants',
    koszule: 'Shirts',
    plaszcze: 'Coats',
    kurtki: 'Jackets',
    swetry: 'Sweaters',
    kombinezony: 'Jumpsuits',
    body: 'Bodysuits',
    pizamy: 'Pajamas',
    szlafroki: 'Robes',
    'bielizna nocna': 'Sleepwear',

    // MW Grosshandel (German)
    dessous: 'Lingerie',
    kleider: 'Dresses',
    oberteile: 'Tops',
    hosen: 'Pants',
    hemden: 'Shirts',
    unterwaesche: 'Lingerie',
    unterwasche: 'Lingerie',
    nachtwaesche: 'Sleepwear',
    nachtwasche: 'Sleepwear',
    kostueme: 'Costumes',
    kostume: 'Costumes',
    strumpfwaren: 'Hosiery',
    struempfe: 'Hosiery',
    strumpfe: 'Hosiery',
    korsetts: 'Corsets',
    corsagen: 'Corsets',
    babydolls: 'Babydolls',
    negligees: 'Negligees',
    bodys: 'Bodysuits',
    strings: 'Panties',
    slips: 'Panties',
    bhs: 'Bras',
    bustiers: 'Bustiers',

    // Common English terms
    lingerie: 'Lingerie',
    underwear: 'Lingerie',
    dresses: 'Dresses',
    tops: 'Tops',
    pants: 'Pants',
    costumes: 'Costumes',
    accessories: 'Accessories',
    toys: 'Toys',
    cosmetics: 'Cosmetics',
  };

  constructor(
    @InjectRepository(ShopifyCollectionMapping)
    private mappingRepository: Repository<ShopifyCollectionMapping>,
    private shopifyApiClient: ShopifyApiClient,
  ) {}

  /**
   * Gets or creates a Shopify collection mapping for a category
   */
  async getOrCreateMapping(
    category: Category,
    supplierId: string,
    dryRun = false,
  ): Promise<ShopifyCollectionMapping | null> {
    if (!category) return null;

    // 1. Check if mapping already exists for this category
    let mapping = await this.mappingRepository.findOne({
      where: { pimCategoryId: category.id },
    });

    if (mapping) {
      return mapping;
    }

    // 2. Normalize category name
    const normalizedName = this.normalizeCategory(category.name);
    const collectionTitle = this.mapToUnifiedCategory(normalizedName);
    const collectionHandle = this.slugify(collectionTitle);

    // 3. Check if a collection with this handle already exists
    mapping = await this.mappingRepository.findOne({
      where: { shopifyCollectionHandle: collectionHandle },
    });

    if (mapping) {
      // Reuse existing collection, just add new mapping entry
      const newMapping = this.mappingRepository.create({
        pimCategoryId: category.id,
        pimCategoryName: category.name,
        shopifyCollectionId: mapping.shopifyCollectionId,
        shopifyCollectionHandle: mapping.shopifyCollectionHandle,
        shopifyCollectionTitle: mapping.shopifyCollectionTitle,
        supplierId,
      });

      if (!dryRun) {
        await this.mappingRepository.save(newMapping);
      }

      // this.logger.log(`Reusing existing collection "${collectionTitle}" for category "${category.name}"`);
      return newMapping;
    }

    // 4. Create new collection in Shopify
    if (dryRun) {
      // this.logger.log(`[DRY RUN] Would create collection "${collectionTitle}" for category "${category.name}"`);
      return {
        id: 'dry-run',
        pimCategoryId: category.id,
        pimCategoryName: category.name,
        shopifyCollectionId: null,
        shopifyCollectionHandle: collectionHandle,
        shopifyCollectionTitle: collectionTitle,
        supplierId,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }

    try {
      const collection = await this.shopifyApiClient.createCollection(
        collectionTitle,
        collectionHandle,
      );

      const newMapping = this.mappingRepository.create({
        pimCategoryId: category.id,
        pimCategoryName: category.name,
        shopifyCollectionId: collection.id,
        shopifyCollectionHandle: collection.handle,
        shopifyCollectionTitle: collection.title,
        supplierId,
      });

      await this.mappingRepository.save(newMapping);

      // this.logger.log(
      //   `Created new collection "${collectionTitle}" (${collection.id}) for category "${category.name}"`,
      // );
      return newMapping;
    } catch (error) {
      this.logger.error(
        `Failed to create collection for category "${category.name}": ${error.message}`,
      );
      return null;
    }
  }

  /**
   * Normalizes category name by removing supplier prefixes and standardizing
   */
  normalizeCategory(name: string): string {
    if (!name) return '';

    let normalized = name.toLowerCase().trim();

    // Remove supplier prefixes
    const supplierPrefixes = [
      /^dreamlove\s*[-:]\s*/i,
      /^matterhorn\s*[-:]\s*/i,
      /^mw\s*[-:]\s*/i,
      /^passion\s*[-:]\s*/i,
      /^grosshandel\s*[-:]\s*/i,
    ];

    for (const pattern of supplierPrefixes) {
      normalized = normalized.replace(pattern, '');
    }

    // Remove leading/trailing special characters
    normalized = normalized.replace(/^[^\w]+|[^\w]+$/g, '');

    return normalized.trim();
  }

  /**
   * Maps a normalized category to a unified Shopify collection name
   */
  mapToUnifiedCategory(normalizedName: string): string {
    const lower = normalizedName.toLowerCase();

    // Check if we have a direct mapping
    if (this.defaultMappings[lower]) {
      return this.defaultMappings[lower];
    }

    // Check for partial matches
    for (const [key, value] of Object.entries(this.defaultMappings)) {
      if (lower.includes(key) || key.includes(lower)) {
        return value;
      }
    }

    // Capitalize first letter of each word as fallback
    return normalizedName
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  /**
   * Gets all existing mappings
   */
  async getAllMappings(): Promise<ShopifyCollectionMapping[]> {
    return this.mappingRepository.find({
      order: { shopifyCollectionTitle: 'ASC' },
    });
  }

  /**
   * Gets mappings for a specific supplier
   */
  async getMappingsBySupplier(
    supplierId: string,
  ): Promise<ShopifyCollectionMapping[]> {
    return this.mappingRepository.find({
      where: { supplierId },
      order: { shopifyCollectionTitle: 'ASC' },
    });
  }

  /**
   * Creates a URL-friendly slug
   */
  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  /**
   * Adds custom category mapping
   */
  async addCustomMapping(
    pimCategoryName: string,
    shopifyCollectionTitle: string,
    supplierId?: string,
  ): Promise<ShopifyCollectionMapping> {
    const handle = this.slugify(shopifyCollectionTitle);

    // Check if collection exists
    let mapping = await this.mappingRepository.findOne({
      where: { shopifyCollectionHandle: handle },
    });

    if (!mapping) {
      // Create new collection
      const collection = await this.shopifyApiClient.createCollection(
        shopifyCollectionTitle,
        handle,
      );

      mapping = this.mappingRepository.create({
        pimCategoryName,
        shopifyCollectionId: collection.id,
        shopifyCollectionHandle: collection.handle,
        shopifyCollectionTitle: collection.title,
        supplierId,
      });

      await this.mappingRepository.save(mapping);
    }

    return mapping;
  }
}
