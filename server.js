//google-chrome --remote-debugging-port=9224 --user-data-dir="/home/YOUR_USER/.config/google-chrome-trip"

const express = require('express');
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// --- UNIQUE CONFIGURATION ---
const PORT = 5110; // Changed from 5109 to avoid conflict
const BROWSER_URL = "http://127.0.0.1:9224"; // Using the second debug port

let scrapeQueue = [];
let isProcessing = false;

// UI remains similar but hits the new port
app.get('/', (req, res) => {
    res.send(`
        <body style="background:#000; color:#fff; font-family:monospace; text-align:center; padding-top:50px;">
            <h1>TRIPADVISOR SCRAPER (INSTANCE 2)</h1>
            <p>Running on Port 5110 | Chrome Port 9224</p>
            <input type="text" id="urlInput" placeholder="Paste TripAdvisor Search URL" style="width:80%; padding:10px; background:#111; border:1px solid #fff; color:#fff;">
            <br><br>
            <button onclick="start()" style="padding:10px 20px; cursor:pointer; background:#fff; color:#000; font-weight:bold;">START SCRAPE</button>
            <div id="status" style="margin-top:20px; color:#00ff00;"></div>
            <script>
                async function start() {
                    const url = document.getElementById('urlInput').value;
                    if(!url) return alert('URL required');
                    document.getElementById('status').innerText = 'Job added to TripAdvisor queue...';
                    await fetch('/scrape', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({ url })
                    });
                }
            </script>
        </body>
    `);
});

app.post('/scrape', (req, res) => {
    scrapeQueue.push(req.body.url);
    if (!isProcessing) processQueue();
    res.sendStatus(200);
});

async function processQueue() {
    if (scrapeQueue.length === 0) {
        isProcessing = false;
        return;
    }
    isProcessing = true;
    const targetUrl = scrapeQueue.shift();
    
    try {
        await runTripScraper(targetUrl);
    } catch (err) {
        console.error("Scrape Failed:", err.message);
    }
    processQueue();
}

async function runTripScraper(targetUrl) {
    console.log(`🚀 Connecting to TripAdvisor Instance on port 9224...`);
    
    const browser = await puppeteer.connect({ 
        browserURL: BROWSER_URL, 
        defaultViewport: null 
    });

    const page = await browser.newPage();
    
    try {
        console.log(`📡 Loading: ${targetUrl}`);
        await page.goto(targetUrl, { waitUntil: 'networkidle2', timeout: 60000 });

        // Get total hits using the pattern we found earlier
        const totalHits = await page.evaluate(() => {
            const match = document.documentElement.innerHTML.match(/total_hits%5C%5C%5C%22%3A(\d+)/);
            return match ? parseInt(match[1], 10) : 0;
        });

        if (totalHits === 0) {
            console.log("❌ No records found. Possible bot block or invalid search URL.");
            return;
        }

        console.log(`🎯 Found ${totalHits} records. Executing Batch Fetch...`);

        const results = await page.evaluate(async (baseUrl, total) => {
            let data = [];
            for (let offset = 0; offset < total; offset += 30) {
                const url = baseUrl.includes('offset=') 
                    ? baseUrl.replace(/offset=\d+/, `offset=${offset}`)
                    : `${baseUrl}&offset=${offset}`;

                try {
                    const resp = await fetch(url);
                    const html = await resp.text();
                    const match = html.match(/<script type="application\/ld\+json">(.*?"@type":"ItemList".*?)<\/script>/s);
                    
                    if (match) {
                        const json = JSON.parse(match[1]);
                        const batch = json.itemListElement.map((el, i) => ({
                            rank: offset + i + 1,
                            name: el.item.name,
                            rating: el.item.aggregateRating?.ratingValue || "N/A",
                            reviews: el.item.aggregateRating?.reviewCount || 0,
                            street: el.item.address?.streetAddress || "N/A",
                            city: el.item.address?.addressLocality || "N/A",
                            lat: el.item.geo?.latitude || "N/A",
                            lng: el.item.geo?.longitude || "N/A"
                        }));
                        data.push(...batch);
                        console.log(`Captured batch ending at ${offset + 30}`);
                    }
                } catch (e) { console.error("Batch Error:", e); }
                
                await new Promise(r => setTimeout(r, 600)); // Rate limit safety
            }
            return data;
        }, targetUrl, totalHits);

        const filename = `trip_results_${Date.now()}.json`;
        fs.writeFileSync(filename, JSON.stringify(results, null, 2));
        console.log(`🏁 FINISHED: Saved ${results.length} records to ${filename}`);

    } finally {
        await page.close();
        browser.disconnect();
    }
}

app.listen(PORT, () => console.log(`TripAdvisor Scraper Instance running on http://localhost:${PORT}`));
