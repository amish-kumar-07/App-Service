const { normalizeUrl, logWithContext } = require('../utils/logger');
const ErrorTracker = require('./errorTracker');

const extractLinks = async (page, baseUrl, sameOriginOnly = true) => {
  if (!page || page.isClosed()) {
    throw new Error('Page is not available for link extraction');
  }

  try {
    const links = await page.evaluate((baseUrl, sameOriginOnly) => {
      try {
        const baseOrigin = new URL(baseUrl).origin;
        const allLinks = new Set();
        
        // Extract all anchor tags with href
        const anchors = Array.from(document.querySelectorAll('a[href]'));
        console.log(`Found ${anchors.length} anchor tags on page`);
        
        anchors.forEach(anchor => {
          try {
            const href = anchor.getAttribute('href');
            if (href && href.trim()) allLinks.add(href.trim());
          } catch (e) {
            // Skip individual problematic links
          }
        });
        
        // Get base URL for relative links
        let documentBaseUrl = baseUrl;
        try {
          const baseElement = document.querySelector('base[href]');
          if (baseElement) {
            const baseHref = baseElement.getAttribute('href');
            if (baseHref && baseHref.trim()) {
              documentBaseUrl = baseHref.trim();
            }
          }
        } catch (e) {
          console.log('Error processing base element:', e.message);
        }
        
        console.log(`Total unique raw links found: ${allLinks.size}`);
        
        // Process all collected links with error handling
        const processedLinks = [];
        for (const href of allLinks) {
          if (!href || typeof href !== 'string') continue;
          
          const trimmedHref = href.trim();
          if (!trimmedHref || trimmedHref === '#' || trimmedHref === '/' || trimmedHref === '.') continue;
          
          // Skip non-HTTP protocols
          if (trimmedHref.toLowerCase().startsWith('javascript:') ||
              trimmedHref.toLowerCase().startsWith('mailto:') ||
              trimmedHref.toLowerCase().startsWith('tel:') ||
              trimmedHref.toLowerCase().startsWith('ftp:')) {
            continue;
          }
          
          try {
            let absoluteUrl;
            
            if (trimmedHref.startsWith('http://') || trimmedHref.startsWith('https://')) {
              absoluteUrl = new URL(trimmedHref);
            } else if (trimmedHref.startsWith('//')) {
              absoluteUrl = new URL('https:' + trimmedHref);
            } else {
              absoluteUrl = new URL(trimmedHref, documentBaseUrl);
            }
            
            // Origin filtering
            if (sameOriginOnly && absoluteUrl.origin !== baseOrigin) {
              continue;
            }
            
            // File type filtering
            const pathname = absoluteUrl.pathname.toLowerCase();
            if (pathname.match(/\.(pdf|zip|exe|doc|docx|xls|xlsx|ppt|pptx|mp3|mp4|avi|mov|wmv|flv|jpg|jpeg|png|gif|svg|ico|css|js|xml|json|txt|csv)$/)) {
              continue;
            }
            
            // Path filtering
            if (pathname.includes('/api/') ||
                pathname.includes('/ajax/') ||
                pathname.includes('/json/') ||
                pathname.includes('/download/') ||
                pathname.includes('/admin/') ||
                pathname.includes('/login/') ||
                pathname.includes('/logout/')) {
              continue;
            }
            
            processedLinks.push(absoluteUrl.href);
          } catch (urlError) {
            console.log(`Failed to process URL: ${trimmedHref}`, urlError.message);
          }
        }
        
        console.log(`After processing and filtering: ${processedLinks.length} valid links`);
        return processedLinks;
      } catch (error) {
        console.error('Error in page.evaluate:', error.message);
        return [];
      }
    }, baseUrl, sameOriginOnly);

    if (!Array.isArray(links)) {
      console.warn('Link extraction returned non-array result, defaulting to empty array');
      return [];
    }

    // Normalize URLs with error handling
    const uniqueLinks = [];
    const seenLinks = new Set();
    
    for (const link of links) {
      try {
        const normalizedLink = normalizeUrl(link);
        if (!seenLinks.has(normalizedLink)) {
          seenLinks.add(normalizedLink);
          uniqueLinks.push(normalizedLink);
        }
      } catch (normError) {
        console.warn(`Failed to normalize URL: ${link}`);
        // Add original URL if normalization fails
        if (!seenLinks.has(link)) {
          seenLinks.add(link);
          uniqueLinks.push(link);
        }
      }
    }

    logWithContext(baseUrl, `Final extracted links: ${uniqueLinks.length} unique URLs`);
    
    if (uniqueLinks.length > 0 && uniqueLinks.length <= 3) {
      logWithContext(baseUrl, `Sample links: ${uniqueLinks.join(', ')}`);
    } else if (uniqueLinks.length > 3) {
      logWithContext(baseUrl, `Sample links: ${uniqueLinks.slice(0, 3).join(', ')} (and ${uniqueLinks.length - 3} more)`);
    }
    
    return uniqueLinks;
  } catch (error) {
    logWithContext(baseUrl, `Error extracting links: ${error.message}`, 'error');
    return [];
  }
};

const processSinglePageTask = async ({ page, data }) => {
  // Handle test connectivity requests
  if (data && data.test) {
    return { status: 'test', message: 'Cluster connectivity test successful' };
  }

  // Validate input data
  if (!data || typeof data !== 'object') {
    return {
      url: 'unknown',
      status: 'failed',
      errorCount: 1,
      logs: [{
        type: 'validation-error',
        message: 'Invalid task data provided',
        timestamp: new Date().toISOString(),
        pageUrl: 'unknown'
      }],
      depth: 0,
      extractedLinks: [],
      navigationSuccessful: false
    };
  }

  const { 
    url, 
    depth = 0, 
    startUrl, 
    crawlSameOriginOnly = true, 
    maxPages = 1, 
    crawlDepth = 2 
  } = data;

  if (!url || typeof url !== 'string') {
    return {
      url: url || 'invalid',
      status: 'failed',
      errorCount: 1,
      logs: [{
        type: 'validation-error',
        message: 'URL is required and must be a string',
        timestamp: new Date().toISOString(),
        pageUrl: url || 'invalid'
      }],
      depth,
      extractedLinks: [],
      navigationSuccessful: false
    };
  }

  if (!page) {
    return {
      url,
      status: 'failed',
      errorCount: 1,
      logs: [{
        type: 'page-error',
        message: 'No page instance provided',
        timestamp: new Date().toISOString(),
        pageUrl: url
      }],
      depth,
      extractedLinks: [],
      navigationSuccessful: false
    };
  }

  const errorTracker = new ErrorTracker();
  const startTime = Date.now();
  let handlers = null;

  try {
    // Check if page is already closed
    if (page.isClosed()) {
      throw new Error('Page is already closed');
    }

    // Basic page configuration with error handling
    try {
      page.setDefaultTimeout(25000); // Shorter for Basic Plan
      page.setDefaultNavigationTimeout(25000);
      await page.setViewport({ width: 1280, height: 720 });

      // Set user agent with fallback
      try {
        const browserVersion = await page.browser().version();
        await page.setUserAgent(`Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ${browserVersion} Safari/537.36`);
      } catch (uaError) {
        console.warn(`Failed to set user agent: ${uaError.message}`);
        await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      }
    } catch (configError) {
      console.warn(`Page configuration warning: ${configError.message}`);
    }

    // Setup error handlers
    try {
      handlers = errorTracker.createPageErrorHandlers(page, url);
    } catch (handlerError) {
      console.warn(`Error handler setup failed: ${handlerError.message}`);
    }
 
    logWithContext(url, `Processing at depth ${depth} in cluster task`);

    let navigationSuccessful = false;
    
    try {
      const response = await page.goto(url, { 
        waitUntil: 'domcontentloaded',
        timeout: 25000
      });

      if (!response) {
        throw new Error('Navigation failed - no response received');
      }

      const status = response.status();
      if (status >= 400) {
        throw new Error(`HTTP ${status}: ${response.statusText() || 'Unknown error'}`);
      }

      if (page.isClosed()) {
        throw new Error('Page closed during navigation');
      }

      const finalUrl = page.url();
      if (finalUrl !== url) {
        logWithContext(url, `Redirected to: ${finalUrl}`);
      }

      navigationSuccessful = true;

    } catch (navError) {
      logWithContext(url, `Navigation failed: ${navError.message}`, 'warn');
      
      // Special handling for homepage failures
      if (startUrl && normalizeUrl(url) === normalizeUrl(startUrl)) {
        return {
          url,
          status: 'failed',
          errorCount: 1,
          logs: [{
            type: 'homepage-navigation-error',
            message: `Homepage failed to load: ${navError.message}`,
            timestamp: new Date().toISOString(),
            pageUrl: url,
            stack: navError.stack
          }],
          loadTime: Date.now() - startTime,
          depth,
          extractedLinks: [],
          navigationSuccessful: false
        };
      }
    }

    let extractedLinks = [];
    
    if (navigationSuccessful && !page.isClosed()) {
      try {
        // Wait for page to stabilize
        await new Promise(resolve => setTimeout(resolve, 1000)); // Reduced wait time

        // Determine if we should extract links
        const shouldExtractLinks = maxPages > 1 && 
                                 depth < (crawlDepth - 1) && 
                                 !page.isClosed();
        
        if (shouldExtractLinks) {
          try {
            extractedLinks = await extractLinks(page, url, crawlSameOriginOnly);
            logWithContext(url, `Successfully extracted ${extractedLinks.length} links`);
            
            // Limit links to prevent memory issues on Basic Plan
            if (extractedLinks.length > 50) {
              extractedLinks = extractedLinks.slice(0, 50);
              logWithContext(url, `Limited to first 50 links for memory management`);
            }
          } catch (linkError) {
            logWithContext(url, `Link extraction failed: ${linkError.message}`, 'error');
            errorTracker.addLog({
              type: 'link-extraction-error',
              message: `Failed to extract links: ${linkError.message}`,
              pageUrl: url,
              timestamp: new Date().toISOString(),
              stack: linkError.stack
            });
          }
        } else {
          logWithContext(url, `Skipping link extraction (maxPages=${maxPages}, depth=${depth}, crawlDepth=${crawlDepth})`);
        }

      } catch (processingError) {
        logWithContext(url, `Error during page processing: ${processingError.message}`, 'error');
        errorTracker.addLog({
          type: 'processing-error',
          message: `Page processing failed: ${processingError.message}`,
          pageUrl: url,
          timestamp: new Date().toISOString(),
          stack: processingError.stack
        });
      }
    }

    const errorCount = errorTracker.getErrorCount();
    const loadTime = Date.now() - startTime;
    const status = navigationSuccessful && errorCount === 0 ? 'success' : 
                   navigationSuccessful ? 'partial-success' : 'failed';

    const result = {
      url,
      status,
      errorCount,
      logs: errorTracker.getAllLogs(),
      loadTime,
      depth,
      extractedLinks,
      navigationSuccessful
    };

    return result;

  } catch (criticalError) {
    logWithContext(url, `Critical error in cluster task: ${criticalError.message}`, 'error');

    let errorMessage = criticalError.message;
    if (criticalError.message.includes('timeout')) {
      errorMessage = `Page load timeout (25s exceeded)`;
    } else if (criticalError.message.includes('net::ERR_')) {
      errorMessage = `Network error: ${criticalError.message}`;
    } else if (criticalError.message.includes('Page crashed')) {
      errorMessage = 'Browser page crashed - possibly due to resource constraints';
    }

    errorTracker.addLog({
      type: 'cluster-task-error',
      message: `Failed to process in cluster: ${errorMessage}`,
      pageUrl: url,
      timestamp: new Date().toISOString(),
      stack: criticalError.stack
    });

    return {
      url,
      status: 'failed',
      errorCount: 1,
      logs: errorTracker.getAllLogs(),
      error: errorMessage,
      loadTime: Date.now() - startTime,
      depth,
      extractedLinks: [],
      navigationSuccessful: false
    };
  } finally {
    // Cleanup handlers - safe for all contexts
    if (handlers && typeof handlers.cleanup === 'function') {
      try {
        handlers.cleanup();
      } catch (cleanupError) {
        // Ignore cleanup errors
        console.warn(`Handler cleanup warning for ${url}:`, cleanupError.message);
      }
    }
  }
};

const processSinglePage = async (
  browser,
  url,
  depth,
  baseOrigin,
  sameOriginOnly = true,
  retryCount = 0
) => {
  console.warn('processSinglePage called directly - consider using cluster task version');
  
  if (!browser) {
    throw new Error('Browser instance is required');
  }
  
  let page = null;
  try {
    page = await browser.newPage();
    
    if (!page) {
      throw new Error('Failed to create new page');
    }
    
    const data = {
      url,
      depth,
      startUrl: baseOrigin,
      crawlSameOriginOnly: sameOriginOnly,
      maxPages: 1, // Default for direct calls
      crawlDepth: depth + 1
    };
    
    return await processSinglePageTask({ page, data });
  } catch (error) {
    console.error(`Error in processSinglePage: ${error.message}`);
    throw error;
  } finally {
    if (page && !page.isClosed()) {
      try {
        await page.close();
      } catch (closeError) {
        console.warn(`Failed to close page: ${closeError.message}`);
      }
    }
  }
};

module.exports = {
  processSinglePage,
  processSinglePageTask,
  extractLinks
};