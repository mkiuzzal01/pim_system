#!/bin/bash

# Script to update Matterhorn feed on the server
# Run this locally when you want to update the feed

echo "📥 Downloading Matterhorn feed..."
curl -o /tmp/matterhorn-products.xml 'https://matterhorn-moda.de/xmldata/products_full_dev.php?type=products_xml_ver2'

if [ $? -ne 0 ]; then
    echo "❌ Failed to download feed"
    exit 1
fi

echo "✅ Download successful ($(du -h /tmp/matterhorn-products.xml | cut -f1))"

echo "📤 Uploading to server..."
scp -P 8022 /tmp/matterhorn-products.xml root@pim.digifun.store:/opt/digifun-pim/data/feeds/matterhorn-products.xml

if [ $? -ne 0 ]; then
    echo "❌ Failed to upload to server"
    exit 1
fi

echo "✅ Feed updated successfully on server!"
echo ""
echo "ℹ️  The next import will use this updated feed."
