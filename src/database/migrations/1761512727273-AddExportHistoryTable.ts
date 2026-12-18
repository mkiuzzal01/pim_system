import { MigrationInterface, QueryRunner } from "typeorm";

export class AddExportHistoryTable1761512727273 implements MigrationInterface {
    name = 'AddExportHistoryTable1761512727273'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."export_history_status_enum" AS ENUM('started', 'in_progress', 'completed', 'failed')`);
        await queryRunner.query(`CREATE TABLE "export_history" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "type" character varying(50) NOT NULL, "status" "public"."export_history_status_enum" NOT NULL DEFAULT 'started', "success" boolean NOT NULL DEFAULT false, "started_at" TIMESTAMP NOT NULL DEFAULT now(), "completed_at" TIMESTAMP, "total_products" integer NOT NULL DEFAULT '0', "processed_products" integer NOT NULL DEFAULT '0', "successful_products" integer NOT NULL DEFAULT '0', "failed_products" integer NOT NULL DEFAULT '0', "error" text, "error_details" jsonb, "metadata" jsonb, "file_path" character varying(255), "file_size" integer, "is_test" boolean NOT NULL DEFAULT false, "triggered_by" character varying(100), "duration_ms" integer, CONSTRAINT "PK_ca1b2e866cd18ce9d4db3299ef8" PRIMARY KEY ("id")); COMMENT ON COLUMN "export_history"."type" IS 'Type of export (galaxus, temu, amorubi, etc.)'; COMMENT ON COLUMN "export_history"."started_at" IS 'When the export started'; COMMENT ON COLUMN "export_history"."completed_at" IS 'When the export completed'; COMMENT ON COLUMN "export_history"."total_products" IS 'Total number of products to export'; COMMENT ON COLUMN "export_history"."processed_products" IS 'Number of products processed'; COMMENT ON COLUMN "export_history"."successful_products" IS 'Number of products successfully exported'; COMMENT ON COLUMN "export_history"."failed_products" IS 'Number of products that failed to export'; COMMENT ON COLUMN "export_history"."error" IS 'Error message if export failed'; COMMENT ON COLUMN "export_history"."error_details" IS 'Detailed error information in JSON format'; COMMENT ON COLUMN "export_history"."metadata" IS 'Additional metadata and statistics'; COMMENT ON COLUMN "export_history"."file_path" IS 'Path to the generated export file'; COMMENT ON COLUMN "export_history"."file_size" IS 'Size of the generated file in bytes'; COMMENT ON COLUMN "export_history"."is_test" IS 'Whether this was a test/dry run export'; COMMENT ON COLUMN "export_history"."triggered_by" IS 'User or system that triggered the export'; COMMENT ON COLUMN "export_history"."duration_ms" IS 'Duration of the export in milliseconds'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "export_history"`);
        await queryRunner.query(`DROP TYPE "public"."export_history_status_enum"`);
    }

}
