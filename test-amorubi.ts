import { NestFactory } from '@nestjs/core';
import { AppModule } from './src/app.module';
import { ExportsService, ExportType } from './src/exports/exports.service';
import { AmorubiExporter } from './src/exports/exporters/amorubi.exporter';

async function testAmorubiSync() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const exportsService = app.get(ExportsService);
  const amorubiExporter = app.get(AmorubiExporter);

  try {
    console.log('\n========== Testing Amorubi WooCommerce Sync ==========');

    // First test the connection
    console.log('\n1. Testing WooCommerce API connection...');
    const connectionResult = await amorubiExporter.testConnection();

    if (!connectionResult.success) {
      console.error(`❌ Connection failed: ${connectionResult.message}`);
      console.log('\nPlease set the following environment variables:');
      console.log('  AMORUBI_WOO_URL=https://amorubi.com');
      console.log('  AMORUBI_WOO_CONSUMER_KEY=your_consumer_key');
      console.log('  AMORUBI_WOO_CONSUMER_SECRET=your_consumer_secret');
      console.log('\nYou can generate these credentials in WooCommerce:');
      console.log('  WooCommerce > Settings > Advanced > REST API');
      await app.close();
      return;
    }

    console.log(`✅ Connected to WooCommerce successfully`);
    if (connectionResult.storeInfo) {
      console.log(`  Store: ${connectionResult.storeInfo.store_name}`);
      console.log(`  WooCommerce Version: ${connectionResult.storeInfo.wc_version}`);
      console.log(`  Currency: ${connectionResult.storeInfo.currency}`);
    }

    // Ask user for confirmation
    console.log('\n2. Sync Options:');
    console.log('  - Update Stock: YES');
    console.log('  - Update Status: YES (deactivate products not in PIM)');
    console.log('  - Create New: YES (create new products from PIM)');
    console.log('  - Dry Run: NO (will make actual changes)');

    console.log('\n⚠️  WARNING: This will sync ALL products with WooCommerce!');
    console.log('   Products in PIM will be created/updated in WooCommerce');
    console.log('   Inactive products will be set to draft status');
    console.log('\n   To test with dry run first, modify the script to set dryRun: true');

    // Trigger the sync through the service (which goes through the queue)
    console.log('\n3. Triggering Amorubi sync...');
    const result = await exportsService.triggerExport(ExportType.AMORUBI, true);
    console.log(`Sync triggered: Job ID ${result.jobId}`);
    console.log(`Message: ${result.message}`);

    // Wait for processing
    console.log('\nWaiting for sync to complete...');
    console.log('This may take a while depending on the number of products...');

    // Poll for completion (check every 5 seconds for up to 5 minutes)
    let attempts = 0;
    const maxAttempts = 60; // 5 minutes

    while (attempts < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, 5000)); // Wait 5 seconds

      const history = await exportsService.getExportHistory(ExportType.AMORUBI);
      if (history && history.length > 0) {
        const latestExport = history[0];
        if (latestExport.id === result.jobId || latestExport.endTime) {
          console.log('\n✅ Sync completed!');
          console.log(`  - Success: ${latestExport.success}`);
          console.log(`  - Message: ${latestExport.message}`);

          if (latestExport.details?.summary) {
            console.log('\n📊 Sync Summary:');
            console.log(`  - Total Products: ${latestExport.details.summary.total}`);
            console.log(`  - Created: ${latestExport.details.summary.created}`);
            console.log(`  - Updated: ${latestExport.details.summary.updated}`);
            console.log(`  - Deactivated: ${latestExport.details.summary.deactivated}`);
            console.log(`  - Not Found: ${latestExport.details.summary.notFound}`);
            console.log(`  - Errors: ${latestExport.details.summary.errors}`);
          }

          if (latestExport.details?.results && latestExport.details.results.length > 0) {
            console.log('\n📝 Sample Results (first 10):');
            latestExport.details.results.slice(0, 10).forEach(result => {
              const icon = result.status === 'error' ? '❌' :
                          result.status === 'created' ? '✨' :
                          result.status === 'updated' ? '✅' :
                          result.status === 'deactivated' ? '🔴' :
                          result.status === 'not_found' ? '❓' : '•';
              console.log(`  ${icon} ${result.sku}: ${result.message || result.status}`);
            });
          }

          break;
        }
      }

      attempts++;
      if (attempts % 6 === 0) { // Every 30 seconds
        console.log(`Still processing... (${attempts * 5} seconds elapsed)`);
      }
    }

    if (attempts >= maxAttempts) {
      console.log('\n⏱️ Sync is taking longer than expected. Check the logs for details.');
    }

  } catch (error) {
    console.error('❌ Error testing Amorubi sync:', error.message);
    console.error(error.stack);
  }

  await app.close();
}

// Alternative: Test with dry run first
async function testAmorubiDryRun() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const amorubiExporter = app.get(AmorubiExporter);

  try {
    console.log('\n========== Testing Amorubi Sync (DRY RUN) ==========');
    console.log('This will show what would happen without making changes\n');

    const result = await amorubiExporter.export({
      dryRun: true,
      updateStock: true,
      updateStatus: true,
      createNew: true,
    });

    console.log(`\nDry Run Result: ${result.message}`);

    if (result.summary) {
      console.log('\n📊 What would happen:');
      console.log(`  - Would create: ${result.summary.created} new products`);
      console.log(`  - Would update: ${result.summary.updated} products`);
      console.log(`  - Would deactivate: ${result.summary.deactivated} products`);
      console.log(`  - Not found in WooCommerce: ${result.summary.notFound} products`);
    }

    if (result.results && result.results.length > 0) {
      console.log('\n📝 Sample changes (first 20):');
      result.results.slice(0, 20).forEach(r => {
        console.log(`  - ${r.sku}: ${r.message}`);
      });
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
  }

  await app.close();
}

// Run based on command line argument
const args = process.argv.slice(2);
if (args[0] === '--dry-run') {
  testAmorubiDryRun().catch(console.error);
} else {
  testAmorubiSync().catch(console.error);
}