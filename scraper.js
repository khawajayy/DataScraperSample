const { chromium } = require('playwright');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;
const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');

const BASE_URL = 'https://vanitymart.com/product-category/vanities/';
const IMAGE_DIR = 'Vanity_Mart_Scrape_Images';
const CSV_FILE = 'Vanity_Mart_Scrape.csv';

const csvWriter = createCsvWriter({
    path: CSV_FILE,
    header: [
        { id: 'name', title: 'Product Name' },
        { id: 'sku', title: 'SKU' },
        { id: 'category', title: 'Category/Subcategory' },
        { id: 'price', title: 'Price' },
        { id: 'description', title: 'Description' },
        { id: 'url', title: 'Product URL' },
        { id: 'primary_image', title: 'Primary Image URL' },
        { id: 'gallery_images', title: 'Gallery Image URLs' }
    ],
    append: false,
    encoding: 'utf8'
});

async function downloadImage(url, filename) {
    try {
        const response = await axios({
            url,
            method: 'GET',
            responseType: 'stream'
        });
        const filePath = path.join(IMAGE_DIR, filename);
        const writer = fs.createWriteStream(filePath);
        response.data.pipe(writer);
        return new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
        });
    } catch (error) {
        console.error(`Failed to download image ${url}:`, error.message);
    }
}

async function scrapeVanityMart() {
    await fs.ensureDir(IMAGE_DIR);
    const browser = await chromium.launch({ headless: false }); // Headless false for observation or if detection is high
    const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'
    });
    const page = await context.newPage();

    let currentUrl = BASE_URL;
    const allProductUrls = [];

    console.log('--- Navigating to Category Page ---');
    while (currentUrl) {
        await page.goto(currentUrl, { waitUntil: 'networkidle' });
        
        // Collect product URLs
        const productLinks = await page.$$eval('.woocommerce-LoopProduct-link', links => links.map(a => a.href));
        allProductUrls.push(...new Set(productLinks));

        // Check for "Next" page
        const nextLink = await page.$('.woocommerce-pagination .next');
        if (nextLink) {
            currentUrl = await nextLink.getAttribute('href');
            console.log(`Found next page: ${currentUrl}`);
        } else {
            currentUrl = null;
        }
    }

    console.log(`Total unique products found: ${allProductUrls.length}`);
    for (const productUrl of allProductUrls) {
        console.log(`\nProcessing: ${productUrl}`);
        try {
            await page.goto(productUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForLoadState('networkidle').catch(() => console.log('Networkidle timeout, proceeding anyway...'));
            
            // Slow scroll to bottom
            console.log('Scrolling...');
            for (let i = 0; i < 4; i++) {
                await page.mouse.wheel(0, 500);
                await page.waitForTimeout(500);
            }

            const baseProductData = await page.evaluate(() => {
                const name = document.querySelector('h1.product_title')?.innerText.trim() || '';
                const category = document.querySelector('.woocommerce-breadcrumb')?.innerText.trim().replace(/\s?\/\s?/g, ' > ') || '';
                const description = document.querySelector('#tab-description')?.innerText.trim() || 
                                   document.querySelector('.woocommerce-product-details__short-description')?.innerText.trim() || '';
                return { name, category, description };
            });

            // Check for variations
            const variations = await page.$$('table.variations select');
            if (variations.length > 0) {
                console.log('Product has variations. Iterating...');
                
                const selectIds = await page.$$eval('table.variations select', selects => selects.map(s => s.id));
                const allOptions = [];
                for (const id of selectIds) {
                    const options = await page.$$eval(`select#${id} option`, opts => 
                        opts.map(o => ({ value: o.value, text: o.innerText.trim() })).filter(o => o.value)
                    );
                    allOptions.push({ id, options });
                }

                // Cartesian product of options
                const combinations = allOptions.reduce((acc, curr) => {
                    return acc.flatMap(a => curr.options.map(o => [...a, { id: curr.id, value: o.value, text: o.text }]));
                }, [[]]);

                for (const combo of combinations) {
                    console.log(`  Selecting combination: ${combo.map(c => c.text).join(', ')}`);
                    for (const choice of combo) {
                        await page.selectOption(`select#${choice.id}`, choice.value);
                    }
                    
                    // Wait for dynamic update
                    await page.waitForTimeout(2000);

                    const dynamicData = await page.evaluate(() => {
                        const sku = document.querySelector('.sku')?.innerText.trim() || '';
                        const price = document.querySelector('.woocommerce-variation-price .price .woocommerce-Price-amount')?.innerText.trim() || 
                                      document.querySelector('.price .woocommerce-Price-amount')?.innerText.trim() || '';
                        
                        // Improved Image Strategy: Collect all unique image links
                        const links = Array.from(document.querySelectorAll('.woocommerce-product-gallery__image a, .woocommerce-product-gallery__wrapper a'));
                        const allImages = [...new Set(links.map(a => 
                            a.getAttribute('data-large_image') || a.getAttribute('href')
                        ).filter(src => src && src.startsWith('http')))];

                        const primaryImage = allImages[0] || '';
                        const galleryImages = allImages.slice(1);

                        return { sku, price, primaryImage, galleryImages };
                    });

                    const finalData = {
                        ...baseProductData,
                        sku: dynamicData.sku,
                        price: dynamicData.price,
                        primary_image: dynamicData.primaryImage,
                        gallery_images: dynamicData.galleryImages.join('; '),
                        name: `${baseProductData.name} (${combo.map(c => c.text).join(', ')})`,
                        url: page.url()
                    };

                    await csvWriter.writeRecords([finalData]);
                    console.log(`  ✓ Written to CSV: ${finalData.sku} | Image: ${finalData.primary_image.substring(0, 50)}...`);
                    
                    // Download Images
                    if (dynamicData.primaryImage) {
                        const safeName = finalData.name.replace(/[^a-z0-9]/gi, '_').substring(0, 50);
                        const mainFilename = `${dynamicData.sku}_${safeName}_Main.jpg`;
                        await downloadImage(dynamicData.primaryImage, mainFilename);
                        
                        for (let i = 0; i < dynamicData.galleryImages.length; i++) {
                            const altFilename = `${dynamicData.sku}_${safeName}_Alt_${i+1}.jpg`;
                            await downloadImage(dynamicData.galleryImages[i], altFilename);
                        }
                    }
                }
            } else {
                // Simple Product
                const data = await page.evaluate(() => {
                    const sku = document.querySelector('.sku')?.innerText.trim() || '';
                    const price = document.querySelector('.price .woocommerce-Price-amount')?.innerText.trim() || '';
                    
                    const links = Array.from(document.querySelectorAll('.woocommerce-product-gallery__image a, .woocommerce-product-gallery__wrapper a'));
                    const allImages = [...new Set(links.map(a => 
                        a.getAttribute('data-large_image') || a.getAttribute('href')
                    ).filter(src => src && src.startsWith('http')))];

                    const primaryImage = allImages[0] || '';
                    const galleryImages = allImages.slice(1);

                    return { sku, price, primaryImage, galleryImages };
                });

                const finalData = {
                    ...baseProductData,
                    sku: data.sku,
                    price: data.price,
                    primary_image: data.primaryImage,
                    gallery_images: data.galleryImages.join('; '),
                    url: page.url()
                };

                await csvWriter.writeRecords([finalData]);

                if (data.primaryImage) {
                    const safeName = finalData.name.replace(/[^a-z0-9]/gi, '_').substring(0, 50);
                    const mainFilename = `${data.sku}_${safeName}_Main.jpg`;
                    await downloadImage(data.primaryImage, mainFilename);
                    
                    for (let i = 0; i < data.galleryImages.length; i++) {
                        const altFilename = `${data.sku}_${safeName}_Alt_${i+1}.jpg`;
                        await downloadImage(data.galleryImages[i], altFilename);
                    }
                }
            }
        } catch (error) {
            console.error(`Error processing product at ${productUrl}:`, error.message);
        }
    }

    await browser.close();
    console.log('\n--- Scraping Finished ---');
}

scrapeVanityMart().catch(err => console.error('FATAL ERROR:', err));
