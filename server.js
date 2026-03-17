//google-chrome --remote-debugging-port=9223 --remote-allow-origins=* --user-data-dir="/home/YOUR_USER/.config/google-chrome/Default"

const express = require('express');
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// --- CONFIGURATION ---
const PORT = 5110; 
const BROWSER_URL = "http://127.0.0.1:9224"; // Second Chrome Instance
const EXTENSION_ID = "YOUR_EXTENSION_ID_HERE"; // Replace with your actual ID

let scrapeQueue = [];
let isProcessing = false;

// HTML UI
app.get('/', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>TripAdvisor Controller</title>
            <style>
                body { background: #000; color: #00ff00; font-family: 'Space Mono', monospace; display: flex; flex-direction: column; align-items: center; padding-top: 50px; margin: 0; }
                .container { width: 90%; max-width: 600px; border: 1px solid #00ff00; padding: 20px; box-shadow: 0 0 15px #00ff0033; }
                input { width: 100%; padding: 12px; background: #000; border: 1px solid #00ff00; color: #00ff00; margin-bottom: 20px; box-sizing: border-box; }
                button { background: #00ff00; color: #000; border: none; padding: 10px 20px; cursor: pointer; font-weight: bold; width: 100%; }
                .log { margin-top: 20px; font-size: 0.8rem; color: #888; text-align: left; }
            </style>
        </head>
        <body>
            <div class="container">
                <h1>TA EXTENSION REMOTE</h1>
                <input type="text" id="urlInput" placeholder="Paste TripAdvisor Search URL" autofocus>
                <button onclick="submitUrl()">SEND TO EXTENSION</button>
                <div id="status" class="log">Ready...</div>
            </div>
            <script>
                async function submitUrl() {
                    const input = document.getElementById('urlInput');
                    const status = document.getElementById('status');
                    if (!input.value.trim()) return;

                    status.innerText = "Adding to queue...";
                    const response = await fetch('/add-to-queue', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({ url: input.value })
                    });

                    if (response.ok) {
                        status.innerText = "URL sent to background worker.";
                        input.value = '';
                    }
                }
            </script>
        </body>
        </html>
    `);
});

app.post('/add-to-queue', (req, res) => {
    const targetUrl = req.body.url;
    scrapeQueue.push(targetUrl);
    console.log(`\n Queued: ${targetUrl}`);
    if (!isProcessing) processQueue();
    res.sendStatus(200);
});

async function processQueue() {
    if (scrapeQueue.length === 0) {
        isProcessing = false;
        return;
    }
    isProcessing = true;
    const url = scrapeQueue.shift();

    try {
        await controlExtension(url);
    } catch (err) {
        console.error(`Failed job:`, err.message);
    }
    processQueue();
}

async function controlExtension(targetUrl) {
    console.log(`\n🚀 Connecting to Chrome (Port 9224)...`);
    let browser = await puppeteer.connect({ browserURL: BROWSER_URL, defaultViewport: null });
    
    // Open the extension's sidepanel as a page
    const page = await browser.newPage();
    const sidepanelUrl = `chrome-extension://${EXTENSION_ID}/sidepanel.html`;

    try {
        console.log(`📡 Loading Extension Sidepanel...`);
        await page.goto(sidepanelUrl, { waitUntil: 'networkidle' });

        // Wait for the URL input in your extension's HTML
        await page.waitForSelector('#urlInput');
        
        // Type the URL into the extension's input field
        console.log(`✍️ Injecting URL: ${targetUrl}`);
        await page.evaluate((url) => {
            const input = document.getElementById('urlInput');
            input.value = url;
            // Trigger change event so the extension's JS sees it
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }, targetUrl);

        // Click the START button in your extension
        console.log(`🖱 Clicking Start in Extension...`);
        await page.click('#startBtn');

        // Watch for the "Done" or "Complete" status in the extension log
        // Adjust the selector below to match whatever your extension shows when finished
        await page.waitForFunction(
            () => document.body.innerText.includes('Complete') || document.body.innerText.includes('Done'),
            { timeout: 0 } // No timeout for long scrapes
        );

        console.log(`✅ Scrape finished via extension logic.`);

    } finally {
        await page.close();
        browser.disconnect();
    }
}

app.listen(PORT, () => console.log(`TripAdvisor Controller running on http://localhost:${PORT}`));
