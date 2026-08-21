import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMissingIndexes1762000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_product_active_supplier" ON "products" ("is_active", "supplier_id")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_product_updated_at" ON "products" ("updated_at")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_product_active_supplier"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_product_updated_at"`);
  }
}
