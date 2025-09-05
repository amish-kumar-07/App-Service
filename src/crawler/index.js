const { Cluster } = require('puppeteer-cluster');
const { processSinglePageTask } = require('./pageHandler');
const { normalizeUrl, logProgress } = require('../utils/logger');

/**
 * Initialize Puppeteer Cluster optimized for Azure Basic Plan
 */
const initializeCluster = async () => {
  console.log('Initializing Puppeteer Cluster for Azure Basic Plan...');
  
  // Conservative Chrome args for Azure Basic Plan
  const chromeArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--no-zygote',
    '--single-process', // Critical for Basic Plan
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=TranslateUI,VizDisplayCompositor',
    '--disable-extensions',
    '--disable-default-apps',
    '--disable-plugins',
    '--disable-background-networking',
    '--disable-crash-reporter',
    '--disable-logging',
    '--log-level=3',
    '--no-default-browser-check',
    '--ignore-certificate-errors',
    '--ignore-ssl-errors',
    '--disable-web-security',
    '--memory-pressure-off',
    '--max_old_space_size=512', // Limit memory for Basic Plan
    '--disable-background-mode',
    '--disable-default-apps',
    '--disable-hang-monitor'
  ];

  let cluster;
  try {
    // Very conservative settings for Azure Basic Plan
    cluster = await Cluster.launch({
      concurrency: Cluster.CONCURRENCY_PAGE,
      maxConcurrency: 10, 
      timeout: 40000, // Shorter timeout
      retryLimit: 0, // No retries to save resources
      retryDelay: 1000,
      skipDuplicateUrls: true,
      sameDomainDelay: 1000, // Add delay between requests
      puppeteerOptions: {
        headless: true,
        args: chromeArgs,
        timeout: 30000,
        protocolTimeout: 40000,
        dumpio: false,
        ignoreDefaultArgs: ['--enable-automation'],
        executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome-stable'
      }
    });

    console.log('Puppeteer Cluster initialized successfully');
    console.log(`Max concurrency: ${cluster.maxConcurrency}`);
    
    // Define the task with error handling
    await cluster.task(async ({ page, data }) => {
      try {
        return await processSinglePageTask({ page, data });
      } catch (error) {
        console.error(`Task error for ${data.url}:`, error.message);
        return {
          url: data.url,
          status: 'failed',
          errorCount: 1,
          logs: [{
            type: 'task-error',
            message: `Task failed: ${error.message}`,
            timestamp: new Date().toISOString(),
            pageUrl: data.url
          }],
          depth: data.depth || 0,
          extractedLinks: [],
          navigationSuccessful: false
        };
      }
    });
    
    return cluster;
    
  } catch (error) {
    console.error('Failed to initialize cluster:', error.message);
    if (cluster) {
      try {
        await cluster.close();
      } catch (closeError) {
        console.error('Error closing failed cluster:', closeError.message);
      }
    }
    throw new Error(`Cluster initialization failed: ${error.message}`);
  }
};

/**
 * Memory-conscious crawler for Azure Basic Plan
 */
const crawlWithCluster = async (
  cluster,
  startUrl,
  maxPages,
  crawlDepth,
  crawlSameOriginOnly
) => {
  const results = [];
  const visitedUrls = new Set();
  const failedUrls = new Set();
  const pendingUrls = [{ url: startUrl, depth: 0 }];
  let completedCount = 0;

  console.log(`Starting crawl: ${startUrl} (maxPages=${maxPages}, depth=${crawlDepth})`);

  let baseOrigin;
  try {
    baseOrigin = new URL(startUrl).origin;
  } catch (error) {
    throw new Error(`Invalid start URL: ${startUrl}`);
  }

  // Process URLs sequentially for Basic Plan stability
  while (pendingUrls.length > 0 && completedCount < maxPages) {
    const urlItem = pendingUrls.shift();
    if (!urlItem) break;

    let normalizedUrl;
    try {
      normalizedUrl = normalizeUrl(urlItem.url);
    } catch (error) {
      console.log(`Skipping invalid URL: ${urlItem.url}`);
      continue;
    }

    // Skip if already processed
    if (visitedUrls.has(normalizedUrl) || failedUrls.has(normalizedUrl)) {
      continue;
    }

    // Validate URL
    try {
      const urlObj = new URL(urlItem.url);
      
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        continue;
      }

      if (crawlSameOriginOnly && urlObj.origin !== baseOrigin) {
        continue;
      }

      // Skip non-HTML resources
      const pathname = urlObj.pathname.toLowerCase();
      const skipPatterns = [
        /\.(pdf|zip|exe|doc|docx|xls|xlsx|ppt|pptx|mp3|mp4|avi|mov|wmv|flv|jpg|jpeg|png|gif|svg|ico|css|js|xml|json|txt|csv)$/,
        /\/(api|ajax|json|xml|rss|feed|download|file|attachment)\//,
        /\/(admin|login|logout|register|signup|signin)\//
      ];

      if (skipPatterns.some(pattern => pattern.test(pathname))) {
        continue;
      }

    } catch (urlError) {
      console.log(`Invalid URL format: ${urlItem.url}`);
      continue;
    }

    visitedUrls.add(normalizedUrl);
    completedCount++;

    try {
      logProgress(completedCount, maxPages, urlItem.url, urlItem.depth);

      // Execute with comprehensive error handling
      const taskData = {
        url: urlItem.url,
        depth: urlItem.depth,
        startUrl: startUrl,
        crawlSameOriginOnly: crawlSameOriginOnly,
        maxPages: maxPages,
        crawlDepth: crawlDepth
      };

      let result;
      try {
        result = await cluster.execute(taskData);
      } catch (executeError) {
        console.error(`Execution failed for ${urlItem.url}:`, executeError.message);
        result = {
          url: urlItem.url,
          status: 'failed',
          errorCount: 1,
          logs: [{
            type: 'execution-error',
            message: `Execution failed: ${executeError.message}`,
            timestamp: new Date().toISOString(),
            pageUrl: urlItem.url
          }],
          depth: urlItem.depth,
          extractedLinks: [],
          navigationSuccessful: false
        };
      }

      if (!result) {
        console.error(`No result returned for ${urlItem.url}`);
        result = {
          url: urlItem.url,
          status: 'failed',
          errorCount: 1,
          logs: [{
            type: 'no-result-error',
            message: 'No result returned from cluster task',
            timestamp: new Date().toISOString(),
            pageUrl: urlItem.url
          }],
          depth: urlItem.depth,
          extractedLinks: [],
          navigationSuccessful: false
        };
      }

      results.push(result);

      // Add new links if successful and we need more pages
      if (result.navigationSuccessful && 
          result.extractedLinks && 
          result.extractedLinks.length > 0 &&
          urlItem.depth < crawlDepth - 1 && 
          maxPages > 1 &&
          completedCount < maxPages) {
        
        const newLinks = result.extractedLinks
          .slice(0, Math.min(20, maxPages - completedCount)) // Limit new links
          .map(link => {
            try {
              return normalizeUrl(link);
            } catch {
              return null;
            }
          })
          .filter(link => link !== null)
          .filter(link => !visitedUrls.has(link))
          .filter(link => !failedUrls.has(link))
          .filter(link => {
            try {
              const linkObj = new URL(link);
              return !crawlSameOriginOnly || linkObj.origin === baseOrigin;
            } catch {
              return false;
            }
          })
          .map(link => ({ url: link, depth: urlItem.depth + 1 }));
        
        if (newLinks.length > 0) {
          pendingUrls.push(...newLinks);
          console.log(`Added ${newLinks.length} new links at depth ${urlItem.depth + 1}`);
        }
      } else if (!result.navigationSuccessful) {
        failedUrls.add(normalizedUrl);
      }

    } catch (processingError) {
      console.error(`Processing error for ${urlItem.url}:`, processingError.message);
      failedUrls.add(normalizedUrl);
      
      results.push({
        url: urlItem.url,
        status: 'failed',
        errorCount: 1,
        logs: [{
          type: 'processing-error',
          message: `Processing failed: ${processingError.message}`,
          timestamp: new Date().toISOString(),
          pageUrl: urlItem.url,
          stack: processingError.stack
        }],
        depth: urlItem.depth,
        extractedLinks: [],
        navigationSuccessful: false
      });
    }

    // Memory management: clear old results periodically
    if (results.length > 100) {
      console.log(`Trimming results for memory management`);
      // Keep only recent results
      results.splice(0, results.length - 50);
    }

    // Progress logging
    if (completedCount % 3 === 0) {
      const successful = results.filter(r => r.status === 'success').length;
      const failed = results.filter(r => r.status === 'failed').length;
      console.log(`Progress: ${completedCount}/${maxPages} pages processed (${successful} successful, ${failed} failed)`);
    }

    // Add delay between requests for Basic Plan
    if (pendingUrls.length > 0) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }

  console.log(`Crawl completed: ${results.length} pages processed`);
  return results;
};

/**
 * Main crawl function with enhanced error handling
 */
const crawlWebsite = async (options) => {
  const {
    url,
    maxPages = 1,
    crawlDepth = 2,
    crawlSameOriginOnly = true
  } = options || {};

  if (!url) {
    throw new Error('URL is required');
  }

  // Validate URL
  try {
    const urlObj = new URL(url);
    if (!['http:', 'https:'].includes(urlObj.protocol)) {
      throw new Error('URL must use HTTP or HTTPS protocol');
    }
  } catch (error) {
    throw new Error(`Invalid URL: ${error.message}`);
  }

  // Validate parameters
  const validatedMaxPages = Math.min(Math.max(1, parseInt(maxPages) || 1), 50); // Limit for Basic Plan
  const validatedDepth = Math.min(Math.max(1, parseInt(crawlDepth) || 2), 5); // Limit depth

  console.log(`Starting crawl with validated params: maxPages=${validatedMaxPages}, depth=${validatedDepth}`);

  let cluster = null;
  let results = [];

  try {
    cluster = await initializeCluster();
    
    // Test cluster connectivity
    try {
      const testResult = await cluster.execute({ 
        url: 'about:blank', 
        test: true,
        maxPages: 1,
        crawlDepth: 1
      });
      if (testResult && testResult.status === 'test') {
        console.log('Cluster connectivity verified');
      }
    } catch (testError) {
      console.warn('Cluster test failed:', testError.message);
      // Continue anyway as test might fail but real crawl could work
    }

    results = await crawlWithCluster(
      cluster,
      url,
      validatedMaxPages,
      validatedDepth,
      crawlSameOriginOnly
    );

    return results;

  } catch (error) {
    console.error('Critical error in crawlWebsite:', error.message);
    console.error('Error stack:', error.stack);
    
    // Return partial results if available
    if (results && results.length > 0) {
      console.log(`Returning ${results.length} partial results due to error`);
      return results;
    }
    
    throw error;
  } finally {
    if (cluster) {
      try {
        console.log('Closing cluster...');
        await cluster.idle();
        await cluster.close();
        console.log('Cluster closed successfully');
      } catch (closeError) {
        console.error('Error closing cluster:', closeError.message);
        // Don't throw here, just log
      }
    }
    
    // Force garbage collection if available (helps with Basic Plan memory)
    if (global.gc) {
      try {
        global.gc();
      } catch (gcError) {
        // Ignore GC errors
      }
    }
  }
};

module.exports = {
  crawlWebsite,
  initializeCluster
};