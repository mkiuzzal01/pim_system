import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInternalSku1698400000000 implements MigrationInterface {
  name = 'AddInternalSku1698400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Create sequence for SKU generation
    await queryRunner.query(`
      CREATE SEQUENCE IF NOT EXISTS product_sku_seq
      START WITH 1
      INCREMENT BY 1
      NO MINVALUE
      MAXVALUE 9999999
      CACHE 1;
    `);

    // Rename current sku column to supplier_sku
    await queryRunner.query(`
      ALTER TABLE "products"
      RENAME COLUMN "sku" TO "supplier_sku";
    `);

    // Add new internal_sku column
    await queryRunner.query(`
      ALTER TABLE "products"
      ADD COLUMN "internal_sku" VARCHAR(10) UNIQUE;
    `);

    // Update existing products with new internal SKUs
    await queryRunner.query(`
      UPDATE "products"
      SET "internal_sku" = 'DF' || LPAD(nextval('product_sku_seq')::text, 7, '0')
      WHERE "internal_sku" IS NULL;
    `);

    // Make internal_sku NOT NULL after populating
    await queryRunner.query(`
      ALTER TABLE "products"
      ALTER COLUMN "internal_sku" SET NOT NULL;
    `);

    // Add index for better performance
    await queryRunner.query(`
      CREATE INDEX "IDX_products_internal_sku"
      ON "products" ("internal_sku");
    `);

    // Drop the old unique constraint on supplier_sku
    await queryRunner.query(`
      ALTER TABLE "products"
      DROP CONSTRAINT IF EXISTS "UQ_c44ac33a05b144dd0d9ddcf9327";
    `);

    // Add composite unique constraint for supplier_id + supplier_product_id
    await queryRunner.query(`
      ALTER TABLE "products"
      ADD CONSTRAINT "UQ_supplier_product"
      UNIQUE ("supplier_id", "supplier_product_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Remove composite unique constraint
    await queryRunner.query(`
      ALTER TABLE "products"
      DROP CONSTRAINT IF EXISTS "UQ_supplier_product";
    `);

    // Add back the old unique constraint
    await queryRunner.query(`
      ALTER TABLE "products"
      ADD CONSTRAINT "UQ_c44ac33a05b144dd0d9ddcf9327"
      UNIQUE ("supplier_sku");
    `);

    // Drop index
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_products_internal_sku";
    `);

    // Remove internal_sku column
    await queryRunner.query(`
      ALTER TABLE "products"
      DROP COLUMN "internal_sku";
    `);

    // Rename supplier_sku back to sku
    await queryRunner.query(`
      ALTER TABLE "products"
      RENAME COLUMN "supplier_sku" TO "sku";
    `);

    // Drop sequence
    await queryRunner.query(`
      DROP SEQUENCE IF EXISTS product_sku_seq;
    `);
  }
}