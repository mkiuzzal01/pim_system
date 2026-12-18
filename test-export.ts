import { NestFactory } from '@nestjs/core';
import { AppModule } from './src/app.module';
import { ExportsService, ExportType } from './src/exports/exports.service';

async function testGalaxusExport() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const exportsService = app.get(ExportsService);

  try {
    console.log('\n========== Testing Local Galaxus Export ==========');
    console.log('Starting local Galaxus export (no SFTP upload)...');

    // Trigger export without SFTP upload
    const result = await exportsService.triggerExport(ExportType.GALAXUS, true, false);
    console.log(`Export triggered: Job ID ${result.jobId}`);
    console.log(`Message: ${result.message}`);

    // Wait for processing
    console.log('Waiting for export to complete...');
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Check export history
    const history = await exportsService.getExportHistory(ExportType.GALAXUS);
    if (history && history.length > 0) {
      const latestExport = history[0];
      console.log('\nLatest export result:');
      console.log(`  - Success: ${latestExport.success}`);
      console.log(`  - Message: ${latestExport.message}`);
      if (latestExport.details?.path) {
        console.log(`  - Files saved to: ${latestExport.details.path}`);
      }
      if (latestExport.details?.files) {
        console.log(`  - Generated files: ${latestExport.details.files.join(', ')}`);
      }
    }

    console.log('\n✅ Galaxus export test completed');

  } catch (error) {
    console.error('❌ Error testing Galaxus export:', error.message);
  }

  await app.close();
}

testGalaxusExport().catch(console.error);