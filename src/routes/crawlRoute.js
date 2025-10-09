// src/routes/crawlRoute.js

const express = require('express');
const { crawlWebsite, getBrowserStatus , takescreenshot} = require('../crawler');
const { generateMarkdownReport, generateSimpleSummary } = require('../reports/markdownReport');
const sharp = require('sharp');
const { BlobServiceClient } = require('@azure/storage-blob');

// Use your actual storage account connection string
const AZURE_CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;
const containerName = "screenshots"; // Container name, not account name
const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_CONNECTION_STRING);

const router = express.Router();

/**
 * POST /crawl
 * Single page processing endpoint with concurrent support
 */
router.post('/crawl', (req, res) => {
  console.log('Single page processing request received');

  let requestBody;
  try {
    requestBody = req.body;
  } catch (error) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Page Processing Failed\n\n**Error:** Invalid JSON in request body\n\n## Usage\nPlease provide a valid JSON body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "projectId": "user123"\n}\n\`\``
    );
  }

  const { 
    url, 
    projectId
  } = requestBody;

  // Validate projectId (required for tab management)
  if (!projectId) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Page Processing Failed\n\n**Error:** projectId is required\n\n## Usage\nPlease provide a projectId in the request body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "projectId": "user123"\n}\n\`\``
    );
  }

  // Validate required URL parameter
  if (!url) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Page Processing Failed\n\n**Error:** URL is required\n\n## Usage\nPlease provide a valid URL in the request body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "projectId": "${projectId}"\n}\n\`\``
    );
  }

  // Validate URL format
  try {
    new URL(url);
  } catch {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Page Processing Failed\n\n**Error:** Invalid URL format\n\n**Provided URL:** \`${url}\`\n\n## Requirements\n- URL must include protocol (http:// or https://)\n- URL must be properly formatted\n\n**Example:** \`https://example.com\``
    );
  }

  // Log the processing parameters
  console.log(`[${projectId}] Starting single page processing:`, {
    url,
    timestamp: new Date().toISOString()
  });

  // Process the request asynchronously without blocking other requests
  processRequestAsync(url, projectId, res);
});


/**
 * POST /screenshot
 * Simple screenshot endpoint
 */
router.post('/screenshot', async (req, res) => {
  const { url, projectId } = req.body;

  if (!url) {
    return res.status(400).json({ error: "URL is required" });
  }
  if (!projectId) {
    return res.status(400).json({ error: "projectId is required" });
  }

  try {
    const containerClient = blobServiceClient.getContainerClient(containerName);
    
    await containerClient.createIfNotExists({
      access: 'blob'
    });

    const screenshot = await takescreenshot(url, projectId);
    
    // Convert PNG to WebP using sharp
    const webpBuffer = await sharp(screenshot)
      .webp({ quality: 80 }) // Adjust quality as needed
      .toBuffer();

    const blobName = `${projectId}/${Date.now()}.webp`;
    const blockBlobClient = containerClient.getBlockBlobClient(blobName);

    await blockBlobClient.upload(webpBuffer, webpBuffer.length, {
      blobHTTPHeaders: { blobContentType: 'image/webp' }
    });

    res.json({ 
      screenshotUrl: blockBlobClient.url 
    });
  } catch (error) {
    console.error(`[${projectId}] Screenshot failed:`, error.message);
    res.status(500).json({ error: "Failed to take screenshot" });
  }
});


/**
 * Async request processor - enables true concurrency
 */
async function processRequestAsync(url, projectId, res) {
  let results = [];

  try {
    console.log(`[${projectId}] Initiating concurrent page processing...`);
    
    // Process single page using concurrent browser architecture
    results = await crawlWebsite({
      url
    }, projectId); // Pass projectId for tab management

    console.log(`[${projectId}] Page processing completed: ${results.length} result`);

    // Generate comprehensive markdown report (works with single page results)
    const markdownOutput = generateMarkdownReport(url, results);

    const summary = generateSimpleSummary(url, results);
    console.log(`[${projectId}] Processing summary: ${summary}`);

    return res.status(200).set({
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Total-Pages": results.length.toString(),
      "X-Successful-Pages": results.filter(r => r.status === 'success').length.toString(),
      "X-Error-Count": results.reduce((sum, r) => sum + (r.errorCount || 0), 0).toString(),
      "X-Project-ID": projectId,
      "X-Processing-Mode": "concurrent"
    }).send(markdownOutput);

  } catch (error) {
    console.error(`[${projectId}] Critical error during page processing:`, error.message);
    console.error(`[${projectId}] Stack trace:`, error.stack);

    let errorMessage = error.message;
    let suggestions = '';

    // Provide specific error handling suggestions based on error type
    if (error.message.includes('timeout') || error.message.includes('Navigation timeout')) {
      suggestions = `\n\n## Possible Solutions\n- The website may be slow or unresponsive\n- Check if the website is accessible from your browser`;
    } else if (error.message.includes('net::ERR_') || error.message.includes('network')) {
      suggestions = `\n\n## Possible Solutions\n- Check your internet connection\n- Verify the URL is correct and accessible\n- The website may be blocking automated requests`;
    } else if (error.message.includes('Browser') || error.message.includes('Chrome') || error.message.includes('Puppeteer')) {
      suggestions = `\n\n## Possible Solutions\n- Browser initialization failed\n- Chrome may not be properly installed\n- Check Docker configuration and Chrome dependencies`;
    } else if (error.message.includes('Invalid URL')) {
      suggestions = `\n\n## Possible Solutions\n- Ensure the URL includes the protocol (https://)\n- Check for typos in the URL\n- Verify the URL is accessible in a regular browser`;
    } else if (error.message.includes('ProjectId') || error.message.includes('Tab')) {
      suggestions = `\n\n## Possible Solutions\n- Browser tab management failed\n- Try again in a few moments\n- Check if high concurrent load is affecting processing`;
    }

    // Generate report even for failures if we have partial results
    let reportContent = '';
    if (results && results.length > 0) {
      try {
        reportContent = generateMarkdownReport(url, results);
        reportContent += `\n\n---\n## Critical Error During Processing\n\n**Error:** ${errorMessage}\n**Timestamp:** ${new Date().toISOString()}\n\n**Note:** The above results were collected before the critical error occurred.${suggestions}`;
        
        // Return partial success with results
        return res.status(200).set({
          "Content-Type": "text/markdown; charset=utf-8",
          "X-Partial-Results": "true",
          "X-Total-Pages": results.length.toString(),
          "X-Project-ID": projectId
        }).send(reportContent);
        
      } catch (reportError) {
        console.error(`[${projectId}] Failed to generate report from partial results:`, reportError.message);
        reportContent = `# Page Processing Partially Completed\n\n**Error:** ${errorMessage}\n\n**URL:** ${url}\n**Project ID:** ${projectId}\n**Timestamp:** ${new Date().toISOString()}\n\n**Partial Results:** ${results.length} result was processed before the critical error occurred.\n\nReport generation failed, but processing data was collected.${suggestions}`;
        
        return res.status(207).set({
          "Content-Type": "text/markdown; charset=utf-8",
          "X-Partial-Results": "true",
          "X-Project-ID": projectId
        }).send(reportContent);
      }
    } else {
      // No results collected
      reportContent = `# Page Processing Failed\n\n**Error:** ${errorMessage}\n\n**URL:** ${url}\n**Project ID:** ${projectId}\n**Timestamp:** ${new Date().toISOString()}\n\n**Results:** The page could not be processed due to the critical error.${suggestions}\n\n---\n\n*If this error persists, please check the website accessibility and try again.*`;
      
      return res.status(500).set({
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Project-ID": projectId
      }).send(reportContent);
    }
  }
}

/**
 * GET /status
 * Browser status endpoint for monitoring concurrent processing
 */
router.get('/status', (req, res) => {
  try {
    const browserStatus = getBrowserStatus();
    
    return res.status(200).json({
      ...browserStatus,
      timestamp: new Date().toISOString(),
      mode: 'concurrent-processing',
      concurrentCapable: true
    });
  } catch (error) {
    console.error('Status check error:', error.message);
    return res.status(500).json({
      error: 'Failed to get browser status',
      message: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * POST /batch
 * Optional batch endpoint for explicit concurrent processing
 * (For testing concurrent capabilities)
 */
router.post('/batch', (req, res) => {
  console.log('Batch processing request received');

  let requestBody;
  try {
    requestBody = req.body;
  } catch (error) {
    return res.status(400).set('Content-Type', 'application/json').send({
      error: 'Invalid JSON in request body',
      message: 'Please provide a valid JSON body with requests array'
    });
  }

  const { requests } = requestBody;

  // Validate requests array
  if (!Array.isArray(requests) || requests.length === 0) {
    return res.status(400).set('Content-Type', 'application/json').send({
      error: 'Requests array is required',
      message: 'Please provide an array of requests with url and projectId'
    });
  }

  // Validate each request
  for (let i = 0; i < requests.length; i++) {
    const request = requests[i];
    if (!request.url || !request.projectId) {
      return res.status(400).set('Content-Type', 'application/json').send({
        error: `Invalid request at index ${i}`,
        message: 'Each request must have url and projectId'
      });
    }

    try {
      new URL(request.url);
    } catch {
      return res.status(400).set('Content-Type', 'application/json').send({
        error: `Invalid URL at index ${i}`,
        message: `URL must be properly formatted: ${request.url}`
      });
    }
  }

  console.log(`Starting batch processing of ${requests.length} requests`);

  // Process batch request asynchronously
  processBatchAsync(requests, res);
});

/**
 * Async batch processor for testing concurrent capabilities
 */
async function processBatchAsync(requests, res) {
  try {
    const { crawlWebsiteConcurrent } = require('../crawler');
    
    console.log(`Processing ${requests.length} requests concurrently...`);
    
    const results = await crawlWebsiteConcurrent(requests);
    
    console.log(`Batch processing completed: ${results.length} results`);

    // Group results by success/failure
    const successful = results.filter(r => r.status === 'success').length;
    const failed = results.filter(r => r.status === 'error').length;

    return res.status(200).json({
      success: true,
      totalRequests: requests.length,
      successfulRequests: successful,
      failedRequests: failed,
      results: results,
      timestamp: new Date().toISOString(),
      processingMode: 'concurrent-batch'
    });

  } catch (error) {
    console.error('Batch processing error:', error.message);
    
    return res.status(500).json({
      success: false,
      error: 'Batch processing failed',
      message: error.message,
      timestamp: new Date().toISOString()
    });
  }
}

module.exports = router;