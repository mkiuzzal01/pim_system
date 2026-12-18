import { MigrationInterface, QueryRunner } from "typeorm";

export class AddShopifyMappings1733580000000 implements MigrationInterface {
    name = 'AddShopifyMappings1733580000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Create shopify_product_mappings table
        await queryRunner.query(`
            CREATE TABLE "shopify_product_mappings" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "pim_product_id" character varying NOT NULL,
                "pim_sku" character varying(20) NOT NULL,
                "shopify_product_id" character varying NOT NULL,
                "shopify_variant_id" character varying NOT NULL,
                "shopify_inventory_item_id" character varying NOT NULL,
                "shopify_handle" character varying,
                "last_synced_at" TIMESTAMP NOT NULL DEFAULT now(),
                "created_at" TIMESTAMP NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
                CONSTRAINT "PK_shopify_product_mappings" PRIMARY KEY ("id")
            )
        `);

        // Create indices for shopify_product_mappings
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_shopify_product_mappings_pim_product_id" ON "shopify_product_mappings" ("pim_product_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_shopify_product_mappings_shopify_product_id" ON "shopify_product_mappings" ("shopify_product_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_shopify_product_mappings_pim_sku" ON "shopify_product_mappings" ("pim_sku")`);

        // Create shopify_collection_mappings table
        await queryRunner.query(`
            CREATE TABLE "shopify_collection_mappings" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "pim_category_id" character varying,
                "pim_category_name" character varying(255) NOT NULL,
                "shopify_collection_id" character varying,
                "shopify_collection_handle" character varying(255) NOT NULL,
                "shopify_collection_title" character varying(255) NOT NULL,
                "supplier_id" character varying(50),
                "created_at" TIMESTAMP NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
                CONSTRAINT "PK_shopify_collection_mappings" PRIMARY KEY ("id")
            )
        `);

        // Create indices for shopify_collection_mappings
        await queryRunner.query(`CREATE INDEX "IDX_shopify_collection_mappings_pim_category_id" ON "shopify_collection_mappings" ("pim_category_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_shopify_collection_mappings_shopify_collection_id" ON "shopify_collection_mappings" ("shopify_collection_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_shopify_collection_mappings_shopify_collection_handle" ON "shopify_collection_mappings" ("shopify_collection_handle")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Drop indices
        await queryRunner.query(`DROP INDEX "IDX_shopify_collection_mappings_shopify_collection_handle"`);
        await queryRunner.query(`DROP INDEX "IDX_shopify_collection_mappings_shopify_collection_id"`);
        await queryRunner.query(`DROP INDEX "IDX_shopify_collection_mappings_pim_category_id"`);
        await queryRunner.query(`DROP INDEX "IDX_shopify_product_mappings_pim_sku"`);
        await queryRunner.query(`DROP INDEX "IDX_shopify_product_mappings_shopify_product_id"`);
        await queryRunner.query(`DROP INDEX "IDX_shopify_product_mappings_pim_product_id"`);

        // Drop tables
        await queryRunner.query(`DROP TABLE "shopify_collection_mappings"`);
        await queryRunner.query(`DROP TABLE "shopify_product_mappings"`);
    }
}
