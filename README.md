# Vanity Mart Data Scraping Bot

A professional Node.js scraping bot designed to extract product details and high-resolution images from the Vanity Mart WooCommerce store.

## Features
- **Deep Crawl**: Automatically navigates through product categories and pagination.
- **Variation Handling**: Iterates through all size/color/countertop combinations to capture specific SKUs and prices.
- **High-Res Images**: Extracts and downloads original high-resolution imagery.
- **Anti-Detection**: Implements randomized User-Agent, custom viewport, and network delay strategies.

## Setup
1. Clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Install Playwright browsers:
   ```bash
   npx playwright install chromium
   ```
4. Run the scraper:
   ```bash
   node scraper.js
   ```

## Output
- **CSV**: Extracted data is saved to `Vanity_Mart_Scrape.csv`.
- **Images**: Downloaded imagery is organized in the `Vanity_Mart_Scrape_Images` directory.
