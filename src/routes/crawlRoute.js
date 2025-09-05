// src/routes/crawlRoute.js

const express = require('express');
const { crawlWebsite } = require('../crawler');
const { generateMarkdownReport, generateSimpleSummary } = require('../reports/markdownReport');

const router = express.Router();

/**
 * POST /crawl
 * Main crawling endpoint that processes websites sequentially
 */
router.post('/crawl', async (req, res) => {
  console.log('Crawl request received');

  let requestBody;
  try {
    requestBody = req.body;
  } catch (error) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Crawl Failed\n\n**Error:** Invalid JSON in request body\n\n## Usage\nPlease provide a valid JSON body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "maxPages": 50,\n  "crawlDepth": 4\n}\n\`\``
    );
  }

  const { 
  url, 
  maxPages = 50,
  crawlDepth = 4,
  crawlSameOriginOnly = true,
  projectId // ✅ ADDED: Extract projectId from request
} = requestBody;

// Validate User ID
if (!projectId) {
  return res.status(400).set('Content-Type', 'text/markdown').send(
    `# Crawl Failed\n\n**Error:** projectId is required\n\n## Usage\nPlease provide a projectId in the request body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "projectId": "user123",\n  "maxPages": 50,\n  "crawlDepth": 4\n}\n\`\``
  );
}



  // Validate required parameters
  if (!url) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Crawl Failed\n\n**Error:** URL is required\n\n## Usage\nPlease provide a valid URL in the request body:\n\`\`\`json\n{\n  "url": "https://example.com",\n  "maxPages": 50,\n  "crawlDepth": 4\n}\n\`\``
    );
  }

  // Validate URL format
  try {
    new URL(url);
  } catch {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Crawl Failed\n\n**Error:** Invalid URL format\n\n**Provided URL:** \`${url}\`\n\n## Requirements\n- URL must include protocol (http:// or https://)\n- URL must be properly formatted\n\n**Example:** \`https://example.com\``
    );
  }

  // Validate numeric parameters
  const parsedMaxPages = parseInt(maxPages);
  const parsedCrawlDepth = parseInt(crawlDepth);

  if (isNaN(parsedMaxPages) || parsedMaxPages < 1 ) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Crawl Failed\n\n**Error:** maxPages must be a number between 1 and 1000\n\n**Provided:** \`${maxPages}\``
    );
  }

  if (isNaN(parsedCrawlDepth) || parsedCrawlDepth < 1 ) {
    return res.status(400).set('Content-Type', 'text/markdown').send(
      `# Crawl Failed\n\n**Error:** crawlDepth must be a number between 1 and 10\n\n**Provided:** \`${crawlDepth}\``
    );
  }

  // Log the crawl parameters for debugging
  console.log(`Starting crawl with parameters:`, {
    url,
    maxPages: parsedMaxPages,
    crawlDepth: parsedCrawlDepth,
    crawlSameOriginOnly
  });

  let results = [];

  try {
    // Start the sequential crawling process
    console.log('Initiating sequential crawl...');
    
    results = await crawlWebsite({
      url,
      maxPages: parsedMaxPages,
      crawlDepth: parsedCrawlDepth,
      crawlSameOriginOnly
    });

    console.log(`Sequential crawl completed: ${results.length} pages processed`);

    // Generate comprehensive markdown report
    const markdownOutput = generateMarkdownReport(url, results);

    // Log summary for server logs
    const summary = generateSimpleSummary(url, results);
    console.log(`Crawl summary: ${summary}`);

    return res.status(200).set({
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Total-Pages": results.length.toString(),
      "X-Successful-Pages": results.filter(r => r.status === 'success').length.toString(),
      "X-Error-Count": results.reduce((sum, r) => sum + (r.errorCount || 0), 0).toString()
    }).send(markdownOutput);

  } catch (error) {
    console.error('Critical error during crawl:', error.message);
    console.error('Stack trace:', error.stack);

    let errorMessage = error.message;
    let suggestions = '';

    // Provide specific error handling suggestions based on error type
    if (error.message.includes('timeout') || error.message.includes('Navigation timeout')) {
      suggestions = `\n\n## Possible Solutions\n- The website may be slow or unresponsive\n- Try reducing the number of pages to crawl\n- Check if the website is accessible from your browser`;
    } else if (error.message.includes('net::ERR_') || error.message.includes('network')) {
      suggestions = `\n\n## Possible Solutions\n- Check your internet connection\n- Verify the URL is correct and accessible\n- The website may be blocking automated requests`;
    } else if (error.message.includes('Browser') || error.message.includes('Chrome') || error.message.includes('Puppeteer')) {
      suggestions = `\n\n## Possible Solutions\n- Browser initialization failed\n- Chrome may not be properly installed\n- Check Docker configuration and Chrome dependencies`;
    } else if (error.message.includes('Invalid URL')) {
      suggestions = `\n\n## Possible Solutions\n- Ensure the URL includes the protocol (https://)\n- Check for typos in the URL\n- Verify the URL is accessible in a regular browser`;
    }

    // Generate report even for critical failures if we have partial results
    let reportContent = '';
    if (results && results.length > 0) {
      try {
        reportContent = generateMarkdownReport(url, results);
        reportContent += `\n\n---\n## Critical Error During Crawl\n\n**Error:** ${errorMessage}\n**Timestamp:** ${new Date().toISOString()}\n\n**Note:** The above results were collected before the critical error occurred.${suggestions}`;
        
        // Return partial success with results
        return res.status(200).set({
          "Content-Type": "text/markdown; charset=utf-8",
          "X-Partial-Results": "true",
          "X-Total-Pages": results.length.toString()
        }).send(reportContent);
        
      } catch (reportError) {
        console.error('Failed to generate report from partial results:', reportError.message);
        reportContent = `# Crawl Partially Completed\n\n**Error:** ${errorMessage}\n\n**URL:** ${url}\n**Timestamp:** ${new Date().toISOString()}\n\n**Partial Results:** ${results.length} pages were processed before the critical error occurred.\n\nReport generation failed, but crawl data was collected.${suggestions}`;
        
        return res.status(207).set({
          "Content-Type": "text/markdown; charset=utf-8",
          "X-Partial-Results": "true"
        }).send(reportContent);
      }
    } else {
      // No results collected
      reportContent = `# Crawl Failed\n\n**Error:** ${errorMessage}\n\n**URL:** ${url}\n**Timestamp:** ${new Date().toISOString()}\n\n**Results:** No pages could be processed due to the critical error.${suggestions}\n\n---\n\n*If this error persists, please check the website accessibility and try again with different parameters.*`;
      
      return res.status(500).set({
        "Content-Type": "text/markdown; charset=utf-8"
      }).send(reportContent);
    }
  }
});

/**
 * GET /crawl - Show usage information
 */
router.get('/crawl', (req, res) => {
  res.json({
    endpoint: '/crawl',
    method: 'POST',
    description: 'Sequential web crawler that processes one page at a time to prevent memory leaks',
   parameters: {
  url: {
    type: 'string',
    required: true,
    description: 'The URL to start crawling from',
    example: 'https://example.com'
  },
  projectId: { // ✅ ADDED
    type: 'string',
    required: true,
    description: 'Unique identifier for the user/session',
    example: 'user123'
  },
  // ...

    example: {
  method: 'POST',
  url: '/crawl',
  headers: {
    'Content-Type': 'application/json'
  },
  body: {
    url: 'https://example.com',
    projectId: 'user123', // ✅ ADDED
    maxPages: 25,
    crawlDepth: 3,
    crawlSameOriginOnly: true
  }
},
    response: {
      contentType: 'text/markdown',
      description: 'Detailed markdown report with error analysis and performance insights'
    },
    features: [
      'Sequential processing (one page at a time)',
      'Memory leak prevention',
      'Error deduplication',
      'Performance analysis',
      'Comprehensive error tracking',
      'Link extraction and depth-based crawling'
    ]
  }});
});

module.exports = router;