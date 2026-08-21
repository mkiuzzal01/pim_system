import { MigrationInterface, QueryRunner } from "typeorm";

export class AddShopifyUrlToProducts1733580001000 implements MigrationInterface {
    name = 'AddShopifyUrlToProducts1733580001000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "shopify_url" character varying(500)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "shopify_url"`);
    }
}
